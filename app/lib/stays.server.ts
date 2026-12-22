/**
 * Stays: private guest links for invite mode (see access.server.ts).
 *
 * A stay is a row in the `stays` table (stays.sql.ts): a label ("The Parkers"), the first and
 * last night, and whether it was revoked. Nothing secret is stored:
 *
 *   link   /join/<id>.<sig>   sig = HMAC(SESSION_SECRET, "stay-link|" + id),
 *                             so the admin can show the link again at any
 *                             time and nobody can guess one.
 *   cookie stay_session=<id>.<expiryMs>.<HMAC(SESSION_SECRET, id|expiry)>
 *                             HttpOnly, Path=/, until the stay ends.
 *
 * Every request with the cookie re-checks the row, so revoking a stay (or
 * shortening it) takes effect immediately. Rotating SESSION_SECRET voids
 * every link and cookie.
 *
 * Dates are calendar days. The Worker doesn't know the house's time zone, so
 * a stay is open from the day before check-in to the day after checkout
 * (UTC), which covers every time zone with a little slack.
 */
import { and, desc, eq, isNull } from "drizzle-orm";

import { database } from "~/db/index.server";
import { newStayId } from "./ids.server";
import { base64url, getCookie, hmacSha256, timingSafeEqual } from "./session.server";
import { stays } from "./stays.sql";


export interface StaysEnv {
  DB?: D1Database;
  SESSION_SECRET?: string;
}

export type Stay = typeof stays.$inferSelect;

export type StayStatus = "upcoming" | "active" | "ended" | "revoked";

export const STAY_COOKIE = "stay_session";
export const MAX_STAYS_LISTED = 200;
const DAY_MS = 86_400_000;
const STAY_ID_PATTERN = /^[a-z0-9]{12}$/;
const LINK_SIG_LENGTH = 22; // 132 bits of the HMAC

const encoder = new TextEncoder();

// ---------------------------------------------------------------------------
// Dates

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Midnight UTC of a YYYY-MM-DD day, or NaN. */
export function dayStart(day: string): number {
  if (!DATE_PATTERN.test(day)) return Number.NaN;
  const ms = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== day ? Number.NaN : ms;
}

/** When a stay's link works: the day before check-in through the day after checkout. */
export function stayWindow(stay: Pick<Stay, "startsOn" | "endsOn">): { opens: number; closes: number } {
  return { opens: dayStart(stay.startsOn) - DAY_MS, closes: dayStart(stay.endsOn) + 2 * DAY_MS };
}

export function stayStatus(stay: Stay, now = Date.now()): StayStatus {
  if (stay.revokedAt !== null) return "revoked";
  const { opens, closes } = stayWindow(stay);
  if (now < opens) return "upcoming";
  return now < closes ? "active" : "ended";
}

// ---------------------------------------------------------------------------
// Storage

export async function listStays(d1: D1Database): Promise<Stay[]> {
  return database(d1).select().from(stays).orderBy(desc(stays.startsOn), desc(stays.createdAt)).limit(MAX_STAYS_LISTED).all();
}

export async function getStay(d1: D1Database, id: string): Promise<Stay | null> {
  if (!STAY_ID_PATTERN.test(id)) return null;
  const stay = await database(d1).select().from(stays).where(eq(stays.id, id)).get();
  return stay ?? null;
}

export async function createStay(d1: D1Database, input: { label: string; startsOn: string; endsOn: string }, now = Date.now()): Promise<Stay> {
  const stay: Stay = { id: newStayId(), ...input, createdAt: now, revokedAt: null };
  await database(d1).insert(stays).values(stay);
  return stay;
}

export async function revokeStay(d1: D1Database, id: string, now = Date.now()): Promise<void> {
  if (!STAY_ID_PATTERN.test(id)) return;
  await database(d1)
    .update(stays)
    .set({ revokedAt: now })
    .where(and(eq(stays.id, id), isNull(stays.revokedAt)));
}

export async function deleteStay(d1: D1Database, id: string): Promise<void> {
  if (!STAY_ID_PATTERN.test(id)) return;
  await database(d1).delete(stays).where(eq(stays.id, id));
}

