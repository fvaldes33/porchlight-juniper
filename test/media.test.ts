/**
 * Section photos: the JPEG check, uploads inside the admin save, clean-up of
 * unused photos, and the three photo routes' access rules.
 */
import { describe, expect, test } from "bun:test";
import { RouterContextProvider } from "react-router";
import { defaultCaregiverGuide } from "../app/content/caregiver.server";
import { defaultGuestGuide } from "../app/content/guest.server";
import { cloudflareContext } from "../app/lib/cloudflare.server";
import { OBJECT_KEYS } from "../app/lib/content-store.server";
import {
  MAX_IMAGE_BYTES,
  MEDIA_PREFIX,
  cleanJpeg,
  deleteUnusedImages,
  imageIdsOf,
  imageResponse,
  storePendingImages,
} from "../app/lib/media.server";
import { newImageId } from "../app/lib/ids.server";
import { createSessionToken } from "../app/lib/session.server";
import { loader as adminMediaLoader } from "../app/routes/admin-media";
import { loader as caregiverMediaLoader } from "../app/routes/caregiver-media";
import { loader as guestMediaLoader } from "../app/routes/media";
import { adminKeys, baseEnv, fakeBucket, get, keys } from "./helpers";

// ---------------------------------------------------------------------------
// A tiny hand-built JPEG: SOI, APP0 (JFIF), APP1 (EXIF with "GPS"), COM, SOF0
// (640x480), SOS + scan data, EOI. cleanJpeg never decodes pixels, so this is
// enough to exercise the segment walk.

const segment = (marker: number, payload: number[]) => {
  const length = payload.length + 2;
  return [0xff, marker, length >> 8, length & 0xff, ...payload];
};
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

function jpeg({ width = 640, height = 480, exif = true, frame = true } = {}): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    ...segment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...(exif ? segment(0xe1, [...ascii("Exif"), 0, 0, ...ascii("GPS 37.7749 -122.4194")]) : []),
    ...segment(0xfe, ascii("shot on a phone")),
    ...(frame ? segment(0xc0, [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0]) : []),
    ...segment(0xda, [1, 1, 0, 0, 0x3f, 0]),
    0x12, 0x34, 0x56,
    0xff, 0xd9,
  ]);
}

const includes = (haystack: Uint8Array, needle: string) => new TextDecoder("latin1").decode(haystack).includes(needle);

