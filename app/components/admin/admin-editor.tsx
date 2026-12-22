/**
 * The unlocked /admin editor: shadcn Tabs for the guest and caregiver guides,
 * top-level settings, and dynamic sections (sections-editor.tsx), all on one
 * react-hook-form form resolved with `zodResolver(AdminContentSchema)`.
 *
 * Saving is still a plain HTML form POST to /admin (a full document request,
 * so the Path=/admin session cookie is sent): once zod accepts the values,
 * the cleaned JSON goes into the hidden `payload` field and the browser
 * submits the form natively. The server validates again with the same
 * schemas (authoritative) and writes to R2; on success it redirects to
 * /admin?saved=1, on failure it re-renders this editor with the rejected
 * draft, and its issues land in the same FormMessage slots.
 */
import { useMemo, useRef, useState, type RefObject } from "react";
import { useForm, useFormState, type FieldErrors, type FieldPath } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMounted, useWindowEvent } from "@mantine/hooks";
import { BookOpenText, CircleAlert, CircleCheck, ExternalLink, Lock, Save, ShieldAlert } from "lucide-react";

import { AdminContentSchema, LIMITS, type CaregiverGuide, type GuestGuide } from "~/content/schema";
import { cn } from "~/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { Form } from "../ui/form";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import {
  toFieldErrors,
  toFormValues,
  toPayload,
  type AdminFormOutput,
  type AdminFormValues,
  type AdminIssueView,
  type GuideTab,
} from "./draft";
import { AssistBar } from "./assist-bar";
import { TextField } from "./field";
import { pendingFilesFor, PendingPhotosProvider, type PendingPhotos } from "./photos-editor";
import { SectionsEditor } from "./sections-editor";

export type { AdminIssueView } from "./draft";

const NO_ISSUES: AdminIssueView[] = [];

