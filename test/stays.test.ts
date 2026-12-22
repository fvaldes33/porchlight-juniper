/**
 * Access modes and stays: the private guest links of invite mode, the
 * guard's handling of each mode, and the /admin stay actions, against a real
 * local D1 (test/d1.ts).
 */
import { describe, expect, test } from "bun:test";
import { accessMode } from "../app/lib/access.server";
import { adminAction, adminLoader, type AdminEnv } from "../app/lib/admin.server";
import {
  STAY_COOKIE,
  createStay,
  getStay,
  joinStay,
  parseStayCookie,
  parseStayLinkToken,
  revokeStay,
  stayCookieValue,
  stayLinkToken,
  stayStatus,
  type Stay,
} from "../app/lib/stays.server";
import { FORBIDDEN_TITLE, INVITE_TITLE, STAY_LINK_INVALID_TITLE, STAY_LINK_UPCOMING_TITLE, guardedFetch, type GuardEnv } from "../workers/guard";
import { brokenDb, freshDb } from "./d1";
import { ORIGIN, adminKeys, baseEnv, cookiePair, fakeBucket, get, postAdmin, req, settle, statusOf } from "./helpers";

const SECRET = baseEnv.SESSION_SECRET;
const OFF_NETWORK = "198.51.100.7";

/** A UTC day relative to today, as YYYY-MM-DD. */
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const stay = (startsOn: string, endsOn: string, revokedAt: number | null = null): Stay => ({
  id: "abcdefghijkl",
  label: "Test",
  startsOn,
  endsOn,
  createdAt: 0,
  revokedAt,
});

describe("accessMode", () => {
  test("network unless exactly invite or public (typos never open the guide)", () => {
    expect(accessMode({})).toBe("network");
    expect(accessMode({ ACCESS_MODE: "invite" })).toBe("invite");
    expect(accessMode({ ACCESS_MODE: " Public " })).toBe("public");
    for (const v of ["", "open", "publik", "none", "invites"]) expect(accessMode({ ACCESS_MODE: v })).toBe("network");
  });
});

const at = (iso: string) => Date.parse(iso);

describe("stay windows", () => {
  test("open from the day before check-in to the day after checkout", () => {
    const s = stay("2026-07-10", "2026-07-14");
    expect(stayStatus(s, at("2026-07-08T23:59:59Z"))).toBe("upcoming");
    expect(stayStatus(s, at("2026-07-09T00:00:00Z"))).toBe("active");
    expect(stayStatus(s, at("2026-07-15T23:59:59Z"))).toBe("active");
    expect(stayStatus(s, at("2026-07-16T00:00:00Z"))).toBe("ended");
    expect(stayStatus(stay("2026-07-10", "2026-07-14", 1), at("2026-07-12T00:00:00Z"))).toBe("revoked");
  });
});

