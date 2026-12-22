/**
 * The /admin editor's form model (react-hook-form values) and the glue
 * between it, the server's echoed drafts/issues, and the saved JSON.
 *
 * Validation is NOT defined here: the form resolves with
 * `zodResolver(AdminContentSchema)`, the very schemas the server validates
 * with (app/content/schema.ts). Field-array identity (React keys, @dnd-kit
 * ids) comes from react-hook-form's `useFieldArray` ids, not from the data.
 */
import { set, type FieldErrors } from "react-hook-form";
import type * as z from "zod";

import type { AdminContentSchema, CaregiverGuide, GuestGuide, Section } from "~/content/schema";

export type GuideTab = "guest" | "caregiver";

/**
 * The form's values ARE the schema's input type, so `zodResolver(AdminContentSchema)`
 * plugs in without casts. `toFormValues` still normalizes optional strings to ""
 * and lists to [] (valid input), so controls are always controlled.
 */
export type AdminFormValues = z.input<typeof AdminContentSchema>;
type FormSection = AdminFormValues["guest"]["sections"][number];
type FormFact = NonNullable<FormSection["quickFacts"]>[number];
export type FormImage = NonNullable<FormSection["images"]>[number];
/** What zodResolver hands to onValid (trimmed, validated). */
export type AdminFormOutput = z.output<typeof AdminContentSchema>;

export interface AdminIssueView {
  guide: GuideTab;
  path: (string | number)[];
  message: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

function toFormSections(value: unknown): FormSection[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isObject).map((s) => ({
    id: str(s.id),
    title: str(s.title),
    icon: (typeof s.icon === "string" ? s.icon : undefined) as Section["icon"],
    summary: str(s.summary),
    body: str(s.body),
    quickFacts: (Array.isArray(s.quickFacts) ? s.quickFacts : []).filter(isObject).map((f) => ({
      label: str(f.label),
      value: str(f.value),
      tel: f.tel === true,
      copyable: f.copyable === true,
    })),
    images: (Array.isArray(s.images) ? s.images : []).filter(isObject).map((img) => ({
      id: str(img.id),
      alt: str(img.alt),
      caption: str(img.caption),
      width: typeof img.width === "number" ? img.width : 1,
      height: typeof img.height === "number" ? img.height : 1,
    })),
  }));
}

/**
 * Default values for the editor: the saved guides, or (after a rejected save)
 * the draft the action echoed back, read leniently since it failed validation.
 */
export function toFormValues(
  saved: { guest: GuestGuide; caregiver: CaregiverGuide },
  draft?: { guest: unknown; caregiver: unknown },
): AdminFormValues {
  const g = isObject(draft?.guest) ? draft.guest : (saved.guest as unknown as Record<string, unknown>);
  const c = isObject(draft?.caregiver) ? draft.caregiver : (saved.caregiver as unknown as Record<string, unknown>);
  const wifi = isObject(g.wifi) ? g.wifi : {};
  return {
    guest: {
      title: str(g.title),
      subtitle: str(g.subtitle),
      wifi: { network: str(wifi.network), password: str(wifi.password), note: str(wifi.note) },
      sections: toFormSections(g.sections),
    },
    caregiver: {
      title: str(c.title),
      subtitle: str(c.subtitle),
      emergencyAddress: str(c.emergencyAddress),
      emergencyNote: str(c.emergencyNote),
      sections: toFormSections(c.sections),
    },
  };
}

export const emptySection = (id: string): FormSection => ({
  id,
  title: "New section",
  icon: "file-text",
  summary: "",
  body: "",
  quickFacts: [],
  images: [],
});

export const emptyFact = (): FormFact => ({ label: "", value: "", tel: false, copyable: false });

const optional = (s: string | undefined) => (s && s.trim() !== "" ? s : undefined);

function cleanSections(sections: AdminFormOutput["guest"]["sections"]): Section[] {
  return sections.map(({ quickFacts = [], images = [], summary, icon, ...rest }) => ({
    ...rest,
    icon: icon || undefined,
    summary: optional(summary),
    images: images.map(({ caption, ...image }) => ({ ...image, caption: optional(caption) })),
    quickFacts: quickFacts.map(({ tel, copyable, ...fact }) => ({
      ...fact,
      ...(tel ? { tel: true } : {}),
      ...(copyable ? { copyable: true } : {}),
    })),
  }));
}

/** The JSON the /admin action receives (validated again with zod on the server). */
export function toPayload({ guest, caregiver }: AdminFormOutput) {
  return {
    guest: {
      title: guest.title,
      subtitle: guest.subtitle,
      wifi: { network: guest.wifi.network, password: guest.wifi.password, note: optional(guest.wifi.note) },
      sections: cleanSections(guest.sections),
    },
    caregiver: {
      title: caregiver.title,
      subtitle: caregiver.subtitle,
      emergencyAddress: optional(caregiver.emergencyAddress),
      emergencyNote: optional(caregiver.emergencyNote),
      sections: cleanSections(caregiver.sections),
    },
  };
}

const ARRAY_FIELDS = new Set(["sections", "quickFacts", "images"]);

/**
 * Server-side zod issues -> react-hook-form errors, so they show up in the
 * same FormMessage slots as client-side ones (and render during SSR).
 * List-level issues go to `<list>.root`, react-hook-form's slot for field arrays.
 */
export function toFieldErrors(issues: AdminIssueView[]): FieldErrors<AdminFormValues> | undefined {
  if (issues.length === 0) return undefined;
  const errors: Record<string, unknown> = {};
  const seen = new Set<string>();
  for (const issue of issues) {
    const segments: (string | number)[] = [issue.guide, ...issue.path];
    const last = segments.at(-1);
    if (typeof last === "string" && ARRAY_FIELDS.has(last)) segments.push("root");
    const path = segments.join(".");
    if (seen.has(path)) continue; // first message per field wins
    seen.add(path);
    set(errors, path, { type: "server", message: issue.message });
  }
  return errors as FieldErrors<AdminFormValues>;
}

export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
}

export function uniqueId(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const root = base && base !== "overview" ? base : "section";
  if (!used.has(root)) return root;
  for (let n = 2; ; n++) if (!used.has(`${root}-${n}`)) return `${root}-${n}`;
}
