import { describe, expect, test } from "bun:test";
import { defaultCaregiverGuide } from "../app/content/caregiver.server";
import { defaultGuestGuide } from "../app/content/guest.server";
import {
  ADMIN_NOT_CONFIGURED_MESSAGE,
  SESSION_EXPIRED_MESSAGE,
  adminAction,
  adminLoader,
  type AdminEnv,
} from "../app/lib/admin.server";
import { caregiverAction, caregiverLayoutLoader, caregiverOverviewLoader } from "../app/lib/caregiver.server";
import { OBJECT_KEYS } from "../app/lib/content-store.server";
import { INCORRECT_CODE } from "../app/lib/pin-gate.server";
import { SESSION_MAX_AGE_SECONDS, createSessionToken } from "../app/lib/session.server";
import {
  ORIGIN,
  adminKeys,
  baseEnv,
  caregiverLeaks,
  cookiePair,
  fakeBucket,
  get,
  isData,
  keys,
  postAdmin,
  postCaregiver,
  settle,
  statusOf,
} from "./helpers";

function setup() {
  const fake = fakeBucket();
  const env: AdminEnv & typeof baseEnv = { ...baseEnv, CONTENT_BUCKET: fake.bucket };
  return { ...fake, env };
}

async function adminCookie(env: AdminEnv): Promise<string> {
  const res = await settle(() => adminAction(postAdmin({ intent: "unlock", pin: adminKeys.pin }), env));
  if (!(res instanceof Response)) throw new Error("expected redirect");
  return cookiePair(res.headers.get("Set-Cookie"), "admin_session");
}

async function caregiverCookie(env: AdminEnv & typeof baseEnv): Promise<string> {
  const res = await settle(() => caregiverAction(postCaregiver({ intent: "unlock", pin: keys.pin }), env));
  if (!(res instanceof Response)) throw new Error("expected redirect");
  return cookiePair(res.headers.get("Set-Cookie"), "cg_session");
}

const savePayload = (guest: unknown = defaultGuestGuide, caregiver: unknown = defaultCaregiverGuide) =>
  JSON.stringify({ guest, caregiver });

describe("admin loader", () => {
  test("locked -> { unlocked: false } with no guest or caregiver data (not even the Wi-Fi password)", async () => {
    const { env } = setup();
    const result = await adminLoader(get("/admin"), env);
    expect(result).toEqual({ unlocked: false });
    const json = JSON.stringify(result);
    expect(caregiverLeaks(json)).toEqual([]);
    for (const s of [defaultGuestGuide.wifi.password, defaultGuestGuide.wifi.network, defaultGuestGuide.title, "Kitchen & Coffee"]) {
      expect(json).not.toContain(s);
    }
  });

  test("unlocked -> both guides", async () => {
    const { env } = setup();
    const result = await adminLoader(get("/admin", await adminCookie(env)), env);
    expect(result).toMatchObject({
      unlocked: true,
      guest: defaultGuestGuide,
      caregiver: defaultCaregiverGuide,
      access: { mode: "network", caregiverEnabled: true, staysReady: false, origin: ORIGIN },
      settings: { setupComplete: true, databaseReady: false, mode: "network", caregiver: { enabled: true, hasPin: true } },
      stays: [],
    });
  });

  test("missing/blank ADMIN_PIN or SESSION_SECRET -> 503 (loader and action), fail closed", async () => {
    const { env } = setup();
    const cookie = await adminCookie(env);
    for (const bad of [{ ADMIN_PIN: undefined }, { ADMIN_PIN: " " }, { SESSION_SECRET: undefined }, { SESSION_SECRET: "" }]) {
      const e = { ...env, ...bad };
      const loaded = await settle(() => adminLoader(get("/admin", cookie), e));
      expect(statusOf(loaded)).toBe(503);
      expect(isData(loaded) && loaded.data).toBe(ADMIN_NOT_CONFIGURED_MESSAGE);
      for (const fields of [{ intent: "unlock", pin: adminKeys.pin }, { intent: "lock" }, { intent: "save", payload: savePayload() }] as Record<string, string>[]) {
        expect(statusOf(await settle(() => adminAction(postAdmin(fields, { cookie }), e)))).toBe(503);
      }
    }
  });
});

