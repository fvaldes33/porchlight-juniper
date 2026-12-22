/**
 * The answer board: what the house assistant "says" on the main screen. A
 * canvas document (app/content/canvas.ts) rendered with the guide's own
 * signs: the Wi-Fi plate, quick facts with call/copy buttons, photo plates,
 * the emergency placard, plus headline, step, checklist and note signs.
 * A plain `switch` picks the component for each block (as on
 * francovaldes.dev); unknown types render nothing.
 */
import { ArrowLeft, ArrowRight, Check, CircleAlert, Lightbulb, OctagonAlert } from "lucide-react";
import { useId, useState } from "react";
import { Link } from "react-router";

import type { CanvasBlock, CanvasDocument } from "~/content/canvas";
import { withContentKeys } from "~/lib/keys";
import { cn } from "~/lib/utils";
import { EmergencyPlacard } from "../emergency-placard";
import { QuickFacts } from "../quick-facts";
import { SectionIcon } from "../section-icon";
import { PhotoPlate } from "../section-photos";
import { Button } from "../ui/button";
import { WifiCard } from "../wifi-card";

type Block<T extends CanvasBlock["type"]> = Extract<CanvasBlock, { type: T }>;

function BoardLabel({ children }: { children: React.ReactNode }) {
  return <p className="sign-label mb-3 border-b-[3px] border-foreground pb-2.5">{children}</p>;
}

function AnswerSign({ block }: { block: Block<"answer"> }) {
  return (
    <section className="border-l-[6px] border-primary py-1 pl-5">
      <p className="font-heading text-[1.9rem] leading-[1.02] text-balance sm:text-[2.35rem]">{block.title}</p>
      {block.text && <p className="mt-3 max-w-[60ch] text-lg leading-relaxed text-pretty text-muted-foreground">{block.text}</p>}
    </section>
  );
}

