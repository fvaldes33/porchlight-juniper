/**
 * The /admin posts that change site settings (Settings page) and walk the
 * setup wizard. Each runs only after adminAction verified the admin session.
 *
 *   set-access      mode                  -> settings.access_mode
 *   add-network     label, entry          -> networks (canonical entry, no duplicates)
 *   remove-network  id
 *   set-caregiver   enabled, pin, confirm -> caregiver guide on/off and its PIN
 *   set-assistant   enabled, model        -> the house assistant on/off and its model
 *   setup-house     title, wifi.*         -> the guest guide's title and Wi-Fi card
 *   setup-content   choice                -> sample guides, blank guides, or the interview
 *   finish-setup                          -> setup_complete = true: the guide opens
 *
 * Every form is a real HTML post; its own hidden `next` (a view name) says
 * where to go after. Invalid input comes back as 400 with field messages.
 */
import { data, redirect } from "react-router";

import { SetupHouseSchema } from "~/content/schema";
import { defaultGuide, readGuide, writeGuide, type ContentBucket } from "./content-store.server";
import {
  AccessModeSchema,
  AssistantModelSchema,
  caregiverSettingsSchema,
  ContentStartSchema,
  NetworkFormSchema,
  toSetupStep,
  type AccessMode,
  type SettingsRejection,
  type SetupStep,
} from "./settings-form";
import {
  addNetwork,
  caregiverPinColumns,
  loadSettings,
  removeNetwork,
  saveSettings,
  type SettingsEnv,
} from "./settings.server";

export interface AdminSettingsEnv extends SettingsEnv {
  CONTENT_BUCKET?: ContentBucket;
}

export const SETTINGS_INTENTS = new Set([
  "set-access",
  "add-network",
  "remove-network",
  "set-caregiver",
  "set-assistant",
  "setup-house",
  "setup-content",
  "finish-setup",
]);

export const DATABASE_MISSING_MESSAGE = "Settings need the D1 database (the DB binding in wrangler.jsonc).";

interface FieldIssue {
  path: readonly PropertyKey[];
  message: string;
}

function fieldErrors(issues: readonly FieldIssue[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const field = issue.path.map(String).join(".");
    errors[field] ??= issue.message;
  }
  return errors;
}

function reject(intent: string, form: URLSearchParams, error: string, errors: Record<string, string> = {}) {
  const values = Object.fromEntries([...form].filter(([name]) => name !== "pin" && name !== "confirm"));
  const rejection: SettingsRejection = { error, settingsForm: intent, fieldErrors: errors, values };
  return data(rejection, { status: 400 });
}

/** Where a settings form goes back to: Settings, or a setup step. */
function after(form: URLSearchParams, setupStep?: SetupStep) {
  const next = form.get("next");
  if (next === "setup") {
    const step = setupStep ?? toSetupStep(form.get("step"));
    return redirect(`/admin?view=setup&step=${step}`, { status: 303 });
  }
  return redirect("/admin?view=settings&saved=1", { status: 303 });
}

const isOn = (value: string | null) => value === "on" || value === "true";

