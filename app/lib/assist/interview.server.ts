/**
 * The setup interview (POST /admin/interview; the route checks the admin
 * session first).
 *
 * The assistant asks about the house one question at a time. Every turn
 * starts with a forced `recordAnswer` call: structured edits (the editor
 * assistant's EditSchema) that the server applies to a copy of the draft the
 * browser sent and validates as a save would. The new draft streams back as
 * a `data-draft` part; a rejected record gets one more forced try with the
 * reasons. Then tools are off and the model replies in words. Nothing is
 * written to R2: the admin saves the result.
 *
 * Secrets, codes, kids' and medical details are sorted into the caregiver
 * guide (or left out when it's off), never the guest guide.
 */
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  stepCountIs,
  streamText,
  tool,
  validateUIMessages,
  type InferUITools,
} from "ai";
import * as z from "zod";

import { ASSIST_LIMITS, INTERVIEW_LIMITS } from "~/content/schema";
import { assistantModel, isAskEnabled, type AskEnv } from "../ask/ask.server";
import { validateGuide } from "../content-store.server";
import { isCrossSite } from "../pin-gate.server";
import { applyAndValidate, EditSchema, guideJson, type Guides } from "./assist.server";
import type { InterviewUIMessage } from "./interview-types";

const RecordAnswerInput = z.object({
  edits: z.array(EditSchema).max(8).describe("Edits that record what the owner just said. Empty if there was nothing to record."),
  done: z.boolean().describe("True once the guide covers the house well, or the owner wants to stop."),
  summary: z.string().max(400).optional().describe("When done: one or two sentences on what the guide covers now."),
});

/** A forced record that a save would reject gets one more forced try, with the reasons. */
const MAX_RECORD_ATTEMPTS = 2;

export interface InterviewSinks {
  writeDraft: (draft: { guides: Guides; changes: string[] }) => void;
  writeDone: (done: { summary: string }) => void;
}

/**
 * The interview's tool. `turn` is the turn's shared state: the draft it edits
 * (across the turn's steps) and whether the answer has been recorded yet.
 */
export function interviewTools(turn: InterviewTurn, sinks: InterviewSinks) {
  return {
    recordAnswer: tool({
      description: "Record the owner's latest answer in the guide draft. Called before every reply.",
      inputSchema: RecordAnswerInput,
      execute: async ({ edits, done, summary }) => {
        turn.attempts += 1;
        const checked = edits.length === 0 ? null : applyAndValidate(turn.guides, edits);
        if (checked && !checked.ok) return { ok: false as const, reason: checked.reason };
        turn.recorded = true;
        if (checked) {
          turn.guides = checked.guides;
          sinks.writeDraft({ guides: checked.guides, changes: checked.applied.changes });
        }
        if (done) sinks.writeDone({ summary: summary ?? "The guide is ready for review." });
        return { ok: true as const, changes: checked?.applied.changes ?? [] };
      },
    }),
  };
}

export interface InterviewTurn {
  guides: Guides;
  recorded: boolean;
  attempts: number;
}

export type InterviewUITools = InferUITools<ReturnType<typeof interviewTools>>;

const GUEST_TOPICS = [
  "arriving: parking, how to get in, the key or lockbox (the code itself goes to the caregiver guide)",
  "a Wi-Fi note if there's anything to know (the name and password are already set)",
  "the kitchen and appliances: coffee, dishwasher, anything quirky",
  "heating, cooling, hot water",
  "trash and recycling: where it goes and which day",
  "house rules: quiet hours, smoking, pets, shoes",
  "checking out: what to do before leaving",
  "local tips: food, groceries, a walk",
  "emergencies: the house's address, the nearest hospital, who to call",
];
const CAREGIVER_TOPICS = [
  "pets: food, walks, the vet",
  "kids: routines, bedtimes, allergies",
  "medications and medical notes",
  "codes: alarm, lockbox, garage",
  "who to call, and in what order",
];

function systemPrompt(guides: Guides, caregiverOn: boolean): string {
  const topics = caregiverOn ? [...GUEST_TOPICS, ...CAREGIVER_TOPICS.map((t) => `(caregiver guide) ${t}`)] : GUEST_TOPICS;
  return [
    "You interview the owner of a house to write its guide. Warm, brief, practical.",
    "How it goes:",
    "- Ask ONE short question at a time, in your own words, then wait. No lists of questions.",
    "- Each turn you first record the owner's answer with recordAnswer: add or update the right section (Markdown body: ### headings, - lists, **bold**; no raw HTML), or quick facts for things people copy or tap. Keep what's already right.",
    "- Then reply in one or two sentences: confirm what you added and ask the next question.",
    "- When an answer changes something a section already says, fix every place that says it: the summary, the body AND its quick facts (setQuickFacts with the full corrected list). Drop sample facts the answer contradicts; a guide that says two different things is worse than a short one.",
    "- Never invent facts. Skip a topic if the owner says it doesn't apply.",
    caregiverOn
      ? "- Codes, alarm and lockbox details, kids' and medical details go in the CAREGIVER guide, never the guest guide."
      : "- There is no caregiver guide: leave out codes, alarm and lockbox details, kids' and medical details entirely, and say so briefly.",
    "- Replace sample content that doesn't match what the owner says (the draft may start from a sample house).",
    "- When the topics are covered, or the owner wants to stop, record with done: true and tell them to review and save.",
    "",
    "Topics, roughly in order (skip what the draft already covers well):",
    ...topics.map((topic) => `- ${topic}`),
    "",
    "The current draft (JSON):",
    guideJson(guides),
  ].join("\n");
}

