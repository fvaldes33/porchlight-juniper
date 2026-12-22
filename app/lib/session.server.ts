/**
 * PIN checks + signed session cookies for the two PIN-gated areas, using only
 * Web Crypto (works the same in Cloudflare Workers and `bun test`).
 *
 *   caregiver: cookie `cg_session`,    Path=/caregiver, PIN = CAREGIVER_PIN
 *   admin:     cookie `admin_session`, Path=/admin,     PIN = ADMIN_PIN
 *
 * Cookie value: `<scope>.<expiryMs>.<base64url HMAC-SHA256>`
 * The HMAC is keyed with SESSION_SECRET and covers a version tag, the scope,
 * the expiry and the area's current PIN. So:
 *   - a caregiver token can never unlock /admin (and vice versa), even if it
 *     is copied into the other cookie name: the scope is part of what's signed,
 *     and each area also uses its own PIN in the signature;
 *   - changing SESSION_SECRET or a PIN signs everyone out of that area.
 */
import { parseCookie } from "cookie";

export type SessionScope = "caregiver" | "admin";

export interface SessionConfig {
  scope: SessionScope;
  cookieName: string;
  path: string;
}

export const CAREGIVER_SESSION: SessionConfig = { scope: "caregiver", cookieName: "cg_session", path: "/caregiver" };
export const ADMIN_SESSION: SessionConfig = { scope: "admin", cookieName: "admin_session", path: "/admin" };

export const SESSION_MAX_AGE_SECONDS = 12 * 60 * 60; // 43200

const encoder = new TextEncoder();

export async function hmacSha256(key: Uint8Array<ArrayBuffer>, message: string): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(message));
  return new Uint8Array(signature);
}

export function base64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Constant-time string comparison: both values are HMAC'd with a random
 * one-off key, and the equal-length 32-byte digests are compared with XOR so
 * the time taken doesn't depend on where (or whether) the inputs differ.
 */
export async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  const key = crypto.getRandomValues(new Uint8Array(32));
  const [da, db] = await Promise.all([hmacSha256(key, a), hmacSha256(key, b)]);
  let diff = da.length ^ db.length;
  for (let i = 0; i < da.length; i++) diff |= da[i]! ^ db[i]!;
  return diff === 0;
}

export interface SessionKeys {
  pin: string;
  secret: string;
}

async function sign(scope: SessionScope, expiryMs: number, keys: SessionKeys): Promise<string> {
  const mac = await hmacSha256(encoder.encode(keys.secret), `porchlight.session.v2|${scope}|${expiryMs}|${keys.pin}`);
  return base64url(mac);
}

export async function createSessionToken(scope: SessionScope, keys: SessionKeys, nowMs = Date.now()): Promise<string> {
  const expiryMs = nowMs + SESSION_MAX_AGE_SECONDS * 1000;
  const signature = await sign(scope, expiryMs, keys);
  return `${scope}.${expiryMs}.${signature}`;
}

/** True only for an untampered, unexpired token issued for exactly `scope`. */
export async function verifySessionToken(
  token: string | null | undefined,
  scope: SessionScope,
  keys: SessionKeys,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!token || token.length > 200) return false;
  const match = /^(caregiver|admin)\.(\d{1,16})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return false;
  const tokenScope = match[1] as SessionScope;
  const expiryMs = Number(match[2]);
  const signature = match[3]!;
  // Always compute + compare the signature (for the *expected* scope), then
  // also require the visible scope to match.
  const expectedSignature = await sign(scope, expiryMs, keys);
  const validSignature = await timingSafeEqual(signature, expectedSignature);
  if (!validSignature || tokenScope !== scope) return false;
  // Reject expired tokens, and tokens claiming to live longer than we ever issue.
  return expiryMs > nowMs && expiryMs <= nowMs + SESSION_MAX_AGE_SECONDS * 1000 + 60_000;
}

export function getCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  const cookies = parseCookie(header);
  return cookies[name] ?? null;
}

function cookieAttributes(config: SessionConfig, secure: boolean, maxAge: number): string {
  return `HttpOnly; SameSite=Lax; Path=${config.path}; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

export function sessionCookie(config: SessionConfig, token: string, secure: boolean): string {
  return `${config.cookieName}=${token}; ${cookieAttributes(config, secure, SESSION_MAX_AGE_SECONDS)}`;
}

export function clearedSessionCookie(config: SessionConfig, secure: boolean): string {
  return `${config.cookieName}=; ${cookieAttributes(config, secure, 0)}`;
}
