/**
 * POST /caregiver/ask: the caregiver house assistant. Under /caregiver so the
 * Path=/caregiver session cookie is sent; it answers only with a valid
 * caregiver session, and only then reads the caregiver guide.
 */
import type { Route } from "./+types/caregiver-ask";
import { handleAsk } from "~/lib/ask/ask.server";
import { isCaregiverUnlocked } from "~/lib/caregiver.server";
import { cloudflareContext } from "~/lib/cloudflare.server";
import { readGuide } from "~/lib/content-store.server";

export async function action({ request, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  return handleAsk(request, env, async () => {
    const unlocked = await isCaregiverUnlocked(request, env);
    if (!unlocked) return null;
    const [guest, caregiver] = await Promise.all([
      readGuide(env.CONTENT_BUCKET, "guest"),
      readGuide(env.CONTENT_BUCKET, "caregiver"),
    ]);
    return { area: "caregiver", guest, caregiver };
  });
}
