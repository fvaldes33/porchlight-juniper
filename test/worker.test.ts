import { describe, expect, spyOn, test } from "bun:test";
import { guardedFetch, serveAssetOr, type AssetsBinding } from "../workers/guard";
import { baseEnv, req } from "./helpers";

function fakeAssets(files: Record<string, string>) {
  const seen: string[] = [];
  const binding: AssetsBinding = {
    async fetch(request) {
      const { pathname } = new URL(request.url);
      seen.push(pathname);
      const body = files[pathname];
      return body === undefined
        ? new Response("not found", { status: 404 })
        : new Response(body, { headers: { "Cache-Control": "public, max-age=31536000, immutable" } });
    },
  };
  return { binding, seen };
}

const app = async (r: Request) => new Response(`app:${new URL(r.url).pathname}`, { headers: { "Content-Type": "text/html" } });

describe("worker entry: standard headers", () => {
  test("every allowed response gets noindex + no-store + hardening headers", async () => {
    const res = await guardedFetch(req("/"), baseEnv, app);
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Referrer-Policy")).toBe("same-origin");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
  });

  test("overrides long-lived cache headers on static assets too", async () => {
    const { binding } = fakeAssets({ "/assets/app-123.js": "js" });
    const res = await guardedFetch(req("/assets/app-123.js"), baseEnv, (r) => serveAssetOr(r, binding, app));
    expect(await res.text()).toBe("js");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });

  test("thrown errors become a generic 500 with no internals", async () => {
    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    const res = await guardedFetch(req("/"), baseEnv, async () => {
      throw new Error("SESSION_SECRET exploded at /app/lib/session.server.ts");
    });
    expect(res.status).toBe(500);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.text();
    expect(body).toContain("Something went wrong");
    expect(body).not.toContain("SESSION_SECRET");
    expect(consoleError).toHaveBeenCalledTimes(1);
    consoleError.mockRestore();
  });

  test("HEAD responses have no body", async () => {
    const res = await guardedFetch(req("/", { method: "HEAD" }), baseEnv, app);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  });
});

describe("worker entry: asset routing", () => {
  test("file-like GET paths are served from ASSETS", async () => {
    const { binding, seen } = fakeAssets({ "/assets/app-123.js": "js", "/favicon.svg": "svg" });
    expect(await (await serveAssetOr(req("/assets/app-123.js"), binding, app)).text()).toBe("js");
    expect(await (await serveAssetOr(req("/favicon.svg"), binding, app)).text()).toBe("svg");
    expect(seen).toEqual(["/assets/app-123.js", "/favicon.svg"]);
  });

  test("Vite dev endpoints are forwarded to ASSETS only when dev is true", async () => {
    const { binding, seen } = fakeAssets({
      "/@vite/client": "vite-client",
      "/@id/__x00__virtual:react-router/hmr-runtime": "hmr",
      "/@id/__x00__virtual:react-router/inject-hmr-runtime": "inject-hmr",
      "/__vite_ping": "pong",
      "/": "ping-ok",
      "/__manifest": "should-not-hit-assets",
    });

    expect(await (await serveAssetOr(req("/@vite/client"), binding, app, { dev: true })).text()).toBe("vite-client");
    expect(
      await (await serveAssetOr(req("/@id/__x00__virtual:react-router/hmr-runtime"), binding, app, { dev: true })).text(),
    ).toBe("hmr");
    expect(
      await (
        await serveAssetOr(req("/@id/__x00__virtual:react-router/inject-hmr-runtime"), binding, app, { dev: true })
      ).text(),
    ).toBe("inject-hmr");
    expect(await (await serveAssetOr(req("/__vite_ping"), binding, app, { dev: true })).text()).toBe("pong");
    expect(
      await (
        await serveAssetOr(req("/", { headers: { Accept: "text/x-vite-ping" } }), binding, app, { dev: true })
      ).text(),
    ).toBe("ping-ok");

    // React Router's /__manifest is not treated as a Vite dev asset.
    expect(await (await serveAssetOr(req("/__manifest"), binding, app, { dev: true })).text()).toBe("app:/__manifest");

    // In production (default dev: false), extensionless Vite URLs skip ASSETS.
    expect(await (await serveAssetOr(req("/@vite/client"), binding, app)).text()).toBe("app:/@vite/client");

    expect(seen).toEqual([
      "/@vite/client",
      "/@id/__x00__virtual:react-router/hmr-runtime",
      "/@id/__x00__virtual:react-router/inject-hmr-runtime",
      "/__vite_ping",
      "/",
    ]);
  });

  test("pages, .data requests and POSTs go straight to React Router", async () => {
    const { binding, seen } = fakeAssets({});
    for (const [path, method] of [
      ["/", "GET"],
      ["/caregiver", "GET"],
      ["/caregiver.data", "GET"],
      ["/_root.data", "GET"],
      ["/caregiver", "POST"],
      ["/caregiver/section/kids", "GET"],
      ["/section/kitchen-coffee.data", "GET"],
      ["/admin", "GET"],
      ["/admin.data", "GET"],
      ["/admin", "POST"],
      ["/assets/app-123.js", "POST"],
    ] as const) {
      const res = await serveAssetOr(req(path, { method }), binding, app);
      expect(await res.text()).toBe(`app:${path}`);
    }
    expect(seen).toEqual([]);
  });

  test("missing files fall through to React Router (404 page)", async () => {
    const { binding } = fakeAssets({});
    const res = await serveAssetOr(req("/robots.txt"), binding, app);
    expect(await res.text()).toBe("app:/robots.txt");
  });
});
