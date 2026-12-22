import { Lock, ShieldCheck } from "lucide-react";
import { useOutletContext } from "react-router";

import type { Route } from "./+types/caregiver-overview";
import type { CaregiverOutletContext } from "./caregiver";
import { AskBar } from "~/components/ask/ask-layout";
import { CaregiverLock } from "~/components/caregiver-lock";
import { DocColumn, DocHeader, DocHeading, SectionLinkList } from "~/components/doc";
import { EmergencyPlacard } from "~/components/emergency-placard";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { caregiverOverviewLoader, type CaregiverOverviewData } from "~/lib/caregiver.server";
import { cloudflareContext } from "~/lib/cloudflare.server";
import { readGuideCached } from "~/lib/content-store.server";
import { CAREGIVER_CRUMB, type GuideHandle } from "~/lib/route-handle";

export async function loader({ request, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  return caregiverOverviewLoader(request, env, () => readGuideCached(context, env.CONTENT_BUCKET, "caregiver"));
}

export const handle: GuideHandle<CaregiverOverviewData> = {
  crumbs: (d) => [CAREGIVER_CRUMB, { label: d?.unlocked ? "Overview" : "Locked" }],
};

export function meta() {
  return [{ title: "Caregiver guide" }];
}

const sectionHref = (id: string) => `/caregiver/section/${id}`;

export default function CaregiverOverview({ loaderData }: Route.ComponentProps) {
  const { error, turnstileSiteKey } = useOutletContext<CaregiverOutletContext>();
  if (!loaderData.unlocked) return <CaregiverLock error={error} turnstileSiteKey={turnstileSiteKey} />;

  const { guide } = loaderData;
  return (
    <DocColumn>
      <DocHeader eyebrow="Caregiver" title={guide.title} lead={guide.subtitle || undefined}>
        <Badge variant="secondary" className="h-6 w-fit rounded-sm px-2.5">
          <ShieldCheck data-icon="inline-start" />
          Unlocked on this device
        </Badge>
        <div className="max-w-xl">
          <AskBar placeholder="Ask about routines, contacts, the house…" />
        </div>
      </DocHeader>

      <div id="emergency" className="mt-10">
        <EmergencyPlacard address={guide.emergencyAddress} note={guide.emergencyNote} />
      </div>

      {guide.sections.length > 0 && (
        <section aria-labelledby="caregiver-sections" className="mt-14">
          <DocHeading id="caregiver-sections">In this guide</DocHeading>
          <SectionLinkList sections={guide.sections} hrefFor={sectionHref} reloadDocument />
        </section>
      )}

      {/* Native form post (no client-side fetch): /caregiver action, intent=lock. */}
      <form method="post" action="/caregiver" className="mt-12">
        <input type="hidden" name="intent" value="lock" />
        <Button type="submit" variant="outline" size="lg" className="h-11 w-full rounded-md font-semibold">
          <Lock data-icon="inline-start" />
          Lock caregiver guide
        </Button>
      </form>
    </DocColumn>
  );
}
