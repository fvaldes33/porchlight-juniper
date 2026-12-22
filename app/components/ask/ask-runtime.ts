/**
 * The assistant's chat runtime (lazy chunk, never in the first page load):
 * one AI SDK `Chat` per guide area and jotai store, kept for the life of the
 * page so the conversation survives client-side navigation and the panel
 * moving between the desktop dock and the phone drawer.
 *
 * Data parts from the server drive the page: `data-canvas` fills the answer
 * board, `data-canvasActivity` its "composing" state, `data-followUps` the
 * suggestion chips (the francovaldes.dev onData pattern).
 */
import { Chat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import type { createStore } from "jotai";

import type { GuideArea } from "~/content/canvas";
import type { AskUIMessage } from "~/lib/ask/types";
import { activityAtom, boardAtom, followUpsAtom } from "./ask-state";

type Store = ReturnType<typeof createStore>;

const chats = new WeakMap<Store, Map<GuideArea, Chat<AskUIMessage>>>();

export const askEndpoint = (area: GuideArea) => (area === "caregiver" ? "/caregiver/ask" : "/ask");

export function chatFor(store: Store, area: GuideArea): Chat<AskUIMessage> {
  let byArea = chats.get(store);
  if (!byArea) {
    byArea = new Map();
    chats.set(store, byArea);
  }
  let chat = byArea.get(area);
  if (!chat) {
    chat = new Chat<AskUIMessage>({
      id: `house-${area}`,
      generateId: () => crypto.randomUUID(),
      transport: new DefaultChatTransport({ api: askEndpoint(area), credentials: "same-origin" }),
      onData: (part) => {
        if (part.type === "data-canvas") {
          store.set(boardAtom, (board) => ({ document: part.data, path: board?.path ?? window.location.pathname, hidden: false }));
        } else if (part.type === "data-canvasActivity") {
          store.set(activityAtom, part.data);
        } else if (part.type === "data-followUps") {
          store.set(followUpsAtom, part.data.prompts);
        }
      },
      onFinish: () => store.set(activityAtom, { state: "idle" }),
      onError: () => store.set(activityAtom, { state: "idle" }),
    });
    byArea.set(area, chat);
  }
  return chat;
}

/** Ask a question: puts the board up (composing) over the current page, then sends. */
export function ask(store: Store, area: GuideArea, text: string): void {
  const question = text.trim();
  const chat = chatFor(store, area);
  if (!question || chat.status === "submitted" || chat.status === "streaming") return;
  store.set(boardAtom, (board) => ({ document: board?.document ?? null, path: window.location.pathname, hidden: false }));
  store.set(followUpsAtom, []);
  store.set(activityAtom, { state: "pending" });
  void chat.sendMessage({ text: question });
}

/** Forget the conversation and take the board down. */
export function resetChat(store: Store, area: GuideArea): void {
  const chat = chatFor(store, area);
  if (chat.status === "submitted" || chat.status === "streaming") void chat.stop();
  chat.messages = [];
  store.set(boardAtom, null);
  store.set(followUpsAtom, []);
  store.set(activityAtom, { state: "idle" });
}
