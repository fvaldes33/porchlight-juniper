import { ArrowLeft, Compass } from "lucide-react";
import { data, isRouteErrorResponse, Link } from "react-router";

import type { Route } from "./+types/guest-section";
import { DocColumn, StatusPanel } from "~/components/doc";
import { SectionArticle } from "~/components/section-article";
import { Button } from "~/components/ui/button";
import { cloudflareContext } from "~/lib/cloudflare.server";
import { findSection, readGuideCached } from "~/lib/content-store.server";
import { GUEST_CRUMB, type GuideHandle } from "~/lib/route-handle";

export async function loader({ params, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const guest = await readGuideCached(context, env.CONTENT_BUCKET, "guest");
  const found = findSection(guest.sections, params.id);
  if (!found) throw data("Section not found", { status: 404 });
  return { guideTitle: guest.title, ...found };
}

type LoaderData = Awaited<ReturnType<typeof loader>>;

export const handle: GuideHandle<LoaderData> = {
  crumbs: (d) => [GUEST_CRUMB, { label: d?.section.title ?? "Not found" }],
};

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: loaderData ? `${loaderData.section.title} · ${loaderData.guideTitle}` : "Not found" }];
}

const sectionHref = (id: string) => `/section/${id}`;

export default function GuestSection({ loaderData }: Route.ComponentProps) {
  const { section, prev, next } = loaderData;
  return (
    <DocColumn key={section.id}>
      <SectionArticle eyebrow="Guest Guide" section={section} prev={prev} next={next} hrefFor={sectionHref} mediaBase="/media" />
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
        <Link to="/">
          <ArrowLeft data-icon="inline-start" />
          Back to the overview
        </Link>
      </Button>
    </StatusPanel>
  );
}
