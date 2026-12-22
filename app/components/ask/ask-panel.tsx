/**
 * The "Ask the house" chat panel (lazy chunk): AI Elements Conversation and
 * Message (use-stick-to-bottom scrolling, Streamdown answers), suggestion
 * chips, and a composer modelled on SafetyRadar's editor assistant (Enter
 * sends, Shift+Enter breaks the line, Stop replaces Send while it answers).
 *
 * Rendered in the desktop dock and in the phone drawer; the conversation
 * itself lives in ask-runtime.ts, so both show the same thread.
 */
import { useChat } from "@ai-sdk/react";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { LayoutPanelLeft, RefreshCw, RotateCcw } from "lucide-react";
import { useState } from "react";

import type { CanvasDocument, GuideArea } from "~/content/canvas";
import type { AskUIMessage } from "~/lib/ask/types";
import { ASK_LIMITS } from "~/content/schema";
import { Composer } from "../ai-elements/composer";
import { Conversation, ConversationContent, ConversationScrollButton } from "../ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "../ai-elements/message";
import { Shimmer } from "../ai-elements/shimmer";
import { Suggestion, Suggestions } from "../ai-elements/suggestion";
import { Button } from "../ui/button";
import { ask, chatFor, resetChat } from "./ask-runtime";
import { boardAtom, drawerAtom, followUpsAtom } from "./ask-state";
import { HelpPointMark } from "./help-point";

const STARTERS: Record<GuideArea, string[]> = {
  guest: ["What's the Wi-Fi password?", "How do I make coffee?", "What do we do before we leave?", "Where should we eat nearby?"],
  caregiver: ["Who do I call first?", "How does the night routine go?", "What if there's an allergic reaction?", "When do the pets eat?"],
};

const GREETING: Record<GuideArea, string> = {
  guest: "Ask me anything about the house. I'll answer from the guide and put the answer up on the board.",
  caregiver: "Ask about routines, contacts or the house. In an emergency, call 911 first.",
};

function useHouseChat(area: GuideArea) {
  const store = useStore();
  const [chat] = useState(() => chatFor(store, area));
  const { messages, status, error, stop, regenerate } = useChat<AskUIMessage>({ chat });
  const busy = status === "submitted" || status === "streaming";
  return {
    messages,
    status,
    error,
    busy,
    stop: () => void stop(),
    retry: () => void regenerate(),
    ask: (text: string) => ask(store, area, text),
    reset: () => resetChat(store, area),
  };
}

export default function AskPanel({
  area,
  variant = "dock",
  headerAction,
}: {
  area: GuideArea;
  variant?: "dock" | "drawer";
  /** Extra control at the end of the header (the dock's collapse button, the drawer's close button). */
  headerAction?: React.ReactNode;
}) {
  const chat = useHouseChat(area);
  const followUps = useAtomValue(followUpsAtom);
  const setDrawer = useSetAtom(drawerAtom);
  const { messages, busy } = chat;

  const send = (text: string) => {
    chat.ask(text);
    // On a phone, drop the drawer so the board shows.
    if (variant === "drawer") setDrawer("peek");
  };

  const last = messages.at(-1);
  const lastHasText = last?.role === "assistant" && last.parts.some((p) => p.type === "text" && p.text.trim() !== "");
  const thinking = busy && !lastHasText;
  const chips = messages.length === 0 ? STARTERS[area].map((q) => ({ label: q, prompt: q })) : followUps;

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex shrink-0 items-center gap-3 border-b px-4 py-3">
        <HelpPointMark />
        <div className="min-w-0 flex-1">
          <p className="font-heading text-lg leading-none">Ask the house</p>
          <p className="sign-label mt-1 text-[0.6rem] text-muted-foreground">{area === "caregiver" ? "Caregiver help point" : "Help point"}</p>
        </div>
        {messages.length > 0 && (
          <Button type="button" variant="ghost" size="sm" className="rounded-sm text-muted-foreground" onClick={chat.reset} disabled={busy}>
            <RotateCcw data-icon="inline-start" />
            New
          </Button>
        )}
        {headerAction}
      </header>

      <Conversation className="min-h-0 flex-1">
        <ConversationContent className="gap-6 px-4 py-5">
          {messages.length === 0 && (
            <Message from="assistant">
              <MessageContent>
                <p className="leading-relaxed text-muted-foreground">{GREETING[area]}</p>
              </MessageContent>
            </Message>
          )}
          {messages.map((message) => (
            <Message from={message.role} key={message.id}>
              <MessageContent>
                {message.parts.map((part, i) => {
                  const key = `${message.id}-${i}`;
                  if (part.type === "text") return part.text.trim() ? <MessageResponse key={key}>{part.text}</MessageResponse> : null;
                  if (part.type === "data-canvas") return <BoardChip key={key} document={part.data} onShown={variant === "drawer" ? () => setDrawer("peek") : undefined} />;
                  return null;
                })}
              </MessageContent>
            </Message>
          ))}
          {thinking && <Shimmer className="text-sm">Checking the guide…</Shimmer>}
          {chat.error && (
            <div className="flex items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
              <p>{errorText(chat.error)}</p>
              <Button type="button" variant="outline" size="sm" className="shrink-0 rounded-sm" onClick={chat.retry} disabled={busy}>
                <RefreshCw data-icon="inline-start" />
                Retry
              </Button>
            </div>
          )}
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>

      {chips.length > 0 && !busy && (
        <div className="shrink-0 border-t py-2.5">
          <Suggestions className="px-4">
            {chips.map((chip) => (
              <Suggestion key={chip.prompt} suggestion={chip.label} onClick={() => send(chip.prompt)} className="rounded-sm" />
            ))}
          </Suggestions>
        </div>
      )}

      <Composer busy={busy} onSend={send} onStop={chat.stop} label="Ask the house" placeholder="Ask about the house…" maxLength={ASK_LIMITS.question} />
    </div>
  );
}

function errorText(error: Error): string {
  const message = error.message || "";
  if (/too quickly|asking quickly|429/i.test(message)) return "You're asking quickly. Wait a moment, then retry.";
  if (/locked|401/i.test(message)) return "The caregiver guide locked. Unlock it again to keep asking.";
  return "The house assistant couldn't answer just now.";
}

/** A chat-side receipt for an answer board, with a way back to it. */
function BoardChip({ document, onShown }: { document: CanvasDocument; onShown?: () => void }) {
  const setBoard = useSetAtom(boardAtom);
  const view = () => {
    setBoard({ document, path: window.location.pathname, hidden: false });
    onShown?.();
  };
  return (
    <button
      type="button"
      onClick={view}
      className="group flex w-full items-center gap-2.5 rounded-md border bg-card px-3 py-2 text-left transition-colors hover:border-plate hover:bg-plate hover:text-plate-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <span className="grid size-7 shrink-0 place-items-center rounded-sm bg-primary text-primary-foreground" aria-hidden="true">
        <LayoutPanelLeft className="size-4" strokeWidth={2.5} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="sign-label block text-[0.58rem] opacity-60">On the board</span>
        <span className="block truncate text-sm font-medium">{document.title}</span>
      </span>
      <span className="text-xs font-medium text-primary group-hover:text-plate-foreground">View</span>
    </button>
  );
}
