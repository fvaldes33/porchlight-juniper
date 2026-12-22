import { useMemo, type FormEvent } from "react";
import { useForm, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMounted } from "@mantine/hooks";
import { ArrowLeft, CircleAlert, LockKeyhole } from "lucide-react";

import { MAX_PIN_LENGTH, PinFormSchema, type PinFormInput } from "~/lib/pin-form";
import { Button } from "./ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "./ui/form";
import { Input } from "./ui/input";
import { TurnstileWidget } from "./turnstile-widget";

/**
 * Centered PIN card used by /caregiver (and its section pages) and /admin.
 * Deliberately receives no guide content: this is what people see before
 * unlocking, so it renders nothing but the form.
 *
 * Progressive enhancement: this is a REAL HTML form (method=post, action,
 * named inputs). Before hydration (or without JS) the browser posts it
 * natively, with `required` as the only check. Once hydrated,
 * react-hook-form + the shared zod schema validate first and, when valid,
 * hand the same form back to the browser with `form.submit()`: still a full
 * document POST, so the Path-scoped session cookie is set and later sent
 * correctly. The server re-validates with the same schema and stays
 * authoritative; its "Incorrect code" comes back as a FormMessage.
 */
export function LockScreen({
  title,
  description,
  action,
  error,
  next,
  inputLabel = "Code",
  inputMode = "numeric",
  backHref = "/",
  backLabel = "Back to the welcome guide",
  turnstileSiteKey,
}: {
  title: string;
  description: string;
  action: string;
  error?: string;
  next?: string;
  inputLabel?: string;
  inputMode?: "numeric" | "text";
  backHref?: string;
  backLabel?: string;
  /** Cloudflare Turnstile's public site key, when it's configured. */
  turnstileSiteKey?: string | null;
}) {
  // Server errors seed the form's errors, so they render on the server too (no JS needed).
  const serverErrors = useMemo<FieldErrors<PinFormInput> | undefined>(
    () => (error ? { pin: { type: "server", message: error } } : undefined),
    [error],
  );
  const form = useForm<PinFormInput>({
    resolver: zodResolver(PinFormSchema),
    defaultValues: { pin: "" },
    errors: serverErrors,
  });
  // Native constraint validation until hydration; zod (with inline messages) after.
  const hydrated = useMounted();

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    const formElement = event.currentTarget;
    void form.handleSubmit(() => formElement.submit())(event);
  };

  return (
    <div className="doc-enter flex min-h-[calc(100svh-6rem)] flex-col items-center justify-center px-5 py-12">
      <div className="w-full max-w-sm overflow-hidden rounded-lg border bg-card shadow-[0_18px_40px_-24px_rgb(0_0_0/0.35)]">
        <div className="flex items-center gap-2.5 bg-plate px-5 py-3 text-plate-foreground">
          <LockKeyhole className="size-4" strokeWidth={2.5} aria-hidden="true" />
          <span className="sign-label text-[0.68rem]">Code required</span>
        </div>
        <div className="p-7 sm:p-8">
        <div className="flex flex-col gap-2">
          <h1 className="font-heading text-[2.4rem] leading-none">{title}</h1>
          <p className="text-[0.95rem] leading-relaxed text-pretty text-muted-foreground">{description}</p>
        </div>

        <Form {...form}>
          <form
            method="post"
            action={action}
            noValidate={hydrated}
            onSubmit={onSubmit}
            className="mt-6 flex flex-col gap-4"
          >
            <input type="hidden" name="intent" value="unlock" />
            {next ? <input type="hidden" name="next" value={next} /> : null}
            <FormField
              control={form.control}
              name="pin"
              render={({ field, fieldState }) => (
                <FormItem>
                  <FormLabel className="sr-only">{inputLabel}</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      type="password"
                      inputMode={inputMode}
                      autoComplete="off"
                      placeholder="••••"
                      maxLength={MAX_PIN_LENGTH}
                      required
                      // oxlint-disable-next-line jsx-a11y/no-autofocus -- single-purpose PIN screen: the labelled code input is the only control, focusing it is the expected affordance
                      autoFocus
                      className="h-14 rounded-md text-center font-mono text-2xl tracking-[0.45em] placeholder:tracking-[0.45em] placeholder:text-muted-foreground/40 md:text-2xl"
                    />
                  </FormControl>
                  {fieldState.error ? (
                    <div className="flex items-start justify-center gap-2 rounded-xl bg-destructive/8 px-3 py-2.5 text-destructive">
                      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                      <FormMessage role="alert" className="font-medium" />
                    </div>
                  ) : null}
                </FormItem>
              )}
            />
            {turnstileSiteKey ? <TurnstileWidget siteKey={turnstileSiteKey} /> : null}
            <Button type="submit" size="lg" className="h-12 w-full rounded-md text-base font-semibold">
              Unlock
            </Button>
          </form>
        </Form>
        </div>
      </div>

      <Button asChild variant="link" className="mt-5 text-muted-foreground">
        <a href={backHref}>
          <ArrowLeft data-icon="inline-start" />
          {backLabel}
        </a>
      </Button>
    </div>
  );
}
