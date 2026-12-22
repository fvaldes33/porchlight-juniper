/**
 * The admin's editing assistant (POST /admin/assist).
 *
 * The admin describes a change in plain words. The model answers with ONE
 * `proposeChanges` call: a short list of structured edits (update a section,
 * add one, replace its quick facts, change settings...). The server applies
 * them to a copy of the editor's current draft and validates the result with
 * the same zod schemas as a save. The browser then loads the proposal into
 * the editor as unsaved changes; nothing is written until the admin presses
 * Save. Photos are never touched.
 */
import { generateText, InvalidToolInputError, NoSuchToolError, stepCountIs, tool, ToolChoiceViolationError } from "ai";
import * as z from "zod";

import { ICON_NAMES } from "~/content/icons";
import { ASSIST_LIMITS, LIMITS, type CaregiverGuide, type GuestGuide, type Section } from "~/content/schema";
import { assistantModel, isAskEnabled, type AskEnv } from "../ask/ask.server";
import { validateGuide } from "../content-store.server";
import { isCrossSite } from "../pin-gate.server";

const GuideName = z.enum(["guest", "caregiver"]).describe("Which guide to change.");
const Fact = z.object({
  label: z.string().max(LIMITS.factLabel),
  value: z.string().max(LIMITS.factValue),
  tel: z.boolean().optional().describe("True for a phone number (tap to call)."),
  copyable: z.boolean().optional().describe("True for something people copy (a code, an address)."),
});
const Icon = z.string().optional().describe(`One of: ${ICON_NAMES.join(", ")}.`);

export const EditSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("updateSection"),
    guide: GuideName,
    id: z.string().describe("The section's id."),
    title: z.string().max(LIMITS.title).optional(),
    summary: z.string().max(LIMITS.summary).optional(),
    body: z.string().max(LIMITS.body).optional().describe("The FULL new Markdown body (it replaces the old one)."),
    icon: Icon,
  }),
  z.object({
    op: z.literal("addSection"),
    guide: GuideName,
    id: z.string().describe("New lowercase-slug id, e.g. laundry."),
    title: z.string().max(LIMITS.title),
    summary: z.string().max(LIMITS.summary).optional(),
    body: z.string().max(LIMITS.body),
    icon: Icon,
    after: z.string().optional().describe("Put it after this section id (default: last)."),
  }),
  z.object({ op: z.literal("removeSection"), guide: GuideName, id: z.string() }),
  z.object({
    op: z.literal("setQuickFacts"),
    guide: GuideName,
    id: z.string().describe("The section's id."),
    facts: z.array(Fact).max(LIMITS.factsPerSection).describe("The FULL new list (it replaces the old one)."),
  }),
  z.object({
    op: z.literal("updateSettings"),
    guide: GuideName,
    title: z.string().max(LIMITS.title).optional(),
    subtitle: z.string().max(LIMITS.subtitle).optional(),
    wifiNetwork: z.string().max(LIMITS.wifiField).optional().describe("Guest guide only."),
    wifiPassword: z.string().max(LIMITS.wifiField).optional().describe("Guest guide only."),
    wifiNote: z.string().max(LIMITS.note).optional().describe("Guest guide only."),
    emergencyAddress: z.string().max(LIMITS.address).optional().describe("Caregiver guide only."),
    emergencyNote: z.string().max(LIMITS.note).optional().describe("Caregiver guide only."),
  }),
]);

export const ProposalSchema = z.object({
  summary: z.string().max(400).describe("One or two sentences for the admin: what you changed."),
  edits: z.array(EditSchema).min(1).max(12),
});

export type Edit = z.infer<typeof EditSchema>;
export type Proposal = z.infer<typeof ProposalSchema>;
export interface Guides {
  guest: GuestGuide;
  caregiver: CaregiverGuide;
}

// ---------------------------------------------------------------------------
// Applying edits (pure; unit-tested)

export interface Applied {
  guides: Guides;
  /** One line per edit, for the admin to review. */
  changes: string[];
  /** Edits that pointed at nothing (unknown section ids). */
  problems: string[];
}

/** The entries of `patch` whose values differ from `before`. */
function changed(before: object, patch: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(patch).filter(([k, v]) => (before as Record<string, unknown>)[k] !== v));
}

const defined = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

const label = (g: "guest" | "caregiver") => (g === "guest" ? "Guest" : "Caregiver");

