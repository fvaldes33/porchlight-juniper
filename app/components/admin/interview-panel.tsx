/**
 * /admin?view=interview (lazy chunk): the setup interview. The assistant
 * asks about the house one question at a time; each answer comes back as a
 * new draft (`data-draft`), shown live as a board of sections that flash as
 * they're written. Nothing is stored until "Save the guide", a real post of
 * the same `intent=save` payload the editor sends.
 */
import { Chat, useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { CircleCheck, HeartHandshake, RefreshCw, Users } from "lucide-react";
import { useState } from "react";

import { INTERVIEW_LIMITS, type CaregiverGuide, type GuestGuide, type Section } from "~/content/schema";
import type { InterviewUIMessage } from "~/lib/assist/interview-types";
import { cn } from "~/lib/utils";
import { Composer } from "../ai-elements/composer";
import { Conversation, ConversationContent, ConversationScrollButton } from "../ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "../ai-elements/message";
import { Shimmer } from "../ai-elements/shimmer";
import { Button } from "../ui/button";

type Guides = { guest: GuestGuide; caregiver: CaregiverGuide };

const OPENER: InterviewUIMessage = {
  id: "opener",
  role: "assistant",
  parts: [
    {
      type: "text",
      text: "Let's write your guide together. I'll ask one thing at a time and fill it in as you answer. Skip anything that doesn't apply.\n\n**First: when guests arrive, how do they get in?** Parking, the door, a key or lockbox.",
    },
  ],
};

/**
 * One Chat per interview. The latest draft lives in this closure: the
 * transport sends it with every answer, and each `data-draft` replaces it.
 */
function createInterviewChat(
  initial: Guides,
  onDraft: (before: Guides, after: Guides) => void,
  onDone: (summary: string) => void,
): Chat<InterviewUIMessage> {
  let latest = initial;
  return new Chat<InterviewUIMessage>({
    id: "setup-interview",
    messages: [OPENER],
    generateId: () => crypto.randomUUID(),
    transport: new DefaultChatTransport({
      api: "/admin/interview",
      credentials: "same-origin",
      prepareSendMessagesRequest: ({ messages }) => ({ body: { messages, draft: latest } }),
    }),
    onData: (part) => {
      if (part.type === "data-draft") {
        const before = latest;
        latest = part.data.guides;
        onDraft(before, latest);
      } else if (part.type === "data-done") {
        onDone(part.data.summary);
      }
    },
  });
}

function useInterview(initial: Guides) {
  const [guides, setGuides] = useState(initial);
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set());
  const [summary, setSummary] = useState<string | null>(null);
  const [chat] = useState(() =>
    createInterviewChat(
      initial,
      (before, after) => {
        setGuides(after);
        setChanged(changedSections(before, after));
      },
      setSummary,
    ),
  );
  const { messages, status, error, stop, regenerate, sendMessage } = useChat<InterviewUIMessage>({ chat });
  const busy = status === "submitted" || status === "streaming";
  return {
    guides,
    changed,
    summary,
    messages,
    busy,
    error,
    send: (text: string) => void sendMessage({ text }),
    stop: () => void stop(),
    retry: () => void regenerate(),
  };
}

/** Ids ("guest:kitchen") of sections that are new or different in `after`. */
function changedSections(before: Guides, after: Guides): ReadonlySet<string> {
  const out = new Set<string>();
  for (const kind of ["guest", "caregiver"] as const) {
    const old = new Map(before[kind].sections.map((section) => [section.id, JSON.stringify(section)]));
    for (const section of after[kind].sections) {
      if (old.get(section.id) !== JSON.stringify(section)) out.add(`${kind}:${section.id}`);
    }
  }
  return out;
}

