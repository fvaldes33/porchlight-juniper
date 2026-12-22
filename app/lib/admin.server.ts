/**
 * Server-side logic behind /admin (the live content editor).
 *
 *   loader: locked -> { unlocked: false }  (no guest or caregiver data at all,
 *                                           not even the Wi-Fi password)
 *           valid admin cookie -> { unlocked: true, guest, caregiver }
 *   action: intent=unlock -> checks ADMIN_PIN, sets `admin_session`, 303 /admin
 *           intent=lock   -> clears the cookie, 303 /admin
 *           intent=save   -> (valid admin cookie required) stores new photos
 *                            (multipart; see media.server.ts), validates both
 *                            guides with zod, writes them to CONTENT_BUCKET,
 *                            deletes photos nothing uses any more,
 *                            303 /admin?saved=1; 400 + issues on invalid input
 *           intent=create-stay / revoke-stay / delete-stay
 *                         -> (valid admin cookie required) manages the private
 *                            guest links for invite mode (stays.server.ts),
 *                            303 /admin?view=stays
 *           settings and setup intents -> admin-settings.server.ts
 *
 * The first unlocked visit copies the old ACCESS_MODE / ALLOWED_IPS /
 * CAREGIVER_PIN variables into the database (settings.server.ts). Until
 * setup is finished, /admin shows the setup wizard.
 *
 * Missing ADMIN_PIN or SESSION_SECRET -> 503 everywhere (fail closed).
 * The admin cookie has its own scope ("admin"), name and Path=/admin, so a
 * caregiver session never unlocks /admin and an admin session never unlocks
 * /caregiver.
 */
import { data, redirect } from "react-router";
import type { CaregiverGuide, GuestGuide } from "~/content/schema";
import { accessJwtConfig, type AccessJwtEnv } from "./access-jwt.server";
import { SETTINGS_INTENTS, settingsAction } from "./admin-settings.server";
import { readGuide, validateGuide, writeGuide, type ContentBucket } from "./content-store.server";
import { homeNetworkFor } from "./ip";
import { deleteUnusedImages, imageIdsOf, storePendingImages, type MediaBucket } from "./media.server";
import {
  hasValidSession,
  lockResponse,
  readForm,
  rejectCrossSite,
  requireKeys,
  unlockResponse,
  type PinGuardEnv,
} from "./pin-gate.server";
import { ADMIN_SESSION } from "./session.server";
import { turnstileSiteKey } from "./turnstile.server";
import type { AccessMode, AssistantModelId, SettingsRejection } from "./settings-form";
import { importEnvSettings, isCaregiverOn, loadSettings, type Network, type Settings, type SettingsEnv } from "./settings.server";
import { StayFormSchema, type StayFormInput } from "./stay-form";
import {
  createStay,
  deleteStay,
  listStays,
  revokeStay,
  stayLinkToken,
  stayStatus,
  type Stay,
  type StayStatus,
} from "./stays.server";

export interface AdminEnv extends PinGuardEnv, SettingsEnv, AccessJwtEnv {
  ADMIN_PIN?: string;
  SESSION_SECRET?: string;
  CONTENT_BUCKET?: ContentBucket & MediaBucket;
  AI?: unknown;
  AI_MODEL?: string;
}

export const ADMIN_NOT_CONFIGURED_MESSAGE = "Editor not configured";
export const SESSION_EXPIRED_MESSAGE = "Your editing session expired. Unlock again to save.";

/** Big enough for two full guides at the schema's limits, small enough to stay cheap. */
const MAX_BODY_LENGTH = 2_000_000;
/** A save with photos: the guides plus up to MAX_UPLOADS_PER_SAVE re-encoded JPEGs. */
const MAX_MULTIPART_LENGTH = 48_000_000;

export type AdminTab = "guest" | "caregiver";

export interface AdminIssue {
  guide: AdminTab;
  path: (string | number)[];
  message: string;
}

export interface StayView extends Stay {
  status: StayStatus;
  /** The full private link (/join/<token>) on this site's origin. */
  link: string;
}

export interface AccessInfo {
  mode: AccessMode;
  caregiverEnabled: boolean;
  /** Invite mode has its D1 database. */
  staysReady: boolean;
  /** This site's origin, for the welcome sign's QR code. */
  origin: string;
}

/** The settings as the admin pages show them: never the PIN hash. */
export interface SettingsView {
  setupComplete: boolean;
  /** False when there's no D1 binding: settings can't be saved. */
  databaseReady: boolean;
  mode: AccessMode;
  networks: Network[];
  caregiver: { enabled: boolean; hasPin: boolean };
  /** `pinnedModel`: AI_MODEL is set, so the model isn't picked here. */
  assistant: { enabled: boolean; available: boolean; model: AssistantModelId; pinnedModel: string | null };
  /** The admin's own network right now, as a home-network entry, and whether the guide already lets it in. */
  here: { entry: string | null; saved: boolean };
  /** Deploy-level protections (Worker secrets/vars, shown read-only). */
  hardening: { turnstile: boolean; cloudflareAccess: boolean };
}

