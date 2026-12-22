/**
 * Worker entry: a house guide (guest guide, PIN-protected caregiver
 * guide, and the /admin editor behind its own PIN).
 *
 * Request flow (for EVERY request, assets included; see `run_worker_first`):
 *   1. Access check (workers/guard.ts): the settings' access mode and home
 *      networks. Not allowed in -> static 403, React never runs. Exempt:
 *      the exact /admin paths (ADMIN_PIN still applies) and built files
 *      under /assets/ + /favicon* (served from ASSETS only).
 *   2. Static assets (build/client) via the ASSETS binding. In `react-router dev`
 *      ASSETS is Vite itself, and Vite's internal URLs are routed there too.
 *   3. React Router (SSR documents, `.data` single-fetch, actions).
 *   4. Standard headers on every response (noindex, no-store, ...).
 */
import { createRequestHandler, RouterContextProvider } from "react-router";
import { cloudflareContext } from "../app/lib/cloudflare.server";
import { guardedFetch, serveAssetOr } from "./guard";

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

export default {
  async fetch(request, env, ctx) {
    return guardedFetch(request, env, (req) =>
      serveAssetOr(
        req,
        env.ASSETS,
        (r) => requestHandler(r, new RouterContextProvider(new Map([[cloudflareContext, { env, ctx }]]))),
        // Dev only: lets Vite's own URLs (/@vite/client, /@id/..., HMR) through to Vite.
        { dev: import.meta.env.DEV },
      ),
      // Off-network static files (IP-gate exemption) are served from here only.
      // `dev` is a build-time constant: production builds can't skip the check.
      { assets: env.ASSETS, dev: import.meta.env.DEV },
    );
  },
} satisfies ExportedHandler<Env>;
