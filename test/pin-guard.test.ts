/**
 * Brute-force protection on the PIN forms: the per-IP rate limit (both
 * areas, counted separately) and optional Turnstile.
 */
import { describe, expect, test } from "bun:test";
import { adminAction } from "../app/lib/admin.server";
import { caregiverAction } from "../app/lib/caregiver.server";
import { CHECK_FAILED, TOO_MANY_TRIES, type RateLimiter } from "../app/lib/pin-gate.server";
import { TURNSTILE_FIELD, passesTurnstile, turnstileSiteKey } from "../app/lib/turnstile.server";
import { adminKeys, baseEnv, fakeBucket, keys, postAdmin, postCaregiver, req, settle, statusOf } from "./helpers";

function limiter(allow: number) {
  const seen: string[] = [];
  const binding: RateLimiter = {
    limit: async ({ key }) => {
      seen.push(key);
      return { success: seen.filter((k) => k === key).length <= allow };
    },
  };
  return { binding, seen };
}

const withIp = (request: Request, ip = "198.51.100.7") => {
  request.headers.set("CF-Connecting-IP", ip);
  return request;
};

describe("PIN rate limit", () => {
  test("blocks with 429 once the limit is hit, even for the right PIN, per area and IP", async () => {
    const { binding, seen } = limiter(2);
    const env = { ...baseEnv, CONTENT_BUCKET: fakeBucket().bucket, PIN_LIMITER: binding };
    const wrong = () => settle(() => caregiverAction(withIp(postCaregiver({ intent: "unlock", pin: "0000" })), env));
    expect(statusOf(await wrong())).toBe(401);
    expect(statusOf(await wrong())).toBe(401);
    const blocked = await settle(() => caregiverAction(withIp(postCaregiver({ intent: "unlock", pin: keys.pin })), env));
    expect(statusOf(blocked)).toBe(429);
    expect((blocked as { data: { error: string } }).data.error).toBe(TOO_MANY_TRIES);
    // Another IP and the other area have their own budgets.
    expect(statusOf(await settle(() => caregiverAction(withIp(postCaregiver({ intent: "unlock", pin: keys.pin }), "203.0.113.99"), env)))).toBe(303);
    expect(statusOf(await settle(() => adminAction(withIp(postAdmin({ intent: "unlock", pin: adminKeys.pin })), env)))).toBe(303);
    expect(new Set(seen)).toEqual(new Set(["pin:caregiver:198.51.100.7", "pin:caregiver:203.0.113.99", "pin:admin:198.51.100.7"]));
  });

  test("lock is never rate limited", async () => {
    const { binding, seen } = limiter(0);
    const env = { ...baseEnv, PIN_LIMITER: binding };
    expect(statusOf(await settle(() => caregiverAction(postCaregiver({ intent: "lock" }), env)))).toBe(303);
    expect(seen).toEqual([]);
  });
});

function siteverify(success: boolean | "error") {
  const calls: URLSearchParams[] = [];
  const fetcher = (async (_url: string, init?: RequestInit) => {
    calls.push(init?.body as URLSearchParams);
    if (success === "error") throw new Error("offline");
    return Response.json({ success });
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

describe("Turnstile", () => {
  const configured = { TURNSTILE_SITE_KEY: "0x4AAAA-site", TURNSTILE_SECRET_KEY: "0x4AAAA-secret" };

  test("on only with both keys", () => {
    expect(turnstileSiteKey({})).toBeNull();
    expect(turnstileSiteKey({ TURNSTILE_SITE_KEY: "x" })).toBeNull();
    expect(turnstileSiteKey({ TURNSTILE_SECRET_KEY: "x" })).toBeNull();
    expect(turnstileSiteKey(configured)).toBe("0x4AAAA-site");
  });

  test("off: always passes, never calls out", async () => {
    const { fetcher, calls } = siteverify(false);
    expect(await passesTurnstile(req("/"), new URLSearchParams(), {}, fetcher)).toBe(true);
    expect(calls).toHaveLength(0);
  });

  test("on: needs a token that siteverify accepts; fails closed", async () => {
    const form = new URLSearchParams({ [TURNSTILE_FIELD]: "token-123" });
    const ok = siteverify(true);
    expect(await passesTurnstile(req("/", { ip: "198.51.100.7" }), form, configured, ok.fetcher)).toBe(true);
    expect(ok.calls[0]!.get("secret")).toBe("0x4AAAA-secret");
    expect(ok.calls[0]!.get("response")).toBe("token-123");
    expect(ok.calls[0]!.get("remoteip")).toBe("198.51.100.7");
    expect(await passesTurnstile(req("/"), form, configured, siteverify(false).fetcher)).toBe(false);
    expect(await passesTurnstile(req("/"), form, configured, siteverify("error").fetcher)).toBe(false);
    expect(await passesTurnstile(req("/"), new URLSearchParams(), configured, ok.fetcher)).toBe(false);
  });

  test("a PIN post without a passing check is rejected before the PIN is compared", async () => {
    const env = { ...baseEnv, ...configured };
    const res = await settle(() => caregiverAction(postCaregiver({ intent: "unlock", pin: keys.pin }), env));
    expect(statusOf(res)).toBe(400);
    expect((res as { data: { error: string } }).data.error).toBe(CHECK_FAILED);
  });
});
