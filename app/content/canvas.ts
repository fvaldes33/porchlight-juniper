/**
 * "Ask the house" canvas: the block registry the assistant composes answers
 * from (the pattern from francovaldes.dev's canvas-document.ts, rebuilt from
 * this guide's own signs).
 *
 * Two shapes per document:
 *   - `CanvasRequest` is what the model sends (the `showOnCanvas` tool input).
 *     Blocks that show guide data only POINT at it: `{ type: "wifi" }`,
 *     `{ type: "facts", section: "kitchen-coffee" }`, `{ type: "photos",
 *     ids: [...] }`. The model never types a phone number, code or password.
 *   - `CanvasDocument` is what the browser renders. The server fills every
 *     pointer from the guide the asker may read (app/lib/ask/resolve.server.ts)
 *     and drops pointers that don't resolve.
 *
 * Schemas and types only: no content (this module is shared with the client).
 */
import * as z from "zod";
import type { IconName } from "./icons";
import type { QuickFactSchema, SectionImageSchema } from "./schema";

const line = (max: number) => z.string().trim().min(1).max(max);

// ---------------------------------------------------------------------------
// Model-facing blocks (tool input)

export const AnswerBlock = z
  .object({
    type: z.literal("answer"),
    title: line(90).describe("The answer as a short sign headline, e.g. 'Quiet hours start at 10 pm'"),
    text: line(700).optional().describe("1-3 plain sentences of supporting detail"),
  })
  .describe("Headline answer. Usually the first block.");

export const StepsBlock = z
  .object({
    type: z.literal("steps"),
    title: line(90),
    steps: z.array(line(280)).min(1).max(12).describe("One action per step, in order, taken from the guide"),
  })
  .describe("Numbered how-to steps.");

export const ChecklistBlock = z
  .object({
    type: z.literal("checklist"),
    title: line(90),
    items: z.array(line(200)).min(1).max(16),
  })
  .describe("Tickable checklist (checkout, bedtime, before leaving).");

export const NoteBlock = z
  .object({
    type: z.literal("note"),
    tone: z.enum(["tip", "warning", "danger"]),
    title: line(90).optional(),
    text: line(500),
  })
  .describe("A tip, a warning, or a safety-critical danger notice.");

export const WifiBlock = z.object({ type: z.literal("wifi") }).describe("The guest Wi-Fi sign with network and password (filled in for you).");

export const FactsBlock = z
  .object({
    type: z.literal("facts"),
    section: line(48).describe("Section id from the guide"),
    labels: z.array(line(60)).max(12).optional().describe("Only these quick-fact labels (exact). Omit for all of the section's facts."),
  })
  .describe("Quick facts from a section (phone numbers become call buttons, codes become copy buttons). Filled in for you.");

export const PhotosBlock = z
  .object({
    type: z.literal("photos"),
    ids: z.array(line(40)).min(1).max(4).describe("Photo ids from the guide"),
  })
  .describe("Photos from the guide, by id.");

export const SectionBlock = z
  .object({
    type: z.literal("section"),
    section: line(48).describe("Section id from the guide"),
  })
  .describe("A card linking to the full guide page.");

export const EmergencyBlock = z
  .object({ type: z.literal("emergency") })
  .describe("Caregiver guide only: the emergency placard (Call 911, the address to read to dispatch).");

export const CanvasRequestBlock = z.discriminatedUnion("type", [
  AnswerBlock,
  StepsBlock,
  ChecklistBlock,
  NoteBlock,
  WifiBlock,
  FactsBlock,
  PhotosBlock,
  SectionBlock,
  EmergencyBlock,
]);

export const CanvasRequestSchema = z.object({
  title: line(80).describe("A short title for this answer, shown above the blocks"),
  blocks: z.array(CanvasRequestBlock).min(1).max(7),
});

export type CanvasRequest = z.infer<typeof CanvasRequestSchema>;
export type CanvasRequestBlockType = z.infer<typeof CanvasRequestBlock>["type"];

// ---------------------------------------------------------------------------
// Rendered blocks (server-resolved, sent to the browser)

export type GuideArea = "guest" | "caregiver";

export interface ResolvedPhoto extends z.infer<typeof SectionImageSchema> {
  src: string;
}

export type CanvasBlock =
  | z.infer<typeof AnswerBlock>
  | z.infer<typeof StepsBlock>
  | z.infer<typeof ChecklistBlock>
  | z.infer<typeof NoteBlock>
  | { type: "wifi"; network: string; password: string; note?: string }
  | { type: "facts"; title: string; href: string; facts: z.infer<typeof QuickFactSchema>[] }
  | { type: "photos"; photos: ResolvedPhoto[] }
  | { type: "section"; id: string; title: string; summary?: string; icon?: IconName; href: string }
  | { type: "emergency"; address?: string; note?: string };

export interface CanvasDocument {
  title: string;
  blocks: CanvasBlock[];
}

/** Data parts streamed next to the chat messages. */
export interface FollowUp {
  label: string;
  prompt: string;
}

export type CanvasActivity = { state: "idle" } | { state: "pending" } | { state: "ready" };

export const FollowUpsSchema = z.object({
  prompts: z
    .array(z.object({ label: line(40).describe("Chip text"), prompt: line(160).describe("The question it asks") }))
    .min(2)
    .max(4),
});
