/**
 * POST /admin/interview: the setup interview (app/lib/assist/interview.server.ts).
 * Under /admin so the Path=/admin session cookie is sent; needs a valid admin
 * session. It streams a draft back: nothing is saved here.
 */
import type { Route } from "./+types/admin-interview";
import { isAdminUnlocked } from "~/lib/admin.server";
import { handleInterview } from "~/lib/assist/interview.server";
import { cloudflareContext } from "~/lib/cloudflare.server";
import { isCaregiverOn, loadSettings } from "~/lib/settings.server";

export async function action({ request, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  const unlocked = await isAdminUnlocked(request, env);
  if (!unlocked) {
    return new Response("Locked", { status: 401, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  const settings = await loadSettings(env);
  return handleInterview(request, env, { caregiverOn: isCaregiverOn(settings) });
}
