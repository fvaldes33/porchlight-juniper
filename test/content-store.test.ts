import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from "bun:test";
import { defaultCaregiverGuide } from "../app/content/caregiver.server";
import { defaultGuestGuide } from "../app/content/guest.server";
import { GuestGuideSchema, LIMITS } from "../app/content/schema";
import {
  OBJECT_KEYS,
  readGuide,
  readGuideCached,
  validateGuide,
  writeGuide,
} from "../app/lib/content-store.server";
import { fakeBucket } from "./helpers";

let consoleError: Mock<typeof console.error>;
beforeEach(() => {
  consoleError = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => consoleError.mockRestore());

const guest = () => structuredClone(defaultGuestGuide);

describe("seed defaults", () => {
  test("both default guides pass their zod schemas", () => {
    expect(validateGuide("guest", defaultGuestGuide).ok).toBe(true);
    expect(validateGuide("caregiver", defaultCaregiverGuide).ok).toBe(true);
  });

  test("starter sections", () => {
    expect(defaultGuestGuide.sections.map((s) => s.title)).toEqual(
      expect.arrayContaining(["House Basics", "Arrival & Keys", "Kitchen & Coffee", "Thermostat & Comfort", "TV & Tech", "Hot Tub", "Before You Go"]),
    );
    expect(defaultCaregiverGuide.sections.map((s) => s.title)).toEqual(
      expect.arrayContaining(["Emergency Contacts", "Kids", "Pets", "Bedtime", "Medical", "House Shutoffs", "Neighbors"]),
    );
    const phones = defaultCaregiverGuide.sections.flatMap((s) => s.quickFacts ?? []).filter((f) => f.tel);
    expect(phones.length).toBeGreaterThan(5);
    expect(phones.every((f) => /^(555-01\d\d|1-800-222-1222)$/.test(f.value))).toBe(true);
  });
});

describe("R2 content store", () => {
  test("missing objects fall back to the defaults (as fresh copies)", async () => {
    const { bucket } = fakeBucket();
    const g = await readGuide(bucket, "guest");
    expect(g).toEqual(defaultGuestGuide);
    g.title = "mutated";
    expect((await readGuide(bucket, "guest")).title).toBe(defaultGuestGuide.title);
    expect(await readGuide(bucket, "caregiver")).toEqual(defaultCaregiverGuide);
    expect(await readGuide(undefined, "guest")).toEqual(defaultGuestGuide);
    expect(consoleError).not.toHaveBeenCalled();
  });

  test("read after write", async () => {
    const { bucket, store } = fakeBucket();
    const edited = guest();
    edited.subtitle = "Edited!";
    edited.sections.reverse();
    const result = await writeGuide(bucket, "guest", edited);
    expect(result.ok).toBe(true);
    expect(store.has(OBJECT_KEYS.guest)).toBe(true);
    expect(await readGuide(bucket, "guest")).toEqual(edited);
    // The other guide is untouched.
    expect(await readGuide(bucket, "caregiver")).toEqual(defaultCaregiverGuide);
  });

  test("writes are validated: invalid content is rejected and nothing is written", async () => {
    const { bucket, puts } = fakeBucket();
    const result = await writeGuide(bucket, "guest", { ...guest(), title: "" });
    expect(result.ok).toBe(false);
    expect(puts).toEqual([]);
  });

  test("writing without a bucket binding throws (valid content)", async () => {
    expect(writeGuide(undefined, "guest", guest())).rejects.toThrow("CONTENT_BUCKET");
  });

  test("stored invalid JSON falls back to defaults and logs an error", async () => {
    const { bucket } = fakeBucket({ [OBJECT_KEYS.guest]: "{not json", [OBJECT_KEYS.caregiver]: "" });
    expect(await readGuide(bucket, "guest")).toEqual(defaultGuestGuide);
    expect(await readGuide(bucket, "caregiver")).toEqual(defaultCaregiverGuide);
    expect(consoleError).toHaveBeenCalledTimes(2);
  });

  test("stored JSON that fails the schema falls back to defaults and logs an error", async () => {
    const bad = { ...guest(), sections: [{ id: "Bad Id!", title: "x", body: "" }] };
    const { bucket } = fakeBucket({ [OBJECT_KEYS.guest]: JSON.stringify(bad) });
    expect(await readGuide(bucket, "guest")).toEqual(defaultGuestGuide);
    expect(consoleError).toHaveBeenCalledTimes(1);
  });

  test("a throwing bucket falls back to defaults", async () => {
    const bucket = { get: async () => { throw new Error("R2 down"); }, put: async () => undefined };
    expect(await readGuide(bucket, "guest")).toEqual(defaultGuestGuide);
    expect(consoleError).toHaveBeenCalledTimes(1);
  });

  test("readGuideCached shares one read per request key", async () => {
    let reads = 0;
    const { bucket } = fakeBucket();
    const counting = { ...bucket, get: async (k: string) => (reads++, bucket.get(k)) };
    const requestA = {};
    await Promise.all([readGuideCached(requestA, counting, "guest"), readGuideCached(requestA, counting, "guest")]);
    expect(reads).toBe(1);
    await readGuideCached({}, counting, "guest");
    expect(reads).toBe(2);
  });
});

const issuesFor = (value: unknown) => {
  const r = GuestGuideSchema.safeParse(value);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};
const withSection = (patch: Record<string, unknown>, index = 0) => {
  const g = guest() as unknown as { sections: Record<string, unknown>[] };
  g.sections[index] = { ...g.sections[index], ...patch };
  return g;
};

describe("zod validation rejects invalid content", () => {

  test("bad icon", () => {
    expect(issuesFor(withSection({ icon: "rocket" }))).toEqual([expect.stringMatching(/^sections\.0\.icon/)]);
  });

  test("duplicate ids", () => {
    const g = withSection({ id: defaultGuestGuide.sections[0]!.id }, 1);
    expect(issuesFor(g)).toEqual([expect.stringMatching(/^sections\.1\.id: Duplicate section ID/)]);
  });

  test("invalid / reserved ids", () => {
    for (const id of ["Has Spaces", "UPPER", "trailing-", "-leading", "double--dash", "slash/es", "", "x".repeat(49), "overview", "../etc"]) {
      expect(issuesFor(withSection({ id })).length).toBeGreaterThan(0);
    }
    for (const id of ["ok", "house-basics-2", "a1-b2"]) expect(issuesFor(withSection({ id }))).toEqual([]);
  });

  test("wrong types", () => {
    expect(issuesFor({ ...guest(), title: 42 }).length).toBeGreaterThan(0);
    expect(issuesFor({ ...guest(), sections: "nope" }).length).toBeGreaterThan(0);
    expect(issuesFor(withSection({ body: null })).length).toBeGreaterThan(0);
    expect(issuesFor(withSection({ quickFacts: [{ label: "x", value: 5 }] })).length).toBeGreaterThan(0);
    expect(issuesFor(withSection({ quickFacts: [{ label: "x", value: "y", tel: "yes" }] })).length).toBeGreaterThan(0);
    expect(issuesFor({ ...guest(), wifi: undefined }).length).toBeGreaterThan(0);
    expect(validateGuide("caregiver", { ...defaultCaregiverGuide, emergencyAddress: ["x"] }).ok).toBe(false);
  });

  test("size limits", () => {
    expect(issuesFor(withSection({ body: "x".repeat(LIMITS.body + 1) })).length).toBeGreaterThan(0);
    expect(issuesFor(withSection({ title: "x".repeat(LIMITS.title + 1) })).length).toBeGreaterThan(0);
    const many = guest();
    many.sections = Array.from({ length: LIMITS.sections + 1 }, (_, i) => ({ id: `s${i}`, title: `S${i}`, body: "" }));
    expect(issuesFor(many).length).toBeGreaterThan(0);
    const facts = Array.from({ length: LIMITS.factsPerSection + 1 }, () => ({ label: "a", value: "b" }));
    expect(issuesFor(withSection({ quickFacts: facts })).length).toBeGreaterThan(0);
  });
});
