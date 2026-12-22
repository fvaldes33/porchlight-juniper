import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight, Check, FilePlus2, Library, MessagesSquare, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";

import { SetupHouseSchema, type GuestGuide, type SetupHouseInput } from "~/content/schema";
import type { SettingsView } from "~/lib/admin.server";
import { ACCESS_MODE_INFO, SETUP_STEPS, type ContentStart, type SettingsRejection, type SetupStep } from "~/lib/settings-form";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "../ui/form";
import { Input } from "../ui/input";
import { WifiCard } from "../wifi-card";
import { usePostedForm } from "./posted-form";
import { AccessModeForm, CaregiverForm, NetworksPanel } from "./settings-forms";

const STATION: Record<SetupStep, { name: string; title: string; lead: string }> = {
  house: {
    name: "House",
    title: "Name your house",
    lead: "The name goes on top of the guide. The Wi-Fi goes on the first card guests see.",
  },
  access: {
    name: "Who gets in",
    title: "Who can open it",
    lead: "Pick how guests reach the guide. You can change this any time in Settings.",
  },
  caregiver: {
    name: "Caregivers",
    title: "A guide for caregivers?",
    lead: "For the pet sitter or the grandparents: a second guide behind its own code.",
  },
  content: {
    name: "Content",
    title: "Fill in the guide",
    lead: "Start from the sample house, from nothing, or let the assistant interview you.",
  },
  done: {
    name: "Open",
    title: "Ready to open",
    lead: "Check the summary, then open the guide and print its welcome sign.",
  },
};

/**
 * /admin?view=setup&step=…: the first-run wizard. A route line of five
 * stations; every step is a real form post that saves as it goes (the
 * settings in D1, the house name and Wi-Fi in the guest guide), so leaving
 * halfway loses nothing. The guide stays closed until "Open the guide".
 */
export function SetupWizard({
  step,
  guest,
  settings,
  rejection,
  error,
}: {
  step: SetupStep;
  guest: GuestGuide;
  settings: SettingsView;
  rejection?: SettingsRejection;
  error?: string;
}) {
  const station = STATION[step];
  const number = SETUP_STEPS.indexOf(step) + 1;
  return (
    <div className="mx-auto w-full max-w-5xl px-5 pt-8 pb-16 sm:px-8 sm:pt-10">
      <RouteLine current={step} />
      <div key={step} className="doc-enter flex flex-col gap-8 pt-10">
        <header className="flex flex-col gap-3">
          <p className="sign-tag w-fit">
            Setup <span className="opacity-60">{String(number).padStart(2, "0")} / 05</span>
          </p>
          <h1 className="font-heading text-5xl leading-[0.95] sm:text-6xl">{station.title}</h1>
          <p className="max-w-[58ch] text-lg text-muted-foreground">{station.lead}</p>
        </header>
        {error && !rejection?.fieldErrors ? <p className="text-sm font-medium text-destructive">{error}</p> : null}
        <StepBody step={step} guest={guest} settings={settings} rejection={rejection} />
      </div>
    </div>
  );
}

function StepBody({ step, guest, settings, rejection }: { step: SetupStep; guest: GuestGuide; settings: SettingsView; rejection?: SettingsRejection }) {
  switch (step) {
    case "house":
      return <HouseStep guest={guest} rejection={rejection?.settingsForm === "setup-house" ? rejection : undefined} />;
    case "access":
      return <AccessStep settings={settings} rejection={rejection} />;
    case "caregiver":
      return (
        <CaregiverForm
          caregiver={settings.caregiver}
          route={{ next: "setup", step: "content" }}
          rejection={rejection}
          submitLabel="Continue"
        />
      );
    case "content":
      return <ContentStep interviewAvailable={settings.assistant.available} />;
    case "done":
      return <DoneStep guest={guest} settings={settings} />;
  }
}

// ---------------------------------------------------------------------------
// The route line

