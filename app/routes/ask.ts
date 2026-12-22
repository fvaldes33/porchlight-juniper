/**
 * POST /ask: the guest house assistant. Behind the IP gate like every guest
 * page; it only ever knows the guest guide.
 */
import type { Route } from "./+types/ask";
import { handleAsk } from "~/lib/ask/ask.server";
import { cloudflareContext } from "~/lib/cloudflare.server";
import { readGuide } from "~/lib/content-store.server";

export async function action({ request, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  return handleAsk(request, env, async () => {
    const guest = await readGuide(env.CONTENT_BUCKET, "guest");
    return { area: "guest", guest };
  });
}
