import { MapPin, Phone, Siren } from "lucide-react";

import { mapsHref } from "~/lib/format";
import { CopyButton } from "./copy-button";
import { Button } from "./ui/button";

/**
 * The red emergency placard: a hazard stripe, a big Call 911 button and the
 * address to read to the dispatcher (copy + directions). Used on the
 * caregiver overview and on the house assistant's canvas.
 */
export function EmergencyPlacard({
  address,
  note,
  headingId = "emergency-heading",
}: {
  address?: string;
  note?: string;
  headingId?: string;
}) {
  return (
    <section
      aria-labelledby={headingId}
      className="plate-screws overflow-hidden rounded-lg bg-destructive text-destructive-foreground shadow-[0_18px_40px_-24px_rgb(0_0_0/0.5)]"
    >
      <div aria-hidden="true" className="placard-stripe h-2.5" />
      <div className="flex flex-col gap-5 px-6 pt-6 pb-7 sm:px-8 sm:pb-8">
        <div className="flex items-center gap-3.5">
          <span className="grid size-12 shrink-0 place-items-center rounded-sm bg-destructive-foreground text-destructive" aria-hidden="true">
            <Siren className="size-7" strokeWidth={2.25} />
          </span>
          <div>
            <h2 id={headingId} className="font-heading text-[2rem] leading-none">
              In an emergency
            </h2>
            <p className="mt-1 text-[0.95rem] opacity-85">Call 911 first, then call us.</p>
          </div>
        </div>

        <Button
          asChild
          size="lg"
          className="h-16 rounded-md bg-destructive-foreground font-heading text-2xl font-bold text-destructive hover:bg-destructive-foreground/90"
        >
          <a href="tel:911">
            <Phone data-icon="inline-start" className="size-6!" strokeWidth={2.5} />
            Call 911
          </a>
        </Button>

        {address && (
          <div className="rounded-md bg-card p-4 text-card-foreground sm:p-5">
            <p className="sign-label text-[0.65rem] text-muted-foreground">Home address · read this to the dispatcher</p>
            <p className="mt-1.5 font-heading text-2xl leading-tight text-balance">{address}</p>
            {note && <p className="mt-1.5 text-[0.95rem] text-muted-foreground">{note}</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              <CopyButton value={address} label="Copy address" className="rounded-sm" />
              <Button asChild variant="outline" size="sm" className="rounded-sm">
                <a href={mapsHref(address)} target="_blank" rel="noopener noreferrer">
                  <MapPin data-icon="inline-start" />
                  Directions
                </a>
              </Button>
            </div>
          </div>
        )}
        {!address && note && <p className="text-[0.95rem]">{note}</p>}
      </div>
    </section>
  );
}
