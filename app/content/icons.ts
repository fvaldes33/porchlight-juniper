/**
 * The curated set of section icons. Plain data (no zod, no React) so both the
 * zod schema (server) and the admin icon picker (client) can import it.
 * Each name maps to a lucide-react icon in app/components/section-icon.tsx.
 */
export const ICON_NAMES = [
  "home",
  "wifi",
  "coffee",
  "tv",
  "thermometer",
  "map-pin",
  "shield-alert",
  "phone",
  "baby",
  "paw-print",
  "users",
  "wrench",
  "file-text",
  "key",
  "sparkles",
] as const;

export type IconName = (typeof ICON_NAMES)[number];

/** Human labels for the admin icon picker. */
export const ICON_LABELS: Record<IconName, string> = {
  home: "Home",
  wifi: "Wi-Fi",
  coffee: "Coffee",
  tv: "TV",
  thermometer: "Thermometer",
  "map-pin": "Map pin",
  "shield-alert": "Emergency",
  phone: "Phone",
  baby: "Baby",
  "paw-print": "Paw print",
  users: "People",
  wrench: "Wrench",
  "file-text": "Document",
  key: "Key",
  sparkles: "Sparkles",
};
