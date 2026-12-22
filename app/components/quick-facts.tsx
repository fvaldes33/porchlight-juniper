import { Phone } from "lucide-react";

import type { QuickFact } from "~/content/schema";
import { telHref } from "~/lib/format";
import { withContentKeys } from "~/lib/keys";
import { cn } from "~/lib/utils";
import { CopyButton } from "./copy-button";
import { Button } from "./ui/button";

/**
 * Quick facts as clean label/value rows. `tel` facts get a tap-to-call button
 * (the tel: link keeps only digits and a leading +), `copyable` facts get a
 * copy button.
 */
export function QuickFacts({ facts, className }: { facts: QuickFact[]; className?: string }) {
  if (facts.length === 0) return null;
  return (
    <dl className={cn("divide-y divide-border overflow-hidden rounded-md border bg-card", className)}>
      {withContentKeys(facts, (f) => `${f.label}\u0000${f.value}`).map(({ key, item: fact }) => (
        <div key={key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:flex-nowrap sm:px-5">
          <dt className="sign-label min-w-0 flex-1 text-[0.68rem] text-muted-foreground">{fact.label}</dt>
          <dd className="flex min-w-0 items-center gap-2 sm:justify-end">
            <span className={cn("font-semibold break-words", (fact.tel || fact.copyable) && "font-mono text-[0.95rem] font-medium tabular-nums")}>
              {fact.value}
            </span>
            {fact.tel && (
              <Button asChild size="sm" className="shrink-0 rounded-sm font-semibold">
                <a href={telHref(fact.value)} aria-label={`Call ${fact.label}`}>
                  <Phone data-icon="inline-start" />
                  Call
                </a>
              </Button>
            )}
            {fact.copyable && <CopyButton value={fact.value} ariaLabel={`Copy ${fact.label}`} className="shrink-0 rounded-sm" />}
          </dd>
        </div>
      ))}
    </dl>
  );
}
