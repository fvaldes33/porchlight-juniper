import { useMemo, type FormEvent } from "react";
import { useForm, type DefaultValues, type FieldErrors, type FieldValues, type Resolver } from "react-hook-form";
import { useMounted } from "@mantine/hooks";

/**
 * A react-hook-form form that is also a real HTML post to /admin (the admin
 * cookie is Path=/admin, so posts must be document requests).
 *
 * The zod resolver checks fields as the admin types; a valid submit lets the
 * browser post the form natively. Without JavaScript the browser posts it
 * straight away. Either way the server parses it again and is authoritative:
 * its field messages (`serverErrors`, keyed "wifi.network"-style) show in the
 * same FormMessage slots, during SSR too.
 */
export function usePostedForm<T extends FieldValues>({
  resolver,
  defaultValues,
  serverErrors,
}: {
  resolver: Resolver<T>;
  defaultValues: DefaultValues<T>;
  serverErrors?: Record<string, string>;
}) {
  const errors = useMemo(() => toFieldErrors<T>(serverErrors), [serverErrors]);
  const form = useForm<T>({ resolver, defaultValues, errors });
  const hydrated = useMounted();

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    const element = event.currentTarget;
    void form.handleSubmit(() => element.submit())(event);
  };

  return { form, formProps: { method: "post", action: "/admin", noValidate: hydrated, onSubmit } as const };
}

/** "wifi.network" -> { wifi: { network: { type, message } } }, as react-hook-form expects. */
export function toFieldErrors<T extends FieldValues>(messages: Record<string, string> | undefined): FieldErrors<T> | undefined {
  if (!messages) return undefined;
  const errors: Record<string, unknown> = {};
  for (const [path, message] of Object.entries(messages)) {
    const keys = path.split(".");
    const last = keys.pop() ?? path;
    let node = errors;
    for (const key of keys) {
      node[key] ??= {};
      node = node[key] as Record<string, unknown>;
    }
    node[last] = { type: "server", message };
  }
  return errors as FieldErrors<T>;
}
