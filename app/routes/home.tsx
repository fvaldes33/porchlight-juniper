import { ArrowRight, BookOpenText } from "lucide-react";

import type { Route } from "./+types/home";
import { AskBar } from "~/components/ask/ask-layout";
import { DocColumn, DocHeader, DocHeading, SectionLinkList } from "~/components/doc";
import { WifiCard } from "~/components/wifi-card";
import { Button } from "~/components/ui/button";
import { cloudflareContext } from "~/lib/cloudflare.server";
import { readGuideCached, toSummary } from "~/lib/content-store.server";
import { GUEST_CRUMB, type GuideHandle } from "~/lib/route-handle";

export async function loader({ context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const guest = await readGuideCached(context, env.CONTENT_BUCKET, "guest");
  return {
    title: guest.title,
    subtitle: guest.subtitle,
    wifi: guest.wifi,
    sections: guest.sections.map(toSummary),
  };
}

export const handle: GuideHandle = { crumbs: () => [GUEST_CRUMB, { label: "Overview" }] };

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: loaderData?.title ?? "Welcome" }];
}

const sectionHref = (id: string) => `/section/${id}`;

export default function Home({ loaderData }: Route.ComponentProps) {
  const { title, subtitle, wifi, sections } = loaderData;

  return (
    <DocColumn>
      <DocHeader eyebrow="Welcome" title={title} lead={subtitle || undefined}>
        <div className="mt-2 max-w-xl">
          <AskBar placeholder="Ask anything: coffee, leaving, the hot tub…" />
        </div>
      </DocHeader>

      <div className="mt-10">
        <WifiCard wifi={wifi} />
      </div>

      {sections.length > 0 && (
        <section aria-labelledby="in-this-guide" className="mt-14">
          <DocHeading id="in-this-guide">In this guide</DocHeading>
          <SectionLinkList sections={sections} hrefFor={sectionHref} />
        </section>
      )}

      <aside className="mt-14 flex flex-col items-start gap-4 rounded-md border bg-card p-5 sm:flex-row sm:items-center sm:p-6">
        <span className="grid size-11 shrink-0 place-items-center rounded-sm bg-plate text-plate-foreground" aria-hidden="true">
          <BookOpenText className="size-[22px]" strokeWidth={2.25} />
        </span>
        <div className="flex flex-1 flex-col gap-0.5">
          <p className="font-heading text-xl leading-tight">Looking after the kids or the house?</p>
          <p className="text-sm text-muted-foreground">The caregiver guide has emergency contacts and routines. It&rsquo;s PIN protected.</p>
        </div>
        {/* Plain link (full page load) so the Path=/caregiver cookie is sent. */}
        <Button asChild className="h-10 rounded-sm px-4 font-semibold">
          <a href="/caregiver">
            Open caregiver guide
            <ArrowRight data-icon="inline-end" />
          </a>
        </Button>
      </aside>
    </DocColumn>
  );
}
