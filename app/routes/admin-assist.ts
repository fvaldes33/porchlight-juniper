/**
 * POST /admin/assist: the editor's assistant (app/lib/assist/assist.server.ts).
 * Under /admin so the Path=/admin session cookie is sent; needs a valid admin
 * session. It only returns a proposal: nothing is saved here.
 */
import type { Route } from "./+types/admin-assist";
import { isAdminUnlocked } from "~/lib/admin.server";
import { handleAssist } from "~/lib/assist/assist.server";
import { cloudflareContext } from "~/lib/cloudflare.server";

export async function action({ request, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  const unlocked = await isAdminUnlocked(request, env);
  if (!unlocked) {
    return new Response("Locked", { status: 401, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  return handleAssist(request, env);
}
