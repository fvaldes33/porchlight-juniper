/**
 * GET /caregiver/media/:id: a caregiver-guide photo. Under /caregiver so the
 * Path=/caregiver session cookie is sent; served only with a valid caregiver
 * session and only for photos the caregiver guide currently uses. Locked
 * requests get the same 404 as unknown ids.
 */
import type { Route } from "./+types/caregiver-media";
import { isCaregiverUnlocked } from "~/lib/caregiver.server";
import { cloudflareContext } from "~/lib/cloudflare.server";
import { readGuide } from "~/lib/content-store.server";
import { imageIdsOf, imageResponse } from "~/lib/media.server";

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const unlocked = await isCaregiverUnlocked(request, env);
  if (!unlocked) return imageResponse(undefined, undefined, null);
  const caregiver = await readGuide(env.CONTENT_BUCKET, "caregiver");
  return imageResponse(env.CONTENT_BUCKET, params.id, imageIdsOf(caregiver));
}
