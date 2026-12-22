import { zodResolver } from "@hookform/resolvers/zod";
import { Bot, Check, HeartHandshake, House, KeyRound, Link2, MapPin, Plus, Trash2, Users } from "lucide-react";
import type { ReactNode } from "react";

import type { SettingsView } from "~/lib/admin.server";
import {
  ACCESS_MODE_INFO,
  ACCESS_MODES,
  ASSISTANT_MODELS,
  SETTINGS_LIMITS,
  NetworkFormSchema,
  caregiverSettingsSchema,
  type AccessMode,
  type CaregiverSettingsInput,
  type NetworkFormInput,
  type SettingsRejection,
  type SetupStep,
} from "~/lib/settings-form";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "../ui/form";
import { Input } from "../ui/input";
import { NativeSelect, NativeSelectOption } from "../ui/native-select";
import { Switch } from "../ui/switch";
import { usePostedForm } from "./posted-form";

/** Where a settings form returns: the Settings page, or a step of the setup wizard. */
export type FormRoute = { next: "settings" } | { next: "setup"; step: SetupStep };

function RouteFields({ intent, route }: { intent: string; route: FormRoute }) {
  return (
    <>
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="next" value={route.next} />
      {route.next === "setup" ? <input type="hidden" name="step" value={route.step} /> : null}
    </>
  );
}

const rejectionFor = (rejection: SettingsRejection | undefined, intent: string) =>
  rejection?.settingsForm === intent ? rejection : undefined;

// ---------------------------------------------------------------------------
// Who can open the guide

const MODE_ICON: Record<AccessMode, typeof House> = { network: House, invite: Link2, public: Users };

