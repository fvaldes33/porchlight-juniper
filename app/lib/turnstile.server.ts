/**
 * Optional Cloudflare Turnstile on the PIN forms (/caregiver, /admin), for
 * guides open to the internet (ACCESS_MODE=invite or public). On when both
 * TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are set. Note: with Turnstile
 * on, unlocking needs JavaScript (the widget is a script).
 *
 * PIN guessing is also rate limited per IP (PIN_LIMITER), with or without it.
 */

export interface TurnstileEnv {
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
}

export const TURNSTILE_FIELD = "cf-turnstile-response";
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";
const SITEVERIFY = `${TURNSTILE_ORIGIN}/turnstile/v0/siteverify`;

/** The public site key when Turnstile is fully configured, else null. */
export function turnstileSiteKey(env: TurnstileEnv): string | null {
  const site = env.TURNSTILE_SITE_KEY?.trim() ?? "";
  const secret = env.TURNSTILE_SECRET_KEY?.trim() ?? "";
  return site && secret ? site : null;
}

/**
 * True when Turnstile is off, or the posted token verifies. Fails closed on
 * a missing token or an unreachable siteverify.
 */
export async function passesTurnstile(
  request: Request,
  form: URLSearchParams,
  env: TurnstileEnv,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  if (!turnstileSiteKey(env)) return true;
  const token = form.get(TURNSTILE_FIELD) ?? "";
  if (token === "" || token.length > 2048) return false;
  const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY!.trim(), response: token });
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) body.set("remoteip", ip);
  try {
    const res = await fetcher(SITEVERIFY, { method: "POST", body });
    if (!res.ok) return false;
    const result = (await res.json()) as { success?: unknown };
    return result.success === true;
  } catch {
    return false;
  }
}
