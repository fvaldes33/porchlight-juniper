/**
 * Shared state between the assistant panel (lazy chunk) and the page (the
 * francovaldes.dev atoms pattern). One jotai store per guide layout mount
 * (see AskLayout), so nothing is shared across server requests.
 */
import { atom } from "jotai";
import type { CanvasActivity, CanvasDocument, FollowUp } from "~/content/canvas";

export interface BoardState {
  document: CanvasDocument | null;
  /** The page the question was asked on: the board replaces only that page. */
  path: string;
  hidden: boolean;
}

/** The answer board over the current page (null: show the page). */
export const boardAtom = atom<BoardState | null>(null);
export const activityAtom = atom<CanvasActivity>({ state: "idle" });
export const followUpsAtom = atom<FollowUp[]>([]);
/** Phone drawer: closed (just the floating button), peeking (composer) or full. */
export const drawerAtom = atom<"closed" | "peek" | "full">("closed");
