/**
 * Layout for the guest + caregiver guides: the docs-style sidebar shell.
 * Its loader returns ONLY guest navigation (section ids/titles/icons).
 * Caregiver navigation comes from the caregiver route's own loader, which
 * only returns it after verifying the caregiver session cookie.
 */
import { Outlet, useLocation, useMatches, useRouteLoaderData } from "react-router";

import type { Route } from "./+types/guide-layout";
import { AppShell, type CaregiverNav } from "~/components/app-shell";
import { AskLayout } from "~/components/ask/ask-layout";
import { DOCK_COOKIE, parseDock } from "~/components/ask/dock-state";
import { isHouseAssistantOn } from "~/lib/ask/ask.server";
import { cloudflareContext } from "~/lib/cloudflare.server";
import type { CaregiverLayoutData } from "~/lib/caregiver.server";
import { readGuideCached, toLink } from "~/lib/content-store.server";
import { getCookie } from "~/lib/session.server";
import { isCaregiverOn, loadSettings } from "~/lib/settings.server";
import { turnstileSiteKey } from "~/lib/turnstile.server";
import { GUEST_CRUMB, type GuideHandle } from "~/lib/route-handle";

export async function loader({ request, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const [guest, settings] = await Promise.all([readGuideCached(context, env.CONTENT_BUCKET, "guest"), loadSettings(env)]);
  return {
    guest: { title: guest.title, sections: guest.sections.map(toLink) },
    /** The caregiver guide exists (switched on in the settings, with a PIN). */
    caregiverEnabled: isCaregiverOn(settings),
    /** Public Turnstile site key for the caregiver PIN form, when configured. */
    turnstileSiteKey: turnstileSiteKey(env),
    /** The "Ask the house" assistant (AI binding present and not switched off). */
    ask: isHouseAssistantOn(env, settings),
    // Persisted by the shadcn Sidebar (non-sensitive UI preference).
    sidebarOpen: getCookie(request, "sidebar_state") !== "false",
    // The assistant dock's layout (same idea; see dock-state.ts).
    dock: parseDock(getCookie(request, DOCK_COOKIE), request.headers),
  };
}

export default function GuideLayout({ loaderData }: Route.ComponentProps) {
  const matches = useMatches();
  const caregiverData = useRouteLoaderData("routes/caregiver") as CaregiverLayoutData | undefined;

  const caregiver: CaregiverNav = !loaderData.caregiverEnabled
    ? { state: "off" }
    : caregiverData?.unlocked === true
      ? { state: "unlocked", title: caregiverData.nav.title, sections: caregiverData.nav.sections }
      : { state: "locked" };

  let crumbs = [GUEST_CRUMB];
  for (let i = matches.length - 1; i >= 0; i--) {
    const match = matches[i]!;
    const handle = match.handle as GuideHandle | undefined;
    // A route whose loader threw (a 404, say) shows the plain guest crumb: a
    // switched-off caregiver guide must not show up as "Caregiver › Locked".
    if (handle?.crumbs && match.loaderData !== undefined) {
      crumbs = handle.crumbs(match.loaderData);
      break;
    }
  }

  // On unlocked caregiver pages the assistant knows the caregiver guide too.
  const { pathname } = useLocation();
  const area = caregiver.state === "unlocked" && pathname.startsWith("/caregiver") ? "caregiver" : "guest";

  return (
    <AppShell guest={loaderData.guest} caregiver={caregiver} crumbs={crumbs} defaultOpen={loaderData.sidebarOpen}>
      <AskLayout enabled={loaderData.ask} area={area} dock={loaderData.dock}>
        <Outlet />
      </AskLayout>
    </AppShell>
  );
}
