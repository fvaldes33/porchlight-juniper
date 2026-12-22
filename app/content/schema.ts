/**
 * zod schemas for everything stored in the CONTENT_BUCKET (guest.json and
 * caregiver.json). Used on every read AND write (app/lib/content-store.server.ts)
 * and by the /admin action.
 *
 * The /admin editor also uses these runtime schemas in the browser (through
 * react-hook-form's zodResolver) for instant inline validation, so this file
 * must stay free of content and secrets: schemas and limits only. Seed
 * content lives in *.server.ts and never reaches the client bundle. The
 * server re-validates every write and stays authoritative.
 */
import * as z from "zod";
import { ICON_NAMES } from "./icons";

// No `new Function` fast path: production pages have a strict CSP (no 'unsafe-eval'),
// and even zod's guarded eval probe is reported as a CSP violation in the browser.
z.config({ jitless: true });

export const LIMITS = {
  idLength: 48,
  title: 80,
  subtitle: 300,
  summary: 280,
  body: 20_000,
  factLabel: 60,
  factValue: 300,
  factsPerSection: 30,
  sections: 40,
  wifiField: 120,
  note: 500,
  address: 300,
  imagesPerSection: 8,
  imageAlt: 200,
  imageCaption: 200,
  imageDimension: 8000,
} as const;

/**
 * Section photos. A stored image id is `img_` + 16 lowercase letters/digits
 * (the R2 object `media/<id>`). While the admin editor has a photo that is not
 * saved yet it uses a `new_` id; the save action stores the file and swaps in
 * a real id, so saved guides only ever contain `img_` ids.
 */
export const IMAGE_ID_PATTERN = /^img_[a-z0-9]{16}$/;
export const PENDING_IMAGE_ID_PATTERN = /^new_[a-z0-9]{8,32}$/;

/** Reserved because `/section/overview`-style URLs would be ambiguous with the overview pages. */
export const RESERVED_SECTION_IDS = ["overview"] as const;

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const IconNameSchema = z.enum(ICON_NAMES);

const text = (max: number, label: string) =>
  z.string().trim().min(1, `${label} is required`).max(max, `${label} must be at most ${max} characters`);
const optionalText = (max: number, label: string) =>
  z.string().trim().max(max, `${label} must be at most ${max} characters`).optional();

export const QuickFactSchema = z.object({
  label: text(LIMITS.factLabel, "Label"),
  value: text(LIMITS.factValue, "Value"),
  tel: z.boolean().optional(),
  copyable: z.boolean().optional(),
});

export const SectionImageSchema = z.object({
  id: z
    .string()
    .refine((id) => IMAGE_ID_PATTERN.test(id) || PENDING_IMAGE_ID_PATTERN.test(id), { message: "Unknown photo" }),
  alt: text(LIMITS.imageAlt, "Alt text"),
  caption: optionalText(LIMITS.imageCaption, "Caption"),
  width: z.number().int().min(1).max(LIMITS.imageDimension),
  height: z.number().int().min(1).max(LIMITS.imageDimension),
});

export const SectionSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1, "ID is required")
    .max(LIMITS.idLength, `ID must be at most ${LIMITS.idLength} characters`)
    .regex(SLUG_PATTERN, "ID must be a URL slug: lowercase letters, numbers and single dashes")
    .refine((id) => !(RESERVED_SECTION_IDS as readonly string[]).includes(id), {
      message: `"overview" is reserved`,
    }),
  title: text(LIMITS.title, "Title"),
  icon: IconNameSchema.optional(),
  summary: optionalText(LIMITS.summary, "Summary"),
  body: z.string().max(LIMITS.body, `Body must be at most ${LIMITS.body} characters`),
  quickFacts: z.array(QuickFactSchema).max(LIMITS.factsPerSection, `At most ${LIMITS.factsPerSection} quick facts`).optional(),
  images: z.array(SectionImageSchema).max(LIMITS.imagesPerSection, `At most ${LIMITS.imagesPerSection} photos`).optional(),
});

