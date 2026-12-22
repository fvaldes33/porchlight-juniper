import { useClipboard } from "@mantine/hooks";
import { Check, Copy, X } from "lucide-react";

import { cn } from "~/lib/utils";
import { Button } from "./ui/button";

/**
 * Copy-to-clipboard button backed by @mantine/hooks' `useClipboard`
 * (handles the clipboard call and the "copied" timeout). Shows Copy -> Check
 * with "Copied" feedback, announced politely to screen readers.
 */
export function CopyButton({
  value,
  label = "Copy",
  ariaLabel,
  variant = "outline",
  size = "sm",
  className,
}: {
  value: string;
  label?: string;
  ariaLabel?: string;
  variant?: React.ComponentProps<typeof Button>["variant"];
  size?: React.ComponentProps<typeof Button>["size"];
  className?: string;
}) {
  const clipboard = useClipboard({ timeout: 1800 });
  const copied = clipboard.copied;
  // e.g. no clipboard permission / insecure context: say so instead of failing silently.
  const failed = !copied && clipboard.error !== null;

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      onClick={() => {
        clipboard.reset();
        clipboard.copy(value);
      }}
      aria-label={ariaLabel}
      className={cn("transition-colors", copied && "text-primary", failed && "text-destructive", className)}
    >
      {copied ? (
        <Check data-icon="inline-start" />
      ) : failed ? (
        <X data-icon="inline-start" />
      ) : (
        <Copy data-icon="inline-start" />
      )}
      <span aria-live="polite">{copied ? "Copied" : failed ? "Copy failed" : label}</span>
    </Button>
  );
}