describe("admin action: unlock / lock", () => {
  test("right PIN -> 303 /admin with admin_session cookie (HttpOnly, SameSite=Lax, Path=/admin, Max-Age, Secure)", async () => {
    const { env } = setup();
    const res = await settle(() => adminAction(postAdmin({ intent: "unlock", pin: adminKeys.pin }), env));
    if (!(res instanceof Response)) throw new Error("expected redirect");
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/admin");
    const setCookie = res.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toMatch(/^admin_session=admin\.\d+\.[A-Za-z0-9_-]{43}; /);
    for (const attr of ["HttpOnly", "SameSite=Lax", "Path=/admin", `Max-Age=${SESSION_MAX_AGE_SECONDS}`, "; Secure"]) {
      expect(setCookie).toContain(attr);
    }
  });

  test("wrong PIN (including the caregiver PIN) -> 401 'Incorrect code', no cookie", async () => {
    const { env } = setup();
    for (const pin of ["0000", "", keys.pin, adminKeys.pin + "x"]) {
      const res = await settle(() => adminAction(postAdmin({ intent: "unlock", pin }), env));
      expect(statusOf(res)).toBe(401);
      expect(isData(res) && res.data).toEqual({ error: INCORRECT_CODE });
      expect(new Headers(isData(res) ? res.init?.headers : undefined).get("Set-Cookie")).toBeNull();
    }
  });

  test("lock clears the admin cookie and 303s to /admin", async () => {
    const { env } = setup();
    const cookie = await adminCookie(env);
    const res = await settle(() => adminAction(postAdmin({ intent: "lock" }, { cookie }), env));
    if (!(res instanceof Response)) throw new Error("expected redirect");
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/admin");
    const setCookie = res.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toMatch(/^admin_session=;/);
    expect(setCookie).toContain("Max-Age=0");
    expect(setCookie).toContain("Path=/admin");
  });

  test("cross-site POSTs -> 403", async () => {
    const { env } = setup();
    const cookie = await adminCookie(env);
    for (const extra of [{ origin: "https://evil.example" }, { origin: "null" }, { secFetchSite: "cross-site" }]) {
      for (const fields of [{ intent: "unlock", pin: adminKeys.pin }, { intent: "save", payload: savePayload() }] as Record<string, string>[]) {
        expect(statusOf(await settle(() => adminAction(postAdmin(fields, { ...extra, cookie }), env)))).toBe(403);
      }
    }
    expect(statusOf(await settle(() => adminAction(postAdmin({ intent: "unlock", pin: adminKeys.pin }, { origin: ORIGIN }), env)))).toBe(303);
  });
});