describe("cleanJpeg", () => {
  test("keeps the image, drops EXIF/GPS and comments, reads the real size", () => {
    const input = jpeg();
    expect(includes(input, "GPS")).toBe(true);
    const clean = cleanJpeg(input);
    expect(clean).not.toBeNull();
    expect(clean!.width).toBe(640);
    expect(clean!.height).toBe(480);
    expect(includes(clean!.bytes, "GPS")).toBe(false);
    expect(includes(clean!.bytes, "shot on a phone")).toBe(false);
    expect(includes(clean!.bytes, "JFIF")).toBe(true);
    expect(Array.from(clean!.bytes.subarray(0, 2))).toEqual([0xff, 0xd8]);
    expect(Array.from(clean!.bytes.subarray(-2))).toEqual([0xff, 0xd9]);
  });

  test("rejects anything that isn't a well-formed JPEG", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const html = new TextEncoder().encode("<svg onload=alert(1)>");
    const truncated = jpeg().slice(0, 30);
    for (const bad of [png, html, truncated, jpeg({ frame: false }), new Uint8Array([0xff, 0xd8])]) {
      expect(cleanJpeg(bad)).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------

const pendingId = "new_abcdefgh12";

function payloadWith(id: string) {
  const guest = structuredClone(defaultGuestGuide) as unknown as { sections: { images?: unknown[] }[] };
  guest.sections[0]!.images = [{ id, alt: "The coffee machine", width: 1, height: 1 }];
  return { guest, caregiver: structuredClone(defaultCaregiverGuide) };
}

const fileFor = (id: string, bytes: Uint8Array = jpeg()) => new File([bytes as Uint8Array<ArrayBuffer>], `${id}.jpg`, { type: "image/jpeg" });

describe("storePendingImages", () => {
  test("stores a cleaned photo under a fresh id and rewrites the payload", async () => {
    const { bucket, store } = fakeBucket();
    const payload = payloadWith(pendingId);
    const issues = await storePendingImages(bucket, payload, [fileFor(pendingId)]);
    expect(issues).toEqual([]);
    const image = payload.guest.sections[0]!.images![0] as { id: string; width: number; height: number };
    expect(image.id).toMatch(/^img_[a-z0-9]{16}$/);
    expect(image.width).toBe(640);
    expect(image.height).toBe(480);
    const stored = store.get(`${MEDIA_PREFIX}${image.id}`);
    expect(stored).toBeInstanceOf(Uint8Array);
    expect(includes(stored as Uint8Array, "GPS")).toBe(false);
  });

  test("a pending photo with no file, a non-JPEG or an oversized file is an issue and nothing is stored", async () => {
    const cases: [string, File[], RegExp][] = [
      ["missing", [], /didn't upload/],
      ["not a jpeg", [fileFor(pendingId, new TextEncoder().encode("<html>"))], /isn't a photo/],
      ["too big", [fileFor(pendingId, new Uint8Array(MAX_IMAGE_BYTES + 1))], /too large/],
      ["wrong name", [fileFor("new_zzzzzzzz99")], /didn't upload/],
    ];
    for (const [, files, message] of cases) {
      const { bucket, puts } = fakeBucket();
      const payload = payloadWith(pendingId);
      const issues = await storePendingImages(bucket, payload, files);
      expect(issues).toHaveLength(1);
      expect(issues[0]!.guide).toBe("guest");
      expect(issues[0]!.path).toEqual(["sections", 0, "images", 0, "id"]);
      expect(issues[0]!.message).toMatch(message);
      expect(puts).toEqual([]);
    }
  });

  test("stored photo ids are left alone", async () => {
    const { bucket, puts } = fakeBucket();
    const id = newImageId();
    const payload = payloadWith(id);
    expect(await storePendingImages(bucket, payload, [])).toEqual([]);
    expect((payload.guest.sections[0]!.images![0] as { id: string }).id).toBe(id);
    expect(puts).toEqual([]);
  });
});

describe("deleteUnusedImages", () => {
  test("deletes only photos no guide references, never the guides", async () => {
    const keep = newImageId();
    const drop = newImageId();
    const { bucket, store, deleted } = fakeBucket({
      [OBJECT_KEYS.guest]: "{}",
      [OBJECT_KEYS.caregiver]: "{}",
      [`${MEDIA_PREFIX}${keep}`]: jpeg(),
      [`${MEDIA_PREFIX}${drop}`]: jpeg(),
    });
    expect(await deleteUnusedImages(bucket, new Set([keep]))).toBe(1);
    expect(deleted).toEqual([`${MEDIA_PREFIX}${drop}`]);
    expect([...store.keys()].toSorted()).toEqual([OBJECT_KEYS.caregiver, OBJECT_KEYS.guest, `${MEDIA_PREFIX}${keep}`].toSorted());
  });
});

describe("imageResponse", () => {
  test("serves an allowed photo as a sandboxed JPEG", async () => {
    const id = newImageId();
    const { bucket } = fakeBucket({ [`${MEDIA_PREFIX}${id}`]: jpeg() });
    const res = await imageResponse(bucket, id, new Set([id]));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
    expect(res.headers.get("Content-Security-Policy")).toBe("default-src 'none'; sandbox");
    expect(Array.from(new Uint8Array(await res.arrayBuffer()))).toEqual(Array.from(jpeg()));
  });

  test("404s for ids that are malformed, not allowed or not stored", async () => {
    const id = newImageId();
    const { bucket } = fakeBucket({ [`${MEDIA_PREFIX}${id}`]: jpeg(), "guides/guest.json": "{}" });
    for (const [candidate, allowed] of [
      [id, new Set<string>()],
      [newImageId(), null],
      ["../guides/guest.json", null],
      ["img_short", null],
      [undefined, null],
    ] as const) {
      expect((await imageResponse(bucket, candidate, allowed)).status).toBe(404);
    }
  });
});

// ---------------------------------------------------------------------------
// The routes

function setup() {
  const guestPhoto = newImageId();
  const caregiverPhoto = newImageId();
  const orphan = newImageId();
  const guest = structuredClone(defaultGuestGuide);
  guest.sections[0]!.images = [{ id: guestPhoto, alt: "Front door", width: 640, height: 480 }];
  const caregiver = structuredClone(defaultCaregiverGuide);
  caregiver.sections[0]!.images = [{ id: caregiverPhoto, alt: "Shut-off valve", width: 640, height: 480 }];
  const { bucket } = fakeBucket({
    [OBJECT_KEYS.guest]: JSON.stringify(guest),
    [OBJECT_KEYS.caregiver]: JSON.stringify(caregiver),
    [`${MEDIA_PREFIX}${guestPhoto}`]: jpeg(),
    [`${MEDIA_PREFIX}${caregiverPhoto}`]: jpeg(),
    [`${MEDIA_PREFIX}${orphan}`]: jpeg(),
  });
  const env = { ...baseEnv, CONTENT_BUCKET: bucket };
  const context = new RouterContextProvider(
    new Map([[cloudflareContext, { env: env as unknown as Env, ctx: {} as ExecutionContext }]]),
  );
  type Loader = (args: { request: Request; params: { id: string }; context: RouterContextProvider }) => Promise<Response>;
  const call = async (loader: unknown, path: string, id: string, cookie?: string) =>
    (await (loader as Loader)({ request: get(path, cookie), params: { id }, context })).status;
  return { guestPhoto, caregiverPhoto, orphan, call };
}

describe("photo routes", () => {
  test("/media serves only photos the guest guide uses", async () => {
    const { guestPhoto, caregiverPhoto, orphan, call } = setup();
    expect(await call(guestMediaLoader, `/media/${guestPhoto}`, guestPhoto)).toBe(200);
    expect(await call(guestMediaLoader, `/media/${caregiverPhoto}`, caregiverPhoto)).toBe(404);
    expect(await call(guestMediaLoader, `/media/${orphan}`, orphan)).toBe(404);
  });

  test("/caregiver/media needs a caregiver session and only serves caregiver photos", async () => {
    const { guestPhoto, caregiverPhoto, call } = setup();
    const cg = `cg_session=${await createSessionToken("caregiver", keys)}`;
    const admin = `admin_session=${await createSessionToken("admin", adminKeys)}`;
    const path = `/caregiver/media/${caregiverPhoto}`;
    expect(await call(caregiverMediaLoader, path, caregiverPhoto)).toBe(404);
    expect(await call(caregiverMediaLoader, path, caregiverPhoto, admin)).toBe(404);
    expect(await call(caregiverMediaLoader, path, caregiverPhoto, cg)).toBe(200);
    expect(await call(caregiverMediaLoader, `/caregiver/media/${guestPhoto}`, guestPhoto, cg)).toBe(404);
  });

  test("/admin/media needs an admin session and serves any stored photo", async () => {
    const { guestPhoto, orphan, call } = setup();
    const cg = `cg_session=${await createSessionToken("caregiver", keys)}`;
    const admin = `admin_session=${await createSessionToken("admin", adminKeys)}`;
    expect(await call(adminMediaLoader, `/admin/media/${orphan}`, orphan)).toBe(404);
    expect(await call(adminMediaLoader, `/admin/media/${orphan}`, orphan, cg)).toBe(404);
    expect(await call(adminMediaLoader, `/admin/media/${orphan}`, orphan, admin)).toBe(200);
    expect(await call(adminMediaLoader, `/admin/media/${guestPhoto}`, guestPhoto, admin)).toBe(200);
  });

  test("imageIdsOf collects ids across guides", () => {
    const guest = structuredClone(defaultGuestGuide);
    guest.sections[1]!.images = [{ id: "img_aaaaaaaaaaaaaaaa", alt: "a", width: 1, height: 1 }];
    expect([...imageIdsOf(guest, defaultCaregiverGuide)]).toEqual(["img_aaaaaaaaaaaaaaaa"]);
  });
});