export function AdminEditor({
  guest,
  caregiver,
  caregiverEnabled = true,
  assistant = false,
  draft,
  issues = NO_ISSUES,
  error,
  saved,
  initialTab,
}: {
  guest: GuestGuide;
  caregiver: CaregiverGuide;
  /** With the caregiver guide off (Settings) its tab is hidden; its content is kept. */
  caregiverEnabled?: boolean;
  /** Show the editor's assistant (needs the AI binding). */
  assistant?: boolean;
  draft?: { guest: unknown; caregiver: unknown };
  issues?: AdminIssueView[];
  error?: string;
  saved: boolean;
  initialTab: GuideTab;
}) {
  const [tab, setTab] = useState<GuideTab>(initialTab);
  // Read once by useForm (defaultValues) and on every render (errors): keep both referentially stable.
  const defaultValues = useMemo(() => toFormValues({ guest, caregiver }, draft), [guest, caregiver, draft]);
  const serverErrors = useMemo(() => toFieldErrors(issues), [issues]);

  const form = useForm<AdminFormValues, unknown, AdminFormOutput>({
    resolver: zodResolver(AdminContentSchema),
    defaultValues,
    errors: serverErrors,
    mode: "onTouched",
    // Errors can sit in the other tab or a collapsed section: focus is handled in onInvalid.
    shouldFocusError: false,
  });

  const formRef = useRef<HTMLFormElement>(null);
  const payloadRef = useRef<HTMLInputElement>(null);
  const photosRef = useRef<HTMLInputElement>(null);
  /** Photos added since the page loaded, uploaded with the next save. */
  const [pendingPhotos] = useState<PendingPhotos>(() => new Map());
  /** Set right before the native submit, so the unsaved-changes prompt stays quiet. */
  const submittingRef = useRef(false);

  const onValid = (values: AdminFormOutput) => {
    const formElement = formRef.current;
    const payload = payloadRef.current;
    if (!formElement || !payload) return;
    payload.value = JSON.stringify(toPayload(values));
    const files = pendingFilesFor(pendingPhotos, values);
    if (photosRef.current) {
      const transfer = new DataTransfer();
      for (const file of files) transfer.items.add(file);
      photosRef.current.files = transfer.files;
    }
    submittingRef.current = true;
    formElement.submit(); // native POST to /admin (no submit event, so no loop)
  };

  const onInvalid = (errors: FieldErrors<AdminFormValues>) => {
    const guide: GuideTab = errors[tab] ? tab : errors.guest ? "guest" : "caregiver";
    const first = firstErrorPath(errors[guide], guide);
    setTab(guide);
    // After the tab switch renders (invalid sections open themselves), move focus to the first problem.
    if (first) requestAnimationFrame(() => form.setFocus(first as FieldPath<AdminFormValues>));
  };

  return (
    <div className="doc-enter mx-auto w-full max-w-4xl px-5 pt-8 pb-6 sm:px-8 sm:pt-12">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-2">
          <p className="sign-tag w-fit">Manage</p>
          <h1 className="font-heading text-5xl leading-none">Edit the guide</h1>
          <p className="max-w-[60ch] text-muted-foreground">
            Changes go live for everyone who can open the guide as soon as you save.
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline">
            <a href={tab === "caregiver" ? "/caregiver" : "/"} target="_blank" rel="noopener">
              <ExternalLink data-icon="inline-start" />
              View
            </a>
          </Button>
          {/* Separate native form (forms can't nest): clears the admin cookie. Works without JS. */}
          <form method="post" action="/admin">
            <input type="hidden" name="intent" value="lock" />
            <Button type="submit" variant="outline">
              <Lock data-icon="inline-start" />
              Lock editor
            </Button>
          </form>
        </div>
      </header>

      <PendingPhotosProvider value={pendingPhotos}>
        <Form {...form}>
          {/* Its own form: outside the save form, since forms can't nest. */}
          {assistant ? <AssistBar onApplied={(guide) => setTab(caregiverEnabled ? guide : "guest")} /> : null}
          <StatusAlerts saved={saved} draft={Boolean(draft)} error={error} issues={issues} defaultValues={defaultValues} />

          <form
            ref={formRef}
            method="post"
            action="/admin"
            encType="multipart/form-data"
            noValidate
            className="mt-6"
            onSubmit={(event) => void form.handleSubmit(onValid, onInvalid)(event)}
          >
            <input type="hidden" name="intent" value="save" />
            <input type="hidden" name="tab" value={tab} />
            <input ref={payloadRef} type="hidden" name="payload" />
            {/* Filled with the pending photos right before the native submit. */}
            <input ref={photosRef} type="file" name="photos" multiple hidden tabIndex={-1} aria-hidden="true" />

            <Tabs value={tab} onValueChange={(v) => setTab(v === "caregiver" ? "caregiver" : "guest")}>
              <TabsList className={cn("h-10 w-full sm:w-fit", !caregiverEnabled && "hidden")}>
                <TabsTrigger value="guest" className="px-4">
                  <BookOpenText data-icon="inline-start" />
                  Guest Guide
                  <GuideErrorDot guide="guest" />
                </TabsTrigger>
                <TabsTrigger value="caregiver" className="px-4">
                  <ShieldAlert data-icon="inline-start" />
                  Caregiver Guide
                  <GuideErrorDot guide="caregiver" />
                </TabsTrigger>
              </TabsList>

              <TabsContent value="guest" className="mt-6 flex flex-col gap-10">
                <SettingsCard title="Guest settings" description="Shown on the overview page. Everyone who can open the guide can read it.">
                  <div className="grid items-start gap-4 sm:grid-cols-2">
                    <TextField name="guest.title" label="Title" maxLength={LIMITS.title} />
                    <TextField name="guest.wifi.network" label="Wi-Fi network" maxLength={LIMITS.wifiField} />
                    <TextField name="guest.subtitle" label="Subtitle" multiline rows={2} maxLength={LIMITS.subtitle} />
                    <div className="flex flex-col gap-4">
                      <TextField
                        name="guest.wifi.password"
                        label="Wi-Fi password"
                        maxLength={LIMITS.wifiField}
                        autoComplete="off"
                        spellCheck={false}
                        className="font-mono"
                      />
                      <TextField name="guest.wifi.note" label="Wi-Fi note (optional)" maxLength={LIMITS.note} />
                    </div>
                  </div>
                </SettingsCard>
                <SectionsEditor guide="guest" />
              </TabsContent>

              <TabsContent value="caregiver" className="mt-6 flex flex-col gap-10">
                <SettingsCard title="Caregiver settings" description="Only visible after the caregiver PIN. The emergency block always includes a Call 911 button.">
                  <div className="grid items-start gap-4 sm:grid-cols-2">
                    <TextField name="caregiver.title" label="Title" maxLength={LIMITS.title} />
                    <TextField name="caregiver.emergencyAddress" label="Emergency address" hint="Read to a 911 dispatcher." maxLength={LIMITS.address} />
                    <TextField name="caregiver.subtitle" label="Subtitle" multiline rows={3} maxLength={LIMITS.subtitle} />
                    <TextField
                      name="caregiver.emergencyNote"
                      label="Emergency note"
                      hint="Cross streets, landmarks, gate codes for responders…"
                      multiline
                      rows={3}
                      maxLength={LIMITS.note}
                    />
                  </div>
                </SettingsCard>
                <SectionsEditor guide="caregiver" />
              </TabsContent>
            </Tabs>

            <SaveBar draft={Boolean(draft)} submittingRef={submittingRef} />
          </form>
        </Form>
      </PendingPhotosProvider>
    </div>
  );
}

