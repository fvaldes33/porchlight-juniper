import { describe, expect, test } from "bun:test";
import { FORBIDDEN_TITLE, guardedFetch } from "../workers/guard";
import { splitAllowList } from "../app/lib/ip";
import { isAllowedByIpGate, parseIp } from "../workers/ip-gate";
import { HOME_IPV4, HOME_IPV6, baseEnv, req } from "./helpers";

type Env = { ALLOWED_IPS?: string; DEV_BYPASS_IP_GATE?: string };

const stranger = () => req("/", { ip: "198.51.100.7" });
const devCall = (env: Env) => call(stranger(), env, { dev: true });

/** Runs a request through the real guard with a stub "app" behind it. */
async function call(request: Request, env: Env = baseEnv, { dev = false } = {}) {
  let appCalls = 0;
  const app = async () => {
    appCalls++;
    return new Response("app", { headers: { "Set-Cookie": "cg_session=x" } });
  };
  const res = await guardedFetch(request, env, app, { dev });
  return { res, appCalls };
}

const status = async (request: Request, env: Env = baseEnv) => (await call(request, env)).res.status;

describe("IP gate", () => {
  test("blocks a request with no CF-Connecting-IP header (403, friendly page, app never runs)", async () => {
    const { res, appCalls } = await call(req("/", { ip: null }));
    expect(res.status).toBe(403);
    expect(appCalls).toBe(0);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    const body = await res.text();
    expect(body).toContain(FORBIDDEN_TITLE);
    expect(body).not.toContain("<script");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  test("blocks a wrong IP without leaking internal details", async () => {
    const { res } = await call(req("/", { ip: "198.51.100.7" }));
    expect(res.status).toBe(403);
    const body = await res.text();
    expect(body).toContain(FORBIDDEN_TITLE);
    for (const secret of ["198.51.100.7", HOME_IPV4, "ALLOWED_IPS", "CF-Connecting-IP", "DEV_BYPASS", "/assets/"]) {
      expect(body).not.toContain(secret);
    }
  });

  test("gate runs before every non-exempt path: pages, .data, actions, unknown", async () => {
    for (const [path, method] of [
      ["/", "GET"],
      ["/_root.data", "GET"],
      ["/_.data", "GET"],
      ["/__manifest", "GET"],
      ["/caregiver", "GET"],
      ["/caregiver.data", "GET"],
      ["/caregiver", "POST"],
      ["/caregiver.data", "POST"],
      ["/caregiver/section/kids", "GET"],
      ["/caregiver/section/kids.data", "GET"],
      ["/section/kitchen-coffee", "GET"],
      ["/section/kitchen-coffee.data", "GET"],
      // Exempt paths with a non-exempt method stay blocked.
      ["/admin.data", "POST"],
      ["/admin", "PUT"],
      ["/assets/entry.client-abc123.js", "POST"],
      ["/favicon.svg", "POST"],
      ["/nope", "GET"],
    ] as const) {
      const { res, appCalls } = await call(req(path, { method, ip: "198.51.100.7" }));
      expect(res.status).toBe(403);
      expect(appCalls).toBe(0);
      expect(res.headers.get("Set-Cookie")).toBeNull();
    }
  });

  test("allows the exact allowed IP", async () => {
    const { res, appCalls } = await call(req("/", { ip: HOME_IPV4 }));
    expect(res.status).toBe(200);
    expect(appCalls).toBe(1);
  });

  test("allows IPs from a comma-separated IPv4 + IPv6 list (trimmed, IPv6 case/:: normalized)", async () => {
    const env = { ALLOWED_IPS: ` 198.51.100.1 ,${HOME_IPV4},  2001:DB8:ABCD:12::1 ` };
    expect(await status(req("/", { ip: HOME_IPV4 }), env)).toBe(200);
    expect(await status(req("/", { ip: "198.51.100.1" }), env)).toBe(200);
    expect(await status(req("/", { ip: HOME_IPV6 }), env)).toBe(200);
    expect(await status(req("/", { ip: "2001:db8:abcd:0012:0:0:0:1" }), env)).toBe(200);
    expect(await status(req("/", { ip: "2001:db8:abcd:12::2" }), env)).toBe(403);
    expect(await status(req("/", { ip: "198.51.100.2" }), env)).toBe(403);
  });

  test("supports optional CIDR ranges (useful for an IPv6 prefix)", async () => {
    const env = { ALLOWED_IPS: "2001:db8:abcd:1200::/56, 192.0.2.0/24" };
    expect(await status(req("/", { ip: "2001:db8:abcd:12ff:1:2:3:4" }), env)).toBe(200);
    expect(await status(req("/", { ip: "2001:db8:abcd:1300::1" }), env)).toBe(403);
    expect(await status(req("/", { ip: "192.0.2.200" }), env)).toBe(200);
    expect(await status(req("/", { ip: "192.0.3.1" }), env)).toBe(403);
  });

  test("fails closed when ALLOWED_IPS is unset, empty, or only invalid entries", async () => {
    for (const ALLOWED_IPS of [undefined, "", "  ,  ", "not-an-ip", "203.0.113.10/33"]) {
      expect(await status(req("/", { ip: HOME_IPV4 }), { ALLOWED_IPS })).toBe(403);
    }
  });

  test("dev builds skip the check (unless DEV_BYPASS_IP_GATE=false); production builds never do", async () => {
    const skipped = await devCall({ ALLOWED_IPS: undefined });
    expect(skipped.res.status).toBe(200);
    const checked = await devCall({ ALLOWED_IPS: undefined, DEV_BYPASS_IP_GATE: "false" });
    expect(checked.res.status).toBe(403);

    for (const value of ["true", "TRUE", "1", undefined]) {
      const production = await call(stranger(), { ALLOWED_IPS: undefined, DEV_BYPASS_IP_GATE: value });
      expect(production.res.status).toBe(403);
    }
  });

  test("ignores spoofable headers like X-Forwarded-For / X-Real-IP", async () => {
    const spoofed = req("/", { ip: null, headers: { "X-Forwarded-For": HOME_IPV4, "X-Real-IP": HOME_IPV4 } });
    expect(isAllowedByIpGate(spoofed, splitAllowList(baseEnv.ALLOWED_IPS))).toBe(false);
    expect(await status(spoofed)).toBe(403);

    // A real CF-Connecting-IP wins even if X-Forwarded-For claims the home IP.
    const wrong = req("/", { ip: "198.51.100.7", headers: { "X-Forwarded-For": HOME_IPV4 } });
    expect(await status(wrong)).toBe(403);
  });

  test("parseIp normalizes IPv6 and rejects junk", () => {
    expect(parseIp("2001:DB8::1")?.toString()).toBe("2001:db8::1");
    expect(parseIp("2001:0db8:0000:0000:0000:0000:0000:0001")?.toString()).toBe("2001:db8::1");
    expect(parseIp("::ffff:203.0.113.10")?.toString()).toBe("203.0.113.10");
    for (const bad of ["", "1.2.3", "256.1.1.1", "1::2::3", "gggg::1", "1:2:3:4:5:6:7:8:9", "fe80::1%eth0"]) {
      expect(parseIp(bad)).toBeNull();
    }
  });
});
