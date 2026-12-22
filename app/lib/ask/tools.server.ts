/**
 * The house assistant's tools, built per request around the stream writer
 * (the francovaldes.dev pattern: tools write data parts that the browser
 * turns into the canvas and the follow-up chips).
 */
import { tool, type InferUITools } from "ai";
import { CanvasRequestSchema, FollowUpsSchema, type CanvasDocument, type FollowUp } from "~/content/canvas";
import type { HouseKnowledge } from "./knowledge.server";
import { resolveCanvas } from "./resolve.server";

export interface AskToolSinks {
  writeCanvas: (document: CanvasDocument) => void;
  writeFollowUps: (prompts: FollowUp[]) => void;
}

export function askTools(k: HouseKnowledge, sinks: AskToolSinks) {
  return {
    showOnCanvas: tool({
      description:
        "Show the answer as a sign on the main screen, composed from the allowed blocks. Call once per answer, before your chat reply. Pointer blocks (wifi, facts, photos, section, emergency) are filled in from the guide; copy ids exactly.",
      inputSchema: CanvasRequestSchema,
      execute: async (request) => {
        const { document, problems } = resolveCanvas(request, k);
        if (document.blocks.length > 0) sinks.writeCanvas(document);
        return {
          shown: document.blocks.map((b) => b.type),
          ...(problems.length ? { problems, hint: "Fix the ids from the guide and call showOnCanvas again if the answer needs them." } : {}),
        };
      },
    }),
    suggestFollowUps: tool({
      description: "Offer 2-4 short follow-up questions the person is likely to ask next. Call once, last.",
      inputSchema: FollowUpsSchema,
      execute: async ({ prompts }) => {
        sinks.writeFollowUps(prompts);
        return { ok: true };
      },
    }),
  };
}

export type AskTools = ReturnType<typeof askTools>;
export type AskUITools = InferUITools<AskTools>;
