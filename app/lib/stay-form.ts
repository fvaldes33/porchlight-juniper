/**
 * The "new stay" form in /admin → Stays, shared by the browser (react-hook-form
 * + zodResolver) and the server action, which parses the posted form with the
 * same schema and stays authoritative.
 *
 * Holds no secrets and no guide content: safe to ship to the client.
 */
import * as z from "zod/mini";

z.config({ jitless: true });

export const STAY_LIMITS = { label: 60, nights: 366 } as const;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (message: string) => z.string().check(z.trim(), z.regex(DAY, message));
const toMs = (value: string) => Date.parse(`${value}T00:00:00Z`);

export const StayFormSchema = z
  .object({
    label: z.string().check(
      z.trim(),
      z.minLength(1, "Give the stay a name, like the guest's name"),
      z.maxLength(STAY_LIMITS.label, `At most ${STAY_LIMITS.label} characters`),
    ),
    startsOn: day("Pick the check-in day"),
    endsOn: day("Pick the check-out day"),
  })
  .check(
    z.refine((v) => !Number.isNaN(toMs(v.startsOn)) && !Number.isNaN(toMs(v.endsOn)) && toMs(v.endsOn) >= toMs(v.startsOn), {
      message: "Check-out can't be before check-in",
      path: ["endsOn"],
    }),
    z.refine((v) => toMs(v.endsOn) - toMs(v.startsOn) <= STAY_LIMITS.nights * 86_400_000, {
      message: "A stay can be at most a year",
      path: ["endsOn"],
    }),
  );

export type StayFormInput = z.input<typeof StayFormSchema>;