const SectionsSchema = z
  .array(SectionSchema)
  .max(LIMITS.sections, `At most ${LIMITS.sections} sections`)
  .superRefine(
    (sections, ctx) => {
      const seen = new Set<string>();
      sections.forEach((s, i) => {
        const id = typeof s === "object" && s !== null && typeof s.id === "string" ? s.id.trim() : undefined;
        if (!id) return;
        if (seen.has(id)) ctx.addIssue({ code: "custom", message: `Duplicate section ID "${id}"`, path: [i, "id"] });
        seen.add(id);
      });
    },
    // Also report duplicates when other fields are invalid (so all problems show at once).
    { when: (payload) => Array.isArray(payload.value) },
  );

export const GuestGuideSchema = z.object({
  title: text(LIMITS.title, "Title"),
  subtitle: z.string().trim().max(LIMITS.subtitle, `Subtitle must be at most ${LIMITS.subtitle} characters`),
  wifi: z.object({
    network: text(LIMITS.wifiField, "Wi-Fi network"),
    password: z.string().max(LIMITS.wifiField, `Wi-Fi password must be at most ${LIMITS.wifiField} characters`),
    note: optionalText(LIMITS.note, "Wi-Fi note"),
  }),
  sections: SectionsSchema,
});

export const CaregiverGuideSchema = z.object({
  title: text(LIMITS.title, "Title"),
  subtitle: z.string().trim().max(LIMITS.subtitle, `Subtitle must be at most ${LIMITS.subtitle} characters`),
  emergencyAddress: optionalText(LIMITS.address, "Emergency address"),
  emergencyNote: optionalText(LIMITS.note, "Emergency note"),
  sections: SectionsSchema,
});

/** Setup's first step: the guide's title and the Wi-Fi card (same rules as the guide itself). */
export const SetupHouseSchema = GuestGuideSchema.pick({ title: true, wifi: true });
export type SetupHouseInput = z.input<typeof SetupHouseSchema>;

/** Both guides as the /admin editor submits them (one save writes both). */
export const AdminContentSchema = z.object({
  guest: GuestGuideSchema,
  caregiver: CaregiverGuideSchema,
});

export type QuickFact = z.infer<typeof QuickFactSchema>;
export type SectionImage = z.infer<typeof SectionImageSchema>;
export type Section = z.infer<typeof SectionSchema>;
export type GuestGuide = z.infer<typeof GuestGuideSchema>;
export type CaregiverGuide = z.infer<typeof CaregiverGuideSchema>;

export type GuideKind = "guest" | "caregiver";
export type GuideFor<K extends GuideKind> = K extends "guest" ? GuestGuide : CaregiverGuide;

export const GUIDE_SCHEMAS = {
  guest: GuestGuideSchema,
  caregiver: CaregiverGuideSchema,
} as const;

/** Just what the sidebar needs: no bodies, no facts. */
export interface SectionLink {
  id: string;
  title: string;
  icon?: Section["icon"];
}

export interface SectionSummary extends SectionLink {
  summary?: string;
}

/** "Ask the house" request limits (the chat composer and the /ask handlers). */
/** The editor's assistant (/admin/assist). */
export const ASSIST_LIMITS = {
  /** Characters in the admin's request. */
  request: 2000,
  /** Request body (the whole draft rides along). */
  body: 2_500_000,
} as const;

/** The setup interview (/admin/interview). */
export const INTERVIEW_LIMITS = {
  /** Messages per interview (both sides). */
  messages: 80,
  /** Characters per answer. */
  answer: 4000,
} as const;

export const ASK_LIMITS = {
  /** Messages per conversation (user + assistant). */
  messages: 24,
  /** Characters per user message. */
  question: 1000,
  /** Request body. */
  body: 200_000,
} as const;
