import { ArrowLeft, Compass } from "lucide-react";
import { isRouteErrorResponse, useOutletContext } from "react-router";

import type { Route } from "./+types/caregiver-section";
import type { CaregiverOutletContext } from "./caregiver";
import { CaregiverLock } from "~/components/caregiver-lock";
import { DocColumn, StatusPanel } from "~/components/doc";
import { SectionArticle } from "~/components/section-article";
import { Button } from "~/components/ui/button";
import { caregiverAction, caregiverSectionLoader, type CaregiverSectionData } from "~/lib/caregiver.server";
import { cloudflareContext } from "~/lib/cloudflare.server";
import { readGuideCached } from "~/lib/content-store.server";
import { CAREGIVER_CRUMB, type GuideHandle } from "~/lib/route-handle";

/** Same session check as the layout; locked -> `{ unlocked: false }` (it doesn't even reveal whether the id exists). */
export async function loader({ request, params, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  return caregiverSectionLoader(request, env, params.id, () => readGuideCached(context, env.CONTENT_BUCKET, "caregiver"));
}

/** The lock screen on a section page posts here, so a wrong PIN re-renders this page. */
export async function action({ request, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  return caregiverAction(request, env);
}

export const handle: GuideHandle<CaregiverSectionData> = {
  crumbs: (d) => [CAREGIVER_CRUMB, { label: d?.unlocked ? d.section.title : "Locked" }],
};

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: loaderData?.unlocked ? `${loaderData.section.title} · Caregiver guide` : "Caregiver guide" }];
}

const sectionHref = (id: string) => `/caregiver/section/${id}`;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export default function CaregiverSection({ loaderData, actionData, params }: Route.ComponentProps) {
  const outlet = useOutletContext<CaregiverOutletContext>();
  if (!loaderData.unlocked) {
    const error = (actionData && "error" in actionData ? actionData.error : undefined) ?? outlet.error;
    const path = SLUG.test(params.id) ? `/caregiver/section/${params.id}` : "/caregiver";
    return <CaregiverLock error={error} action={path} next={path} turnstileSiteKey={outlet.turnstileSiteKey} />;
  }
  const { section, prev, next } = loaderData;
  return (
    <DocColumn key={section.id}>
      <SectionArticle eyebrow="Caregiver" section={section} prev={prev} next={next} hrefFor={sectionHref} mediaBase="/caregiver/media" reloadDocument />
    </DocColumn>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  return (
    <StatusPanel
      icon={Compass}
      title={notFound ? "Page not found" : "Something went wrong"}
      details={notFound ? "That section doesn't exist (anymore)." : "Please try again in a moment."}
    >
      <Button asChild variant="outline">
        <a href="/caregiver">
          <ArrowLeft data-icon="inline-start" />
          Back to the caregiver overview
        </a>
      </Button>
    </StatusPanel>
  );
}
