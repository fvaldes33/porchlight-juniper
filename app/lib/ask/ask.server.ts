/**
 * POST handler behind /ask (guest) and /caregiver/ask (caregiver): the house
 * assistant. Plain streamText + tools on Workers AI (or a catalog model
 * through AI Gateway, see `assistantModel`), streamed as an AI SDK UI message stream.
 *
 * Guards, in order: method, same-origin, JSON body size, rate limit, message
 * shape/count/length, then the caller's knowledge (the route decides which
 * guides that is, after its own access check). Nothing is stored: the
 * conversation lives in the browser and is re-sent each turn (capped).
 */
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  stepCountIs,
  streamText,
  validateUIMessages,
} from "ai";
import { createWorkersAI } from "workers-ai-provider";
import { anthropic } from "workers-ai-provider/anthropic";
import { openai } from "workers-ai-provider/openai";

import { ASK_LIMITS } from "~/content/schema";
import { isCrossSite } from "../pin-gate.server";
import { loadSettings, type Settings, type SettingsEnv } from "../settings.server";
import { systemPrompt, type HouseKnowledge } from "./knowledge.server";
import { askTools } from "./tools.server";
import type { AskUIMessage } from "./types";

export interface AskEnv extends SettingsEnv {
  AI?: Ai;
  AI_MODEL?: string;
  AI_GATEWAY_ID?: string;
  /** Set to "off" to hide the assistant even with an AI binding. */
  ASK_ASSISTANT?: string;
  ASK_LIMITER?: RateLimit;
}

/** The Worker can run an assistant: it has an AI binding and ASK_ASSISTANT isn't "off". */
export function isAskEnabled(env: AskEnv): boolean {
  return env.AI !== undefined && env.ASK_ASSISTANT?.trim().toLowerCase() !== "off";
}

/** "Ask the house" is on: the Worker can run it and the settings haven't switched it off. */
export function isHouseAssistantOn(env: AskEnv, settings: Pick<Settings, "assistant">): boolean {
  return isAskEnabled(env) && settings.assistant.enabled;
}

/**
 * The model every assistant uses: AI_MODEL when the Worker sets it (any id),
 * otherwise the one picked in Settings (`ASSISTANT_MODELS`), otherwise GLM.
 * A Workers AI id (`@cf/...`) runs on Workers AI; a catalog slug
 * (`anthropic/claude-...`, `openai/gpt-...`) goes through AI Gateway on the
 * same binding, paid with the account's Unified Billing credits, no provider
 * key. The plugins read each vendor's own reply format (Anthropic's is passed
 * through as is; the rest arrive OpenAI-shaped).
 */
export async function assistantModel(ai: Ai, env: Pick<AskEnv, "AI_MODEL" | "AI_GATEWAY_ID" | "DB">) {
  const workersai = createWorkersAI({
    binding: ai,
    providers: [openai, anthropic],
    ...(env.AI_GATEWAY_ID ? { gateway: { id: env.AI_GATEWAY_ID } } : {}),
  });
  const pinned = env.AI_MODEL?.trim();
  if (pinned) return workersai(pinned);
  const settings = await loadSettings(env);
  return workersai(settings.assistant.model);
}

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

function clientKey(request: Request): string {
  return request.headers.get("CF-Connecting-IP") ?? "unknown";
}

async function readMessages(request: Request): Promise<unknown[] | null> {
  if (!(request.headers.get("Content-Type") ?? "").toLowerCase().startsWith("application/json")) return null;
  const declared = Number(request.headers.get("Content-Length") ?? "0");
  if (declared > ASK_LIMITS.body) return null;
  const raw = await request.text();
  if (raw.length > ASK_LIMITS.body) return null;
  try {
    const body: unknown = JSON.parse(raw);
    const messages = typeof body === "object" && body !== null ? (body as { messages?: unknown }).messages : undefined;
    return Array.isArray(messages) ? messages : null;
  } catch {
    return null;
  }
}

function userText(message: AskUIMessage): string {
  return message.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
}

export async function handleAsk(
  request: Request,
  env: AskEnv,
  loadKnowledge: () => Promise<HouseKnowledge | null>,
): Promise<Response> {
  if (request.method !== "POST") return text("Method not allowed", 405);
  if (!env.AI) return text("The house assistant is off", 404);
  const settings = await loadSettings(env);
  if (!isHouseAssistantOn(env, settings)) return text("The house assistant is off", 404);
  if (isCrossSite(request)) return text("Request blocked", 403);

  const raw = await readMessages(request);
  if (!raw || raw.length === 0 || raw.length > ASK_LIMITS.messages) return text("Bad request", 400);

  if (env.ASK_LIMITER) {
    const { success } = await env.ASK_LIMITER.limit({ key: `ask:${clientKey(request)}` });
    if (!success) return text("You're asking quickly. Wait a moment and try again.", 429);
  }

  const knowledge = await loadKnowledge();
  if (!knowledge) return text("Locked", 401);

  // Validation needs the tool definitions (not their sinks).
  const noop = { writeCanvas: () => {}, writeFollowUps: () => {} };
  let messages: AskUIMessage[];
  try {
    messages = await validateUIMessages<AskUIMessage>({ messages: raw, tools: askTools(knowledge, noop) });
  } catch {
    return text("Bad request", 400);
  }
  const last = messages.at(-1);
  if (!last || last.role !== "user") return text("Bad request", 400);
  if (messages.some((m) => m.role === "user" && userText(m).length > ASK_LIMITS.question)) return text("That question is too long.", 413);

  const model = await assistantModel(env.AI, env);

  const stream = createUIMessageStream<AskUIMessage>({
    execute: async ({ writer }) => {
      const tools = askTools(knowledge, {
        writeCanvas: (document) => writer.write({ type: "data-canvas", data: document }),
        writeFollowUps: (prompts) => writer.write({ type: "data-followUps", data: { prompts }, transient: true }),
      });
      const modelMessages = await convertToModelMessages(messages);
      const result = streamText({
        model,
        system: systemPrompt(knowledge),
        messages: modelMessages,
        tools,
        stopWhen: stepCountIs(6),
        maxOutputTokens: 2000,
        onToolExecutionStart: ({ toolCall }) => {
          if (toolCall.toolName === "showOnCanvas") {
            writer.write({ type: "data-canvasActivity", data: { state: "pending" }, transient: true });
          }
        },
        onToolExecutionEnd: ({ toolCall }) => {
          if (toolCall.toolName === "showOnCanvas") {
            writer.write({ type: "data-canvasActivity", data: { state: "ready" }, transient: true });
          }
        },
      });
      writer.merge(result.toUIMessageStream({ originalMessages: messages, generateMessageId: () => crypto.randomUUID() }));
    },
    onError: (error) => {
      console.error("ask: stream error", error instanceof Error ? error.message : String(error));
      return "The house assistant hit a snag. Try again in a moment.";
    },
  });

  return createUIMessageStreamResponse({ stream });
}
