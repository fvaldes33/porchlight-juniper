/**
 * The editor's assistant: describe a change in plain words, and the model
 * drafts it into the editor (POST /admin/assist, app/lib/assist/assist.server.ts).
 *
 * The proposal replaces the form values as UNSAVED changes, so it shows up
 * like any other edit: review it, tweak it, Save (or Undo). Nothing is
 * written until the admin saves. Photos are kept as they are.
 */
import { useRef, useState } from "react";
import { useFormContext } from "react-hook-form";
import { ArrowUp, CircleAlert, Sparkles, Undo2 } from "lucide-react";

import { AdminContentSchema, ASSIST_LIMITS, type CaregiverGuide, type GuestGuide } from "~/content/schema";
import { Shimmer } from "../ai-elements/shimmer";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { toFormValues, toPayload, type AdminFormOutput, type AdminFormValues } from "./draft";

interface AssistResult {
  summary: string;
  changes: string[];
  problems: string[];
  proposal: { guest: GuestGuide; caregiver: CaregiverGuide };
}

type AssistState =
  | { kind: "idle" }
  | { kind: "working" }
  | { kind: "error"; message: string }
  | { kind: "done"; summary: string; changes: string[]; problems: string[] };

const EXAMPLES = [
  "We got a new espresso machine: …",
  "Add a section about the laundry room",
  "Rewrite the house rules to sound friendlier",
];

async function requestProposal(request: string, draft: unknown): Promise<AssistResult> {
  const res = await fetch("/admin/assist", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ request, draft }),
  });
  if (res.status === 401) throw new Error("Your admin session ended. Reload the page and unlock again.");
  const type = res.headers.get("Content-Type") ?? "";
  if (!type.includes("application/json")) {
    const message = await res.text();
    throw new Error(message || "The assistant isn't available right now.");
  }
  const json = (await res.json()) as Partial<AssistResult> & { error?: string };
  if (!res.ok || !json.proposal) throw new Error(json.error ?? "The assistant couldn't draft that.");
  return json as AssistResult;
}

export function AssistBar({ onApplied }: { onApplied: (tab: "guest" | "caregiver") => void }) {
  const form = useFormContext<AdminFormValues, unknown, AdminFormOutput>();
  const [request, setRequest] = useState("");
  const [state, setState] = useState<AssistState>({ kind: "idle" });
  /** The form values just before the last proposal, for Undo. */
  const beforeRef = useRef<AdminFormValues | null>(null);
  const working = state.kind === "working";

  const draftIt = async () => {
    const ask = request.trim();
    if (!ask || working) return;
    const parsed = AdminContentSchema.safeParse(form.getValues());
    if (!parsed.success) {
      void form.trigger();
      setState({ kind: "error", message: "Fix the highlighted problems in the editor first." });
      return;
    }
    setState({ kind: "working" });
    try {
      const result = await requestProposal(ask, toPayload(parsed.data));
      beforeRef.current = form.getValues();
      // keepDefaultValues: the saved guide stays the baseline, so the proposal reads as unsaved changes.
      form.reset(toFormValues(result.proposal), { keepDefaultValues: true });
      setState({ kind: "done", summary: result.summary, changes: result.changes, problems: result.problems });
      setRequest("");
      const touchesCaregiver = result.changes.some((c) => c.startsWith("Caregiver"));
      const touchesGuest = result.changes.some((c) => c.startsWith("Guest"));
      if (touchesCaregiver !== touchesGuest) onApplied(touchesCaregiver ? "caregiver" : "guest");
    } catch (error) {
      setState({ kind: "error", message: error instanceof Error ? error.message : "Something went wrong." });
    }
  };

  const undo = () => {
    if (!beforeRef.current) return;
    form.reset(beforeRef.current, { keepDefaultValues: true });
    beforeRef.current = null;
    setState({ kind: "idle" });
  };

  return (
    <section aria-labelledby="assist-title" className="assist-bar mt-6 overflow-hidden rounded-3xl border bg-card shadow-xs">
      <form
        className="flex flex-col gap-3 p-4 sm:p-5"
        onSubmit={(event) => {
          event.preventDefault();
          void draftIt();
        }}
      >
        <div className="flex items-center gap-2">
          <span className="grid size-7 place-items-center rounded-lg bg-foreground text-background">
            <Sparkles className="size-4" aria-hidden="true" />
          </span>
          <h2 id="assist-title" className="font-heading text-xl leading-none">
            Tell it what changed
          </h2>
          <span className="ml-auto hidden text-xs text-muted-foreground sm:block">Drafts into the editor. Nothing saves until you do.</span>
        </div>
        <div className="relative">
          <Textarea
            name="assist-request"
            aria-label="Describe a change to the guide"
            placeholder={EXAMPLES[0]}
            value={request}
            maxLength={ASSIST_LIMITS.request}
            rows={2}
            disabled={working}
            className="min-h-16 resize-none pr-14 text-base"
            onChange={(event) => setRequest(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void draftIt();
              }
            }}
          />
          <Button
            type="submit"
            size="icon"
            className="absolute right-2 bottom-2 rounded-xl"
            disabled={working || request.trim().length === 0}
            aria-label="Draft the change"
          >
            <ArrowUp />
          </Button>
        </div>
        {state.kind === "idle" ? (
          <div className="flex flex-wrap gap-2">
            {EXAMPLES.slice(1).map((example) => (
              <button
                key={example}
                type="button"
                className="rounded-full border px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
                onClick={() => setRequest(example)}
              >
                {example}
              </button>
            ))}
          </div>
        ) : null}
      </form>
      <AssistStatus state={state} onUndo={undo} />
    </section>
  );
}

function AssistStatus({ state, onUndo }: { state: AssistState; onUndo: () => void }) {
  if (state.kind === "idle") return null;
  if (state.kind === "working") {
    return (
      <output className="block border-t bg-muted/40 px-5 py-3 text-sm">
        <Shimmer>Reading the guide and drafting the change…</Shimmer>
      </output>
    );
  }
  if (state.kind === "error") {
    return (
      <output className="flex items-start gap-2 border-t bg-destructive/5 px-5 py-3 text-sm text-destructive">
        <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        {state.message}
      </output>
    );
  }
  return (
    <output className="block border-t bg-primary/5 px-5 py-4 text-sm">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="font-medium">{state.summary}</p>
          {state.changes.length > 0 ? (
            <ul className="flex flex-col gap-1 text-muted-foreground">
              {state.changes.map((change) => (
                <li key={change} className="flex gap-2">
                  <span aria-hidden="true">→</span>
                  {change}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">Nothing needed changing.</p>
          )}
          {state.problems.length > 0 ? <p className="text-destructive">Skipped: {state.problems.join("; ")}</p> : null}
          <p className="text-xs text-muted-foreground">Review it below, then Save changes.</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onUndo}>
          <Undo2 data-icon="inline-start" />
          Undo
        </Button>
      </div>
    </output>
  );
}
