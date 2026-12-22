/** The setup interview's UI message type, shared by the route and the browser. */
import type { UIMessage } from "ai";
import type { CaregiverGuide, GuestGuide } from "~/content/schema";
import type { InterviewUITools } from "./interview.server";

export interface InterviewDraft {
  guides: { guest: GuestGuide; caregiver: CaregiverGuide };
  /** One line per change, newest turn. */
  changes: string[];
}

export type InterviewUIMessage = UIMessage<never, { draft: InterviewDraft; done: { summary: string } }, InterviewUITools>;
