/**
 * The outer request guard, applied to EVERY request before React Router or
 * static assets see it (wrangler.jsonc sets `assets.run_worker_first: true`):
 *
 *   1. Access (the settings' access mode and home networks; see
 *      app/lib/settings.server.ts and app/lib/access.server.ts):
 *      - until setup is finished (/admin), guide pages say so and nothing else.
 *      - network (default): requests not from a home network get a tiny
 *        static 403 page that does not load the React app and reveals nothing.
 *      - invite: the same, except /join/<token> (handled right here: it sets
 *        the stay cookie) and requests with a cookie for a stay that is open
 *        right now. A D1 failure blocks (fails closed).
 *      - public: everyone gets in.
 *      In network and invite mode the only other ways in are exact /admin
 *      paths and built static files (see `ipGateExemption` in ./ip-gate).
 *      Exempt static files are served from ASSETS only. If the settings
 *      can't be read, only those exemptions get through (fails closed).
 *      In `react-router dev` builds only, the check is skipped unless
 *      DEV_BYPASS_IP_GATE is "false"; production builds have no bypass.
 *   2. Cloudflare Access (optional): with ACCESS_TEAM_DOMAIN + ACCESS_AUD set,
 *      every /admin request needs a valid Access JWT, so the workers.dev URL
 *      can't skip the Access application (app/lib/access-jwt.server.ts).
 *   3. The inner handler (static assets, then React Router) runs. Any thrown
 *      error becomes a generic 500 page.
 *   4. Standard headers go on every response (noindex, no-store, ...).
 */
import { isAdminPath, passesAccessJwt, type AccessJwtEnv } from "../app/lib/access-jwt.server";
import { loadSettings, type Settings, type SettingsEnv } from "../app/lib/settings.server";
import { hasActiveStay, joinStay, type StaysEnv } from "../app/lib/stays.server";
import { ipGateExemption, isAllowedByIpGate } from "./ip-gate";

export interface GuardEnv extends SettingsEnv, StaysEnv, AccessJwtEnv {
  /** Dev builds only: "false" turns the access check back on under `react-router dev`. */
  DEV_BYPASS_IP_GATE?: string;
}

/** Strict CSP for the Worker's own pages: no scripts at all. */
export const STATIC_PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export const FORBIDDEN_TITLE = "Connect to our home Wi-Fi to view this guide";
export const INVITE_TITLE = "Open the link from your host";
export const STAY_LINK_INVALID_TITLE = "This link isn't active";
export const STAY_LINK_UPCOMING_TITLE = "Your stay hasn't started yet";
export const ACCESS_REQUIRED_TITLE = "Sign in to manage this guide";
export const SETUP_TITLE = "This guide isn't set up yet";
export const UNAVAILABLE_TITLE = "The guide is unavailable";

