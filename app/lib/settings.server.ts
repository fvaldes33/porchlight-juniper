/**
 * Site settings: who can open the guide, the home networks, the caregiver
 * guide (on/off and its PIN) and the house assistant (on/off, its model). Tables in
 * settings.sql.ts; edited in /admin (setup wizard and Settings).
 *
 * What is NOT here, on purpose: SESSION_SECRET and ADMIN_PIN (the root of
 * trust: they sign every cookie and gate setup itself), the Turnstile secret,
 * and the Cloudflare Access settings. Those stay Worker secrets/vars, so
 * someone with the admin PIN can't switch the hardening off.
 *
 * Before the first save (or without a database) the settings come from the
 * old variables: ACCESS_MODE, ALLOWED_IPS and CAREGIVER_PIN. /admin copies
 * them into the database once (`importEnvSettings`); after that the database
 * wins and the variables can be deleted.
 *
 * Reads are cached per isolate for CACHE_MS, so the request guard doesn't hit
 * D1 for every asset. Writes clear this isolate's cache; other isolates
 * catch up within CACHE_MS. Read failures are thrown: callers fail closed.
 *
 * The caregiver PIN is stored as salted PBKDF2-SHA256. Caregiver sessions are
 * signed over a fingerprint of it, so changing the PIN signs everyone out.
 */
import { asc, count, eq } from "drizzle-orm";

import { database, type Database } from "~/db/index.server";
import { accessMode, type AccessMode } from "./access.server";
import { newNetworkId } from "./ids.server";
import { normalizeEntry, splitAllowList } from "./ip";
import { base64url, timingSafeEqual } from "./session.server";
import { AssistantModelSchema, DEFAULT_ASSISTANT_MODEL, SETTINGS_LIMITS, type AssistantModelId } from "./settings-form";
import { networks, settings } from "./settings.sql";

export interface SettingsEnv {
  DB?: D1Database;
  /** Legacy (before the first save): imported once, then the database wins. */
  ACCESS_MODE?: string;
  ALLOWED_IPS?: string;
  CAREGIVER_PIN?: string;
}

export const CACHE_MS = 30_000;
/** Web Crypto's PBKDF2 limit in Workers. */
const PBKDF2_ITERATIONS = 100_000;
const SETTINGS_ID = 1;

export interface PinHash {
  kind: "pbkdf2-sha256";
  iterations: number;
  salt: string;
  hash: string;
}
/** A caregiver PIN: hashed (database) or, before the import, the CAREGIVER_PIN variable. */
export type PinSecret = PinHash | { kind: "plain"; value: string };

export type Network = typeof networks.$inferSelect;
type SettingsRow = typeof settings.$inferSelect;
export type SettingsChange = Partial<Omit<typeof settings.$inferInsert, "id" | "updatedAt">>;

export interface Settings {
  source: "database" | "environment";
  /** The setup wizard was finished (or the old variables already configured the site). */
  setupComplete: boolean;
  accessMode: AccessMode;
  /** Home networks: canonical addresses or ranges (app/lib/ip.ts). */
  networks: Network[];
  caregiver: { enabled: boolean; pin: PinSecret | null };
  assistant: { enabled: boolean; model: AssistantModelId };
}

/** The caregiver guide exists: switched on and it has a PIN. */
export function isCaregiverOn(current: Pick<Settings, "caregiver">): boolean {
  return current.caregiver.enabled && current.caregiver.pin !== null;
}

// ---------------------------------------------------------------------------
// The old variables

/** True when the variables already describe a working site (it was set up before the database). */
export function hasEnvConfig(env: SettingsEnv): boolean {
  const mode = env.ACCESS_MODE?.trim().toLowerCase();
  const hasNetworks = splitAllowList(env.ALLOWED_IPS).length > 0;
  const hasCaregiverPin = (env.CAREGIVER_PIN?.trim() ?? "") !== "";
  return hasNetworks || mode === "invite" || mode === "public" || hasCaregiverPin;
}

export function settingsFromEnv(env: SettingsEnv): Settings {
  const pin = env.CAREGIVER_PIN?.trim() ?? "";
  const envNetworks = splitAllowList(env.ALLOWED_IPS).map((entry, i) => ({ id: `env_${i}`, label: "ALLOWED_IPS", entry, createdAt: 0 }));
  return {
    source: "environment",
    setupComplete: hasEnvConfig(env),
    accessMode: accessMode(env),
    networks: envNetworks,
    caregiver: { enabled: pin !== "", pin: pin === "" ? null : { kind: "plain", value: pin } },
    assistant: { enabled: true, model: DEFAULT_ASSISTANT_MODEL },
  };
}

// ---------------------------------------------------------------------------
// Reading

function pinFromRow(row: SettingsRow): PinHash | null {
  const { caregiverPinHash: hash, caregiverPinSalt: salt, caregiverPinIterations: iterations } = row;
  if (hash === null || salt === null || iterations === null) return null;
  return { kind: "pbkdf2-sha256", hash, salt, iterations };
}

/** A model no longer on the list (or none) falls back to the default. */
function storedModel(value: string | null): AssistantModelId {
  const parsed = AssistantModelSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_ASSISTANT_MODEL;
}

function fromRows(row: SettingsRow, homeNetworks: Network[]): Settings {
  return {
    source: "database",
    setupComplete: row.setupComplete,
    accessMode: row.accessMode,
    networks: homeNetworks,
    caregiver: { enabled: row.caregiverEnabled, pin: pinFromRow(row) },
    assistant: { enabled: row.assistantEnabled, model: storedModel(row.assistantModel) },
  };
}

