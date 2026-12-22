/**
 * Documentation-style page pieces, dressed as wayfinding signage: a readable
 * column (max-w-3xl), a page header (sign tag, condensed display title, plain
 * lead), a building-directory list (pictogram square, name, number, arrow),
 * and a prev/next pager. Composed from shadcn primitives and lucide icons.
 */
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Link } from "react-router";

import type { SectionLink, SectionSummary } from "~/content/schema";
import { cn } from "~/lib/utils";
import { SectionIcon } from "./section-icon";

export function DocColumn({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("doc-enter mx-auto w-full max-w-3xl px-5 pt-8 pb-20 sm:px-8 sm:pt-12 lg:pt-14", className)}>
      {children}
    </div>
  );
}

export function DocHeader({
  eyebrow,
  title,
  lead,
  icon,
  children,
}: {
  eyebrow: React.ReactNode;
  title: string;
  lead?: string;
  icon?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <header className="flex flex-col gap-5">
      <div className="flex items-center gap-2.5">
        {icon}
        <p className="sign-tag">{eyebrow}</p>
      </div>
      <h1 className="font-heading text-[2.75rem] leading-[0.98] text-balance sm:text-[4rem]">{title}</h1>
      {lead && <p className="max-w-[56ch] text-lg leading-relaxed text-pretty text-muted-foreground sm:text-xl">{lead}</p>}
      {children}
    </header>
  );
}

export function DocHeading({ children, id }: { children: React.ReactNode; id?: string }) {
  return (
    <h2 id={id} className="sign-label mb-0 border-b-[3px] border-foreground pb-2.5">
      {children}
    </h2>
  );
}

/**
 * Section quick links. `reloadDocument` is used for caregiver links so the
 * Path=/caregiver cookie is always sent with a full document request.
 */
export function SectionLinkList({
  sections,
  hrefFor,
  reloadDocument = false,
}: {
  sections: SectionSummary[];
  hrefFor: (id: string) => string;
  reloadDocument?: boolean;
}) {
  return (
    <ol className="flex flex-col">
      {sections.map((s, i) => (
        <li key={s.id} className="border-b">
          <Link
            to={hrefFor(s.id)}
            reloadDocument={reloadDocument}
            prefetch={reloadDocument ? "none" : "intent"}
            className="group flex items-center gap-4 py-3.5 transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none sm:gap-5"
          >
            <SectionIcon icon={s.icon} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="font-heading text-[1.35rem] leading-tight transition-colors group-hover:text-primary">{s.title}</span>
              {s.summary && <span className="truncate text-[0.92rem] text-muted-foreground">{s.summary}</span>}
            </span>
            <span aria-hidden="true" className="hidden font-mono text-sm text-muted-foreground tabular-nums sm:block">
              {String(i + 1).padStart(2, "0")}
            </span>
            <span
              aria-hidden="true"
              className="grid size-10 shrink-0 place-items-center rounded-sm bg-muted text-foreground transition-[background-color,color] group-hover:bg-primary group-hover:text-primary-foreground"
            >
              <ArrowRight className="size-5 transition-transform group-hover:translate-x-0.5" strokeWidth={2.5} />
            </span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

export function Pager({
  prev,
  next,
  hrefFor,
  reloadDocument = false,
}: {
  prev: SectionLink | null;
  next: SectionLink | null;
  hrefFor: (id: string) => string;
  reloadDocument?: boolean;
}) {
  if (!prev && !next) return null;
  const item = (link: SectionLink, dir: "prev" | "next") => (
    <Link
      to={hrefFor(link.id)}
      reloadDocument={reloadDocument}
      prefetch={reloadDocument ? "none" : "intent"}
      className={cn(
        "group flex items-center gap-3 rounded-md border bg-card px-4 py-3.5 transition-[background-color,color,border-color] hover:border-plate hover:bg-plate hover:text-plate-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        dir === "next" && "flex-row-reverse text-right sm:col-start-2",
      )}
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-sm bg-primary text-primary-foreground" aria-hidden="true">
        {dir === "prev" ? <ArrowLeft className="size-5" strokeWidth={2.5} /> : <ArrowRight className="size-5" strokeWidth={2.5} />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="sign-label text-[0.65rem] opacity-60">{dir === "prev" ? "Previous" : "Next"}</span>
        <span className="truncate font-heading text-lg leading-tight">{link.title}</span>
      </span>
    </Link>
  );
  return (
    <nav aria-label="Pages" className="mt-16 grid grid-cols-1 gap-3 border-t-[3px] border-foreground pt-6 sm:grid-cols-2">
      {prev && item(prev, "prev")}
      {next && item(next, "next")}
    </nav>
  );
}

/** Centered status message (404, not configured, blocked...). */
export function StatusPanel({
  icon: Icon,
  title,
  details,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  details: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="doc-enter flex min-h-[calc(100svh-8rem)] flex-col items-center justify-center gap-4 px-5 py-12 text-center">
      <span className="grid size-14 place-items-center rounded-md bg-plate text-plate-foreground" aria-hidden="true">
        <Icon className="size-7" />
      </span>
      <div className="flex max-w-sm flex-col gap-1.5">
        <h1 className="font-heading text-[2.25rem] leading-none">{title}</h1>
        <p className="text-pretty text-muted-foreground">{details}</p>
      </div>
      {children}
    </div>
  );
}
