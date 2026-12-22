/**
 * Shared plumbing for the two PIN-gated areas (/caregiver and /admin):
 * fail-closed key checks, cross-site POST rejection, small form parsing, and
 * the unlock / lock responses. Each area has its own PIN, cookie and scope
 * (see session.server.ts).
 */
import { data, redirect } from "react-router";
import { PinFormSchema } from "./pin-form";
import { passesTurnstile, type TurnstileEnv } from "./turnstile.server";
import {
  clearedSessionCookie,
  createSessionToken,
  getCookie,
  sessionCookie,
  timingSafeEqual,
  verifySessionToken,
  type SessionConfig,
  type SessionKeys,
} from "./session.server";

export const CROSS_SITE_MESSAGE = "Request blocked";
export const INCORRECT_CODE = "Incorrect code";
export const TOO_MANY_TRIES = "Too many tries. Wait a minute and try again.";
export const CHECK_FAILED = "Complete the check below, then try again.";

/** Workers Rate Limiting binding (wrangler.jsonc `ratelimits`). */
export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** Brute-force protection for the PIN forms: a per-IP limit, plus Turnstile when configured. */
export interface PinGuardEnv extends TurnstileEnv {
  PIN_LIMITER?: RateLimiter;
}
export { MAX_PIN_LENGTH } from "./pin-form";

/** Returns the PIN + secret, or throws a 503 when either is missing/blank (fail closed). */
export function requireKeys(pin: string | undefined, secret: string | undefined, notConfigured: string): SessionKeys {
  const p = pin?.trim() ?? "";
  const s = secret ?? "";
  if (p === "" || s.trim() === "") throw data(notConfigured, { status: 503 });
  return { pin: p, secret: s };
}

/**
 * True for POSTs that come from another site: an Origin header that isn't
 * this site's origin (including `Origin: null`), or `Sec-Fetch-Site: cross-site`.
 * React Router (7.18+) already rejects cross-origin action requests with a
 * 400 before actions run; this is a second, framework-independent layer.
 */
export function isCrossSite(request: Request): boolean {
  const origin = request.headers.get("Origin");
  if (origin !== null && origin !== new URL(request.url).origin) return true;
  return request.headers.get("Sec-Fetch-Site")?.toLowerCase() === "cross-site";
}

export function rejectCrossSite(request: Request): void {
  if (isCrossSite(request)) throw data(CROSS_SITE_MESSAGE, { status: 403 });
}

export function isHttps(request: Request): boolean {
  return new URL(request.url).protocol === "https:";
}

/** Reads an urlencoded form body up to `maxLength` chars. Anything else reads as an empty form. */
export async function readForm(request: Request, maxLength: number): Promise<URLSearchParams> {
  const type = request.headers.get("Content-Type") ?? "";
  if (!type.toLowerCase().startsWith("application/x-www-form-urlencoded")) return new URLSearchParams();
  const declared = Number(request.headers.get("Content-Length") ?? "0");
  if (declared > maxLength) return new URLSearchParams();
  const text = await request.text();
  if (text.length > maxLength) return new URLSearchParams();
  return new URLSearchParams(text);
}

export async function hasValidSession(request: Request, config: SessionConfig, keys: SessionKeys): Promise<boolean> {
  return verifySessionToken(getCookie(request, config.cookieName), config.scope, keys);
}

/**
 * Checks the submitted PIN; on success 303s to `location` with a fresh signed
 * cookie. Every attempt counts against PIN_LIMITER (per area and client IP),
 * and must pass Turnstile when it's configured, before the PIN is compared.
 */
export async function unlockResponse(
  request: Request,
  form: URLSearchParams,
  config: SessionConfig,
  keys: SessionKeys,
  location: string,
  guard: PinGuardEnv = {},
  /** How a submitted PIN is checked (default: constant-time compare with `keys.pin`). */
  verify: (pin: string) => Promise<boolean> = (pin) => timingSafeEqual(pin, keys.pin),
) {
  if (guard.PIN_LIMITER) {
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
    const { success } = await guard.PIN_LIMITER.limit({ key: `pin:${config.scope}:${ip}` });
    if (!success) return data({ error: TOO_MANY_TRIES }, { status: 429 });
  }
  const passedCheck = await passesTurnstile(request, form, guard);
  if (!passedCheck) return data({ error: CHECK_FAILED }, { status: 400 });

  // Same zod schema as the browser form, but this check is the authoritative one.
  const parsed = PinFormSchema.safeParse({ pin: form.get("pin") ?? "" });
  if (!parsed.success) return data({ error: INCORRECT_CODE }, { status: 401 });
  const correctPin = await verify(parsed.data.pin);
  if (!correctPin) return data({ error: INCORRECT_CODE }, { status: 401 });
  const token = await createSessionToken(config.scope, keys);
  return redirect(location, { status: 303, headers: { "Set-Cookie": sessionCookie(config, token, isHttps(request)) } });
}

/** Clears the area's cookie (same name + Path, Max-Age=0) and 303s to `location`. */
export function lockResponse(request: Request, config: SessionConfig, location: string) {
  return redirect(location, { status: 303, headers: { "Set-Cookie": clearedSessionCookie(config, isHttps(request)) } });
}
