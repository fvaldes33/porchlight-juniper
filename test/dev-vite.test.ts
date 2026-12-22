/**
 * Regression tests for the `react-router dev` HMR 404s (/@vite/client,
 * /@id/__x00__virtual:react-router/hmr-runtime, ...).
 *
 * Root cause: wrangler.jsonc sets `assets.run_worker_first: true`, so
 * @cloudflare/vite-plugin routes EVERY dev request (Vite's own URLs included)
 * to this Worker first. In dev the ASSETS binding is Vite's middleware stack,
 * but `serveAssetOr` only forwarded paths with a file extension, so
 * extensionless Vite URLs fell through to React Router and 404'd.
 * Fix: in dev only, Vite-internal URLs go to ASSETS (after the IP gate).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { guardedFetch, isViteDevRequest, serveAssetOr, type AssetsBinding } from "../workers/guard";
import { baseEnv, req } from "./helpers";

const VITE_URLS = [
  "/@vite/client",
  "/@vite/env",
  "/@id/__x00__virtual:react-router/hmr-runtime",
  "/@id/__x00__virtual:react-router/inject-hmr-runtime",
  "/@react-refresh",
  "/@fs/Users/someone/project/node_modules/react/index.js",
  "/@react-router/critical.css?pathname=/",
  "/node_modules/.vite/deps/react.js?v=123",
];

function viteLikeAssets() {
  const seen: string[] = [];
  const binding: AssetsBinding = {
    async fetch(request) {
      const url = new URL(request.url);
      seen.push(url.pathname + url.search);
      // Unknown ids 404 inside Vite itself (empty body), like the real dev server.
      if (url.pathname === "/@react-refresh") return new Response(null, { status: 404 });
      return new Response(`vite:${url.pathname}`, { headers: { "Content-Type": "text/javascript" } });
    },
  };
  return { binding, seen };
}

const app = async (r: Request) => new Response(`app:${new URL(r.url).pathname}`, { status: 404 });

describe("dev: Vite internals reach Vite, not React Router", () => {
  test("isViteDevRequest matches Vite URLs and the HMR ping only", () => {
    for (const path of VITE_URLS) expect(isViteDevRequest(req(path))).toBe(true);
    expect(isViteDevRequest(req("/", { headers: { Accept: "text/x-vite-ping" } }))).toBe(true);
    for (const path of ["/", "/caregiver", "/admin", "/section/kids", "/__manifest", "/_root.data", "/assets/app.js", "/favicon.svg"]) {
      expect(isViteDevRequest(req(path))).toBe(false);
    }
  });

  test("with dev: true every Vite URL is handed to ASSETS (Vite) as-is", async () => {
    const { binding, seen } = viteLikeAssets();
    for (const path of VITE_URLS) {
      const res = await serveAssetOr(req(path), binding, app, { dev: true });
      const expected = path === "/@react-refresh" ? "" : `vite:${new URL(path, "http://x").pathname}`;
      expect(await res.text()).toBe(expected);
    }
    expect(seen).toEqual(VITE_URLS);
  });

  test("only GET/HEAD are forwarded; page routes and /__manifest still go to React Router", async () => {
    const { binding, seen } = viteLikeAssets();
    expect(await (await serveAssetOr(req("/@vite/client", { method: "POST" }), binding, app, { dev: true })).text()).toBe(
      "app:/@vite/client",
    );
    for (const path of ["/", "/caregiver", "/admin", "/__manifest"]) {
      expect(await (await serveAssetOr(req(path), binding, app, { dev: true })).text()).toBe(`app:${path}`);
    }
    expect(seen).toEqual([]);
  });

  test("production (dev unset): extensionless Vite URLs never touch ASSETS", async () => {
    const { binding, seen } = viteLikeAssets();
    for (const path of ["/@vite/client", "/@id/__x00__virtual:react-router/hmr-runtime", "/@react-refresh"]) {
      expect(await (await serveAssetOr(req(path), binding, app)).text()).toBe(`app:${path}`);
    }
    expect(seen).toEqual([]);
  });
});

describe("dev: the IP gate still runs before Vite internals", () => {
  for (const ip of ["198.51.100.7", null] as const) {
    test(`blocked client (${ip ?? "no CF-Connecting-IP"}) gets the static 403 for Vite URLs and pages; Vite is never called`, async () => {
      const { binding, seen } = viteLikeAssets();
      // /admin, /admin.data, /assets/* and /favicon* are the only off-network
      // exemptions (see test/admin-remote.test.tsx); Vite URLs are not.
      for (const path of [...VITE_URLS, "/", "/caregiver", "/caregiver.data", "/section/kids", "/__manifest"]) {
        const res = await guardedFetch(req(path, { ip }), baseEnv, (r) => serveAssetOr(r, binding, app, { dev: true }));
        expect(res.status).toBe(403);
        expect(res.headers.get("Cache-Control")).toBe("no-store");
      }
      expect(seen).toEqual([]);
    });
  }

  test("allowed client gets Vite's response with the standard headers", async () => {
    const { binding } = viteLikeAssets();
    const res = await guardedFetch(req("/@vite/client"), baseEnv, (r) => serveAssetOr(r, binding, app, { dev: true }));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("vite:/@vite/client");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(res.headers.get("Referrer-Policy")).toBe("same-origin");
  });
});

describe("wiring", () => {
  test("wrangler.jsonc keeps run_worker_first: true (the fix must not loosen production gating)", () => {
    const jsonc = readFileSync("wrangler.jsonc", "utf8")
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"))
      .join("\n");
    const config = JSON.parse(jsonc) as { assets?: { binding?: string; run_worker_first?: unknown } };
    expect(config.assets?.binding).toBe("ASSETS");
    expect(config.assets?.run_worker_first).toBe(true);
  });

  test("workers/app.ts enables the dev branch only via import.meta.env.DEV", () => {
    const src = readFileSync("workers/app.ts", "utf8");
    expect(src).toContain("{ dev: import.meta.env.DEV }");
  });
});
