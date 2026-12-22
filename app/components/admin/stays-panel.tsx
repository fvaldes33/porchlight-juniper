import { useMemo, type FormEvent } from "react";
import { useForm, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMounted } from "@mantine/hooks";
import { Ban, KeyRound, Link2, Plus, Printer, Trash2 } from "lucide-react";

import type { AccessInfo, StayFormErrors, StayView } from "~/lib/admin.server";
import { STAY_LIMITS, StayFormSchema, type StayFormInput } from "~/lib/stay-form";
import { cn } from "~/lib/utils";
import { CopyButton } from "../copy-button";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "../ui/form";
import { Input } from "../ui/input";

/**
 * /admin?view=stays: private guest links for invite mode. One stay =
 * one link that works from the day before check-in to the day after
 * check-out (see app/lib/stays.server.ts). Every form is a real HTML post to
 * /admin (the admin cookie is Path=/admin).
 */
export function StaysPanel({
  access,
  stays,
  createdId,
  error,
  stayErrors,
  stayDraft,
}: {
  access: AccessInfo;
  stays: StayView[];
  createdId: string | null;
  error?: string;
  stayErrors?: StayFormErrors;
  stayDraft?: StayFormInput;
}) {
  return (
    <div className="doc-enter mx-auto w-full max-w-4xl px-5 pt-8 pb-16 sm:px-8 sm:pt-12">
      <header className="flex flex-col gap-2">
        <p className="sign-tag w-fit">Manage</p>
        <h1 className="font-heading text-5xl leading-none">Stays</h1>
        <p className="max-w-[62ch] text-muted-foreground">
          Each stay gets its own private link to the guide. It opens the day before check-in, closes the day after
          check-out, and you can revoke it any time.
        </p>
      </header>

      {access.mode !== "invite" ? (
        <ModeNotice mode={access.mode} />
      ) : !access.staysReady ? (
        <Alert className="mt-8">
          <KeyRound />
          <AlertTitle>The database isn&rsquo;t connected</AlertTitle>
          <AlertDescription>
            <p>
              Stays live in D1. Add the <code className="font-mono">DB</code> binding (it&rsquo;s in{" "}
              <code className="font-mono">wrangler.jsonc</code>) and deploy again.
            </p>
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <NewStayForm error={error} stayErrors={stayErrors} stayDraft={stayDraft} />
          <StayList stays={stays} createdId={createdId} />
        </>
      )}
    </div>
  );
}

function ModeNotice({ mode }: { mode: AccessInfo["mode"] }) {
  return (
    <Alert className="mt-8">
      <Link2 />
      <AlertTitle>Private links are off</AlertTitle>
      <AlertDescription className="flex flex-col gap-2">
        <p>
          {mode === "network"
            ? "The guide opens for anyone on your home network."
            : "The guide is public: anyone with the address can open it."}{" "}
          To send each guest their own link as well, choose <strong>Home network + private links</strong> in{" "}
          <a href="/admin?view=settings#access-heading" className="font-medium underline underline-offset-4">
            Settings
          </a>
          .
        </p>
      </AlertDescription>
    </Alert>
  );
}

const EMPTY_DRAFT: StayFormInput = { label: "", startsOn: "", endsOn: "" };