/** The stored settings, or null before the first save. Throws when the database can't be read. */
async function readStored(db: Database): Promise<Settings | null> {
  const [row, homeNetworks] = await Promise.all([
    db.select().from(settings).where(eq(settings.id, SETTINGS_ID)).get(),
    db.select().from(networks).orderBy(asc(networks.createdAt)).all(),
  ]);
  return row ? fromRows(row, homeNetworks) : null;
}

const cache = new WeakMap<D1Database, { at: number; stored: Settings | null }>();

/** The settings in force: the database's, or the old variables' until the first save. */
export async function loadSettings(env: SettingsEnv, { fresh = false, now = Date.now() } = {}): Promise<Settings> {
  if (!env.DB) return settingsFromEnv(env);
  const hit = cache.get(env.DB);
  // Until setup is finished every read goes to D1, so finishing it opens the
  // guide everywhere at once rather than isolate by isolate.
  const cached = !fresh && hit !== undefined && hit.stored?.setupComplete === true && now - hit.at < CACHE_MS;
  let stored = cached ? hit.stored : null;
  if (!cached) {
    stored = await readStored(database(env.DB));
    cache.set(env.DB, { at: now, stored });
  }
  return stored ?? settingsFromEnv(env);
}

// ---------------------------------------------------------------------------
// Writing (each clears this isolate's cache)

/** Changes the settings row, creating it from the old variables' values on the first save. */
export async function saveSettings(env: SettingsEnv & { DB: D1Database }, change: SettingsChange): Promise<void> {
  const db = database(env.DB);
  const base = settingsFromEnv(env);
  const updatedAt = Date.now();
  await db
    .insert(settings)
    .values({
      id: SETTINGS_ID,
      setupComplete: base.setupComplete,
      accessMode: base.accessMode,
      assistantEnabled: base.assistant.enabled,
      ...change,
      updatedAt,
    })
    .onConflictDoUpdate({ target: settings.id, set: { ...change, updatedAt } });
  cache.delete(env.DB);
}

/** The columns for a new caregiver PIN (or for removing it). */
export async function caregiverPinColumns(pin: string | null): Promise<SettingsChange> {
  if (pin === null) return { caregiverPinHash: null, caregiverPinSalt: null, caregiverPinIterations: null };
  const hashed = await hashPin(pin);
  return { caregiverPinHash: hashed.hash, caregiverPinSalt: hashed.salt, caregiverPinIterations: hashed.iterations };
}

export type AddNetworkResult = { ok: true; network: Network } | { ok: false; reason: "invalid" | "duplicate" | "full" };

export async function addNetwork(d1: D1Database, label: string, entry: string): Promise<AddNetworkResult> {
  const canonical = normalizeEntry(entry);
  if (canonical === null) return { ok: false, reason: "invalid" };
  const db = database(d1);
  const totals = await db.select({ total: count() }).from(networks).get();
  if ((totals?.total ?? 0) >= SETTINGS_LIMITS.networks) return { ok: false, reason: "full" };

  const network: Network = { id: newNetworkId(), label: label.trim(), entry: canonical, createdAt: Date.now() };
  const inserted = await db.insert(networks).values(network).onConflictDoNothing({ target: networks.entry }).returning();
  cache.delete(d1);
  return inserted.length > 0 ? { ok: true, network } : { ok: false, reason: "duplicate" };
}

export async function removeNetwork(d1: D1Database, id: string): Promise<void> {
  await database(d1).delete(networks).where(eq(networks.id, id));
  cache.delete(d1);
}

/**
 * Copies the old variables into the database the first time an admin opens
 * /admin, if they configured anything. True when it wrote the settings.
 */
export async function importEnvSettings(env: SettingsEnv): Promise<boolean> {
  const d1 = env.DB;
  if (!d1 || !hasEnvConfig(env)) return false;
  const stored = await readStored(database(d1));
  if (stored) return false;

  const legacy = settingsFromEnv(env);
  const pin = legacy.caregiver.pin?.kind === "plain" ? legacy.caregiver.pin.value : null;
  const pinColumns = await caregiverPinColumns(pin);
  await saveSettings({ ...env, DB: d1 }, {
    setupComplete: true,
    accessMode: legacy.accessMode,
    caregiverEnabled: pin !== null,
    ...pinColumns,
  });
  const entries = legacy.networks.map((network) => network.entry);
  const labels = entries.map((_, i) => (i === 0 ? "Home" : `Home ${i + 1}`));
  await Promise.all(entries.map((entry, i) => addNetwork(d1, labels[i] ?? "Home", entry)));
  return true;
}

// ---------------------------------------------------------------------------
// The caregiver PIN

const encoder = new TextEncoder();

function fromBase64url(value: string): Uint8Array<ArrayBuffer> {
  const bin = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function derive(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(pin.trim()), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return base64url(new Uint8Array(bits));
}

export async function hashPin(pin: string): Promise<PinHash> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(pin, salt, PBKDF2_ITERATIONS);
  return { kind: "pbkdf2-sha256", iterations: PBKDF2_ITERATIONS, salt: base64url(salt), hash };
}

/** Constant-time check of a submitted PIN. */
export async function verifyPin(pin: string, secret: PinSecret): Promise<boolean> {
  if (secret.kind === "plain") return timingSafeEqual(pin, secret.value);
  const submitted = await derive(pin, fromBase64url(secret.salt), secret.iterations);
  return timingSafeEqual(submitted, secret.hash);
}

/** What caregiver sessions are signed over: changes whenever the PIN does. */
export function pinFingerprint(secret: PinSecret): string {
  return secret.kind === "plain" ? secret.value : `pbkdf2:${secret.hash}`;
}
