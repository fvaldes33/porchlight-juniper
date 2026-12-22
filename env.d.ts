/**
 * Worker environment (bindings + vars).
 *
 * `wrangler types --include-env=false` generates only the Workers runtime
 * types (worker-configuration.d.ts); the Env shape is declared here by hand so
 * the vars stay optional: every one of them may be missing in production, and
 * the code must fail closed when they are.
 *
 * Bindings (ASSETS, CONTENT_BUCKET, AI, the rate limiters) come from wrangler.jsonc.
 * Site settings (access mode, home networks, caregiver PIN, assistant on/off)
 * live in D1 and are edited in /admin. The secrets stay Worker secrets
 * (`wrangler secret put`, or `.dev.vars` for local dev).
 */
declare namespace Cloudflare {
  interface Env {
    /** Static assets (build/client), served by the Worker after the IP gate. */
    ASSETS: Fetcher;
    /** Private R2 bucket holding guest.json and caregiver.json (edited at /admin). */
    CONTENT_BUCKET: R2Bucket;
    /** Settings and stays (Drizzle schema in app/db/schema.ts). Optional in the type so code fails closed without it. */
    DB?: D1Database;
    /** Legacy, before the first /admin visit: "network", "invite" or "public". Imported into D1, then ignored. */
    ACCESS_MODE?: string;
    /** Legacy: comma-separated home-network addresses or ranges. Imported into D1, then ignored. */
    ALLOWED_IPS?: string;
    /** Legacy: the caregiver PIN. Imported into D1 (hashed), then ignored. */
    CAREGIVER_PIN?: string;
    /** `bun run dev` only: "false" turns the access check back on. Production builds ignore it. */
    DEV_BYPASS_IP_GATE?: string;
    /** PIN for the /admin content editor (separate from CAREGIVER_PIN). */
    ADMIN_PIN?: string;
    /** Long random string used to sign caregiver and admin session cookies. */
    SESSION_SECRET?: string;
    /** Cloudflare Access team ("yourteam" or "yourteam.cloudflareaccess.com"): with ACCESS_AUD, /admin needs an Access JWT. */
    ACCESS_TEAM_DOMAIN?: string;
    /** The Access application's Audience (AUD) tag. */
    ACCESS_AUD?: string;
    /** Workers AI, for the "Ask the house" assistant. Optional: no binding, no assistant. */
    AI?: Ai;
    /** Workers AI model id for the assistant (default in app/lib/ask/ask.server.ts). */
    AI_MODEL?: string;
    /** Optional AI Gateway id: logs, caching and spend limits for the assistant's calls. */
    AI_GATEWAY_ID?: string;
    /** "off" hides the assistant even when the AI binding exists. */
    ASK_ASSISTANT?: string;
    /** Per-IP limit for the assistant. */
    ASK_LIMITER?: RateLimit;
    /** Per-IP limit for PIN attempts (caregiver and admin, counted separately). */
    PIN_LIMITER?: RateLimit;
    /** Cloudflare Turnstile on the PIN forms: both keys set = on. Public site key. */
    TURNSTILE_SITE_KEY?: string;
    /** Turnstile secret key (a secret: `wrangler secret put TURNSTILE_SECRET_KEY`). */
    TURNSTILE_SECRET_KEY?: string;
  }
}

interface Env extends Cloudflare.Env {}
