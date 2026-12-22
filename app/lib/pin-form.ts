/**
 * The PIN unlock form (/caregiver and /admin), shared by the browser and the
 * server. The browser uses it through react-hook-form's zodResolver for
 * instant feedback; the server action parses the posted form with the SAME
 * schema and stays authoritative (pin-gate.server.ts).
 *
 * Holds no secrets and no guide content: safe to ship to the client.
 * Uses `zod/mini` (same Zod 4 core, tree-shakable) so the PIN screens don't
 * pull the full zod API into their chunk.
 */
import * as z from "zod/mini";

// See app/content/schema.ts: keep zod off `new Function` under the strict CSP.
z.config({ jitless: true });

export const MAX_PIN_LENGTH = 64;

export const PinFormSchema = z.object({
  pin: z.string().check(
    z.trim(),
    z.minLength(1, "Enter the code"),
    z.maxLength(MAX_PIN_LENGTH, `The code is at most ${MAX_PIN_LENGTH} characters`),
  ),
});

export type PinFormInput = z.input<typeof PinFormSchema>;
