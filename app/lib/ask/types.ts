/** The house assistant's UI message type, shared by the route and the browser. */
import type { UIMessage } from "ai";
import type { CanvasActivity, CanvasDocument, FollowUp } from "~/content/canvas";
import type { AskUITools } from "./tools.server";

export type AskUIMessage = UIMessage<
  never,
  {
    canvas: CanvasDocument;
    canvasActivity: CanvasActivity;
    followUps: { prompts: FollowUp[] };
  },
  AskUITools
>;
