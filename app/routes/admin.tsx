/**
 * /admin: the live content editor, behind ADMIN_PIN.
 *
 * Locked responses (HTML and /admin.data) carry `{ unlocked: false }` and no
 * guide content at all. The page uses the same sidebar shell as the guide,
 * but WITHOUT the guest navigation, so nothing from the guides is rendered
 * before the admin session verifies.
 *
 * All forms here are plain HTML posts to /admin: the admin cookie is scoped
 * to Path=/admin, so it is only sent with document requests to /admin.
 *
 * Views (?view=): edit (default), stays, sign, settings; and, until setup is
 * finished, only setup (?step=) and the interview.
 */
import { CircleAlert, Hand, Wrench } from "lucide-react";
import { lazy, Suspense } from "react";
import { isRouteErrorResponse } from "react-router";

import type { Route } from "./+types/admin";
import { AdminEditor } from "~/components/admin/admin-editor";
import { SettingsPanel } from "~/components/admin/settings-panel";
import { SetupWizard } from "~/components/admin/setup-wizard";
import { StaysPanel } from "~/components/admin/stays-panel";
import { WelcomeSign } from "~/components/admin/welcome-sign";
import { AppShell, type AdminView, type Crumb } from "~/components/app-shell";
import { StatusPanel } from "~/components/doc";
import { LockScreen } from "~/components/lock-screen";
import { adminAction, adminLoader, type AdminActionData } from "~/lib/admin.server";
import { cloudflareContext } from "~/lib/cloudflare.server";
import { isAskEnabled } from "~/lib/ask/ask.server";
import { getCookie } from "~/lib/session.server";
import { SETUP_STEP_OF_FORM, toSetupStep, type SettingsRejection, type SetupStep } from "~/lib/settings-form";
import { turnstileSiteKey } from "~/lib/turnstile.server";

const VIEWS = new Set<AdminView>(["edit", "stays", "sign", "settings", "setup", "interview"]);
const SETUP_VIEWS = new Set<AdminView>(["setup", "interview"]);

/** The view the URL asks for; until setup is finished, the wizard. */
function viewFor(requested: string | null, setupComplete: boolean): AdminView {
  const view = VIEWS.has(requested as AdminView) ? (requested as AdminView) : "edit";
  if (!setupComplete && !SETUP_VIEWS.has(view)) return "setup";
  if (setupComplete && view === "setup") return "settings";
  return view;
}

const InterviewPanel = lazy(() => import("~/components/admin/interview-panel"));