export async function settingsAction(intent: string, form: URLSearchParams, env: AdminSettingsEnv) {
  const d1 = env.DB;
  if (!d1) return data({ error: DATABASE_MISSING_MESSAGE }, { status: 503 });
  const withDb = { ...env, DB: d1 };

  switch (intent) {
    case "set-access": {
      const mode = AccessModeSchema.safeParse(form.get("mode"));
      if (!mode.success) return reject(intent, form, "Pick who can open the guide.");
      const accessMode: AccessMode = mode.data;
      await saveSettings(withDb, { accessMode });
      return after(form);
    }

    case "add-network": {
      const parsed = NetworkFormSchema.safeParse({ label: form.get("label") ?? "", entry: form.get("entry") ?? "" });
      if (!parsed.success) return reject(intent, form, "The network wasn't added.", fieldErrors(parsed.error.issues));
      // Networks are read along with the settings row: make sure it exists
      // (a fresh install has none until its first settings save).
      await saveSettings(withDb, {});
      const result = await addNetwork(d1, parsed.data.label, parsed.data.entry);
      if (!result.ok) {
        const message = {
          invalid: "Enter an IP address or range.",
          duplicate: "That network is already on the list.",
          full: "That's the most networks the guide keeps. Remove one first.",
        }[result.reason];
        return reject(intent, form, "The network wasn't added.", { entry: message });
      }
      return after(form);
    }

    case "remove-network": {
      await removeNetwork(d1, form.get("id") ?? "");
      return after(form);
    }

    case "set-caregiver": {
      const settings = await loadSettings(env, { fresh: true });
      const hasStoredPin = settings.source === "database" && settings.caregiver.pin !== null;
      const posted = { enabled: isOn(form.get("enabled")), pin: form.get("pin") ?? "", confirm: form.get("confirm") ?? "" };
      const parsed = caregiverSettingsSchema(hasStoredPin).safeParse(posted);
      if (!parsed.success) return reject(intent, form, "The caregiver guide wasn't saved.", fieldErrors(parsed.error.issues));
      const { enabled, pin } = parsed.data;
      if (pin === "") {
        await saveSettings(withDb, { caregiverEnabled: enabled });
        return after(form);
      }
      const pinColumns = await caregiverPinColumns(pin);
      await saveSettings(withDb, { caregiverEnabled: enabled, ...pinColumns });
      return after(form);
    }

    case "set-assistant": {
      const assistantEnabled = isOn(form.get("enabled"));
      // No model field when AI_MODEL pins it: the switch alone is saved.
      const postedModel = form.get("model");
      if (postedModel === null) {
        await saveSettings(withDb, { assistantEnabled });
        return after(form);
      }
      const model = AssistantModelSchema.safeParse(postedModel);
      if (!model.success) return reject(intent, form, "Pick one of the listed models.", { model: "Pick one of the listed models." });
      await saveSettings(withDb, { assistantEnabled, assistantModel: model.data });
      return after(form);
    }

    case "setup-house": {
      const draft = { title: form.get("title") ?? "", wifi: { network: form.get("wifi.network") ?? "", password: form.get("wifi.password") ?? "" } };
      const parsed = SetupHouseSchema.safeParse(draft);
      if (!parsed.success) return reject(intent, form, "Check the highlighted fields.", fieldErrors(parsed.error.issues));
      const guest = await readGuide(env.CONTENT_BUCKET, "guest");
      const wifi = { ...guest.wifi, ...parsed.data.wifi };
      await writeGuide(env.CONTENT_BUCKET, "guest", { ...guest, title: parsed.data.title, wifi });
      return after(form, "access");
    }

    case "setup-content": {
      const choice = ContentStartSchema.safeParse(form.get("choice"));
      if (!choice.success) return reject(intent, form, "Pick how to fill in the guide.");
      if (choice.data === "blank") await writeBlankGuides(env.CONTENT_BUCKET);
      if (choice.data === "interview") return redirect("/admin?view=interview", { status: 303 });
      return after(form, "done");
    }

    case "finish-setup": {
      await saveSettings(withDb, { setupComplete: true });
      return redirect("/admin?view=sign&welcome=1", { status: 303 });
    }

    default:
      return data({ error: "Unknown action" }, { status: 400 });
  }
}

/** Empties both guides' sections, keeping the title and Wi-Fi from the first step. */
async function writeBlankGuides(bucket: ContentBucket | undefined) {
  const guest = await readGuide(bucket, "guest");
  const caregiver = defaultGuide("caregiver");
  await Promise.all([
    writeGuide(bucket, "guest", { ...guest, subtitle: "", sections: [] }),
    writeGuide(bucket, "caregiver", { ...caregiver, subtitle: "", emergencyAddress: undefined, emergencyNote: undefined, sections: [] }),
  ]);
}