export type AdminLoaderData =
  | { unlocked: false }
  | {
      unlocked: true;
      guest: GuestGuide;
      caregiver: CaregiverGuide;
      access: AccessInfo;
      settings: SettingsView;
      stays: StayView[];
    };

export type StayFormErrors = Partial<Record<keyof StayFormInput, string>>;

export type AdminActionData =
  | { error: string }
  | SettingsRejection
  | { error: string; issues: AdminIssue[]; draft: { guest: unknown; caregiver: unknown }; tab: AdminTab }
  | { error: string; stayErrors: StayFormErrors; stayDraft: StayFormInput };

function adminKeys(env: AdminEnv) {
  return requireKeys(env.ADMIN_PIN, env.SESSION_SECRET, ADMIN_NOT_CONFIGURED_MESSAGE);
}

export async function isAdminUnlocked(request: Request, env: AdminEnv): Promise<boolean> {
  return hasValidSession(request, ADMIN_SESSION, adminKeys(env));
}

function settingsView(request: Request, env: AdminEnv, settings: Settings): SettingsView {
  const clientAddress = request.headers.get("CF-Connecting-IP") ?? "";
  const hereEntry = homeNetworkFor(clientAddress);
  return {
    setupComplete: settings.setupComplete,
    databaseReady: env.DB !== undefined,
    mode: settings.accessMode,
    networks: settings.networks,
    caregiver: { enabled: settings.caregiver.enabled, hasPin: settings.caregiver.pin !== null },
    assistant: {
      enabled: settings.assistant.enabled,
      available: env.AI !== undefined,
      model: settings.assistant.model,
      pinnedModel: env.AI_MODEL?.trim() || null,
    },
    here: { entry: hereEntry, saved: hereEntry !== null && settings.networks.some((network) => network.entry === hereEntry) },
    hardening: { turnstile: turnstileSiteKey(env) !== null, cloudflareAccess: accessJwtConfig(env) !== null },
  };
}

export async function adminLoader(request: Request, env: AdminEnv): Promise<AdminLoaderData> {
  const unlocked = await isAdminUnlocked(request, env);
  if (!unlocked) return { unlocked: false };
  // Content is only read after the admin cookie verified.
  // Always fresh: a write clears only its own isolate's cache, and the
  // redirect after it may land on another isolate.
  await importEnvSettings(env);
  const settings = await loadSettings(env, { fresh: true });
  const staysDb = settings.accessMode === "invite" ? env.DB : undefined;
  const origin = new URL(request.url).origin;
  const secret = env.SESSION_SECRET ?? "";
  const [guest, caregiver, stays] = await Promise.all([
    readGuide(env.CONTENT_BUCKET, "guest"),
    readGuide(env.CONTENT_BUCKET, "caregiver"),
    staysDb ? staysWithLinks(staysDb, secret, origin) : Promise.resolve([]),
  ]);
  return {
    unlocked: true,
    guest,
    caregiver,
    access: { mode: settings.accessMode, caregiverEnabled: isCaregiverOn(settings), staysReady: staysDb !== undefined, origin },
    settings: settingsView(request, env, settings),
    stays,
  };
}

async function staysWithLinks(db: D1Database, secret: string, origin: string): Promise<StayView[]> {
  const now = Date.now();
  const stays = await listStays(db);
  const tokens = await Promise.all(stays.map((stay) => stayLinkToken(secret, stay.id)));
  return stays.map((stay, i): StayView => Object.assign(stay, { status: stayStatus(stay, now), link: `${origin}/join/${tokens[i]}` }));
}

const STAYS_OFF_MESSAGE = "Private links need the “Home network + private links” setting.";

async function stayAction(intent: string, form: URLSearchParams, env: AdminEnv) {
  const settings = await loadSettings(env);
  const db = settings.accessMode === "invite" ? env.DB : undefined;
  if (!db) return data({ error: STAYS_OFF_MESSAGE }, { status: 409 });

  if (intent === "create-stay") {
    const draft: StayFormInput = {
      label: form.get("label") ?? "",
      startsOn: form.get("startsOn") ?? "",
      endsOn: form.get("endsOn") ?? "",
    };
    const parsed = StayFormSchema.safeParse(draft);
    if (!parsed.success) {
      const stayErrors: StayFormErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as keyof StayFormInput | undefined;
        if (field && !stayErrors[field]) stayErrors[field] = issue.message;
      }
      return data({ error: "The stay wasn't created.", stayErrors, stayDraft: draft }, { status: 400 });
    }
    const stay = await createStay(db, parsed.data);
    return redirect(`/admin?view=stays&created=${stay.id}`, { status: 303 });
  }

  const id = form.get("id") ?? "";
  if (intent === "revoke-stay") await revokeStay(db, id);
  else await deleteStay(db, id);
  return redirect("/admin?view=stays", { status: 303 });
}