describe("links and cookies", () => {
  test("a link names its stay; forged, altered or other-secret links don't", async () => {
    const token = await stayLinkToken(SECRET, "abcdefghijkl");
    expect(await parseStayLinkToken(SECRET, token)).toBe("abcdefghijkl");
    expect(await parseStayLinkToken("another-secret-that-is-at-least-32-chars", token)).toBeNull();
    const [id, sig] = token.split(".") as [string, string];
    expect(await parseStayLinkToken(SECRET, `mnopqrstuvwx.${sig}`)).toBeNull();
    expect(await parseStayLinkToken(SECRET, `${id}.${sig.slice(0, -1)}${sig.endsWith("A") ? "B" : "A"}`)).toBeNull();
    for (const junk of ["", "x", `${id}.`, `${id}.${sig}.x`, `../${token}`]) expect(await parseStayLinkToken(SECRET, junk)).toBeNull();
  });

  test("a stay cookie is signed and expires", async () => {
    const now = Date.now();
    const value = await stayCookieValue(SECRET, "abcdefghijkl", now + 60_000);
    expect(await parseStayCookie(SECRET, value, now)).toBe("abcdefghijkl");
    expect(await parseStayCookie(SECRET, value, now + 61_000)).toBeNull();
    expect(await parseStayCookie(SECRET, value.replace(/\.(\d+)\./, (_, ms: string) => `.${Number(ms) + 1}.`), now)).toBeNull();
    expect(await parseStayCookie("another-secret-that-is-at-least-32-chars", value, now)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The guard

async function setupInvite(extra: Partial<GuardEnv> = {}) {
  const db = await freshDb();
  const env: GuardEnv = { ...baseEnv, ACCESS_MODE: "invite", DB: db, ...extra };
  const current = await createStay(db, { label: "The Parkers", startsOn: day(0), endsOn: day(3) });
  const upcoming = await createStay(db, { label: "Later", startsOn: day(10), endsOn: day(12) });
  const ended = await createStay(db, { label: "Before", startsOn: day(-10), endsOn: day(-5) });
  let appCalls = 0;
  const call = async (request: Request) => {
    const res = await guardedFetch(request, env, async () => {
      appCalls++;
      return new Response("app");
    });
    return { res, body: await res.text() };
  };
  const join = async (id: string) => call(req(`/join/${await stayLinkToken(SECRET, id)}`, { ip: OFF_NETWORK }));
  return { db, env, current, upcoming, ended, call, join, appCalls: () => appCalls };
}

describe("guard: invite mode", () => {
  test("off-network without a stay: friendly 403, the app never runs", async () => {
    const { call, appCalls } = await setupInvite();
    for (const path of ["/", "/section/kitchen-coffee", "/caregiver", "/_root.data", "/ask", "/media/img_0123456789abcdef"]) {
      const { res, body } = await call(req(path, { ip: OFF_NETWORK }));
      expect(res.status).toBe(403);
      expect(body).toContain(INVITE_TITLE);
      expect(body).not.toContain("<script");
    }
    expect(appCalls()).toBe(0);
  });

  test("a valid link sets an HttpOnly stay cookie and goes home; the cookie then gets in", async () => {
    const { current, call, join, appCalls } = await setupInvite();
    const { res } = await join(current.id);
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/");
    const setCookie = res.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toContain(`${STAY_COOKIE}=`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Path=/;");
    expect(setCookie).toContain("Secure");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const cookie = cookiePair(setCookie, STAY_COOKIE);
    const next = await call(req("/", { ip: OFF_NETWORK, headers: { Cookie: cookie } }));
    expect(next.res.status).toBe(200);
    expect(next.body).toBe("app");
    expect(appCalls()).toBe(1);
  });

  test("revoking a stay cuts its cookie off at once", async () => {
    const { db, current, call, join } = await setupInvite();
    const cookie = cookiePair((await join(current.id)).res.headers.get("Set-Cookie"), STAY_COOKIE);
    await revokeStay(db, current.id);
    expect((await call(req("/", { ip: OFF_NETWORK, headers: { Cookie: cookie } }))).res.status).toBe(403);
    expect((await join(current.id)).body).toContain(STAY_LINK_INVALID_TITLE);
  });

  test("upcoming, ended, unknown and forged links explain themselves and set nothing", async () => {
    const { upcoming, ended, call, join } = await setupInvite();
    const early = await join(upcoming.id);
    expect(early.res.status).toBe(403);
    expect(early.body).toContain(STAY_LINK_UPCOMING_TITLE);
    expect(early.res.headers.get("Set-Cookie")).toBeNull();
    for (const outcome of [await join(ended.id), await join("zzzzzzzzzzzz")]) {
      expect(outcome.res.status).toBe(403);
      expect(outcome.body).toContain(STAY_LINK_INVALID_TITLE);
      expect(outcome.res.headers.get("Set-Cookie")).toBeNull();
    }
    const forged = await call(req("/join/abcdefghijkl.AAAAAAAAAAAAAAAAAAAAAA", { ip: OFF_NETWORK }));
    expect(forged.body).toContain(STAY_LINK_INVALID_TITLE);
  });

  test("a forged or foreign cookie doesn't get in", async () => {
    const { current, call } = await setupInvite();
    const later = Date.now() + 86_400_000;
    for (const value of [
      await stayCookieValue("another-secret-that-is-at-least-32-chars", current.id, later),
      await stayCookieValue(SECRET, "zzzzzzzzzzzz", later),
      "garbage",
    ]) {
      const { res } = await call(req("/", { ip: OFF_NETWORK, headers: { Cookie: `${STAY_COOKIE}=${value}` } }));
      expect(res.status).toBe(403);
    }
  });

  test("home network still gets in without a link; /admin and built files stay reachable", async () => {
    const { call } = await setupInvite();
    expect((await call(req("/"))).res.status).toBe(200);
    expect((await call(req("/admin", { ip: OFF_NETWORK }))).res.status).toBe(200);
  });

  test("fails closed: no database, no secret, or a database error", async () => {
    const { current } = await setupInvite();
    const cookie = `${STAY_COOKIE}=${await stayCookieValue(SECRET, current.id, Date.now() + 86_400_000)}`;
    const cases: [Partial<GuardEnv>, number][] = [
      [{ DB: undefined }, 403],
      [{ SESSION_SECRET: undefined }, 403],
      // Settings can't be read at all: "unavailable", never open.
      [{ DB: brokenDb }, 503],
    ];
    for (const [extra, expected] of cases) {
      const { call } = await setupInvite(extra);
      const { res } = await call(req("/", { ip: OFF_NETWORK, headers: { Cookie: cookie } }));
      expect(res.status).toBe(expected);
    }
  });
});

describe("guard: network and public mode", () => {
  test("network mode ignores /join and stay cookies", async () => {
    const { current, env } = await setupInvite();
    const network = { ...env, ACCESS_MODE: "network" };
    const link = `/join/${await stayLinkToken(SECRET, current.id)}`;
    const res = await guardedFetch(req(link, { ip: OFF_NETWORK }), network, async () => new Response("app"));
    expect(res.status).toBe(403);
    expect(await res.text()).toContain(FORBIDDEN_TITLE);
  });

  test("public mode lets everyone in, with the standard headers", async () => {
    const res = await guardedFetch(req("/", { ip: null }), { ACCESS_MODE: "public" }, async () => new Response("app"));
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });
});

describe("joinStay", () => {
  test("cookie lives until the stay closes", async () => {
    const db = await freshDb();
    const s = await createStay(db, { label: "x", startsOn: day(0), endsOn: day(1) });
    const outcome = await joinStay(req("/"), { DB: db, SESSION_SECRET: SECRET }, await stayLinkToken(SECRET, s.id));
    expect(outcome.kind).toBe("joined");
    const maxAge = Number(/Max-Age=(\d+)/.exec(outcome.kind === "joined" ? outcome.cookie : "")?.[1]);
    expect(maxAge).toBeGreaterThan(86_400);
    expect(maxAge).toBeLessThanOrEqual(3 * 86_400);
  });
});

// ---------------------------------------------------------------------------
// /admin

async function adminSetup(mode = "invite") {
  const db = await freshDb();
  const env: AdminEnv = { ...baseEnv, CONTENT_BUCKET: fakeBucket().bucket, ACCESS_MODE: mode, DB: db };
  const res = await settle(() => adminAction(postAdmin({ intent: "unlock", pin: adminKeys.pin }), env));
  if (!(res instanceof Response)) throw new Error("expected redirect");
  const cookie = cookiePair(res.headers.get("Set-Cookie"), "admin_session");
  const post = (fields: Record<string, string>, withCookie = true) =>
    settle(() => adminAction(postAdmin(fields, { origin: ORIGIN, ...(withCookie ? { cookie } : {}) }), env));
  return { db, env, cookie, post };
}

describe("/admin stays", () => {
  test("create -> 303 to the Stays view with the new stay, which the loader lists with its link", async () => {
    const { db, env, cookie, post } = await adminSetup();
    const res = await post({ intent: "create-stay", label: "  The Parkers ", startsOn: day(1), endsOn: day(4) });
    expect(statusOf(res)).toBe(303);
    const location = res instanceof Response ? (res.headers.get("Location") ?? "") : "";
    const id = /created=([a-z0-9]{12})$/.exec(location)?.[1] ?? "";
    expect((await getStay(db, id))?.label).toBe("The Parkers");
    const loaded = await adminLoader(get("/admin?view=stays", cookie), env);
    if (!loaded.unlocked) throw new Error("expected unlocked");
    expect(loaded.access).toMatchObject({ mode: "invite", staysReady: true });
    expect(loaded.stays).toHaveLength(1);
    expect(loaded.stays[0]!.status).toBe("active");
    expect(await parseStayLinkToken(SECRET, loaded.stays[0]!.link.replace(`${ORIGIN}/join/`, ""))).toBe(id);
  });

  test("invalid stays come back as field errors with the draft (400)", async () => {
    const { post } = await adminSetup();
    for (const [fields, field] of [
      [{ label: "", startsOn: day(1), endsOn: day(2) }, "label"],
      [{ label: "x", startsOn: "tomorrow", endsOn: day(2) }, "startsOn"],
      [{ label: "x", startsOn: day(5), endsOn: day(2) }, "endsOn"],
      [{ label: "x", startsOn: day(0), endsOn: day(400) }, "endsOn"],
    ] as const) {
      const res = await post({ intent: "create-stay", ...fields });
      expect(statusOf(res)).toBe(400);
      const payload = (res as { data: { stayErrors: Record<string, string>; stayDraft: unknown } }).data;
      expect(Object.keys(payload.stayErrors)).toContain(field);
      expect(payload.stayDraft).toEqual(fields);
    }
  });

  test("revoke and delete", async () => {
    const { db, post } = await adminSetup();
    const s = await createStay(db, { label: "x", startsOn: day(0), endsOn: day(1) });
    expect(statusOf(await post({ intent: "revoke-stay", id: s.id }))).toBe(303);
    expect((await getStay(db, s.id))?.revokedAt).not.toBeNull();
    expect(statusOf(await post({ intent: "delete-stay", id: s.id }))).toBe(303);
    expect(await getStay(db, s.id)).toBeNull();
  });

  test("needs an admin session, and invite mode", async () => {
    const { post } = await adminSetup();
    expect(statusOf(await post({ intent: "create-stay", label: "x", startsOn: day(0), endsOn: day(1) }, false))).toBe(401);
    const network = await adminSetup("network");
    expect(statusOf(await network.post({ intent: "create-stay", label: "x", startsOn: day(0), endsOn: day(1) }))).toBe(409);
  });
});
