/**
 * Optional Cloudflare Access check for /admin (defense in depth).
 *
 * Putting /admin behind a Cloudflare Access application is the recommended
 * setup, but Access only guards the hostnames it's attached to: the same
 * Worker may also answer on its workers.dev URL. With ACCESS_TEAM_DOMAIN
 * (e.g. "yourteam" or "yourteam.cloudflareaccess.com") and ACCESS_AUD (the
 * application's Audience tag) set, every /admin request must carry a valid
 * `Cf-Access-Jwt-Assertion`: RS256, signed by the team's current keys,
 * issued by the team, for this audience, unexpired. ADMIN_PIN still applies.
 *
 * Web Crypto only (no JWT library); the team's keys are cached per isolate.
 */

export interface AccessJwtEnv {
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
}

interface AccessConfig {
  issuer: string;
  certsUrl: string;
  audience: string;
}

export function accessJwtConfig(env: AccessJwtEnv): AccessConfig | null {
  const team = env.ACCESS_TEAM_DOMAIN?.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "") ?? "";
  const audience = env.ACCESS_AUD?.trim() ?? "";
  if (!team || !audience || !/^[a-z0-9-]+(\.cloudflareaccess\.com)?$/.test(team)) return null;
  const host = team.includes(".") ? team : `${team}.cloudflareaccess.com`;
  return { issuer: `https://${host}`, certsUrl: `https://${host}/cdn-cgi/access/certs`, audience };
}

interface Jwk extends JsonWebKey {
  kid?: string;
}

const KEYS_TTL_MS = 60 * 60 * 1000;
const keyCache = new Map<string, { at: number; keys: Jwk[] }>();

async function teamKeys(url: string, fetcher: typeof fetch, refresh: boolean): Promise<Jwk[]> {
  const cached = keyCache.get(url);
  if (cached && !refresh && Date.now() - cached.at < KEYS_TTL_MS) return cached.keys;
  const res = await fetcher(url);
  if (!res.ok) throw new Error(`Access certs: ${res.status}`);
  const body = (await res.json()) as { keys?: Jwk[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  keyCache.set(url, { at: Date.now(), keys });
  return keys;
}

function base64urlDecode(part: string): Uint8Array<ArrayBuffer> {
  const b64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const decodeJson = (part: string): unknown => JSON.parse(new TextDecoder().decode(base64urlDecode(part)));

interface Claims {
  aud?: string | string[];
  iss?: string;
  exp?: number;
  nbf?: number;
}

/**
 * True when Access isn't configured, or the request carries a valid token.
 * Fails closed on anything malformed or unverifiable.
 */
export async function passesAccessJwt(
  request: Request,
  env: AccessJwtEnv,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<boolean> {
  const config = accessJwtConfig(env);
  if (!config) return true;
  const token = request.headers.get("Cf-Access-Jwt-Assertion") ?? "";
  const parts = token.split(".");
  if (token.length > 8192 || parts.length !== 3) return false;
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  try {
    const header = decodeJson(headerPart) as { alg?: string; kid?: string };
    if (header.alg !== "RS256" || typeof header.kid !== "string") return false;
    const cachedKeys = await teamKeys(config.certsUrl, fetcher, false);
    let jwk = cachedKeys.find((k) => k.kid === header.kid);
    if (!jwk) {
      // Keys rotate: one refetch for an unknown kid.
      const refreshedKeys = await teamKeys(config.certsUrl, fetcher, true);
      jwk = refreshedKeys.find((k) => k.kid === header.kid);
    }
    if (!jwk) return false;
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const signed = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
    const genuine = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, base64urlDecode(signaturePart), signed);
    if (!genuine) return false;

    const claims = decodeJson(payloadPart) as Claims;
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    const seconds = now / 1000;
    return (
      claims.iss === config.issuer &&
      audiences.includes(config.audience) &&
      typeof claims.exp === "number" &&
      claims.exp > seconds &&
      (claims.nbf === undefined || claims.nbf <= seconds + 60)
    );
  } catch {
    return false;
  }
}

/**
 * /admin and everything under it (the editor, its .data, its photo previews),
 * matched the way a router might see it: percent-decoded, case-insensitive,
 * duplicate slashes collapsed. Over-matching only means an extra check.
 */
export function isAdminPath(request: Request): boolean {
  let path: string;
  try {
    path = new URL(request.url).pathname;
  } catch {
    return false;
  }
  try {
    path = decodeURIComponent(path);
  } catch {
    // keep the raw path
  }
  path = path.toLowerCase().replace(/[\\/]+/g, "/");
  return /^\/admin(?:$|[./;])/.test(path);
}
