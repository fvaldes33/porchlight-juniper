/**
 * Server-side logic behind the caregiver routes. Kept out of the route modules
 * so it can be unit-tested with plain Request objects in `bun test`.
 *
 *   /caregiver               layout loader  -> sidebar nav (titles only)
 *   /caregiver (index)       overview loader -> emergency info + section list
 *   /caregiver/section/:id   section loader -> one section
 *   POST /caregiver          action: intent=unlock (PIN) | intent=lock
 *
 * Every loader returns `{ unlocked: false }` and NOTHING else unless the
 * signed `cg_session` cookie verifies, and only then reads caregiver content
 * from the store. The caregiver guide is opt-in (Settings → Caregiver guide:
 * on, with a PIN; settings.server.ts): when it's off every caregiver route is
 * a 404. A PIN without SESSION_SECRET -> 503 (fail closed).
 */
import { data } from "react-router";
import type { CaregiverGuide, SectionLink, SectionSummary, Section } from "~/content/schema";
import { findSection, readGuide, toLink, toSummary, type ContentBucket } from "./content-store.server";
import {
  hasValidSession,
  lockResponse,
  readForm,
  rejectCrossSite,
  requireKeys,
  unlockResponse,
  type PinGuardEnv,
} from "./pin-gate.server";
import { CAREGIVER_SESSION } from "./session.server";
import { loadSettings, pinFingerprint, verifyPin, type SettingsEnv } from "./settings.server";

export interface CaregiverEnv extends PinGuardEnv, SettingsEnv {
  SESSION_SECRET?: string;
  CONTENT_BUCKET?: ContentBucket;
}

export type GetCaregiverGuide = () => Promise<CaregiverGuide>;

export const NOT_CONFIGURED_MESSAGE = "Caregiver guide not configured";
export { CROSS_SITE_MESSAGE, INCORRECT_CODE } from "./pin-gate.server";

/** The PIN, intent, next path and (with Turnstile) its token, which can run to ~2k characters. */
const MAX_BODY_LENGTH = 4096;
const NEXT_PATTERN = /^\/caregiver(?:\/section\/[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

type Locked = { unlocked: false };
const LOCKED: Locked = { unlocked: false };

export type CaregiverLayoutData = Locked | { unlocked: true; nav: { title: string; sections: SectionLink[] } };
export type CaregiverOverviewData =
  | Locked
  | {
      unlocked: true;
      guide: Omit<CaregiverGuide, "sections"> & { sections: SectionSummary[] };
    };
export type CaregiverSectionData =
  | Locked
  | { unlocked: true; guideTitle: string; section: Section; prev: SectionLink | null; next: SectionLink | null };

const defaultGetter = (env: CaregiverEnv): GetCaregiverGuide => () => readGuide(env.CONTENT_BUCKET, "caregiver");

/** The session keys (signed over the PIN's fingerprint) and the PIN check. 404 when the guide is off. */
async function caregiverKeys(env: CaregiverEnv) {
  const { caregiver } = await loadSettings(env);
  const pin = caregiver.enabled ? caregiver.pin : null;
  if (!pin) throw data("Not found", { status: 404 });
  return {
    keys: requireKeys(pinFingerprint(pin), env.SESSION_SECRET, NOT_CONFIGURED_MESSAGE),
    verify: (submitted: string) => verifyPin(submitted, pin),
  };
}

/** Throws 404 when the caregiver guide is off, 503 when half-configured; true only with a valid session. */
export async function isCaregiverUnlocked(request: Request, env: CaregiverEnv): Promise<boolean> {
  const { keys } = await caregiverKeys(env);
  return hasValidSession(request, CAREGIVER_SESSION, keys);
}

export async function caregiverLayoutLoader(
  request: Request,
  env: CaregiverEnv,
  getGuide: GetCaregiverGuide = defaultGetter(env),
): Promise<CaregiverLayoutData> {
  const unlocked = await isCaregiverUnlocked(request, env);
  if (!unlocked) return LOCKED;
  const guide = await getGuide(); // only read after the cookie check passed
  return { unlocked: true, nav: { title: guide.title, sections: guide.sections.map(toLink) } };
}

export async function caregiverOverviewLoader(
  request: Request,
  env: CaregiverEnv,
  getGuide: GetCaregiverGuide = defaultGetter(env),
): Promise<CaregiverOverviewData> {
  const unlocked = await isCaregiverUnlocked(request, env);
  if (!unlocked) return LOCKED;
  const { sections, ...rest } = await getGuide();
  return { unlocked: true, guide: { ...rest, sections: sections.map(toSummary) } };
}

export async function caregiverSectionLoader(
  request: Request,
  env: CaregiverEnv,
  id: string | undefined,
  getGuide: GetCaregiverGuide = defaultGetter(env),
): Promise<CaregiverSectionData> {
  const unlocked = await isCaregiverUnlocked(request, env);
  if (!unlocked) return LOCKED;
  const guide = await getGuide();
  const found = findSection(guide.sections, id);
  if (!found) throw data("Section not found", { status: 404 });
  return { unlocked: true, guideTitle: guide.title, ...found };
}

export async function caregiverAction(request: Request, env: CaregiverEnv) {
  const { keys, verify } = await caregiverKeys(env);
  rejectCrossSite(request);

  const form = await readForm(request, MAX_BODY_LENGTH);
  const intent = form.get("intent") ?? "unlock";

  if (intent === "lock") return lockResponse(request, CAREGIVER_SESSION, "/");
  if (intent !== "unlock") return data({ error: "Unknown action" }, { status: 400 });

  const next = form.get("next") ?? "";
  return unlockResponse(request, form, CAREGIVER_SESSION, keys, NEXT_PATTERN.test(next) ? next : "/caregiver", env, verify);
}