function RouteLine({ current }: { current: SetupStep }) {
  const reached = SETUP_STEPS.indexOf(current);
  return (
    <nav aria-label="Setup steps">
      <ol className="relative grid grid-cols-5">
        <span aria-hidden="true" className="absolute top-[0.9rem] right-[10%] left-[10%] h-1 rounded-full bg-border" />
        <span
          aria-hidden="true"
          className="absolute top-[0.9rem] left-[10%] h-1 rounded-full bg-signal transition-[width] duration-500 ease-out"
          style={{ width: `${(reached / (SETUP_STEPS.length - 1)) * 80}%` }}
        />
        {SETUP_STEPS.map((step, index) => {
          const done = index < reached;
          const here = index === reached;
          const marker = (
            <>
              <span
                className={cn(
                  "relative z-10 grid size-8 place-items-center rounded-full border-4 font-mono text-xs font-bold transition-colors",
                  done && "border-signal bg-signal text-plate",
                  here && "border-signal bg-background text-foreground ring-4 ring-signal/25",
                  !done && !here && "border-border bg-background text-muted-foreground",
                )}
              >
                {done ? <Check className="size-4" strokeWidth={3} aria-hidden="true" /> : index + 1}
              </span>
              <span className={cn("sign-label mt-2 hidden text-center text-[0.62rem] sm:block", !here && "text-muted-foreground")}>
                {STATION[step].name}
              </span>
            </>
          );
          return (
            <li key={step} className="flex flex-col items-center" aria-current={here ? "step" : undefined}>
              {done ? (
                <Link to={`/admin?view=setup&step=${step}`} reloadDocument className="flex flex-col items-center rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                  {marker}
                  <span className="sr-only">(done, go back)</span>
                </Link>
              ) : (
                marker
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

// ---------------------------------------------------------------------------
// 1. House

function HouseStep({ guest, rejection }: { guest: GuestGuide; rejection?: SettingsRejection }) {
  const values = rejection?.values;
  const { form, formProps } = usePostedForm<SetupHouseInput>({
    resolver: zodResolver(SetupHouseSchema),
    defaultValues: {
      title: values?.title ?? guest.title,
      wifi: { network: values?.["wifi.network"] ?? guest.wifi.network, password: values?.["wifi.password"] ?? guest.wifi.password },
    },
    serverErrors: rejection?.fieldErrors,
  });
  const [title, network, password] = form.watch(["title", "wifi.network", "wifi.password"]);
  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-start">
      <Form {...form}>
        <form {...formProps} className="flex flex-col gap-5">
          <input type="hidden" name="intent" value="setup-house" />
          <input type="hidden" name="next" value="setup" />
          <FormField
            control={form.control}
            name="title"
            render={({ field }) => (
              <FormItem className="gap-1.5">
                <FormLabel>House name</FormLabel>
                <FormControl>
                  <Input {...field} placeholder="The Lake House" className="h-12 text-lg" autoComplete="off" />
                </FormControl>
                <FormMessage className="text-xs font-medium" />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="wifi.network"
            render={({ field }) => (
              <FormItem className="gap-1.5">
                <FormLabel>Wi-Fi network</FormLabel>
                <FormControl>
                  <Input {...field} autoComplete="off" spellCheck={false} />
                </FormControl>
                <FormMessage className="text-xs font-medium" />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="wifi.password"
            render={({ field }) => (
              <FormItem className="gap-1.5">
                <FormLabel>Wi-Fi password</FormLabel>
                <FormControl>
                  <Input {...field} className="font-mono" autoComplete="off" spellCheck={false} />
                </FormControl>
                <FormMessage className="text-xs font-medium" />
              </FormItem>
            )}
          />
          <Button type="submit" size="lg" className="self-start">
            Continue <ArrowRight data-icon="inline-end" />
          </Button>
        </form>
      </Form>
      <figure className="flex flex-col gap-3">
        <figcaption className="sign-label text-muted-foreground">What guests see first</figcaption>
        <p className="font-heading text-4xl leading-none break-words">{title || "Your house"}</p>
        <WifiCard wifi={{ network: network || "Network", password }} headingId="setup-wifi-preview" />
      </figure>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2. Who gets in

function AccessStep({ settings, rejection }: { settings: SettingsView; rejection?: SettingsRejection }) {
  const nobody = settings.networks.length === 0;
  return (
    <div className="flex flex-col gap-10">
      <section aria-labelledby="setup-networks" className="flex flex-col gap-3">
        <h2 id="setup-networks" className="sign-label">
          Your home network
        </h2>
        <NetworksPanel settings={settings} route={{ next: "setup", step: "access" }} rejection={rejection} />
      </section>
      <section aria-labelledby="setup-mode" className="flex flex-col gap-3">
        <h2 id="setup-mode" className="sign-label">
          Who can open the guide
        </h2>
        <AccessModeForm
          mode={settings.mode}
          route={{ next: "setup", step: "caregiver" }}
          submitLabel="Continue"
          footer={
            nobody && settings.mode !== "public" ? (
              <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
                <TriangleAlert className="size-4 text-destructive" aria-hidden="true" />
                No home network yet: unless you pick “Anyone”, nobody gets in from home.
              </p>
            ) : undefined
          }
        />
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 4. Content

const CONTENT_TILES: { choice: ContentStart; icon: typeof Library; title: string; body: string }[] = [
  { choice: "interview", icon: MessagesSquare, title: "Interview me", body: "The assistant asks about your house one question at a time and writes the guide as you answer." },
  { choice: "sample", icon: Library, title: "Start from the sample", body: "A full example house: check-in, kitchen, trash day, emergencies. Edit it into yours." },
  { choice: "blank", icon: FilePlus2, title: "Start blank", body: "Just your Wi-Fi card. Add sections yourself in the editor." },
];

function ContentStep({ interviewAvailable }: { interviewAvailable: boolean }) {
  const tiles = interviewAvailable ? CONTENT_TILES : CONTENT_TILES.filter((tile) => tile.choice !== "interview");
  return (
    <form method="post" action="/admin" className="flex flex-col gap-5">
      <input type="hidden" name="intent" value="setup-content" />
      <input type="hidden" name="next" value="setup" />
      <fieldset className="grid gap-3 md:grid-cols-3">
        <legend className="sr-only">How to fill in the guide</legend>
        {tiles.map((tile, index) => (
          <label
            key={tile.choice}
            className={cn(
              "group flex cursor-pointer flex-col gap-3 rounded-lg border-2 bg-card p-5 transition-colors hover:border-foreground/30 has-[:checked]:border-primary has-[:checked]:bg-primary/[0.06] has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
              tile.choice === "interview" && "md:row-span-1 bg-plate text-plate-foreground has-[:checked]:bg-plate",
            )}
          >
            <input type="radio" name="choice" value={tile.choice} defaultChecked={index === 0} className="sr-only" />
            <span className="flex items-center justify-between">
              <span
                className={cn(
                  "grid size-10 place-items-center rounded-sm bg-foreground text-background group-has-[:checked]:bg-primary group-has-[:checked]:text-primary-foreground",
                  tile.choice === "interview" && "bg-signal text-plate",
                )}
              >
                <tile.icon className="size-5" aria-hidden="true" />
              </span>
              <Check className="size-5 text-primary opacity-0 transition-opacity group-has-[:checked]:opacity-100" aria-hidden="true" />
            </span>
            <span className="font-heading text-2xl leading-tight">{tile.title}</span>
            <span className={cn("text-sm", tile.choice === "interview" ? "opacity-75" : "text-muted-foreground")}>{tile.body}</span>
          </label>
        ))}
      </fieldset>
      <Button type="submit" size="lg" className="self-end">
        Continue <ArrowRight data-icon="inline-end" />
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// 5. Done

function DoneStep({ guest, settings }: { guest: GuestGuide; settings: SettingsView }) {
  const rows: { label: string; value: ReactNode; step: SetupStep }[] = [
    { label: "House", value: guest.title, step: "house" },
    { label: "Wi-Fi", value: <span className="font-mono">{guest.wifi.network}</span>, step: "house" },
    { label: "Who gets in", value: ACCESS_MODE_INFO[settings.mode].label, step: "access" },
    {
      label: "Home networks",
      value: settings.networks.length === 0 ? "None yet" : settings.networks.map((network) => network.label).join(", "),
      step: "access",
    },
    { label: "Caregiver guide", value: settings.caregiver.enabled ? "On, behind its own code" : "Off", step: "caregiver" },
    { label: "Sections", value: `${guest.sections.length} in the guest guide`, step: "content" },
  ];
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-start">
      <dl className="plate-screws flex flex-col divide-y divide-plate-foreground/10 rounded-lg bg-plate px-6 py-4 text-plate-foreground sm:px-8">
        {rows.map((row) => (
          <div key={row.label} className="flex items-baseline gap-4 py-3">
            <dt className="sign-label w-36 shrink-0 text-[0.65rem] opacity-60">{row.label}</dt>
            <dd className="min-w-0 flex-1 truncate font-medium">{row.value}</dd>
            <Link to={`/admin?view=setup&step=${row.step}`} reloadDocument className="text-xs font-semibold text-signal underline-offset-4 hover:underline">
              Change
            </Link>
          </div>
        ))}
      </dl>
      <form method="post" action="/admin" className="flex flex-col gap-4 rounded-lg border bg-card p-6">
        <input type="hidden" name="intent" value="finish-setup" />
        <p className="font-heading text-3xl leading-tight">Open the doors</p>
        <p className="text-muted-foreground">
          The guide goes live for {settings.mode === "public" ? "anyone with the address" : "your home network"}
          {settings.mode === "invite" ? " and your private links" : ""}. Next stop: the welcome sign to print and leave on the counter.
        </p>
        <Button type="submit" size="lg" className="h-12 bg-signal text-plate hover:bg-signal/85">
          Open the guide <ArrowRight data-icon="inline-end" />
        </Button>
      </form>
    </div>
  );
}
