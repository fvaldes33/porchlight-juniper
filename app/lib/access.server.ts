/**
 * Who may open the guide: the access mode, one of
 *
 *   network (default) Only devices on the home networks (Settings → Home
 *                     networks). A guide for whoever is on your Wi-Fi.
 *   invite            The home networks, plus guests holding a private link
 *                     for a stay that is on now (/join/<token>, made in
 *                     /admin → Stays). The link sets a cookie that works
 *                     until the stay ends; revoking cuts it off at once.
 *   public            Anyone with the URL. Keep secrets out of the guest guide.
 *
 * The mode lives in the settings (app/lib/settings.server.ts). This parses
 * the old ACCESS_MODE variable, used until the settings are first saved.
 * Unknown values mean "network": a typo never opens the guide up.
 */
import type { AccessMode } from "./settings-form";

export type { AccessMode } from "./settings-form";

export function accessMode(env: { ACCESS_MODE?: string }): AccessMode {
  const value = env.ACCESS_MODE?.trim().toLowerCase();
  return value === "invite" || value === "public" ? value : "network";
}