describe("admin action: save", () => {
  test("valid save writes both guides to R2 and 303s to /admin?saved=1", async () => {
    const { env, store } = setup();
    const cookie = await adminCookie(env);
    const guest = structuredClone(defaultGuestGuide);
    guest.subtitle = "Freshly edited subtitle";
    guest.sections.push({ id: "pool", title: "Pool & Patio", icon: "sparkles", body: "Towels are in the **shed**." });
    const res = await settle(() => adminAction(postAdmin({ intent: "save", tab: "guest", payload: savePayload(guest) }, { cookie }), env));
    if (!(res instanceof Response)) throw new Error("expected redirect");
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/admin?saved=1&tab=guest");
    expect(JSON.parse(String(store.get(OBJECT_KEYS.guest))).subtitle).toBe("Freshly edited subtitle");
    expect(JSON.parse(String(store.get(OBJECT_KEYS.guest))).sections.at(-1).id).toBe("pool");
    expect(JSON.parse(String(store.get(OBJECT_KEYS.caregiver)))).toEqual(defaultCaregiverGuide);

    const loaded = await adminLoader(get("/admin", cookie), env);
    expect(loaded.unlocked && loaded.guest.subtitle).toBe("Freshly edited subtitle");
  });

  test("invalid content -> 400 with issues + the rejected draft; nothing is written", async () => {
    const { env, puts } = setup();
    const cookie = await adminCookie(env);
    const guest = structuredClone(defaultGuestGuide) as unknown as { sections: { id: string; icon: string }[] };
    guest.sections[1]!.id = guest.sections[0]!.id; // duplicate
    guest.sections[2]!.icon = "rocket"; // not a curated icon
    const res = await settle(() => adminAction(postAdmin({ intent: "save", tab: "caregiver", payload: savePayload(guest) }, { cookie }), env));
    expect(statusOf(res)).toBe(400);
    if (!isData(res)) throw new Error("expected data()");
    const body = res.data as { issues: { guide: string; path: (string | number)[] }[]; draft: { guest: unknown }; tab: string };
    expect(body.issues.map((i) => i.path.join("."))).toEqual(expect.arrayContaining(["sections.1.id", "sections.2.icon"]));
    expect(body.issues.every((i) => i.guide === "guest")).toBe(true);
    expect(body.tab).toBe("guest");
    expect(body.draft.guest).toEqual(guest);
    expect(puts).toEqual([]);
  });

  test("unreadable payload -> 400, nothing written", async () => {
    const { env, puts } = setup();
    const cookie = await adminCookie(env);
    for (const payload of ["", "not json", "null", "42"]) {
      expect(statusOf(await settle(() => adminAction(postAdmin({ intent: "save", payload }, { cookie }), env)))).toBe(400);
    }
    expect(puts).toEqual([]);
  });

  test("save without a valid admin session -> 401, nothing written", async () => {
    const { env, puts } = setup();
    const expired = `admin_session=${await createSessionToken("admin", adminKeys, Date.now() - (SESSION_MAX_AGE_SECONDS * 1000 + 1000))}`;
    for (const cookie of [undefined, "admin_session=garbage", expired]) {
      const res = await settle(() => adminAction(postAdmin({ intent: "save", payload: savePayload() }, { cookie }), env));
      expect(statusOf(res)).toBe(401);
      expect(isData(res) && res.data).toEqual({ error: SESSION_EXPIRED_MESSAGE });
    }
    expect(puts).toEqual([]);
  });
});

describe("role isolation", () => {
  test("a caregiver session (even renamed to admin_session) cannot load or save /admin", async () => {
    const { env, puts } = setup();
    const cg = await caregiverCookie(env);
    const token = cg.slice("cg_session=".length);
    for (const cookie of [cg, `admin_session=${token}`, `admin_session=${token.replace(/^caregiver\./, "admin.")}`]) {
      expect(await adminLoader(get("/admin", cookie), env)).toEqual({ unlocked: false });
      expect(statusOf(await settle(() => adminAction(postAdmin({ intent: "save", payload: savePayload() }, { cookie }), env)))).toBe(401);
    }
    expect(puts).toEqual([]);
  });

  test("an admin session (even renamed to cg_session) cannot unlock /caregiver", async () => {
    const { env } = setup();
    const admin = await adminCookie(env);
    const token = admin.slice("admin_session=".length);
    for (const cookie of [admin, `cg_session=${token}`, `cg_session=${token.replace(/^admin\./, "caregiver.")}`]) {
      expect(await caregiverLayoutLoader(get("/caregiver", cookie), env)).toEqual({ unlocked: false });
      expect(await caregiverOverviewLoader(get("/caregiver", cookie), env)).toEqual({ unlocked: false });
    }
  });

  test("even with identical PINs, the scopes stay separate", async () => {
    const { env } = setup();
    const same = { ...env, ADMIN_PIN: "1111", CAREGIVER_PIN: "1111" };
    const cg = await createSessionToken("caregiver", { pin: "1111", secret: env.SESSION_SECRET });
    const admin = await createSessionToken("admin", { pin: "1111", secret: env.SESSION_SECRET });
    expect(await adminLoader(get("/admin", `admin_session=${cg}`), same)).toEqual({ unlocked: false });
    expect(await caregiverLayoutLoader(get("/caregiver", `cg_session=${admin}`), same)).toEqual({ unlocked: false });
    expect((await adminLoader(get("/admin", `admin_session=${admin}`), same)).unlocked).toBe(true);
  });
});