// ---------------------------------------------------------------------------
// Links and cookies

async function mac(secret: string, message: string): Promise<string> {
  const digest = await hmacSha256(encoder.encode(secret), message);
  return base64url(digest);
}

async function linkSignature(secret: string, id: string): Promise<string> {
  const signature = await mac(secret, `porchlight.stay-link.v1|${id}`);
  return signature.slice(0, LINK_SIG_LENGTH);
}

/** The private link's token for a stay: `<id>.<sig>`. */
export async function stayLinkToken(secret: string, id: string): Promise<string> {
  const signature = await linkSignature(secret, id);
  return `${id}.${signature}`;
}

/** The stay id a link token names, or null if it's malformed or forged. */
export async function parseStayLinkToken(secret: string, token: string): Promise<string | null> {
  const match = /^([a-z0-9]{12})\.([A-Za-z0-9_-]{22})$/.exec(token);
  if (!match) return null;
  const [, id, sig] = match as unknown as [string, string, string];
  const expected = await linkSignature(secret, id);
  const genuine = await timingSafeEqual(sig, expected);
  return genuine ? id : null;
}

const cookieSignature = (secret: string, id: string, expiryMs: number) =>
  mac(secret, `porchlight.stay-session.v1|${id}|${expiryMs}`);

export async function stayCookieValue(secret: string, id: string, expiryMs: number): Promise<string> {
  const signature = await cookieSignature(secret, id, expiryMs);
  return `${id}.${expiryMs}.${signature}`;
}

/** The stay id in a stay cookie, if it's untampered and unexpired (the row is checked separately). */
export async function parseStayCookie(secret: string, value: string | null, now = Date.now()): Promise<string | null> {
  if (!value || value.length > 120) return null;
  const match = /^([a-z0-9]{12})\.(\d{1,16})\.([A-Za-z0-9_-]{43})$/.exec(value);
  if (!match) return null;
  const [, id, expiry, sig] = match as unknown as [string, string, string, string];
  const expiryMs = Number(expiry);
  const expected = await cookieSignature(secret, id, expiryMs);
  const genuine = await timingSafeEqual(sig, expected);
  if (!genuine) return null;
  return expiryMs > now ? id : null;
}

export function stayCookieHeader(value: string, maxAgeSeconds: number, secure: boolean): string {
  return `${STAY_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}${secure ? "; Secure" : ""}`;
}

/** True when the request carries a cookie for a stay that is open right now. */
export async function hasActiveStay(request: Request, env: StaysEnv, now = Date.now()): Promise<boolean> {
  const secret = env.SESSION_SECRET ?? "";
  if (!env.DB || secret.trim() === "") return false;
  const id = await parseStayCookie(secret, getCookie(request, STAY_COOKIE), now);
  if (!id) return false;
  const stay = await getStay(env.DB, id);
  return stay !== null && stayStatus(stay, now) === "active";
}

export type JoinOutcome =
  | { kind: "joined"; cookie: string }
  | { kind: "upcoming"; startsOn: string }
  | { kind: "invalid" };

/** What opening /join/<token> does: set the stay cookie, or explain why not. */
export async function joinStay(request: Request, env: StaysEnv, token: string, now = Date.now()): Promise<JoinOutcome> {
  const secret = env.SESSION_SECRET ?? "";
  if (!env.DB || secret.trim() === "") return { kind: "invalid" };
  const id = await parseStayLinkToken(secret, token);
  if (!id) return { kind: "invalid" };
  const stay = await getStay(env.DB, id);
  if (!stay) return { kind: "invalid" };
  const status = stayStatus(stay, now);
  if (status === "upcoming") return { kind: "upcoming", startsOn: stay.startsOn };
  if (status !== "active") return { kind: "invalid" };
  const { closes } = stayWindow(stay);
  const value = await stayCookieValue(secret, stay.id, closes);
  const secure = new URL(request.url).protocol === "https:";
  return { kind: "joined", cookie: stayCookieHeader(value, (closes - now) / 1000, secure) };
}
