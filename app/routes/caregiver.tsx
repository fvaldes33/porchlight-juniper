/**
 * /caregiver layout: verifies the caregiver session (503 when not configured)
 * and owns the unlock/lock action. Its loader returns `{ unlocked: false }`
 * and nothing else until the signed HttpOnly cookie checks out; only then
 * does it read caregiver content (sidebar titles) from the store.
 *
 * All caregiver links are full document loads and all forms are plain HTML
 * posts: the cookie is scoped to Path=/caregiver, so it is not sent with
 * React Router's client-side `/caregiver.data` requests.
 */
import { CircleAlert, Hand, Wrench } from "lucide-react";
import { isRouteErrorResponse, Outlet, useRouteLoaderData } from "react-router";

import type { Route } from "./+types/caregiver";
import type { loader as guideLayoutLoader } from "./guide-layout";
import { StatusPanel } from "~/components/doc";
import { caregiverAction, caregiverLayoutLoader } from "~/lib/caregiver.server";
import { cloudflareContext } from "~/lib/cloudflare.server";
import { readGuideCached } from "~/lib/content-store.server";

export async function loader({ request, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  return caregiverLayoutLoader(request, env, () => readGuideCached(context, env.CONTENT_BUCKET, "caregiver"));
}

export async function action({ request, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  return caregiverAction(request, env);
}

export interface CaregiverOutletContext {
  error?: string;
  /** For the PIN screen's Turnstile widget (public; from the guide layout). */
  turnstileSiteKey?: string | null;
}

export default function CaregiverLayout({ actionData }: Route.ComponentProps) {
  const error = actionData && "error" in actionData ? actionData.error : undefined;
  const turnstileSiteKey = useRouteLoaderData<typeof guideLayoutLoader>("routes/guide-layout")?.turnstileSiteKey;
  return <Outlet context={{ error, turnstileSiteKey } satisfies CaregiverOutletContext} />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let icon = CircleAlert;
  let title = "Something went wrong";
  let details = "Please try again in a moment.";
  if (isRouteErrorResponse(error)) {
    if (error.status === 404) {
      title = "Not found";
      details = "There's no page here.";
    } else if (error.status === 503) {
      icon = Wrench;
      title = "Caregiver guide not configured";
      details = "Please check back later.";
    } else if (error.status === 403) {
      icon = Hand;
      title = "Request blocked";
      details = "Please use the form on this site.";
    } else if (error.status === 405) {
      icon = Hand;
      title = "Not allowed";
      details = "That action isn't available here.";
    }
  }
  return <StatusPanel icon={icon} title={title} details={details} />;
}