/** Dotted path of the first field with a message, e.g. "guest.sections.2.title". */
function firstErrorPath(errors: unknown, prefix: string): string | undefined {
  if (!errors || typeof errors !== "object") return undefined;
  if ("message" in errors && typeof errors.message === "string" && "type" in errors) return prefix;
  for (const [key, value] of Object.entries(errors)) {
    if (key === "ref" || key === "root") continue;
    const found = firstErrorPath(value, `${prefix}.${key}`);
    if (found) return found;
  }
  return undefined;
}

function GuideErrorDot({ guide }: { guide: GuideTab }) {
  const { errors } = useFormState<AdminFormValues>({ name: guide });
  return errors[guide] ? (
    <>
      <span className="ml-1 size-2 rounded-full bg-destructive" aria-hidden="true" />
      <span className="sr-only">(has problems)</span>
    </>
  ) : null;
}

function StatusAlerts({
  saved,
  draft,
  error,
  issues,
  defaultValues,
}: {
  saved: boolean;
  draft: boolean;
  error?: string;
  issues: AdminIssueView[];
  defaultValues: AdminFormValues;
}) {
  const { isDirty, submitCount, errors } = useFormState<AdminFormValues>();
  const clientInvalid = submitCount > 0 && (errors.guest !== undefined || errors.caregiver !== undefined);

  return (
    <div className="mt-6 flex flex-col gap-3" aria-live="polite">
      {saved && !isDirty && !draft ? (
        <Alert className="border-primary/30 bg-primary/5">
          <CircleCheck className="text-primary" />
          <AlertTitle>Saved</AlertTitle>
          <AlertDescription>Your changes are live on the guide.</AlertDescription>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>{error}</AlertTitle>
          {issues.length > 0 ? (
            <AlertDescription>
              <ul className="mt-1 list-disc pl-4">
                {issues.slice(0, 12).map((issue) => (
                  <li key={`${issue.guide}:${issue.path.join(".")}:${issue.message}`}>{describeIssue(issue, defaultValues)}</li>
                ))}
                {issues.length > 12 ? <li>…and {issues.length - 12} more</li> : null}
              </ul>
            </AlertDescription>
          ) : null}
        </Alert>
      ) : clientInvalid ? (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>Nothing was saved yet</AlertTitle>
          <AlertDescription>Fix the highlighted fields, then save again.</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

function SaveBar({ draft, submittingRef }: { draft: boolean; submittingRef: RefObject<boolean> }) {
  const { isDirty, isSubmitting, isSubmitSuccessful } = useFormState<AdminFormValues>();
  // A rejected draft is unsaved by definition.
  const dirty = isDirty || draft;
  // Saving needs the editor's JS (it builds the payload); the Lock form above does not.
  const hydrated = useMounted();
  const busy = isSubmitting || isSubmitSuccessful;

  // Warn before leaving with unsaved edits (not while the save itself navigates away).
  useWindowEvent("beforeunload", (event) => {
    if (dirty && !submittingRef.current) event.preventDefault();
  });

  // Sticky at the end of the form, so it spans exactly the editor column and
  // docks below the last section instead of floating over the cards.
  return (
    <div className="sticky bottom-0 z-30 mt-10 bg-linear-to-t from-background from-55% to-transparent pt-8 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="flex items-center gap-3 rounded-md border bg-card p-2 pl-4 shadow-[0_12px_32px_-16px_rgb(0_0_0/0.45)]">
        <span className="flex-1 text-sm" aria-live="polite">
          {dirty ? (
            <span className="flex items-center gap-2.5 font-medium">
              <span className="size-2.5 rounded-[2px] bg-primary" aria-hidden="true" />
              Unsaved changes
            </span>
          ) : (
            <span className="flex items-center gap-2 text-muted-foreground">
              <CircleCheck className="size-4" aria-hidden="true" />
              All changes saved
            </span>
          )}
        </span>
        <Button type="submit" size="lg" disabled={!hydrated || busy} className="h-10 rounded-sm px-5 font-semibold">
          <Save data-icon="inline-start" />
          {busy ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </div>
  );
}

function SettingsCard({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="rounded-3xl border bg-card p-5 shadow-xs sm:p-6">
      <h3 className="font-heading text-2xl leading-tight">{title}</h3>
      <p className="mb-5 text-sm text-muted-foreground">{description}</p>
      {children}
    </section>
  );
}

const FIELD_NAMES: Record<string, string> = {
  title: "Title",
  subtitle: "Subtitle",
  id: "URL id",
  icon: "Icon",
  summary: "Summary",
  body: "Body",
  label: "Label",
  value: "Value",
  network: "Network",
  images: "Photos",
  alt: "Photo description",
  caption: "Caption",
  password: "Password",
  note: "Note",
  emergencyAddress: "Emergency address",
  emergencyNote: "Emergency note",
};

/** "Guest › Section 2 “Kitchen” › Quick fact 1 › Label: Label is required" */
function describeIssue(issue: AdminIssueView, values: AdminFormValues): string {
  const parts: string[] = [issue.guide === "guest" ? "Guest" : "Caregiver"];
  const [first, second, ...rest] = issue.path;
  if (first === "sections" && typeof second === "number") {
    const title = values[issue.guide].sections[second]?.title;
    parts.push(`Section ${second + 1}${title ? ` “${title}”` : ""}`);
    if ((rest[0] === "quickFacts" || rest[0] === "images") && typeof rest[1] === "number") {
      parts.push(`${rest[0] === "images" ? "Photo" : "Quick fact"} ${rest[1] + 1}`);
      if (rest[2] !== undefined && rest[2] !== "id") parts.push(FIELD_NAMES[String(rest[2])] ?? String(rest[2]));
    } else if (rest[0] !== undefined) {
      parts.push(FIELD_NAMES[String(rest[0])] ?? String(rest[0]));
    }
  } else {
    for (const p of issue.path) if (typeof p === "string") parts.push(p === "wifi" ? "Wi-Fi" : (FIELD_NAMES[p] ?? p));
  }
  return `${parts.join(" › ")}: ${issue.message}`;
}