export default function InterviewPanel({ initial, caregiverOn, inSetup }: { initial: Guides; caregiverOn: boolean; inSetup: boolean }) {
  const interview = useInterview(initial);
  const { messages, busy } = interview;
  const last = messages.at(-1);
  const thinking = busy && !(last?.role === "assistant" && last.parts.some((part) => part.type === "text" && part.text.trim() !== ""));
  const answered = messages.some((message) => message.role === "user");

  // Full height: the 3.5rem header, plus the inset's 0.5rem margin above and below from md up.
  return (
    <div className="grid min-h-[calc(100dvh-3.5rem)] md:min-h-[calc(100dvh-4.5rem)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <section aria-label="Interview" className="flex min-h-[60dvh] flex-col border-b lg:h-[calc(100dvh-4.5rem)] lg:border-r lg:border-b-0">
        <header className="shrink-0 border-b px-5 py-4">
          <p className="sign-tag w-fit">Setup · Interview</p>
          <h1 className="mt-2 font-heading text-3xl leading-none">Tell me about your house</h1>
        </header>
        <Conversation className="min-h-0 flex-1">
          <ConversationContent className="gap-6 px-5 py-5">
            {messages.map((message) => (
              <Message from={message.role} key={message.id}>
                <MessageContent>
                  {message.parts.map((part, i) => {
                    // Parts only ever append, so their position is a stable key.
                    const key = `${message.id}-${i}`;
                    if (part.type === "text") return part.text.trim() ? <MessageResponse key={key}>{part.text}</MessageResponse> : null;
                    if (part.type === "data-draft") return <ChangeReceipt key={key} changes={part.data.changes} />;
                    return null;
                  })}
                </MessageContent>
              </Message>
            ))}
            {thinking ? <Shimmer className="text-sm">Writing it down…</Shimmer> : null}
            {interview.error ? (
              <div className="flex items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
                <p>{errorText(interview.error)}</p>
                <Button type="button" variant="outline" size="sm" className="shrink-0 rounded-sm" onClick={interview.retry} disabled={busy}>
                  <RefreshCw data-icon="inline-start" />
                  Retry
                </Button>
              </div>
            ) : null}
          </ConversationContent>
          <ConversationScrollButton />
        </Conversation>
        <Composer
          busy={busy}
          onSend={interview.send}
          onStop={interview.stop}
          label="Your answer"
          placeholder="Answer in your own words…"
          maxLength={INTERVIEW_LIMITS.answer}
        />
      </section>

      <section aria-label="Your guide so far" className="flex flex-col bg-muted/40 lg:h-[calc(100dvh-4.5rem)]">
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6 sm:px-8">
          <p className="sign-label text-muted-foreground">Your guide so far</p>
          <p className="mt-1 font-heading text-4xl leading-none">{interview.guides.guest.title}</p>
          {interview.summary ? (
            <p className="mt-4 inline-flex items-start gap-2 rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">
              <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {interview.summary}
            </p>
          ) : null}
          <Board title="Guest guide" icon={Users} sections={interview.guides.guest.sections} kind="guest" changed={interview.changed} />
          {caregiverOn ? (
            <Board title="Caregiver guide" icon={HeartHandshake} sections={interview.guides.caregiver.sections} kind="caregiver" changed={interview.changed} />
          ) : null}
        </div>
        <SaveBar guides={interview.guides} disabled={busy || !answered} inSetup={inSetup} />
      </section>
    </div>
  );
}

/** What one answer changed, as a small receipt under the reply. */
function ChangeReceipt({ changes }: { changes: string[] }) {
  if (changes.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1 rounded-md border-l-4 border-signal bg-card px-3 py-2 text-sm">
      {changes.map((change) => (
        <li key={change} className="flex items-start gap-2">
          <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span>{change}</span>
        </li>
      ))}
    </ul>
  );
}

function Board({
  title,
  icon: Icon,
  sections,
  kind,
  changed,
}: {
  title: string;
  icon: typeof Users;
  sections: Section[];
  kind: "guest" | "caregiver";
  changed: ReadonlySet<string>;
}) {
  return (
    <div className="mt-8">
      <h2 className="sign-label flex items-center gap-2">
        <Icon className="size-4" aria-hidden="true" /> {title}
        <span className="font-mono text-muted-foreground">{sections.length}</span>
      </h2>
      {sections.length === 0 ? (
        <p className="mt-3 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">Nothing yet. Your answers land here.</p>
      ) : (
        <ol className="mt-3 flex flex-col gap-2">
          {sections.map((section) => {
            const fresh = changed.has(`${kind}:${section.id}`);
            return (
              <li
                key={section.id}
                className={cn(
                  "rounded-md border bg-card px-4 py-3 transition-colors",
                  fresh && "animate-[interview-flash_1.6s_ease-out] border-signal",
                )}
              >
                <div className="flex items-center gap-2">
                  <p className="min-w-0 flex-1 truncate font-heading text-lg leading-tight">{section.title}</p>
                  {fresh ? <span className="sign-tag bg-signal text-plate">Updated</span> : null}
                </div>
                {section.summary ? <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{section.summary}</p> : null}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/** The same save the editor does: both guides as one JSON payload, a real post. */
function SaveBar({ guides, disabled, inSetup }: { guides: Guides; disabled: boolean; inSetup: boolean }) {
  return (
    <form method="post" action="/admin" className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t bg-background px-5 py-3 sm:px-8">
      <input type="hidden" name="intent" value="save" />
      <input type="hidden" name="tab" value="guest" />
      <input type="hidden" name="payload" value={JSON.stringify(guides)} />
      {inSetup ? <input type="hidden" name="next" value="setup" /> : null}
      <p className="text-sm text-muted-foreground">Nothing is saved until you save. You can edit everything afterwards.</p>
      <Button type="submit" disabled={disabled}>
        Save the guide
      </Button>
    </form>
  );
}

function errorText(error: Error): string {
  const message = error.message || "";
  if (/too many|429/i.test(message)) return "That was quick. Wait a moment, then retry.";
  if (/locked|401/i.test(message)) return "Your admin session ended. Reload and unlock again; your answers so far are in the draft.";
  return "The assistant couldn't answer just now.";
}