function NewStayForm({ error, stayErrors, stayDraft }: { error?: string; stayErrors?: StayFormErrors; stayDraft?: StayFormInput }) {
  const serverErrors = useMemo<FieldErrors<StayFormInput> | undefined>(() => {
    if (!stayErrors) return undefined;
    const out: FieldErrors<StayFormInput> = {};
    for (const [field, message] of Object.entries(stayErrors) as [keyof StayFormInput, string][]) {
      out[field] = { type: "server", message };
    }
    return out;
  }, [stayErrors]);
  const form = useForm<StayFormInput>({
    resolver: zodResolver(StayFormSchema),
    defaultValues: stayDraft ?? EMPTY_DRAFT,
    errors: serverErrors,
  });
  const hydrated = useMounted();

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    const formElement = event.currentTarget;
    void form.handleSubmit(() => formElement.submit())(event);
  };

  return (
    <section aria-labelledby="new-stay" className="mt-10 rounded-lg border bg-card p-5 sm:p-6">
      <h2 id="new-stay" className="sign-label mb-4">
        New stay
      </h2>
      <Form {...form}>
        <form method="post" action="/admin" noValidate={hydrated} onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-[1fr_auto_auto_auto] sm:items-start">
          <input type="hidden" name="intent" value="create-stay" />
          <FormField
            control={form.control}
            name="label"
            render={({ field }) => (
              <FormItem className="gap-1.5">
                <FormLabel>Who&rsquo;s staying</FormLabel>
                <FormControl>
                  <Input {...field} placeholder="The Parkers" maxLength={STAY_LIMITS.label} required autoComplete="off" />
                </FormControl>
                <FormMessage className="text-xs font-medium" />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="startsOn"
            render={({ field }) => (
              <FormItem className="gap-1.5">
                <FormLabel>Check-in</FormLabel>
                <FormControl>
                  <Input {...field} type="date" required />
                </FormControl>
                <FormMessage className="text-xs font-medium" />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="endsOn"
            render={({ field }) => (
              <FormItem className="gap-1.5">
                <FormLabel>Check-out</FormLabel>
                <FormControl>
                  <Input {...field} type="date" required />
                </FormControl>
                <FormMessage className="text-xs font-medium" />
              </FormItem>
            )}
          />
          <Button type="submit" className="sm:mt-[1.375rem]">
            <Plus data-icon="inline-start" />
            Create link
          </Button>
        </form>
      </Form>
      {error && !stayErrors ? <p className="mt-3 text-sm font-medium text-destructive">{error}</p> : null}
    </section>
  );
}

const STATUS_LABEL: Record<StayView["status"], string> = {
  active: "Open now",
  upcoming: "Upcoming",
  ended: "Ended",
  revoked: "Revoked",
};

const DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const formatDay = (day: string) => DATE.format(new Date(`${day}T00:00:00Z`));

function StayList({ stays, createdId }: { stays: StayView[]; createdId: string | null }) {
  if (stays.length === 0) {
    return <p className="mt-8 text-muted-foreground">No stays yet. Create one above and send the link to your guest.</p>;
  }
  return (
    <ol className="mt-8 flex flex-col gap-3">
      {stays.map((stay) => {
        const live = stay.status === "active" || stay.status === "upcoming";
        return (
          <li
            key={stay.id}
            className={cn(
              "rounded-lg border bg-card p-4 sm:p-5",
              stay.id === createdId && "border-primary ring-2 ring-primary/25",
              !live && "opacity-70",
            )}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-heading text-2xl leading-tight">{stay.label}</h3>
                <p className="mt-1 font-mono text-xs text-muted-foreground">
                  {formatDay(stay.startsOn)} → {formatDay(stay.endsOn)}
                </p>
              </div>
              <Badge variant={stay.status === "active" ? "default" : stay.status === "revoked" ? "destructive" : "outline"}>
                {STATUS_LABEL[stay.status]}
              </Badge>
            </div>

            {live ? (
              <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
                <Input readOnly value={stay.link} aria-label={`Private link for ${stay.label}`} className="font-mono text-xs" />
                <div className="flex shrink-0 gap-2">
                  <CopyButton value={stay.link} label="Copy link" ariaLabel={`Copy the link for ${stay.label}`} />
                  <Button asChild variant="outline" size="sm">
                    <a href={`/admin?view=sign&stay=${stay.id}`}>
                      <Printer data-icon="inline-start" />
                      Sign
                    </a>
                  </Button>
                </div>
              </div>
            ) : null}

            <div className="mt-3 flex justify-end gap-1">
              {live ? (
                <form method="post" action="/admin">
                  <input type="hidden" name="intent" value="revoke-stay" />
                  <input type="hidden" name="id" value={stay.id} />
                  <Button type="submit" variant="ghost" size="sm" className="text-destructive">
                    <Ban data-icon="inline-start" />
                    Revoke
                  </Button>
                </form>
              ) : (
                <form method="post" action="/admin">
                  <input type="hidden" name="intent" value="delete-stay" />
                  <input type="hidden" name="id" value={stay.id} />
                  <Button type="submit" variant="ghost" size="sm">
                    <Trash2 data-icon="inline-start" />
                    Remove
                  </Button>
                </form>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