function StepsSign({ block }: { block: Block<"steps"> }) {
  return (
    <section>
      <BoardLabel>{block.title}</BoardLabel>
      <ol className="flex flex-col">
        {withContentKeys(block.steps, (s) => s).map(({ key, item }, i) => (
          <li key={key} className="flex gap-4 border-b py-3.5 last:border-b-0">
            <span
              aria-hidden="true"
              className="grid size-9 shrink-0 place-items-center rounded-sm bg-plate font-mono text-sm font-semibold text-plate-foreground tabular-nums"
            >
              {String(i + 1).padStart(2, "0")}
            </span>
            <p className="min-w-0 flex-1 pt-1.5 text-[1.05rem] leading-relaxed text-pretty">{item}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function ChecklistSign({ block }: { block: Block<"checklist"> }) {
  const [done, setDone] = useState<ReadonlySet<string>>(() => new Set());
  const baseId = useId();
  const items = withContentKeys(block.items, (s) => s);
  const toggle = (key: string) =>
    setDone((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return (
    <section>
      <div className="mb-3 flex items-end justify-between gap-3 border-b-[3px] border-foreground pb-2.5">
        <p className="sign-label">{block.title}</p>
        <p className="font-mono text-xs text-muted-foreground tabular-nums" aria-live="polite">
          {done.size}/{items.length} done
        </p>
      </div>
      <ul className="flex flex-col">
        {items.map(({ key, item }, i) => {
          const checked = done.has(key);
          const id = `${baseId}-${i}`;
          return (
            <li key={key} className="border-b last:border-b-0">
              <label htmlFor={id} className="flex cursor-pointer items-start gap-3.5 py-3">
                <input id={id} type="checkbox" checked={checked} onChange={() => toggle(key)} className="peer sr-only" />
                <span
                  aria-hidden="true"
                  className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-sm border-2 border-foreground bg-card text-primary-foreground transition-colors peer-checked:border-primary peer-checked:bg-primary peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50"
                >
                  {checked && <Check className="size-4" strokeWidth={3.5} />}
                </span>
                <span className={cn("text-[1.05rem] leading-relaxed transition-colors", checked && "text-muted-foreground line-through")}>{item}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const NOTE_STYLES = {
  tip: { icon: Lightbulb, label: "Tip", box: "border-primary/40 bg-primary/[0.07]", badge: "bg-primary text-primary-foreground" },
  warning: { icon: CircleAlert, label: "Heads up", box: "border-foreground/80 bg-card", badge: "bg-foreground text-background" },
  danger: {
    icon: OctagonAlert,
    label: "Danger",
    box: "border-destructive bg-destructive text-destructive-foreground",
    badge: "bg-destructive-foreground text-destructive",
  },
} as const;

function NoteSign({ block }: { block: Block<"note"> }) {
  const style = NOTE_STYLES[block.tone];
  const Icon = style.icon;
  return (
    <aside className={cn("relative overflow-hidden rounded-md border-2 p-4 sm:p-5", style.box)}>
      {block.tone !== "tip" && <div aria-hidden="true" className="placard-stripe absolute inset-x-0 top-0 h-1.5" />}
      <div className="flex gap-3.5">
        <span className={cn("grid size-9 shrink-0 place-items-center rounded-sm", style.badge)} aria-hidden="true">
          <Icon className="size-5" strokeWidth={2.5} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="sign-label text-[0.68rem] opacity-75">{style.label}</p>
          {block.title && <p className="mt-0.5 font-heading text-xl leading-tight">{block.title}</p>}
          <p className="mt-1 leading-relaxed text-pretty">{block.text}</p>
        </div>
      </div>
    </aside>
  );
}

function FactsSign({ block }: { block: Block<"facts"> }) {
  const external = block.href.startsWith("/caregiver");
  return (
    <section>
      <div className="mb-3 flex items-end justify-between gap-3 border-b-[3px] border-foreground pb-2.5">
        <p className="sign-label">{block.title}</p>
        <Link to={block.href} reloadDocument={external} className="text-sm font-medium text-primary underline-offset-4 hover:underline">
          Full page
        </Link>
      </div>
      <QuickFacts facts={block.facts} />
    </section>
  );
}

function PhotosSign({ block }: { block: Block<"photos"> }) {
  const single = block.photos.length === 1;
  return (
    <section>
      <BoardLabel>Look for</BoardLabel>
      <ol className={cn("grid gap-4", single ? "max-w-md" : "sm:grid-cols-2")}>
        {block.photos.map((photo, i) => (
          <li key={photo.id}>
            <PhotoPlate image={photo} src={photo.src} index={i} />
          </li>
        ))}
      </ol>
    </section>
  );
}

function SectionSign({ block }: { block: Block<"section"> }) {
  return (
    <Link
      to={block.href}
      reloadDocument={block.href.startsWith("/caregiver")}
      className="group flex items-center gap-4 rounded-md border bg-card p-3.5 pr-4 transition-[background-color,color,border-color] hover:border-plate hover:bg-plate hover:text-plate-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <SectionIcon icon={block.icon} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="sign-label text-[0.62rem] opacity-60">Full guide page</span>
        <span className="font-heading text-[1.3rem] leading-tight">{block.title}</span>
        {block.summary && <span className="truncate text-sm opacity-70">{block.summary}</span>}
      </span>
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-sm bg-primary text-primary-foreground">
        <ArrowRight className="size-5 transition-transform group-hover:translate-x-0.5" strokeWidth={2.5} />
      </span>
    </Link>
  );
}

export function BoardBlock({ block, index }: { block: CanvasBlock; index: number }) {
  switch (block.type) {
    case "answer":
      return <AnswerSign block={block} />;
    case "steps":
      return <StepsSign block={block} />;
    case "checklist":
      return <ChecklistSign block={block} />;
    case "note":
      return <NoteSign block={block} />;
    case "wifi":
      return <WifiCard wifi={block} headingId={`board-wifi-${index}`} />;
    case "facts":
      return <FactsSign block={block} />;
    case "photos":
      return <PhotosSign block={block} />;
    case "section":
      return <SectionSign block={block} />;
    case "emergency":
      return <EmergencyPlacard address={block.address} note={block.note} headingId={`board-emergency-${index}`} />;
    default:
      return null;
  }
}

export function AnswerBoard({
  document,
  pending,
  onBack,
}: {
  document: CanvasDocument | null;
  pending: boolean;
  onBack: () => void;
}) {
  const blocks = document ? withContentKeys(document.blocks, (b) => JSON.stringify(b)) : [];
  return (
    <div className="mx-auto w-full max-w-3xl px-5 pt-8 pb-28 sm:px-8 sm:pt-12 lg:pb-20">
      <div className="flex items-center justify-between gap-3">
        <p className="sign-tag">Answer</p>
        <Button type="button" variant="outline" size="sm" className="rounded-sm" onClick={onBack}>
          <ArrowLeft data-icon="inline-start" />
          Back to page
        </Button>
      </div>

      {document ? (
        // Keyed by the document so each new answer replays the staggered entrance.
        <div key={document.title + document.blocks.length} className="doc-enter">
          <h1 className="mt-5 font-heading text-[2.6rem] leading-[0.98] text-balance sm:text-[3.4rem]">{document.title}</h1>
          <div className={cn("mt-8 flex flex-col gap-8 transition-opacity", pending && "opacity-50")}>
            {blocks.map(({ key, item }, i) => (
              <BoardBlock key={key} block={item} index={i} />
            ))}
          </div>
        </div>
      ) : (
        <BoardPlaceholder />
      )}
    </div>
  );
}

/** While the first answer is being composed: a blank sign being put up. */
function BoardPlaceholder() {
  return (
    <output className="mt-5 block" aria-label="Putting the answer together">
      <div className="h-12 w-3/4 animate-pulse rounded-sm bg-muted sm:h-16" />
      <div className="mt-8 flex flex-col gap-4">
        <div className="relative h-28 overflow-hidden rounded-md bg-plate text-plate-foreground">
          <div aria-hidden="true" className="placard-stripe board-sweep absolute inset-0" />
        </div>
        <div className="h-5 w-2/3 animate-pulse rounded-sm bg-muted" />
        <div className="h-5 w-1/2 animate-pulse rounded-sm bg-muted" />
      </div>
    </output>
  );
}
