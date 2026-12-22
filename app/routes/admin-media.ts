/**
 * GET /admin/media/:id: photo previews for the editor. Under /admin so the
 * Path=/admin session cookie is sent; served only with a valid admin session.
 * Any stored photo, so a rejected save's freshly uploaded photos still preview.
 */
import type { Route } from "./+types/admin-media";
import { isAdminUnlocked } from "~/lib/admin.server";
import { cloudflareContext } from "~/lib/cloudflare.server";
import { imageResponse } from "~/lib/media.server";

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const unlocked = await isAdminUnlocked(request, env);
  if (!unlocked) return imageResponse(undefined, undefined, null);
  return imageResponse(env.CONTENT_BUCKET, params.id, null);
}
