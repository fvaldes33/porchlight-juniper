import { cn } from "~/lib/utils";

/** The assistant's mark: a signal-green help-point square with a "?" (like a station's help point). */
export function HelpPointMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("grid size-9 shrink-0 place-items-center rounded-sm bg-primary font-heading text-xl leading-none text-primary-foreground", className)}
    >
      ?
    </span>
  );
}