const text = (body: string, status: number) => new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

const userText = (message: InterviewUIMessage) => message.parts.map((part) => (part.type === "text" ? part.text : "")).join("");

interface InterviewBody {
  messages?: unknown;
  draft?: { guest?: unknown; caregiver?: unknown };
}

async function readBody(request: Request): Promise<InterviewBody | null> {
  const type = request.headers.get("Content-Type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) return null;
  const raw = await request.text();
  if (raw.length > ASSIST_LIMITS.body) return null;
  try {
    const body: unknown = JSON.parse(raw);
    return typeof body === "object" && body !== null ? (body as InterviewBody) : null;
  } catch {
    return null;
  }
}

export async function handleInterview(request: Request, env: AskEnv, { caregiverOn }: { caregiverOn: boolean }): Promise<Response> {
  if (request.method !== "POST") return text("Method not allowed", 405);
  const ai = env.AI;
  if (!ai || !isAskEnabled(env)) return text("The assistant is off", 404);
  if (isCrossSite(request)) return text("Request blocked", 403);
  const declared = Number(request.headers.get("Content-Length") ?? "0");
  if (declared > ASSIST_LIMITS.body) return text("Too large", 413);

  const body = await readBody(request);
  if (!body || !Array.isArray(body.messages)) return text("Bad request", 400);
  if (body.messages.length === 0 || body.messages.length > INTERVIEW_LIMITS.messages) return text("Bad request", 400);
  const guest = validateGuide("guest", body.draft?.guest);
  const caregiver = validateGuide("caregiver", body.draft?.caregiver);
  if (!guest.ok || !caregiver.ok) return text("The draft isn't valid", 422);

  if (env.ASK_LIMITER) {
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
    const { success } = await env.ASK_LIMITER.limit({ key: `interview:${ip}` });
    if (!success) return text("Too many requests. Wait a moment.", 429);
  }

  const turn: InterviewTurn = { guides: { guest: guest.guide, caregiver: caregiver.guide }, recorded: false, attempts: 0 };
  const noop: InterviewSinks = { writeDraft: () => {}, writeDone: () => {} };
  let messages: InterviewUIMessage[];
  try {
    messages = await validateUIMessages<InterviewUIMessage>({ messages: body.messages, tools: interviewTools(turn, noop) });
  } catch {
    return text("Bad request", 400);
  }
  const last = messages.at(-1);
  if (last?.role !== "user") return text("Bad request", 400);
  const tooLong = messages.some((message) => message.role === "user" && userText(message).length > INTERVIEW_LIMITS.answer);
  if (tooLong) return text("That answer is too long. Try it in parts.", 413);

  const model = await assistantModel(ai, env);
  const system = systemPrompt(turn.guides, caregiverOn);
  const stream = createUIMessageStream<InterviewUIMessage>({
    execute: async ({ writer }) => {
      const tools = interviewTools(turn, {
        writeDraft: (draft) => writer.write({ type: "data-draft", data: draft }),
        writeDone: (done) => writer.write({ type: "data-done", data: done }),
      });
      const modelMessages = await convertToModelMessages(messages);
      const result = streamText({
        model,
        system,
        messages: modelMessages,
        tools,
        // Record first (forced, one retry if a save would reject it), then reply in words.
        prepareStep: () => {
          const mustRecord = !turn.recorded && turn.attempts < MAX_RECORD_ATTEMPTS;
          return { toolChoice: mustRecord ? { type: "tool", toolName: "recordAnswer" } : "none" };
        },
        stopWhen: stepCountIs(MAX_RECORD_ATTEMPTS + 1),
        maxOutputTokens: 6000,
        providerOptions: { "workers-ai": { reasoning_effort: "low" } },
      });
      writer.merge(result.toUIMessageStream({ originalMessages: messages, generateMessageId: () => crypto.randomUUID() }));
    },
    onError: (error) => {
      console.error("interview: stream error", error instanceof Error ? error.message : String(error));
      return "The assistant hit a snag. Try that answer again.";
    },
  });
  return createUIMessageStreamResponse({ stream });
}
