/**
 * IP gate: in `network` and `invite` mode, only requests from the home
 * network's addresses get in (the allow list comes from the settings: see
 * app/lib/settings.server.ts; parsing lives in app/lib/ip.ts).
 *
 * - The client address comes from the `CF-Connecting-IP` header, which
 *   Cloudflare sets on every request (workers.dev and custom domains alike).
 *   Spoofable headers such as `X-Forwarded-For` are never consulted.
 * - Fails closed: an empty allow list means nobody gets in.
 * - A few exact paths (/admin and built static files) are exempt so the
 *   editor works away from home: see `ipGateExemption` below.
 */

import { matchesAllowList } from "../app/lib/ip";

export { parseIp } from "../app/lib/ip";

/**
 * True when the request comes from an address on the allow list. Fails
 * closed: an empty list, a missing or unparsable CF-Connecting-IP header
 * means no.
 */
export function isAllowedByIpGate(request: Request, allowList: readonly string[]): boolean {
  if (allowList.length === 0) return false;
  const header = request.headers.get("CF-Connecting-IP");
  return header !== null && matchesAllowList(header, allowList);
}

/**
 * Off-network exemptions, so /admin can be used away from home (put it behind
 * Cloudflare Access; ADMIN_PIN still guards it server-side). Matching is on
 * the URL parser's normalized `pathname`, and only for EXACT paths:
 *
 * - "admin":  /admin and /admin/ (GET, HEAD, POST), /admin.data (GET, HEAD),
 *   /admin/media/<photo id> (GET, HEAD; the editor's photo previews) and
 *   /admin/assist (POST; the editor's assistant, admin session required).
 *   /admin/interview (POST; the setup interview, admin session required).
 *   The admin loader returns `{ unlocked: false }` and nothing else until the
 *   admin cookie verifies, so the locked page carries no guide content, and
 *   /admin/media answers 404 without a valid admin session.
 * - "static": built files directly under /assets/ (hashed JS/CSS/fonts, single
 *   segment, safe characters only) and /favicon*.{svg,ico,png} (GET, HEAD).
 *   These are served ONLY from the ASSETS binding and never fall through to
 *   React Router. build/client holds no guest or caregiver content (checked
 *   by test/render.test.tsx after a build).
 *
 * Everything else (/, /section/*, /caregiver*, every other .data route,
 * /__manifest, Vite dev URLs, unknown paths) stays behind ALLOWED_IPS.
 *
 * To be conservative about path normalization, an exemption also requires the
 * request URL to already be in canonical form (`new URL(url).href === url`),
 * so dot segments, `%2e`, backslashes and the like never earn an exemption
 * even if some later layer were to normalize them differently.
 */
export type IpGateExemption = "admin" | "static";

const ADMIN_EXEMPT_METHODS: Readonly<Record<string, readonly string[]>> = {
  "/admin": ["GET", "HEAD", "POST"],
  "/admin/": ["GET", "HEAD", "POST"],
  "/admin.data": ["GET", "HEAD"],
  "/admin/assist": ["POST"],
  "/admin/interview": ["POST"],
};

/** Exactly one stored photo id (see IMAGE_ID_PATTERN in app/content/schema.ts). */
const ADMIN_MEDIA_PATH = /^\/admin\/media\/img_[a-z0-9]{16}$/;

/** One path segment under /assets/: no slashes, no `%`, no leading dot. */
const STATIC_ASSET_PATH = /^\/assets\/[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const FAVICON_PATH = /^\/favicon[A-Za-z0-9_-]*\.(?:svg|ico|png)$/;

export function ipGateExemption(request: Request): IpGateExemption | null {
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  if (url.href !== request.url) return null; // non-canonical URL: no exemption

  const method = request.method.toUpperCase();
  const { pathname } = url;

  const adminMethods = Object.hasOwn(ADMIN_EXEMPT_METHODS, pathname) ? ADMIN_EXEMPT_METHODS[pathname] : undefined;
  if (adminMethods) return adminMethods.includes(method) ? "admin" : null;
  if (ADMIN_MEDIA_PATH.test(pathname)) return method === "GET" || method === "HEAD" ? "admin" : null;

  if ((method === "GET" || method === "HEAD") && (STATIC_ASSET_PATH.test(pathname) || FAVICON_PATH.test(pathname))) {
    return "static";
  }
  return null;
}
