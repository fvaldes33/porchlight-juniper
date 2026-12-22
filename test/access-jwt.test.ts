/**
 * Optional Cloudflare Access check on /admin: real RS256 tokens signed with a
 * generated key, served through a fake JWKS endpoint.
 */
import { describe, expect, test } from "bun:test";
import { accessJwtConfig, isAdminPath, passesAccessJwt } from "../app/lib/access-jwt.server";
import { ACCESS_REQUIRED_TITLE, guardedFetch } from "../workers/guard";
import { ORIGIN, baseEnv, req } from "./helpers";

// A unique team per test file keeps the per-isolate key cache from leaking between suites.
const TEAM = "jwt-test-team";
const ENV = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: "aud-123" };
const ISSUER = `https://${TEAM}.cloudflareaccess.com`;

const pair = (await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true,
  ["sign", "verify"],
)) as CryptoKeyPair;
const publicJwk = { ...((await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey), kid: "key-1" };

const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const part = (value: unknown) => b64url(new TextEncoder().encode(JSON.stringify(value)));

async function token(claims: Record<string, unknown>, header: Record<string, unknown> = { alg: "RS256", kid: "key-1" }) {
  const signed = `${part(header)}.${part(claims)}`;
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(signed)));
  return `${signed}.${b64url(sig)}`;
}

const nowSeconds = () => Math.floor(Date.now() / 1000);
const good = () => ({ iss: ISSUER, aud: ["aud-123"], exp: nowSeconds() + 300 });

let certsCalls = 0;
const fetcher = (async (url: string) => {
  certsCalls++;
  expect(url).toBe(`${ISSUER}/cdn-cgi/access/certs`);
  return Response.json({ keys: [publicJwk] });
}) as unknown as typeof fetch;

const withJwt = (jwt: string, path = "/admin") => req(path, { headers: { "Cf-Access-Jwt-Assertion": jwt } });

describe("accessJwtConfig", () => {
  test("needs both settings; accepts a bare team or the full host", () => {
    expect(accessJwtConfig({})).toBeNull();
    expect(accessJwtConfig({ ACCESS_TEAM_DOMAIN: TEAM })).toBeNull();
    expect(accessJwtConfig({ ACCESS_AUD: "x" })).toBeNull();
    expect(accessJwtConfig({ ACCESS_TEAM_DOMAIN: "evil.example.com", ACCESS_AUD: "x" })).toBeNull();
    expect(accessJwtConfig({ ACCESS_TEAM_DOMAIN: `https://${TEAM}.cloudflareaccess.com/`, ACCESS_AUD: "x" })?.issuer).toBe(ISSUER);
  });
});

describe("passesAccessJwt", () => {
  test("off when not configured", async () => {
    expect(await passesAccessJwt(req("/admin"), {}, fetcher)).toBe(true);
  });

  test("accepts a valid token (and caches the team's keys)", async () => {
    const before = certsCalls;
    expect(await passesAccessJwt(withJwt(await token(good())), ENV, fetcher)).toBe(true);
    expect(await passesAccessJwt(withJwt(await token({ ...good(), aud: "aud-123" })), ENV, fetcher)).toBe(true);
    expect(certsCalls - before).toBeLessThanOrEqual(1);
  });

  test("rejects missing, malformed, forged, expired, wrong-audience and wrong-issuer tokens", async () => {
    const valid = await token(good());
    const [h, p] = valid.split(".") as [string, string, string];
    for (const jwt of [
      "",
      "abc",
      `${h}.${p}.`,
      `${h}.${part({ ...good(), aud: ["other"] })}.${valid.split(".")[2]}`, // payload swapped, old signature
      await token({ ...good(), exp: nowSeconds() - 10 }),
      await token({ ...good(), aud: ["other"] }),
      await token({ ...good(), iss: "https://evil.cloudflareaccess.com" }),
      await token({ ...good(), nbf: nowSeconds() + 3600 }),
      await token(good(), { alg: "HS256", kid: "key-1" }),
      await token(good(), { alg: "RS256", kid: "unknown" }),
      await token(good(), { alg: "none" }),
    ]) {
      expect(await passesAccessJwt(withJwt(jwt), ENV, fetcher)).toBe(false);
    }
  });

  test("fails closed when the team's keys can't be fetched", async () => {
    const down = (async () => new Response("nope", { status: 502 })) as unknown as typeof fetch;
    const env = { ACCESS_TEAM_DOMAIN: "jwt-down-team", ACCESS_AUD: "aud-123" };
    expect(await passesAccessJwt(withJwt(await token({ ...good(), iss: "https://jwt-down-team.cloudflareaccess.com" })), env, down)).toBe(false);
  });
});

describe("isAdminPath", () => {
  test("matches /admin however a router might normalize it", () => {
    for (const path of ["/admin", "/admin/", "/admin.data", "/admin/media/img_0123456789abcdef", "/ADMIN", "/Admin.data", "/%61dmin", "//admin", "/admin;x"]) {
      expect({ path, admin: isAdminPath(new Request(`${ORIGIN}${path}`)) }).toEqual({ path, admin: true });
    }
    for (const path of ["/", "/administrator", "/caregiver", "/section/admin", "/adminx"]) {
      expect({ path, admin: isAdminPath(new Request(`${ORIGIN}${path}`)) }).toEqual({ path, admin: false });
    }
  });
});

describe("guard with Access configured", () => {
  test("/admin without a valid Access token: 403 before the app runs, even on the home network", async () => {
    let appCalls = 0;
    const env = { ...baseEnv, ...ENV };
    const res = await guardedFetch(req("/admin"), env, async () => {
      appCalls++;
      return new Response("app");
    });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain(ACCESS_REQUIRED_TITLE);
    expect(appCalls).toBe(0);
    // Guide pages are unaffected.
    expect((await guardedFetch(req("/"), env, async () => new Response("app"))).status).toBe(200);
  });
});