export function applyEdits(current: Guides, edits: Edit[]): Applied {
  const guides: Guides = structuredClone(current);
  const changes: string[] = [];
  const problems: string[] = [];
  const find = (g: "guest" | "caregiver", id: string) => guides[g].sections.findIndex((s) => s.id === id.trim());

  for (const edit of edits) {
    const sections = guides[edit.guide].sections as Section[];
    switch (edit.op) {
      case "updateSection": {
        const i = find(edit.guide, edit.id);
        if (i === -1) {
          problems.push(`No ${edit.guide} section "${edit.id}"`);
          break;
        }
        const before = sections[i]!;
        const { title, summary, body, icon } = edit;
        const patch = changed(before, defined({ title, summary, body, icon }));
        if (Object.keys(patch).length === 0) break;
        sections[i] = { ...before, ...patch } as Section;
        changes.push(`${label(edit.guide)} › ${sections[i]!.title}: updated ${Object.keys(patch).join(", ")}`);
        break;
      }
      case "addSection": {
        const { title, summary, body, icon, id } = edit;
        const section = { id: id.trim(), title, body, images: [], quickFacts: [], ...defined({ summary, icon }) } as unknown as Section;
        const after = edit.after ? find(edit.guide, edit.after) : -1;
        if (after === -1) sections.push(section);
        else sections.splice(after + 1, 0, section);
        changes.push(`${label(edit.guide)}: new section "${title}"`);
        break;
      }
      case "removeSection": {
        const i = find(edit.guide, edit.id);
        if (i === -1) {
          problems.push(`No ${edit.guide} section "${edit.id}"`);
          break;
        }
        changes.push(`${label(edit.guide)}: removed section "${sections[i]!.title}"`);
        sections.splice(i, 1);
        break;
      }
      case "setQuickFacts": {
        const i = find(edit.guide, edit.id);
        if (i === -1) {
          problems.push(`No ${edit.guide} section "${edit.id}"`);
          break;
        }
        sections[i] = { ...sections[i]!, quickFacts: edit.facts } as Section;
        changes.push(`${label(edit.guide)} › ${sections[i]!.title}: ${edit.facts.length} quick facts`);
        break;
      }
      case "updateSettings": {
        const { title, subtitle } = edit;
        let fields: string[];
        if (edit.guide === "guest") {
          const g = guides.guest;
          const top = changed(g, defined({ title, subtitle }));
          const wifi = changed(g.wifi, defined({ network: edit.wifiNetwork, password: edit.wifiPassword, note: edit.wifiNote }));
          Object.assign(g, top);
          g.wifi = { ...g.wifi, ...wifi };
          fields = [...Object.keys(top), ...Object.keys(wifi).map((k) => `Wi-Fi ${k}`)];
        } else {
          const patch = changed(guides.caregiver, defined({ title, subtitle, emergencyAddress: edit.emergencyAddress, emergencyNote: edit.emergencyNote }));
          Object.assign(guides.caregiver, patch);
          fields = Object.keys(patch);
        }
        if (fields.length) changes.push(`${label(edit.guide)} settings: updated ${fields.join(", ")}`);
        break;
      }
    }
  }
  return { guides, changes, problems };
}

// ---------------------------------------------------------------------------
// The model

/** Photos are summarised as a count: the model can't edit them. */
const strip = (sections: Section[]) => sections.map(({ images, ...rest }) => ({ ...rest, photos: images?.length ?? 0 }));

export function guideJson(guides: Guides): string {
  return JSON.stringify({
    guest: { ...guides.guest, sections: strip(guides.guest.sections) },
    caregiver: { ...guides.caregiver, sections: strip(guides.caregiver.sections) },
  });
}

function systemPrompt(guides: Guides): string {
  return [
    "You help the owner of a house guide edit it. They describe a change; you call proposeChanges exactly once with the smallest set of edits that does it.",
    "Rules:",
    "- Keep their voice: short, friendly, practical. Section bodies are Markdown: ### headings, - lists, - [ ] checklists, **bold**. No raw HTML.",
    "- updateSection.body and setQuickFacts.facts REPLACE what's there: include everything that should remain.",
    "- When the change touches something a section already says, fix every place that says it: its summary, its body AND its quick facts (setQuickFacts with the full corrected list). Drop facts the change makes wrong; a guide that says two different things is worse than a short one.",
    "- Codes, door/alarm codes, kids' and medical details belong in the caregiver guide, never the guest guide.",
    "- Only use section ids that exist (or new lowercase-slug ids for addSection). Never invent facts the owner didn't give you; if something is unknown, leave it out.",
    "- Don't touch photos (they aren't yours to edit).",
    "",
    "The current draft (JSON):",
    guideJson(guides),
  ].join("\n");
}

const text = (body: string, status: number) => new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

export interface AssistEnv extends AskEnv {}