const STAY_INTENTS = new Set(["create-stay", "revoke-stay", "delete-stay"]);

const toTab = (value: string | null): AdminTab => (value === "caregiver" ? "caregiver" : "guest");

export async function adminAction(request: Request, env: AdminEnv) {
  const keys = adminKeys(env);
  rejectCrossSite(request);

  const { form, files } = await readAdminForm(request);
  const intent = form.get("intent") ?? "unlock";

  if (intent === "unlock") return unlockResponse(request, form, ADMIN_SESSION, keys, "/admin", env);
  if (intent === "lock") return lockResponse(request, ADMIN_SESSION, "/admin");
  const known = intent === "save" || STAY_INTENTS.has(intent) || SETTINGS_INTENTS.has(intent);
  if (!known) return data({ error: "Unknown action" }, { status: 400 });

  // Every change requires a valid admin session, checked on every post.
  const signedIn = await hasValidSession(request, ADMIN_SESSION, keys);
  if (!signedIn) return data({ error: SESSION_EXPIRED_MESSAGE }, { status: 401 });
  if (STAY_INTENTS.has(intent)) return stayAction(intent, form, env);
  if (SETTINGS_INTENTS.has(intent)) return settingsAction(intent, form, env);

  const tab = toTab(form.get("tab"));
  let payload: { guest?: unknown; caregiver?: unknown };
  try {
    const parsed: unknown = JSON.parse(form.get("payload") ?? "");
    if (!parsed || typeof parsed !== "object") throw new Error("not an object");
    payload = parsed as typeof payload;
  } catch {
    return data({ error: "The editor sent an unreadable save. Reload the page and try again." }, { status: 400 });
  }

  // New photos are stored first (their ids are rewritten in the payload), so a
  // rejected save can echo a draft whose photos still preview from /admin/media.
  const uploadIssues = await storePendingImages(env.CONTENT_BUCKET, payload, files);

  const guest = validateGuide("guest", payload.guest);
  const caregiver = validateGuide("caregiver", payload.caregiver);
  const issues: AdminIssue[] = [
    ...uploadIssues,
    ...(guest.ok ? [] : guest.issues.map((i) => ({ guide: "guest" as const, path: i.path.map(pathKey), message: i.message }))),
    ...(caregiver.ok
      ? []
      : caregiver.issues.map((i) => ({ guide: "caregiver" as const, path: i.path.map(pathKey), message: i.message }))),
  ];
  if (!guest.ok || !caregiver.ok || uploadIssues.length > 0) {
    return data(
      {
        error: "Nothing was saved. Fix the highlighted problems and save again.",
        issues: issues.slice(0, 50),
        draft: { guest: payload.guest ?? null, caregiver: payload.caregiver ?? null },
        tab: issues[0]?.guide ?? tab,
      },
      { status: 400 },
    );
  }

  await Promise.all([
    writeGuide(env.CONTENT_BUCKET, "guest", guest.guide),
    writeGuide(env.CONTENT_BUCKET, "caregiver", caregiver.guide),
  ]);
  try {
    const usedImages = imageIdsOf(guest.guide, caregiver.guide);
    await deleteUnusedImages(env.CONTENT_BUCKET, usedImages);
  } catch (err) {
    // The save itself succeeded; leftovers are cleaned up after the next one.
    console.error("admin: photo cleanup failed", err instanceof Error ? err.message : String(err));
  }
  // The interview's save, during setup, moves on to the last step.
  if (form.get("next") === "setup") return redirect("/admin?view=setup&step=done", { status: 303 });
  return redirect(`/admin?saved=1&tab=${tab}`, { status: 303 });
}

/**
 * The save form is multipart (it can carry photos); unlock and lock are
 * urlencoded. Text fields come back as URLSearchParams either way, and photo
 * files (field `photos`) as a list. Oversized or unreadable bodies read as an
 * empty form.
 */
async function readAdminForm(request: Request): Promise<{ form: URLSearchParams; files: File[] }> {
  const type = (request.headers.get("Content-Type") ?? "").toLowerCase();
  if (!type.startsWith("multipart/form-data")) {
    const form = await readForm(request, MAX_BODY_LENGTH);
    return { form, files: [] };
  }

  const empty = { form: new URLSearchParams(), files: [] };
  const declared = Number(request.headers.get("Content-Length") ?? Number.NaN);
  if (!Number.isFinite(declared) || declared > MAX_MULTIPART_LENGTH) return empty;
  let body: FormData;
  try {
    body = await request.formData();
  } catch {
    return empty;
  }
  const form = new URLSearchParams();
  const files: File[] = [];
  for (const [name, value] of body) {
    if (typeof value === "string") {
      if (!form.has(name) && value.length <= MAX_BODY_LENGTH) form.set(name, value);
    } else if (name === "photos") {
      files.push(value);
    }
  }
  return { form, files };
}

function pathKey(key: PropertyKey): string | number {
  return typeof key === "number" ? key : String(key);
}
