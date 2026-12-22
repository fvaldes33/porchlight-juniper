import type { Section, SectionLink } from "~/content/schema";
import { DocHeader, Pager } from "./doc";
import { Markdown } from "./markdown";
import { QuickFacts } from "./quick-facts";
import { SectionIcon } from "./section-icon";
import { SectionPhotos } from "./section-photos";

/** One focused docs page for a section: header, quick facts, Markdown body, pager. */
export function SectionArticle({
  eyebrow,
  section,
  prev,
  next,
  hrefFor,
  mediaBase,
  reloadDocument = false,
}: {
  eyebrow: string;
  section: Section;
  prev: SectionLink | null;
  next: SectionLink | null;
  hrefFor: (id: string) => string;
  /** The guide's photo route: /media (guest) or /caregiver/media. */
  mediaBase: string;
  reloadDocument?: boolean;
}) {
  const facts = section.quickFacts ?? [];
  const body = section.body.trim();
  const images = section.images ?? [];
  return (
    <article>
      <DocHeader eyebrow={eyebrow} title={section.title} lead={section.summary} icon={<SectionIcon icon={section.icon} size="sm" />} />
      <div className="mt-10">
        {facts.length > 0 && (
          <section aria-label="At a glance" className="mb-10">
            <p className="sign-label mb-3 border-b-[3px] border-foreground pb-2.5">At a glance</p>
            <QuickFacts facts={facts} />
          </section>
        )}
        <SectionPhotos images={images} mediaBase={mediaBase} />
        {body ? <Markdown>{body}</Markdown> : facts.length === 0 && images.length === 0 && <p className="text-muted-foreground">Nothing here yet.</p>}
      </div>
      <Pager prev={prev} next={next} hrefFor={hrefFor} reloadDocument={reloadDocument} />
    </article>
  );
}
