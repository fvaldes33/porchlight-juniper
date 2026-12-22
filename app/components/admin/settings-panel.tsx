import { CircleCheck, Database } from "lucide-react";
import type { ReactNode } from "react";

import type { SettingsView } from "~/lib/admin.server";
import type { SettingsRejection } from "~/lib/settings-form";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { AccessModeForm, AssistantForm, CaregiverForm, HardeningList, NetworksPanel, type FormRoute } from "./settings-forms";

const ROUTE: FormRoute = { next: "settings" };

/**
 * /admin?view=settings: who can open the guide, the home networks, the
 * caregiver guide and the house assistant, all stored in D1. Each block is
 * its own small form (a real post), so one change never resubmits another.
 */
export function SettingsPanel({
  settings,
  saved,
  rejection,
  error,
}: {
  settings: SettingsView;
  saved: boolean;
  rejection?: SettingsRejection;
  error?: string;
}) {
  return (
    <div className="doc-enter mx-auto w-full max-w-4xl px-5 pt-8 pb-16 sm:px-8 sm:pt-12">
      <header className="flex flex-col gap-2">
        <p className="sign-tag w-fit">Manage</p>
        <h1 className="font-heading text-5xl leading-none">Settings</h1>
        <p className="max-w-[62ch] text-muted-foreground">Who gets in, and what the guide offers. Changes apply within half a minute.</p>
      </header>

      <div className="flex flex-col gap-12 pt-8">
        {!settings.databaseReady ? (
          <Alert variant="destructive">
            <Database />
            <AlertTitle>The database isn&rsquo;t connected</AlertTitle>
            <AlertDescription>
              Settings live in D1. Add the <code className="font-mono">DB</code> binding (it&rsquo;s in{" "}
              <code className="font-mono">wrangler.jsonc</code>) and deploy again.
            </AlertDescription>
          </Alert>
        ) : null}
        {saved ? (
          <output className="inline-flex items-center gap-2 self-start rounded-sm bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary">
            <CircleCheck className="size-4" aria-hidden="true" /> Saved
          </output>
        ) : null}
        {error && !rejection?.fieldErrors ? <p className="text-sm font-medium text-destructive">{error}</p> : null}

        <Block id="access" title="Who can open the guide">
          <AccessModeForm mode={settings.mode} route={ROUTE} />
        </Block>

        <Block
          id="networks"
          title="Home networks"
          description="Requests from these addresses open the guide in “Home network” modes. Mesh Wi-Fi and phone hotspots can each have their own; add every one you use."
        >
          <NetworksPanel settings={settings} route={ROUTE} rejection={rejection} />
        </Block>

        <Block id="caregiver" title="Caregiver guide">
          <CaregiverForm caregiver={settings.caregiver} route={ROUTE} rejection={rejection} />
        </Block>

        <Block id="assistant" title="House assistant">
          <AssistantForm assistant={settings.assistant} route={ROUTE} rejection={rejection} />
        </Block>

        <Block
          id="hardening"
          title="Deploy-level protection"
          description="These stay Worker secrets, so nobody with the admin PIN can switch them off. Set them with wrangler secret put."
        >
          <HardeningList hardening={settings.hardening} />
        </Block>
      </div>
    </div>
  );
}

function Block({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-4">
      <div>
        <h2 id={`${id}-heading`} className="sign-label">
          {title}
        </h2>
        {description ? <p className="mt-1 max-w-[68ch] text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}
