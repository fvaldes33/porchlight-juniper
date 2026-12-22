/**
 * Section photos, stored next to the guides in the private R2 bucket
 * (CONTENT_BUCKET) as `media/<id>` objects.
 *
 * - Uploads arrive with the /admin save (one multipart HTML form post). The
 *   browser has already resized and re-encoded each photo to JPEG (which drops
 *   EXIF/GPS); the server still checks every file is a real JPEG, strips any
 *   metadata segments again (defense in depth), reads the true dimensions, and
 *   stores it under a fresh random id.
 * - Photos are served by three resource routes, each with its guide's access
 *   rule: /media/:id (guest guide, behind the IP gate), /caregiver/media/:id
 *   (caregiver session) and /admin/media/:id (admin session). A guest or
 *   caregiver photo is only served if that guide currently references it, so
 *   knowing a caregiver photo id never gets it through /media.
 * - After every successful save, objects no guide references any more are
 *   deleted.
 */
import {
  IMAGE_ID_PATTERN,
  LIMITS,
  PENDING_IMAGE_ID_PATTERN,
  type CaregiverGuide,
  type GuestGuide,
} from "~/content/schema";
import { newImageId } from "./ids.server";

export interface MediaObject {
  body: ReadableStream;
  size: number;
  httpMetadata?: { contentType?: string };
}