function staticPage(title: string, message: string, icon = "📶"): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${title}</title>
<style>
:root{color-scheme:light dark}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;box-sizing:border-box;background:#f5f3ef;color:#1c1f22;font:17px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:420px;text-align:center;background:#fff;border-radius:20px;padding:32px 24px;box-shadow:0 1px 2px rgb(0 0 0/.06),0 8px 24px rgb(0 0 0/.06)}
.icon{font-size:2.75rem;margin:0 0 8px}
h1{font-size:1.35rem;line-height:1.3;margin:0 0 8px}
p{margin:0;color:#5d6670}
@media (prefers-color-scheme:dark){body{background:#111315;color:#eceff1}main{background:#1b1e21;box-shadow:none}p{color:#a3acb5}}
</style>
</head>
<body>
<main>
<p class="icon" aria-hidden="true">${icon}</p>
<h1>${title}</h1>
<p>${message}</p>
</main>
</body>
</html>`;
}

function htmlResponse(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": STATIC_PAGE_CSP,
    },
  });
}

export function forbiddenResponse(): Response {
  return htmlResponse(
    staticPage(
      FORBIDDEN_TITLE,
      "This page is only available on our home network. Join the Wi-Fi and try again.",
    ),
    403,
  );
}

function accessRequiredResponse(): Response {
  return htmlResponse(
    staticPage(ACCESS_REQUIRED_TITLE, "Open the editor through your Cloudflare Access sign-in.", "🔒"),
    403,
  );
}

/** Admin requests with Access configured need its JWT. Fails closed. */
async function passesAdminAccess(request: Request, env: GuardEnv): Promise<boolean> {
  if (!isAdminPath(request)) return true;
  try {
    return await passesAccessJwt(request, env);
  } catch (err) {
    console.error("access: check failed", err instanceof Error ? err.message : String(err));
    return false;
  }
}

function setupResponse(): Response {
  return htmlResponse(staticPage(SETUP_TITLE, "If it's yours, open /admin to finish setting it up.", "🛠️"), 403);
}

function unavailableResponse(): Response {
  return htmlResponse(staticPage(UNAVAILABLE_TITLE, "Please try again in a moment.", "⏳"), 503);
}

function inviteRequiredResponse(): Response {
  return htmlResponse(
    staticPage(INVITE_TITLE, "This house guide is private. Use the link your host sent you for your stay.", "🔑"),
    403,
  );
}

const LONG_DATE = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });

/** /join/<token> (invite mode): sets the stay cookie and goes home, or explains why not. */
async function joinResponse(request: Request, env: StaysEnv, token: string): Promise<Response> {
  const outcome = await joinStay(request, env, token);
  if (outcome.kind === "joined") {
    return new Response(null, { status: 303, headers: { Location: "/", "Set-Cookie": outcome.cookie } });
  }
  if (outcome.kind === "upcoming") {
    const day = LONG_DATE.format(new Date(`${outcome.startsOn}T00:00:00Z`));
    return htmlResponse(
      staticPage(STAY_LINK_UPCOMING_TITLE, `This link starts working the day before ${day}. See you soon!`, "🗓️"),
      403,
    );
  }
  return htmlResponse(
    staticPage(STAY_LINK_INVALID_TITLE, "It may have expired or been replaced. Ask your host for a new one.", "🔑"),
    403,
  );
}

/** Exactly /join/<stay id>.<signature> (see stayLinkToken). */
const JOIN_PATH = /^\/join\/([a-z0-9]{12}\.[A-Za-z0-9_-]{22})$/;

function joinToken(request: Request): string | null {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") return null;
  try {
    const url = new URL(request.url);
    return url.href === request.url ? (JOIN_PATH.exec(url.pathname)?.[1] ?? null) : null;
  } catch {
    return null;
  }
}

/** True when an off-network request may continue (invite mode: an open stay). Fails closed. */
async function admittedByStay(request: Request, env: GuardEnv): Promise<boolean> {
  try {
    return await hasActiveStay(request, env);
  } catch (err) {
    console.error("stays: check failed", err instanceof Error ? err.message : String(err));
    return false;
  }
}

function notFoundResponse(): Response {
  return htmlResponse(staticPage("Not found", "That file doesn't exist."), 404);
}

function serverErrorResponse(): Response {
  return htmlResponse(
    staticPage("Something went wrong", "Please try again in a moment."),
    500,
  );
}

/** Applied to every response, including 403/404/500/503 and static assets. */
export function withStandardHeaders(
  response: Response,
  isHead: boolean,
): Response {
  // Re-wrap so headers are mutable (asset/fetch responses can be immutable).
  const res = new Response(isHead ? null : response.body, response);
  const h = res.headers;
  h.set("X-Robots-Tag", "noindex, nofollow");
  h.set("Cache-Control", "no-store");
  h.set("X-Content-Type-Options", "nosniff");
  // "same-origin", not "no-referrer": other sites still get no Referer, but
  // browsers must send the real Origin on same-origin form POSTs. Under
  // "no-referrer" they send `Origin: null`, which React Router's CSRF check
  // (and caregiver.server.ts) rejects, so the PIN form could never unlock.
  h.set("Referrer-Policy", "same-origin");
  h.set("X-Frame-Options", "DENY");
  return res;
}

/**
 * Off-network static file (already matched by `ipGateExemption`): ASSETS only.
 * A miss is a plain 404, never a fall-through to React Router.
 */
async function serveStaticOnly(request: Request, assets: AssetsBinding | undefined): Promise<Response> {
  if (!assets) return notFoundResponse();
  const asset = await assets.fetch(request);
  return asset.ok ? asset : notFoundResponse();
}

/** The settings, or null when they can't be read (callers fail closed). */
async function settingsOrNull(env: GuardEnv): Promise<Settings | null> {
  try {
    return await loadSettings(env);
  } catch (err) {
    // Drizzle wraps the driver error (its own message is just the SQL): log the cause.
    const cause = err instanceof Error && err.cause instanceof Error ? err.cause : err;
    console.error("settings: read failed", cause instanceof Error ? cause.message : String(cause));
    return null;
  }
}

/** True when the request is in without an exemption: setup done, and public or from a home network. */
function isOpenTo(request: Request, settings: Settings | null): boolean {
  if (!settings?.setupComplete) return false;
  if (settings.accessMode === "public") return true;
  return isAllowedByIpGate(
    request,
    settings.networks.map((n) => n.entry),
  );
}

/** The 403 (or 503) for a request that isn't in. */
function blockedResponse(settings: Settings | null): Response {
  if (!settings) return unavailableResponse();
  if (!settings.setupComplete) return setupResponse();
  return settings.accessMode === "invite" ? inviteRequiredResponse() : forbiddenResponse();
}

export async function guardedFetch(
  request: Request,
  env: GuardEnv,
  handler: (request: Request) => Promise<Response>,
  { assets, dev = false }: { assets?: AssetsBinding; dev?: boolean } = {},
): Promise<Response> {
  const isHead = request.method.toUpperCase() === "HEAD";
  const settings = await settingsOrNull(env);
  const invite = settings?.setupComplete === true && settings.accessMode === "invite";

  if (invite) {
    const token = joinToken(request);
    if (token) {
      let response: Response;
      try {
        response = await joinResponse(request, env, token);
      } catch (err) {
        console.error("stays: join failed", err instanceof Error ? err.message : String(err));
        response = serverErrorResponse();
      }
      return withStandardHeaders(response, isHead);
    }
  }

  // Requests that are in take the normal path. Others get through only for
  // the exact /admin paths (to React Router, which checks ADMIN_PIN), built
  // static files (ASSETS only), or, in invite mode, with a cookie for an
  // open stay. Dev builds skip this unless DEV_BYPASS_IP_GATE is "false".
  let exemption: ReturnType<typeof ipGateExemption> = null;
  const devBypass = dev && env.DEV_BYPASS_IP_GATE !== "false";
  if (!devBypass && !isOpenTo(request, settings)) {
    exemption = ipGateExemption(request);
    if (exemption === null) {
      const blocked = withStandardHeaders(blockedResponse(settings), isHead);
      if (!invite) return blocked;
      const hasOpenStay = await admittedByStay(request, env);
      if (!hasOpenStay) return blocked;
    }
  }

  const adminAllowed = await passesAdminAccess(request, env);
  if (!adminAllowed) return withStandardHeaders(accessRequiredResponse(), isHead);

  let response: Response;
  try {
    const servesStaticOnly = exemption === "static";
    if (servesStaticOnly) response = await serveStaticOnly(request, assets);
    else response = await handler(request);
  } catch (err) {
    console.error(
      "Unhandled error",
      err instanceof Error ? err.message : String(err),
    );
    response = serverErrorResponse();
  }
  return withStandardHeaders(response, isHead);
}

export interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

/**
 * Vite dev-server internals that must reach Vite, not React Router: the HMR
 * client (/@vite/client), React Refresh (/@react-refresh), virtual and bare
 * module ids (/@id/...), files outside the root (/@fs/...), React Router's
 * dev CSS (/@react-router/...), pre-bundled deps (/node_modules/...), and the
 * HMR reconnect ping (`Accept: text/x-vite-ping`). Many have no file
 * extension, so the "looks like a file" check below misses them.
 * `/__manifest` (React Router route discovery) is deliberately NOT included.
 */
export function isViteDevRequest(request: Request): boolean {
  const { pathname } = new URL(request.url);
  return (
    pathname.startsWith("/@") ||
    pathname.startsWith("/node_modules/") ||
    pathname.startsWith("/__vite") ||
    request.headers.get("Accept") === "text/x-vite-ping"
  );
}

/**
 * Static files (build/client: hashed JS/CSS under /assets/, favicon, ...) are
 * served from the ASSETS binding. Only GET/HEAD requests for paths that look
 * like files are tried there; `.data` (React Router single-fetch) and page
 * routes always go to React Router. A missing file falls through to React
 * Router, which renders the 404 page.
 *
 * `dev` (pass `import.meta.env.DEV`): under `react-router dev`,
 * @cloudflare/vite-plugin honours `run_worker_first: true` by routing EVERY
 * request (Vite's own URLs included) to this Worker first, and its ASSETS
 * binding is Vite's middleware stack. Vite internals are therefore handed to
 * ASSETS as-is (after the IP gate, which already ran in guardedFetch). In
 * production builds `dev` is false and this branch is compiled out.
 */
export async function serveAssetOr(
  request: Request,
  assets: AssetsBinding | undefined,
  next: (request: Request) => Promise<Response>,
  { dev = false }: { dev?: boolean } = {},
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (assets && (method === "GET" || method === "HEAD")) {
    if (dev && isViteDevRequest(request)) return assets.fetch(request);
    const { pathname } = new URL(request.url);
    const lastSegment = pathname.slice(pathname.lastIndexOf("/") + 1);
    if (lastSegment.includes(".") && !lastSegment.endsWith(".data")) {
      const asset = await assets.fetch(request);
      if (asset.status !== 404) return asset;
    }
  }
  return next(request);
}