export async function loader({ request, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const result = await adminLoader(request, env);
  const url = new URL(request.url);
  const setupComplete = !result.unlocked || result.settings.setupComplete;
  return {
    ...result,
    view: viewFor(url.searchParams.get("view"), setupComplete),
    step: toSetupStep(url.searchParams.get("step")),
    /** The stay just created (highlighted), or the stay whose link goes on the sign. */
    stayId: url.searchParams.get("created") ?? url.searchParams.get("stay"),
    saved: result.unlocked && url.searchParams.get("saved") === "1",
    welcome: result.unlocked && url.searchParams.get("welcome") === "1",
    tab: url.searchParams.get("tab") === "caregiver" ? ("caregiver" as const) : ("guest" as const),
    sidebarOpen: getCookie(request, "sidebar_state") !== "false",
    /** The editor's assistant (same switch as the house assistant). */
    assistant: result.unlocked && isAskEnabled(env),
    /** Public, not guide content: the PIN form's Turnstile widget, when configured. */
    turnstileSiteKey: result.unlocked ? null : turnstileSiteKey(env),
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  return adminAction(request, env);
}

export function meta({ loaderData }: Route.MetaArgs) {
  const view = loaderData?.unlocked ? loaderData.view : "edit";
  return [{ title: VIEW_LABEL[view] }];
}

const VIEW_LABEL: Record<AdminView, string> = {
  edit: "Edit guide",
  stays: "Stays",
  sign: "Welcome sign",
  settings: "Settings",
  setup: "Setup",
  interview: "Interview",
};
const CRUMBS: Crumb[] = [{ label: "Manage" }, { label: VIEW_LABEL.edit }];

type ActionData = Route.ComponentProps["actionData"];
type UnlockedData = Extract<Route.ComponentProps["loaderData"], { unlocked: true }>;

/** The rejected save or rejected stay form, if the last post was one. */
function rejections(actionData: ActionData) {
  const error = actionData && "error" in actionData ? actionData.error : undefined;
  const save = actionData && "issues" in actionData ? (actionData as Extract<AdminActionData, { issues: unknown }>) : undefined;
  const stay = actionData && "stayErrors" in actionData ? (actionData as Extract<AdminActionData, { stayErrors: unknown }>) : undefined;
  const settings = actionData && "settingsForm" in actionData ? (actionData as SettingsRejection) : undefined;
  return { error, save, stay, settings };
}

export default function Admin({ loaderData, actionData }: Route.ComponentProps) {
  const { error, save, stay, settings } = rejections(actionData);

  if (!loaderData.unlocked) {
    // No guest navigation while locked: a locked /admin renders no guide data.
    return (
      <AppShell caregiver={{ state: "locked" }} crumbs={CRUMBS} defaultOpen={loaderData.sidebarOpen}>
        <LockScreen
          title="Edit the guide"
          description="Enter the admin PIN to update the guest and caregiver guides."
          action="/admin"
          error={error}
          inputLabel="Admin PIN"
          inputMode="text"
          turnstileSiteKey={loaderData.turnstileSiteKey}
        />
      </AppShell>
    );
  }

  // A rejected form re-renders the view it came from, whatever the URL says.
  const fromSetup = settings?.values.next === "setup";
  const view: AdminView = stay ? "stays" : settings ? (fromSetup ? "setup" : "settings") : loaderData.view;
  const step = fromSetup && settings ? (SETUP_STEP_OF_FORM[settings.settingsForm] ?? loaderData.step) : loaderData.step;
  return (
    <AppShell
      guest={{ title: loaderData.guest.title, sections: loaderData.guest.sections.map(({ id, title, icon }) => ({ id, title, icon })) }}
      caregiver={loaderData.access.caregiverEnabled ? { state: "locked" } : { state: "off" }}
      crumbs={[{ label: "Manage" }, { label: VIEW_LABEL[view] }]}
      adminView={view}
      setupInProgress={!loaderData.settings.setupComplete}
      defaultOpen={loaderData.sidebarOpen}
    >
      <AdminBody view={view} step={step} data={loaderData} error={error} save={save} stay={stay} settings={settings} />
    </AppShell>
  );
}

function AdminBody({
  view,
  step,
  data,
  error,
  save,
  stay,
  settings,
}: { view: AdminView; step: SetupStep; data: UnlockedData; error?: string } & Omit<ReturnType<typeof rejections>, "error">) {
  if (view === "setup") {
    return <SetupWizard step={step} guest={data.guest} settings={data.settings} rejection={settings} error={error} />;
  }
  if (view === "interview") {
    return (
      <Suspense fallback={<StatusPanel icon={Wrench} title="Opening the interview…" details="One moment." />}>
        <InterviewPanel
          initial={{ guest: data.guest, caregiver: data.caregiver }}
          caregiverOn={data.access.caregiverEnabled}
          inSetup={!data.settings.setupComplete}
        />
      </Suspense>
    );
  }
  if (view === "settings") {
    return <SettingsPanel settings={data.settings} saved={data.saved} rejection={settings} error={error} />;
  }
  if (view === "stays") {
    return (
      <StaysPanel
        access={data.access}
        stays={data.stays}
        createdId={data.stayId}
        error={error}
        stayErrors={stay?.stayErrors}
        stayDraft={stay?.stayDraft}
      />
    );
  }
  if (view === "sign") {
    return <WelcomeSign guest={data.guest} access={data.access} stays={data.stays} stayId={data.stayId} welcome={data.welcome} />;
  }
  return (
    <AdminEditor
      guest={data.guest}
      caregiver={data.caregiver}
      caregiverEnabled={data.access.caregiverEnabled}
      assistant={data.assistant}
      draft={save?.draft}
      issues={save?.issues}
      error={error}
      saved={data.saved}
      initialTab={save?.tab ?? data.tab}
    />
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let icon = CircleAlert;
  let title = "Something went wrong";
  let details = "Please try again in a moment.";
  if (isRouteErrorResponse(error)) {
    if (error.status === 503) {
      icon = Wrench;
      title = "Editor not configured";
      details = "Set ADMIN_PIN and SESSION_SECRET to enable editing.";
    } else if (error.status === 403) {
      icon = Hand;
      title = "Request blocked";
      details = "Please use the form on this site.";
    }
  }
  return (
    <AppShell caregiver={{ state: "locked" }} crumbs={CRUMBS}>
      <StatusPanel icon={icon} title={title} details={details} />
    </AppShell>
  );
}
