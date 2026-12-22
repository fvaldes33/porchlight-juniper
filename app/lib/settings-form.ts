/**
 * The settings and setup forms in /admin, shared by the browser
 * (react-hook-form + zodResolver) and the server actions, which parse the
 * posted forms with the same schemas and stay authoritative.
 *
 * Holds no secrets and no guide content: safe to ship to the client.
 */
import * as z from "zod/mini";

import { normalizeEntry } from "./ip";
import { MAX_PIN_LENGTH } from "./pin-form";

z.config({ jitless: true });

export type AccessMode = "network" | "invite" | "public";
export const ACCESS_MODES = ["network", "invite", "public"] as const satisfies readonly AccessMode[];

export const SETTINGS_LIMITS = { networks: 20, networkLabel: 60, minPin: 4 } as const;

export const AccessModeSchema = z.enum(ACCESS_MODES);

/** What each mode means, for the settings page and the setup wizard. */
export const ACCESS_MODE_INFO: Record<AccessMode, { label: string; description: string }> = {
  network: { label: "Home network only", description: "Anyone on your Wi-Fi can open it. Nobody else can." },
  invite: { label: "Home network + private links", description: "Your Wi-Fi, plus a private link per stay that works from the day before check-in to the day after check-out." },
  public: { label: "Anyone with the address", description: "No network check. The caregiver guide and the editor still need their PINs." },
};

/**
 * The models the house assistant can run on, picked in Settings. Only ones
 * tested with the assistants' tools are listed; AI_MODEL (a Worker var) can
 * still name any other. The first is the default. Catalog models
 * ("<vendor>/<model>") go through AI Gateway and spend Unified Billing credits.
 */
export const ASSISTANT_MODELS = [
  { id: "@cf/zai-org/glm-5.3", label: "GLM 5.3 (Workers AI)", paid: false },
  { id: "openai/gpt-6-luna", label: "GPT-6 Luna (OpenAI)", paid: true },
  { id: "anthropic/claude-haiku-5.5", label: "Claude Haiku 5.5 (Anthropic)", paid: true },
] as const;
export type AssistantModelId = (typeof ASSISTANT_MODELS)[number]["id"];
export const DEFAULT_ASSISTANT_MODEL: AssistantModelId = ASSISTANT_MODELS[0].id;
export const AssistantModelSchema = z.enum(ASSISTANT_MODELS.map((model) => model.id) as [AssistantModelId, ...AssistantModelId[]]);

/** The setup wizard's steps, in order (/admin?view=setup&step=…). */
export const SETUP_STEPS = ["house", "access", "caregiver", "content", "done"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
export const toSetupStep = (value: string | null): SetupStep => SETUP_STEPS.find((step) => step === value) ?? SETUP_STEPS[0];

/** The setup step each settings form is shown on (a rejected post re-renders that step). */
export const SETUP_STEP_OF_FORM: Record<string, SetupStep> = {
  "setup-house": "house",
  "add-network": "access",
  "remove-network": "access",
  "set-access": "access",
  "set-caregiver": "caregiver",
  "setup-content": "content",
};

/** A rejected settings post: which form, its field messages and what was typed (never a PIN). */
export interface SettingsRejection {
  error: string;
  settingsForm: string;
  fieldErrors: Record<string, string>;
  values: Record<string, string>;
}

/** Setup's "fill in the guide" step. */
export const CONTENT_START_CHOICES = ["sample", "blank", "interview"] as const;
export type ContentStart = (typeof CONTENT_START_CHOICES)[number];
export const ContentStartSchema = z.enum(CONTENT_START_CHOICES);

export const NetworkFormSchema = z.object({
  label: z.string().check(
    z.trim(),
    z.minLength(1, "Name it, like “Home” or “Upstairs extender”"),
    z.maxLength(SETTINGS_LIMITS.networkLabel, `At most ${SETTINGS_LIMITS.networkLabel} characters`),
  ),
  entry: z.string().check(
    z.trim(),
    z.minLength(1, "Enter an address"),
    z.refine((value) => normalizeEntry(value) !== null, "Enter an IP address or range, like 203.0.113.10 or 2001:db8:1:2::/64"),
  ),
});
export type NetworkFormInput = z.input<typeof NetworkFormSchema>;

/**
 * The caregiver guide's switch and code. A code is required only when the
 * guide is being turned on and none is stored yet; leaving it blank keeps the
 * stored one. The client passes `hasStoredPin` from the loader, the server
 * from the database.
 */
export function caregiverSettingsSchema(hasStoredPin: boolean) {
  return z
    .object({
      enabled: z.boolean(),
      pin: z.string().check(z.trim(), z.maxLength(MAX_PIN_LENGTH, `At most ${MAX_PIN_LENGTH} characters`)),
      confirm: z.string().check(z.trim()),
    })
    .check(
      z.refine((v) => !(v.enabled && !hasStoredPin && v.pin === ""), { message: "Choose a code for caregivers", path: ["pin"] }),
      z.refine((v) => v.pin === "" || v.pin.length >= SETTINGS_LIMITS.minPin, {
        message: `Use at least ${SETTINGS_LIMITS.minPin} characters`,
        path: ["pin"],
      }),
      z.refine((v) => v.pin === v.confirm, { message: "The two codes don't match", path: ["confirm"] }),
    );
}
export type CaregiverSettingsInput = z.input<ReturnType<typeof caregiverSettingsSchema>>;
