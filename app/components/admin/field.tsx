import type { ComponentProps } from "react";
import { useFormContext, type FieldPath, type FieldPathValue } from "react-hook-form";

import { cn } from "~/lib/utils";
import { FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "../ui/form";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import type { AdminFormValues } from "./draft";

/** Every form path whose value is a plain string (titles, bodies, labels…). */
export type StringFieldPath = {
  [P in FieldPath<AdminFormValues>]: FieldPathValue<AdminFormValues, P> extends string | undefined ? P : never;
}[FieldPath<AdminFormValues>];

type InputProps = Omit<ComponentProps<"input">, "name" | "value" | "defaultValue" | "onChange" | "onBlur" | "ref">;
type TextareaProps = Omit<ComponentProps<"textarea">, "name" | "value" | "defaultValue" | "onChange" | "onBlur" | "ref">;

interface BaseProps {
  name: StringFieldPath;
  label: string;
  /** Visually hidden label (still announced). */
  hideLabel?: boolean;
  hint?: string;
  /** Applied to the value before it is stored, e.g. lowercasing ids. */
  transform?: (value: string) => string;
  itemClassName?: string;
}

/**
 * One labelled text control bound to the admin form (react-hook-form
 * Controller via shadcn FormField). The hint is replaced by the zod message
 * (client- or server-side) when the field is invalid.
 */
export function TextField(props: BaseProps & ({ multiline?: false } & InputProps)): React.ReactElement;
export function TextField(props: BaseProps & ({ multiline: true } & TextareaProps)): React.ReactElement;
export function TextField({
  name,
  label,
  hideLabel,
  hint,
  transform,
  itemClassName,
  multiline,
  ...controlProps
}: BaseProps & { multiline?: boolean } & (InputProps | TextareaProps)) {
  const { control } = useFormContext<AdminFormValues>();
  return (
    <FormField
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        // No `name` attribute on purpose: the save posts one JSON `payload`
        // field, not every control (see admin-editor.tsx).
        const bound = {
          ref: field.ref,
          value: (field.value as string | undefined) ?? "",
          onBlur: field.onBlur,
          disabled: field.disabled,
        };
        return (
          <FormItem className={cn("gap-1.5", itemClassName)}>
            <FormLabel className={hideLabel ? "sr-only" : undefined}>{label}</FormLabel>
            <FormControl>
              {multiline ? (
                <Textarea
                  {...(controlProps as TextareaProps)}
                  {...bound}
                  onChange={(e) => field.onChange(transform ? transform(e.target.value) : e.target.value)}
                />
              ) : (
                <Input
                  {...(controlProps as InputProps)}
                  {...bound}
                  onChange={(e) => field.onChange(transform ? transform(e.target.value) : e.target.value)}
                />
              )}
            </FormControl>
            {fieldState.error ? (
              <FormMessage className="text-xs font-medium" />
            ) : hint ? (
              <FormDescription className="text-xs">{hint}</FormDescription>
            ) : null}
          </FormItem>
        );
      }}
    />
  );
}
