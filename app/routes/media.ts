/**
 * GET /media/:id: a guest-guide photo. Behind the IP gate like every guest
 * page, and only for photos the guest guide currently uses.
 */
import type { Route } from "./+types/media";
import { cloudflareContext } from "~/lib/cloudflare.server";
import { readGuide } from "~/lib/content-store.server";
import { imageIdsOf, imageResponse } from "~/lib/media.server";

export async function loader({ params, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const guest = await readGuide(env.CONTENT_BUCKET, "guest");
  return imageResponse(env.CONTENT_BUCKET, params.id, imageIdsOf(guest));
}
