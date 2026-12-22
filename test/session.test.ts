import { describe, expect, test } from "bun:test";
import {
  ADMIN_SESSION,
  CAREGIVER_SESSION,
  SESSION_MAX_AGE_SECONDS,
  clearedSessionCookie,
  createSessionToken,
  getCookie,
  sessionCookie,
  timingSafeEqual,
  verifySessionToken,
} from "../app/lib/session.server";
import { adminKeys, keys } from "./helpers";

describe("timingSafeEqual (HMAC digests + XOR)", () => {
  test("equal strings match, anything else doesn't", async () => {
    expect(await timingSafeEqual("1234", "1234")).toBe(true);
    expect(await timingSafeEqual("1234", "1235")).toBe(false);
    expect(await timingSafeEqual("1234", "12345")).toBe(false);
    expect(await timingSafeEqual("1234", "")).toBe(false);
    expect(await timingSafeEqual("", "")).toBe(true);
  });
});

describe("session tokens", () => {
  test("sign -> verify round trip, scope is visible in the token", async () => {
    const token = await createSessionToken("caregiver", keys);
    expect(token).toMatch(/^caregiver\.\d+\.[A-Za-z0-9_-]{43}$/);
    expect(await verifySessionToken(token, "caregiver", keys)).toBe(true);
    const admin = await createSessionToken("admin", adminKeys);
    expect(admin).toMatch(/^admin\.\d+\.[A-Za-z0-9_-]{43}$/);
    expect(await verifySessionToken(admin, "admin", adminKeys)).toBe(true);
  });

  test("tampered signature, expiry or scope is rejected", async () => {
    const token = await createSessionToken("caregiver", keys);
    const [scope, exp, sig] = token.split(".") as [string, string, string];
    const flipped = sig.slice(0, -1) + (sig.endsWith("A") ? "B" : "A");
    expect(await verifySessionToken(`${scope}.${exp}.${flipped}`, "caregiver", keys)).toBe(false);
    expect(await verifySessionToken(`${scope}.${Number(exp) + 1000}.${sig}`, "caregiver", keys)).toBe(false);
    expect(await verifySessionToken(`admin.${exp}.${sig}`, "admin", keys)).toBe(false);
    expect(await verifySessionToken(`admin.${exp}.${sig}`, "caregiver", keys)).toBe(false);
    for (const junk of ["garbage", "", null, undefined, `${exp}.${sig}`, `${scope}.${exp}.`, `${token}x`, "x".repeat(500)]) {
      expect(await verifySessionToken(junk, "caregiver", keys)).toBe(false);
    }
  });

  test("scope is part of the signature: same PIN + secret still can't cross scopes", async () => {
    const shared = { pin: "1111", secret: keys.secret };
    const cg = await createSessionToken("caregiver", shared);
    const admin = await createSessionToken("admin", shared);
    expect(await verifySessionToken(cg, "admin", shared)).toBe(false);
    expect(await verifySessionToken(admin, "caregiver", shared)).toBe(false);
    // Relabelling the visible scope doesn't help either.
    expect(await verifySessionToken(cg.replace(/^caregiver\./, "admin."), "admin", shared)).toBe(false);
    expect(await verifySessionToken(admin.replace(/^admin\./, "caregiver."), "caregiver", shared)).toBe(false);
  });

  test("tokens signed with a different secret or an old PIN are rejected", async () => {
    const otherSecret = await createSessionToken("caregiver", { ...keys, secret: "other-secret-value-xxxxxxxxxxxxxxx" });
    expect(await verifySessionToken(otherSecret, "caregiver", keys)).toBe(false);
    expect(await verifySessionToken(await createSessionToken("caregiver", { ...keys, pin: "9999" }), "caregiver", keys)).toBe(false);
  });

  test("expired tokens are rejected, as are tokens claiming too long a life", async () => {
    const now = Date.now();
    const expired = await createSessionToken("caregiver", keys, now - (SESSION_MAX_AGE_SECONDS * 1000 + 1000));
    expect(await verifySessionToken(expired, "caregiver", keys, now)).toBe(false);

    const fromTheFuture = await createSessionToken("caregiver", keys, now + 60 * 60 * 1000);
    expect(await verifySessionToken(fromTheFuture, "caregiver", keys, now)).toBe(false);

    const fresh = await createSessionToken("caregiver", keys, now);
    expect(await verifySessionToken(fresh, "caregiver", keys, now + SESSION_MAX_AGE_SECONDS * 1000 - 1)).toBe(true);
    expect(await verifySessionToken(fresh, "caregiver", keys, now + SESSION_MAX_AGE_SECONDS * 1000)).toBe(false);
  });
});

describe("cookies", () => {
  test("caregiver cookie attributes", () => {
    expect(sessionCookie(CAREGIVER_SESSION, "t", true)).toBe("cg_session=t; HttpOnly; SameSite=Lax; Path=/caregiver; Max-Age=43200; Secure");
    expect(sessionCookie(CAREGIVER_SESSION, "t", false)).toBe("cg_session=t; HttpOnly; SameSite=Lax; Path=/caregiver; Max-Age=43200");
    expect(clearedSessionCookie(CAREGIVER_SESSION, true)).toBe("cg_session=; HttpOnly; SameSite=Lax; Path=/caregiver; Max-Age=0; Secure");
  });

  test("admin cookie attributes", () => {
    expect(sessionCookie(ADMIN_SESSION, "t", true)).toBe("admin_session=t; HttpOnly; SameSite=Lax; Path=/admin; Max-Age=43200; Secure");
    expect(clearedSessionCookie(ADMIN_SESSION, false)).toBe("admin_session=; HttpOnly; SameSite=Lax; Path=/admin; Max-Age=0");
  });

  test("getCookie finds the named cookie only", () => {
    const r = new Request("https://x.test/", { headers: { Cookie: "a=1; cg_session=abc.def ; xcg_session=no" } });
    expect(getCookie(r, "cg_session")).toBe("abc.def");
    expect(getCookie(r, "missing")).toBeNull();
    expect(getCookie(new Request("https://x.test/"), "cg_session")).toBeNull();
  });
});