/** POST /admin/assist (the route checks the admin session first). */
export async function handleAssist(request: Request, env: AssistEnv): Promise<Response> {
  if (request.method !== "POST") return text("Method not allowed", 405);
  if (!isAskEnabled(env) || !env.AI) return text("The assistant is off", 404);
  if (isCrossSite(request)) return text("Request blocked", 403);
  if (!(request.headers.get("Content-Type") ?? "").toLowerCase().startsWith("application/json")) return text("Bad request", 400);
  if (Number(request.headers.get("Content-Length") ?? "0") > ASSIST_LIMITS.body) return text("Too large", 413);
  const raw = await request.text();
  if (raw.length > ASSIST_LIMITS.body) return text("Too large", 413);

  let body: { request?: unknown; draft?: { guest?: unknown; caregiver?: unknown } };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return text("Bad request", 400);
  }
  const ask = typeof body.request === "string" ? body.request.trim() : "";
  if (!ask || ask.length > ASSIST_LIMITS.request) return text("Describe the change in up to 2,000 characters.", 400);
  const guest = validateGuide("guest", body.draft?.guest);
  const caregiver = validateGuide("caregiver", body.draft?.caregiver);
  if (!guest.ok || !caregiver.ok) return Response.json({ error: "Fix the highlighted problems in the editor first." }, { status: 422 });

  if (env.ASK_LIMITER) {
    const { success } = await env.ASK_LIMITER.limit({ key: `assist:${request.headers.get("CF-Connecting-IP") ?? "unknown"}` });
    if (!success) return text("Too many requests. Wait a moment.", 429);
  }

  const current: Guides = { guest: guest.guide, caregiver: caregiver.guide };
  const model = await assistantModel(env.AI, env);
  const system = systemPrompt(current);

  let outcome: DraftOutcome;
  try {
    outcome = await draftWithRetry(model, system, ask, current);
  } catch (error) {
    // The model couldn't be reached or refused the call (no credits for a
    // catalog model, an outage, a wrong AI_MODEL): the reason goes to the
    // Worker's logs, the editor gets a plain message.
    console.error("assist: model call failed", error);
    return Response.json({ error: "The assistant isn't available right now. Try again in a minute." }, { status: 502 });
  }
  if (!outcome.ok) {
    return Response.json({ error: "The assistant couldn't draft that. Try saying it another way, or in smaller steps." }, { status: 422 });
  }
  return Response.json({
    summary: outcome.summary,
    changes: outcome.applied.changes,
    problems: outcome.applied.problems,
    proposal: outcome.guides,
  });
}

type Model = Parameters<typeof generateText>[0]["model"];

/** One retry: a rejected draft goes back to the model with the reasons. */
async function draftWithRetry(model: Model, system: string, ask: string, current: Guides, feedback = ""): Promise<DraftOutcome> {
  const outcome = await draftOnce(model, system, feedback ? `${ask}\n\n${feedback}` : ask, current);
  if (outcome.ok) return outcome;
  console.warn(`assist: draft rejected${feedback ? " again" : ""}: ${outcome.reason}`);
  if (feedback) return outcome;
  return draftWithRetry(model, system, ask, current, `Your previous proposeChanges call was rejected: ${outcome.reason}. Call proposeChanges again with that fixed.`);
}

type DraftOutcome =
  | { ok: true; summary: string; applied: Applied; guides: Guides }
  | { ok: false; reason: string };

export const describeIssues = (issues: readonly { path: PropertyKey[]; message: string }[]) =>
  issues
    .slice(0, 4)
    .map((i) => `${i.path.map(String).join(".") || "input"}: ${i.message}`)
    .join("; ");

/** The model answered, but not with a usable proposeChanges call: worth one retry. */
const isBadToolCall = (error: unknown) =>
  ToolChoiceViolationError.isInstance(error) || NoSuchToolError.isInstance(error) || InvalidToolInputError.isInstance(error);

const requestProposal = (model: Model, system: string, prompt: string) =>
  generateText({
    model,
    system,
    prompt,
    tools: { proposeChanges: tool({ description: "Propose edits to the guide draft.", inputSchema: ProposalSchema }) },
    toolChoice: "required",
    stopWhen: stepCountIs(1),
    maxOutputTokens: 6000,
  });

async function draftOnce(model: Model, system: string, prompt: string, current: Guides): Promise<DraftOutcome> {
  let result: Awaited<ReturnType<typeof requestProposal>>;
  try {
    result = await requestProposal(model, system, prompt);
  } catch (error) {
    if (isBadToolCall(error)) return { ok: false, reason: "answer with one proposeChanges call, not text" };
    throw error;
  }
  const call = result.toolCalls.find((c) => c.toolName === "proposeChanges");
  if (!call) return { ok: false, reason: "no proposeChanges call" };
  const proposal = ProposalSchema.safeParse(call.input);
  if (!proposal.success) return { ok: false, reason: describeIssues(proposal.error.issues) };

  const checked = applyAndValidate(current, proposal.data.edits);
  if (!checked.ok) return checked;
  return { ok: true, summary: proposal.data.summary, applied: checked.applied, guides: checked.guides };
}

export type CheckedEdits = { ok: true; applied: Applied; guides: Guides } | { ok: false; reason: string };

/** Applies edits to a copy of the draft and validates both guides, as a save would. */
export function applyAndValidate(current: Guides, edits: Edit[]): CheckedEdits {
  const applied = applyEdits(current, edits);
  const guest = validateGuide("guest", applied.guides.guest);
  const caregiver = validateGuide("caregiver", applied.guides.caregiver);
  if (!guest.ok) return { ok: false, reason: `guest guide: ${describeIssues(guest.issues)}` };
  if (!caregiver.ok) return { ok: false, reason: `caregiver guide: ${describeIssues(caregiver.issues)}` };
  if (applied.changes.length === 0 && applied.problems.length > 0) return { ok: false, reason: applied.problems.join("; ") };
  return { ok: true, applied, guides: { guest: guest.guide, caregiver: caregiver.guide } };
}
