import { defaultCaregiverGuide } from "../app/content/caregiver.server";
import { defaultGuestGuide } from "../app/content/guest.server";
import type { ContentBucket } from "../app/lib/content-store.server";
import type { MediaBucket } from "../app/lib/media.server";

export const HOME_IPV4 = "203.0.113.10";
export const HOME_IPV6 = "2001:db8:abcd:12::1";
export const ORIGIN = "https://home.example.test";

export const baseEnv = {
  ALLOWED_IPS: HOME_IPV4,
  DEV_BYPASS_IP_GATE: undefined as string | undefined,
  CAREGIVER_PIN: "4321",
  ADMIN_PIN: "admin-9876",
  SESSION_SECRET: "test-secret-that-is-at-least-32-characters",
};

export const keys = { pin: baseEnv.CAREGIVER_PIN, secret: baseEnv.SESSION_SECRET };
export const adminKeys = { pin: baseEnv.ADMIN_PIN, secret: baseEnv.SESSION_SECRET };

/** In-memory stand-in for the R2 bucket binding (guides as text, photos as bytes). */
export function fakeBucket(initial: Record<string, string | Uint8Array> = {}) {
  const store = new Map<string, string | Uint8Array>(Object.entries(initial));
  const puts: string[] = [];
  const deleted: string[] = [];
  const bucket: ContentBucket & MediaBucket = {
    async get(key: string) {
      const value = store.get(key);
      if (value === undefined) return null;
      const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
      return {
        text: async () => (typeof value === "string" ? value : new TextDecoder().decode(value)),
        body: new Blob([bytes as Uint8Array<ArrayBuffer>]).stream(),
        size: bytes.length,
      };
    },
    async put(key: string, value: string | Uint8Array) {
      puts.push(key);
      store.set(key, value);
    },
    async list({ prefix }: { prefix: string }) {
      return { objects: [...store.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false };
    },
    async delete(removed: string[]) {
      for (const key of removed) {
        deleted.push(key);
        store.delete(key);
      }
    },
  };
  return { bucket, store, puts, deleted };
}

export function req(path: string, init: RequestInit & { ip?: string | null } = {}): Request {
  const { ip = HOME_IPV4, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (ip) headers.set("CF-Connecting-IP", ip);
  return new Request(`${ORIGIN}${path}`, { ...rest, headers });
}

export function get(path: string, cookie?: string): Request {
  return new Request(`${ORIGIN}${path}`, { headers: cookie ? { Cookie: cookie } : {} });
}

/** A urlencoded form POST, as the site's plain HTML forms send it. */
export function postForm(
  path: string,
  fields: Record<string, string>,
  extra: { origin?: string; cookie?: string; base?: string; contentType?: string; secFetchSite?: string } = {},
): Request {
  const headers: Record<string, string> = {
    "Content-Type": extra.contentType ?? "application/x-www-form-urlencoded",
  };
  if (extra.origin) headers.Origin = extra.origin;
  if (extra.cookie) headers.Cookie = extra.cookie;
  if (extra.secFetchSite) headers["Sec-Fetch-Site"] = extra.secFetchSite;
  return new Request(`${extra.base ?? ORIGIN}${path}`, {
    method: "POST",
    headers,
    body: new URLSearchParams(fields).toString(),
  });
}

export const postCaregiver = (fields: Record<string, string>, extra: Parameters<typeof postForm>[2] = {}) =>
  postForm("/caregiver", fields, extra);
export const postAdmin = (fields: Record<string, string>, extra: Parameters<typeof postForm>[2] = {}) =>
  postForm("/admin", fields, extra);

/** Hand-picked distinctive strings from app/content/caregiver.server.ts. */
export const DISTINCTIVE_CAREGIVER_STRINGS = [
  "Biscuit",
  "EpiPen Jr",
  "red zip pouch on the hook inside the pantry door",
  "731946",
  "porch lantern",
  "Dr. Priya Okafor",
  "Walt & June Pemberton",
  "the yellow door, directly across from the Millpond Park playground",
  "Theo's peanut allergy",
  "Hollow Creek Animal Clinic",
  "555-0150",
  "Emergency Contacts",
  "House Shutoffs",
  "emergency-contacts",
  "house-shutoffs",
];

/** Every string value in the caregiver seed (except the generic guide title and icon names). */
export function allCaregiverStrings(): string[] {
  const out: string[] = [];
  const walk = (v: unknown, key?: string) => {
    if (typeof v === "string") {
      if (key !== "icon" && v !== defaultCaregiverGuide.title && v.trim().length >= 6) out.push(v);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(defaultCaregiverGuide);
  return out;
}

/** Hand-picked distinctive strings from app/content/guest.server.ts. */
export const DISTINCTIVE_GUEST_STRINGS = [
  "porch-swing-42",
  "Juniper-Guest",
  "Welcome to Juniper House",
  "Breville Barista Express",
  "Last 4 digits of your booking phone number",
  "Brickhouse Pizza Co.",
];

/** Every string value in the guest seed (except icon names and short strings). */
export function allGuestStrings(): string[] {
  const out: string[] = [];
  const walk = (v: unknown, key?: string) => {
    if (typeof v === "string") {
      if (key !== "icon" && v.trim().length >= 6) out.push(v);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(defaultGuestGuide);
  return out;
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" };
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);

/** Returns every caregiver string found in `body` (raw, HTML-escaped, or JSON-escaped). */
export function caregiverLeaks(body: string): string[] {
  const candidates = [...new Set([...DISTINCTIVE_CAREGIVER_STRINGS, ...allCaregiverStrings()])];
  return candidates.filter(
    (s) => body.includes(s) || body.includes(escapeHtml(s)) || body.includes(JSON.stringify(s).slice(1, -1)),
  );
}

/** Every guest seed string found in `body` (raw, HTML-escaped, or JSON-escaped). */
export function guestLeaks(body: string): string[] {
  const candidates = [...new Set([...DISTINCTIVE_GUEST_STRINGS, ...allGuestStrings()])];
  return candidates.filter(
    (s) => body.includes(s) || body.includes(escapeHtml(s)) || body.includes(JSON.stringify(s).slice(1, -1)),
  );
}

/** Extracts "<name>=<value>" from a Set-Cookie header. */
export function cookiePair(setCookie: string | null, name = "cg_session"): string {
  return new RegExp(`(?:^|,\\s*)(${name}=[^;]*)`).exec(setCookie ?? "")?.[1] ?? "";
}

export type DataResult = { type: string; data: unknown; init: ResponseInit | null };

export const isData = (v: unknown): v is DataResult =>
  typeof v === "object" && v !== null && (v as DataResult).type === "DataWithResponseInit";

/** Runs a loader/action and also captures thrown `data()` / Response values. */
export async function settle<T>(fn: () => Promise<T>): Promise<T | Response | DataResult> {
  try {
    return await fn();
  } catch (thrown) {
    if (thrown instanceof Response || isData(thrown)) return thrown;
    throw thrown;
  }
}

export const statusOf = (v: unknown): number | undefined =>
  v instanceof Response ? v.status : isData(v) ? (v.init?.status ?? 200) : undefined;