/** Three tiles on native radio inputs: works as a plain form post, no script needed. */
export function AccessModeForm({
  mode,
  route,
  submitLabel = "Save",
  footer,
}: {
  mode: AccessMode;
  route: FormRoute;
  submitLabel?: string;
  footer?: ReactNode;
}) {
  return (
    <form method="post" action="/admin" className="flex flex-col gap-5">
      <RouteFields intent="set-access" route={route} />
      <fieldset className="grid gap-3 md:grid-cols-3">
        <legend className="sr-only">Who can open the guide</legend>
        {ACCESS_MODES.map((option) => {
          const Icon = MODE_ICON[option];
          return (
            <label
              key={option}
              className="group relative flex cursor-pointer flex-col gap-3 rounded-lg border-2 bg-card p-4 transition-colors hover:border-foreground/30 has-[:checked]:border-primary has-[:checked]:bg-primary/[0.06] has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50"
            >
              <input type="radio" name="mode" value={option} defaultChecked={option === mode} className="peer sr-only" />
              <span className="flex items-center justify-between">
                <span className="grid size-9 place-items-center rounded-sm bg-foreground text-background transition-colors group-has-[:checked]:bg-primary group-has-[:checked]:text-primary-foreground">
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <Check className="size-5 text-primary opacity-0 transition-opacity group-has-[:checked]:opacity-100" aria-hidden="true" />
              </span>
              <span className="font-heading text-xl leading-tight">{ACCESS_MODE_INFO[option].label}</span>
              <span className="text-sm text-muted-foreground">{ACCESS_MODE_INFO[option].description}</span>
            </label>
          );
        })}
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {footer ?? <span />}
        <Button type="submit">{submitLabel}</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Home networks

export function NetworksPanel({
  settings,
  route,
  rejection,
}: {
  settings: SettingsView;
  route: FormRoute;
  rejection?: SettingsRejection;
}) {
  const { networks, here } = settings;
  return (
    <div className="flex flex-col gap-4">
      <HereCard here={here} route={route} />
      {networks.length > 0 ? (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {networks.map((network) => (
            <li key={network.id} className="flex items-center gap-3 px-4 py-3">
              <MapPin className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{network.label}</p>
                <p className="truncate font-mono text-xs text-muted-foreground">{network.entry}</p>
              </div>
              {network.entry === here.entry ? <span className="sign-tag bg-primary text-primary-foreground">You&rsquo;re here</span> : null}
              <form method="post" action="/admin">
                <RouteFields intent="remove-network" route={route} />
                <input type="hidden" name="id" value={network.id} />
                <Button type="submit" variant="ghost" size="icon" aria-label={`Remove ${network.label}`}>
                  <Trash2 />
                </Button>
              </form>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No home networks yet. Until you add one, nobody can open the guide from home.</p>
      )}
      {networks.length < SETTINGS_LIMITS.networks ? (
        <AddNetworkForm route={route} rejection={rejectionFor(rejection, "add-network")} />
      ) : null}
    </div>
  );
}

/** "This is my home network": the admin's own address, one tap to add. */
function HereCard({ here, route }: { here: SettingsView["here"]; route: FormRoute }) {
  if (!here.entry) return null;
  return (
    <div className="plate-screws flex flex-col gap-4 rounded-lg bg-plate px-6 py-5 text-plate-foreground sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="sign-label text-[0.65rem] opacity-60">You&rsquo;re connected from</p>
        <p className="mt-1 font-mono text-lg break-all">{here.entry}</p>
        <p className="mt-1 text-sm opacity-70">
          {here.saved ? "This network can already open the guide." : "On your home Wi-Fi right now? Add it and everyone on it gets in."}
        </p>
      </div>
      {here.saved ? (
        <span className="inline-flex items-center gap-2 font-semibold text-signal">
          <Check className="size-5" aria-hidden="true" /> Added
        </span>
      ) : (
        <form method="post" action="/admin">
          <RouteFields intent="add-network" route={route} />
          <input type="hidden" name="label" value="Home" />
          <input type="hidden" name="entry" value={here.entry} />
          <Button type="submit" size="lg" className="h-11 rounded-sm bg-signal px-5 font-semibold text-plate hover:bg-signal/85">
            <House data-icon="inline-start" />
            This is my home network
          </Button>
        </form>
      )}
    </div>
  );
}

function AddNetworkForm({ route, rejection }: { route: FormRoute; rejection?: SettingsRejection }) {
  const { form, formProps } = usePostedForm<NetworkFormInput>({
    resolver: zodResolver(NetworkFormSchema),
    defaultValues: { label: rejection?.values.label ?? "", entry: rejection?.values.entry ?? "" },
    serverErrors: rejection?.fieldErrors,
  });
  return (
    <details className="group rounded-lg border bg-card" open={rejection !== undefined}>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
        <Plus className="size-4 transition-transform group-open:rotate-45" aria-hidden="true" />
        Add another network or range
      </summary>
      <Form {...form}>
        <form {...formProps} className="grid gap-4 border-t p-4 sm:grid-cols-[1fr_1.4fr_auto] sm:items-start">
          <RouteFields intent="add-network" route={route} />
          <FormField
            control={form.control}
            name="label"
            render={({ field }) => (
              <FormItem className="gap-1.5">
                <FormLabel>Name</FormLabel>
                <FormControl>
                  <Input {...field} placeholder="Upstairs extender" maxLength={SETTINGS_LIMITS.networkLabel} autoComplete="off" />
                </FormControl>
                <FormMessage className="text-xs font-medium" />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="entry"
            render={({ field }) => (
              <FormItem className="gap-1.5">
                <FormLabel>Address or range</FormLabel>
                <FormControl>
                  <Input {...field} placeholder="203.0.113.10 or 2001:db8:1:2::/64" className="font-mono" autoComplete="off" spellCheck={false} />
                </FormControl>
                <FormMessage className="text-xs font-medium" />
              </FormItem>
            )}
          />
          <Button type="submit" variant="outline" className="sm:mt-[1.375rem]">
            Add
          </Button>
        </form>
      </Form>
    </details>
  );
}

// ---------------------------------------------------------------------------
// Caregiver guide

export function CaregiverForm({
  caregiver,
  route,
  rejection,
  submitLabel = "Save",
}: {
  caregiver: SettingsView["caregiver"];
  route: FormRoute;
  rejection?: SettingsRejection;
  submitLabel?: string;
}) {
  const own = rejectionFor(rejection, "set-caregiver");
  const { form, formProps } = usePostedForm<CaregiverSettingsInput>({
    resolver: zodResolver(caregiverSettingsSchema(caregiver.hasPin)),
    defaultValues: { enabled: own ? own.values.enabled === "on" : caregiver.enabled, pin: "", confirm: "" },
    serverErrors: own?.fieldErrors,
  });
  const enabled = form.watch("enabled");
  return (
    <Form {...form}>
      <form {...formProps} className="flex flex-col gap-5">
        <RouteFields intent="set-caregiver" route={route} />
        <FormField
          control={form.control}
          name="enabled"
          render={({ field }) => (
            <FormItem className="flex flex-row items-start gap-4 rounded-lg border bg-card p-4">
              <span className="grid size-9 shrink-0 place-items-center rounded-sm bg-foreground text-background">
                <HeartHandshake className="size-5" aria-hidden="true" />
              </span>
              <div className="flex-1">
                <FormLabel className="font-heading text-xl">A guide for caregivers</FormLabel>
                <FormDescription>
                  A second guide behind its own code: medication, routines, the vet, who to call. Guests never see it.
                </FormDescription>
              </div>
              <FormControl>
                <Switch name="enabled" checked={field.value} onCheckedChange={field.onChange} className="mt-1" />
              </FormControl>
            </FormItem>
          )}
        />
        {enabled ? (
          <div className="grid gap-4 sm:grid-cols-2 sm:items-start">
            <FormField
              control={form.control}
              name="pin"
              render={({ field }) => (
                <FormItem className="gap-1.5">
                  <FormLabel>{caregiver.hasPin ? "New caregiver code" : "Caregiver code"}</FormLabel>
                  <FormControl>
                    <Input {...field} type="password" autoComplete="new-password" inputMode="text" />
                  </FormControl>
                  <FormDescription className="text-xs">
                    {caregiver.hasPin ? "Leave blank to keep the current code." : `At least ${SETTINGS_LIMITS.minPin} characters.`}
                  </FormDescription>
                  <FormMessage className="text-xs font-medium" />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="confirm"
              render={({ field }) => (
                <FormItem className="gap-1.5">
                  <FormLabel>Type it again</FormLabel>
                  <FormControl>
                    <Input {...field} type="password" autoComplete="new-password" inputMode="text" />
                  </FormControl>
                  <FormMessage className="text-xs font-medium" />
                </FormItem>
              )}
            />
          </div>
        ) : null}
        <div className="flex justify-end">
          <Button type="submit">{submitLabel}</Button>
        </div>
      </form>
    </Form>
  );
}

// ---------------------------------------------------------------------------
// House assistant

export function AssistantForm({
  assistant,
  route,
  rejection,
}: {
  assistant: SettingsView["assistant"];
  route: FormRoute;
  rejection?: SettingsRejection;
}) {
  const error = rejectionFor(rejection, "set-assistant")?.error;
  const off = !assistant.available;
  return (
    <form method="post" action="/admin" className="flex flex-col gap-4 rounded-lg border bg-card p-4">
      <RouteFields intent="set-assistant" route={route} />
      <div className="flex items-center gap-4">
        <span className="grid size-9 shrink-0 place-items-center rounded-sm bg-foreground text-background">
          <Bot className="size-5" aria-hidden="true" />
        </span>
        <div className="flex-1">
          <label htmlFor="assistant-enabled" className="font-heading text-xl">
            Ask the house
          </label>
          <p className="text-sm text-muted-foreground">
            {off
              ? "Needs the Workers AI binding (AI in wrangler.jsonc)."
              : "Guests ask questions in plain words and get answers from your guide, nothing else."}
          </p>
        </div>
        <Switch id="assistant-enabled" name="enabled" defaultChecked={assistant.enabled} disabled={off} />
      </div>
      <div className="flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-end">
        <div className="flex flex-1 flex-col gap-1.5">
          {assistant.pinnedModel ? (
            <p className="text-sm">
              <span className="font-medium">Model </span>
              <code className="font-mono">{assistant.pinnedModel}</code>
              <span className="text-muted-foreground"> (set by AI_MODEL in wrangler.jsonc)</span>
            </p>
          ) : (
            <>
              <label htmlFor="assistant-model" className="text-sm font-medium">
                Model
              </label>
              <NativeSelect
                id="assistant-model"
                name="model"
                defaultValue={assistant.model}
                disabled={off}
                aria-invalid={error ? true : undefined}
                className="w-full sm:max-w-xs"
              >
                {ASSISTANT_MODELS.map((model) => (
                  <NativeSelectOption key={model.id} value={model.id}>
                    {model.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <p className="text-xs text-muted-foreground">
                Also used by the editor&apos;s assistant and the setup interview. GPT and Claude spend your AI Gateway credits.
              </p>
            </>
          )}
          {error ? <p className="text-xs font-medium text-destructive">{error}</p> : null}
        </div>
        <Button type="submit" variant="outline" disabled={off} className="self-end">
          Save
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------

/** Deploy-level protections: shown, never edited here (they're Worker secrets on purpose). */
export function HardeningList({ hardening }: { hardening: SettingsView["hardening"] }) {
  const rows = [
    { on: hardening.turnstile, label: "Turnstile on the PIN forms", how: "TURNSTILE_SITE_KEY + TURNSTILE_SECRET_KEY" },
    { on: hardening.cloudflareAccess, label: "Cloudflare Access on /admin", how: "ACCESS_TEAM_DOMAIN + ACCESS_AUD" },
  ];
  return (
    <ul className="flex flex-col divide-y rounded-lg border bg-card">
      {rows.map((row) => (
        <li key={row.label} className="flex items-center gap-3 px-4 py-3">
          <KeyRound className={cn("size-4 shrink-0", row.on ? "text-primary" : "text-muted-foreground")} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">{row.label}</p>
            <p className="truncate font-mono text-xs text-muted-foreground">{row.how}</p>
          </div>
          <span className={cn("sign-tag", row.on ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
            {row.on ? "On" : "Off"}
          </span>
        </li>
      ))}
    </ul>
  );
}
