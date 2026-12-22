import { Wifi } from "lucide-react";

import type { GuestGuide } from "~/content/schema";
import { CopyButton } from "./copy-button";

/**
 * Wi-Fi credentials as a mounted sign plate: inverted panel, corner screws,
 * a signal-green pictogram, the network in big condensed type and the
 * password on an inset strip with a useClipboard copy button. The network
 * name keeps its exact case (people type it).
 */
export function WifiCard({ wifi, headingId = "wifi-heading" }: { wifi: GuestGuide["wifi"]; headingId?: string }) {
  return (
    <section
      aria-labelledby={headingId}
      className="plate-screws rounded-lg bg-plate px-6 py-7 text-plate-foreground shadow-[0_2px_0_rgb(0_0_0/0.08),0_18px_40px_-24px_rgb(0_0_0/0.5)] sm:px-9 sm:py-9"
    >
      <div className="flex items-center gap-3">
        <span className="grid size-9 place-items-center rounded-sm bg-signal text-plate">
          <Wifi className="size-5" strokeWidth={2.5} aria-hidden="true" />
        </span>
        <h2 id={headingId} className="sign-label">
          Guest Wi-Fi
        </h2>
      </div>

      <dl className="mt-6 flex flex-col gap-5">
        <div>
          <dt className="sign-label text-[0.65rem] opacity-60">Network</dt>
          <dd className="mt-1 font-heading text-[2.4rem] leading-none break-words sm:text-5xl">{wifi.network}</dd>
        </div>
        <div className="flex flex-col gap-3 rounded-md bg-plate-foreground/[0.08] p-3 pl-4 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <dt className="sign-label text-[0.65rem] opacity-60">Password</dt>
            <dd className="mt-0.5 font-mono text-xl font-medium break-all select-all">{wifi.password}</dd>
          </div>
          <CopyButton
            value={wifi.password}
            label="Copy password"
            ariaLabel="Copy Wi-Fi password"
            variant="default"
            size="lg"
            className="h-11 shrink-0 rounded-sm bg-signal px-5 font-semibold text-plate hover:bg-signal/85"
          />
        </div>
      </dl>
      {wifi.note && <p className="mt-4 text-sm opacity-70">{wifi.note}</p>}
    </section>
  );
}
