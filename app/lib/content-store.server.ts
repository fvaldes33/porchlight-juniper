/**
 * Content store: the guest and caregiver guides live as JSON objects in a
 * private Cloudflare R2 bucket (binding CONTENT_BUCKET), edited at /admin.
 *
 *   guest.json      -> GuestGuideSchema
 *   caregiver.json  -> CaregiverGuideSchema
 *
 * - Every read and every write is validated with zod.
 * - Missing object (nothing saved yet) -> the default placeholder seed from
 *   app/content/*.server.ts.
 * - Stored object that is not valid JSON or fails validation -> defaults too,
 *   plus a logged error, so a bad object can never take the site down.
 * - No bucket binding at all -> defaults (reads) / an error (writes).
 *
 * Local dev (`react-router dev`, `vite preview`, `wrangler dev`) gets a local
 * Miniflare R2 bucket automatically from wrangler.jsonc.
 */
import type { z } from "zod";
import { defaultCaregiverGuide } from "~/content/caregiver.server";
import { defaultGuestGuide } from "~/content/guest.server";
import {
  GUIDE_SCHEMAS,
  type GuideFor,
  type GuideKind,
  type Section,
  type SectionLink,
  type SectionSummary,
} from "~/content/schema";

/** The subset of R2Bucket this module uses (so tests can pass a fake). */
export interface ContentBucket {
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  put(key: string, value: string, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
}

export const OBJECT_KEYS: Record<GuideKind, string> = {
  guest: "guest.json",
  caregiver: "caregiver.json",
};

/** Hard cap on stored JSON size (well above anything the schema limits allow). */
export const MAX_STORED_BYTES = 1_000_000;

export function defaultGuide<K extends GuideKind>(kind: K): GuideFor<K> {
  const seed = kind === "guest" ? defaultGuestGuide : defaultCaregiverGuide;
  // Fresh copy so callers can never mutate the module-level defaults.
  return structuredClone(seed) as GuideFor<K>;
}

export type ValidationResult<K extends GuideKind> =
  | { ok: true; guide: GuideFor<K> }
  | { ok: false; issues: z.core.$ZodIssue[] };

export function validateGuide<K extends GuideKind>(kind: K, value: unknown): ValidationResult<K> {
  const result = GUIDE_SCHEMAS[kind].safeParse(value);
  return result.success
    ? { ok: true, guide: result.data as GuideFor<K> }
    : { ok: false, issues: result.error.issues };
}

export async function readGuide<K extends GuideKind>(bucket: ContentBucket | undefined, kind: K): Promise<GuideFor<K>> {
  if (!bucket) return defaultGuide(kind);
  const key = OBJECT_KEYS[kind];

  let raw: string;
  try {
    const object = await bucket.get(key);
    if (!object) return defaultGuide(kind);
    raw = await object.text();
  } catch (err) {
    console.error(`content-store: failed to read ${key}; using defaults`, err instanceof Error ? err.message : String(err));
    return defaultGuide(kind);
  }

  let parsed: unknown;
  try {
    if (raw.length > MAX_STORED_BYTES) throw new Error("object too large");
    parsed = JSON.parse(raw);
  } catch (err) {
    console.error(`content-store: ${key} is not valid JSON; using defaults`, err instanceof Error ? err.message : String(err));
    return defaultGuide(kind);
  }

  const result = validateGuide(kind, parsed);
  if (!result.ok) {
    console.error(
      `content-store: ${key} failed validation; using defaults`,
      result.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`),
    );
    return defaultGuide(kind);
  }
  return result.guide;
}

/** Validates, then writes. Nothing is written when validation fails. */
export async function writeGuide<K extends GuideKind>(
  bucket: ContentBucket | undefined,
  kind: K,
  value: unknown,
): Promise<ValidationResult<K>> {
  const result = validateGuide(kind, value);
  if (!result.ok) return result;
  if (!bucket) throw new Error("CONTENT_BUCKET binding is not configured");
  await bucket.put(OBJECT_KEYS[kind], JSON.stringify(result.guide), {
    httpMetadata: { contentType: "application/json" },
  });
  return result;
}

/**
 * Per-request memo so the layout loader and the page loader (which run in
 * parallel) share one R2 read. Keyed by the request's router context object.
 */
const requestCache = new WeakMap<object, Map<GuideKind, Promise<unknown>>>();

export function readGuideCached<K extends GuideKind>(
  requestKey: object,
  bucket: ContentBucket | undefined,
  kind: K,
): Promise<GuideFor<K>> {
  let perRequest = requestCache.get(requestKey);
  if (!perRequest) {
    perRequest = new Map();
    requestCache.set(requestKey, perRequest);
  }
  let pending = perRequest.get(kind) as Promise<GuideFor<K>> | undefined;
  if (!pending) {
    pending = readGuide(bucket, kind);
    perRequest.set(kind, pending);
  }
  return pending;
}

/** Just what the sidebar needs: no bodies, no facts. */
export const toLink = ({ id, title, icon }: Section): SectionLink => ({ id, title, icon });
export const toSummary = ({ id, title, icon, summary }: Section): SectionSummary => ({ id, title, icon, summary });

/** One section plus its neighbours (for prev/next links), or null. */
export function findSection(sections: Section[], id: string | undefined) {
  const index = sections.findIndex((s) => s.id === id);
  if (index === -1) return null;
  const prev = sections[index - 1];
  const next = sections[index + 1];
  return {
    section: sections[index]!,
    prev: prev ? toLink(prev) : null,
    next: next ? toLink(next) : null,
  };
}