/** The subset of R2Bucket that photos need (tests pass a fake). */
export interface MediaBucket {
  get(key: string): Promise<MediaObject | null>;
  put(key: string, value: Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  list(options: { prefix: string; cursor?: string }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
  delete(keys: string[]): Promise<unknown>;
}

export const MEDIA_PREFIX = "media/";
/** Per photo, after the browser's re-encode (a 2000px JPEG is well under this). */
export const MAX_IMAGE_BYTES = 4_000_000;
/** New photos in one save. */
export const MAX_UPLOADS_PER_SAVE = 16;

const mediaKey = (id: string) => `${MEDIA_PREFIX}${id}`;

// ---------------------------------------------------------------------------
// JPEG checks

/** APPn/COM segments that carry metadata (EXIF, XMP, IPTC, comments...). */
function isMetadataMarker(marker: number): boolean {
  if (marker === 0xfe) return true; // COM
  if (marker < 0xe0 || marker > 0xef) return false;
  // Keep APP0 (JFIF), APP2 (ICC colour profile) and APP14 (Adobe colour transform).
  return marker !== 0xe0 && marker !== 0xe2 && marker !== 0xee;
}

const isStartOfFrame = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

export interface CleanJpeg {
  bytes: Uint8Array;
  width: number;
  height: number;
}

/**
 * Walks the JPEG's segments up to the image data: rejects anything that isn't
 * a well-formed JPEG with a frame header, drops metadata segments, and reads
 * the real width and height. Returns null for non-JPEG or malformed input.
 */
export function cleanJpeg(input: Uint8Array): CleanJpeg | null {
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) return null;
  const kept: Uint8Array[] = [input.subarray(0, 2)];
  let width = 0;
  let height = 0;
  let i = 2;
  while (i + 4 <= input.length) {
    if (input[i] !== 0xff) return null;
    const marker = input[i + 1]!;
    if (marker === 0xff) {
      i += 1; // fill byte
      continue;
    }
    if (marker === 0xda) {
      // Start of scan: the rest is image data (plus EOI). Keep as-is.
      if (width === 0 || height === 0) return null;
      kept.push(input.subarray(i));
      const out = new Uint8Array(kept.reduce((n, part) => n + part.length, 0));
      let offset = 0;
      for (const part of kept) {
        out.set(part, offset);
        offset += part.length;
      }
      return { bytes: out, width, height };
    }
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) return null;
    const length = (input[i + 2]! << 8) | input[i + 3]!;
    if (length < 2 || i + 2 + length > input.length) return null;
    if (isStartOfFrame(marker)) {
      if (length < 7) return null;
      height = (input[i + 5]! << 8) | input[i + 6]!;
      width = (input[i + 7]! << 8) | input[i + 8]!;
    }
    if (!isMetadataMarker(marker)) kept.push(input.subarray(i, i + 2 + length));
    i += 2 + length;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Which photos a guide uses

type AnyGuide = Pick<GuestGuide | CaregiverGuide, "sections">;

export function imageIdsOf(...guides: AnyGuide[]): Set<string> {
  const ids = new Set<string>();
  for (const guide of guides) for (const s of guide.sections) for (const img of s.images ?? []) ids.add(img.id);
  return ids;
}

// ---------------------------------------------------------------------------
// Uploads (inside the /admin save)

export interface UploadIssue {
  guide: "guest" | "caregiver";
  path: (string | number)[];
  message: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Stores the uploaded files that the payload's `new_` photo ids point at, and
 * rewrites those ids (and the true dimensions) in place. Files are matched by
 * name: the editor uploads each one as `<new id>.jpg`. Returns an issue for
 * every pending photo that has no valid file, so nothing half-saved goes live.
 */
export async function storePendingImages(
  bucket: MediaBucket | undefined,
  payload: { guest?: unknown; caregiver?: unknown },
  files: File[],
): Promise<UploadIssue[]> {
  const byId = new Map<string, File>();
  for (const file of files.slice(0, MAX_UPLOADS_PER_SAVE)) {
    const id = file.name.replace(/\.jpe?g$/i, "");
    if (PENDING_IMAGE_ID_PATTERN.test(id)) byId.set(id, file);
  }

  // Collect every pending photo first (each file serves one photo), then
  // check and store them in parallel.
  type Pending = { guide: UploadIssue["guide"]; path: UploadIssue["path"]; image: Record<string, unknown>; file?: File };
  const pending: Pending[] = [];
  for (const guide of ["guest", "caregiver"] as const) {
    const sections = isObject(payload[guide]) ? (payload[guide] as Record<string, unknown>).sections : undefined;
    if (!Array.isArray(sections)) continue;
    for (const [si, section] of sections.entries()) {
      const images = isObject(section) && Array.isArray(section.images) ? section.images : [];
      for (const [ii, image] of images.entries()) {
        if (!isObject(image) || typeof image.id !== "string" || IMAGE_ID_PATTERN.test(image.id)) continue;
        const file = byId.get(image.id);
        byId.delete(image.id);
        pending.push({ guide, path: ["sections", si, "images", ii, "id"], image, file });
      }
    }
  }

  const store = async ({ guide, path, image, file }: Pending): Promise<UploadIssue | null> => {
    if (!file) return { guide, path, message: "This photo didn't upload. Remove it and add it again." };
    if (file.size > MAX_IMAGE_BYTES) return { guide, path, message: "This photo is too large. Try a smaller one." };
    const uploaded = await file.arrayBuffer();
    const clean = cleanJpeg(new Uint8Array(uploaded));
    if (!clean || clean.width > LIMITS.imageDimension || clean.height > LIMITS.imageDimension) {
      return { guide, path, message: "This file isn't a photo we can use. Try a JPEG, PNG or WebP." };
    }
    if (!bucket) throw new Error("CONTENT_BUCKET binding is not configured");
    const id = newImageId();
    await bucket.put(mediaKey(id), clean.bytes, { httpMetadata: { contentType: "image/jpeg" } });
    image.id = id;
    image.width = clean.width;
    image.height = clean.height;
    return null;
  };
  const results = await Promise.all(pending.map(store));
  return results.filter((issue): issue is UploadIssue => issue !== null);
}

/** Every stored photo key, following R2's list cursor page by page. */
async function listMediaKeys(bucket: MediaBucket, cursor?: string): Promise<string[]> {
  const page = await bucket.list({ prefix: MEDIA_PREFIX, cursor });
  const keys = page.objects.map((o) => o.key);
  if (!page.truncated || !page.cursor) return keys;
  const laterKeys = await listMediaKeys(bucket, page.cursor);
  return [...keys, ...laterKeys];
}

/** Deletes every stored photo that no guide references any more. */
export async function deleteUnusedImages(bucket: MediaBucket | undefined, used: Set<string>): Promise<number> {
  if (!bucket) return 0;
  const storedKeys = await listMediaKeys(bucket);
  const unused = storedKeys.filter((key) => !used.has(key.slice(MEDIA_PREFIX.length)));
  const batches: string[][] = [];
  for (let i = 0; i < unused.length; i += 1000) batches.push(unused.slice(i, i + 1000));
  await Promise.all(batches.map((keys) => bucket.delete(keys)));
  return unused.length;
}

// ---------------------------------------------------------------------------
// Serving

const notFound = () => new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });

/**
 * Streams one stored photo, or 404s. `allowed` is the set of ids the caller's
 * guide references (null = any stored photo, for the admin preview only).
 */
export async function imageResponse(
  bucket: MediaBucket | undefined,
  id: string | undefined,
  allowed: Set<string> | null,
): Promise<Response> {
  if (!bucket || !id || !IMAGE_ID_PATTERN.test(id)) return notFound();
  if (allowed && !allowed.has(id)) return notFound();
  const object = await bucket.get(mediaKey(id));
  if (!object) return notFound();
  return new Response(object.body, {
    headers: {
      "Content-Type": "image/jpeg",
      "Content-Length": String(object.size),
      "Content-Disposition": "inline",
      // A photo is never a document: no scripts, no plugins, even if opened directly.
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
