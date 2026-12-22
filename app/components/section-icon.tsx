import {
  Baby,
  Coffee,
  FileText,
  House,
  KeyRound,
  MapPin,
  PawPrint,
  Phone,
  ShieldAlert,
  Sparkles,
  Thermometer,
  Tv,
  Users,
  Wifi,
  Wrench,
  type LucideIcon,
} from "lucide-react";

import type { ReactElement } from "react";

import { ICON_NAMES, type IconName } from "~/content/icons";
import { cn } from "~/lib/utils";

/** Curated IconName (app/content/icons.ts) -> lucide icon. */
const ICONS: Record<IconName, LucideIcon> = {
  home: House,
  wifi: Wifi,
  coffee: Coffee,
  tv: Tv,
  thermometer: Thermometer,
  "map-pin": MapPin,
  "shield-alert": ShieldAlert,
  phone: Phone,
  baby: Baby,
  "paw-print": PawPrint,
  users: Users,
  wrench: Wrench,
  "file-text": FileText,
  key: KeyRound,
  sparkles: Sparkles,
};

/** Unknown or missing icon names fall back to a generic document icon. */
export function iconFor(name: string | undefined): LucideIcon {
  return (name && ICONS[name as IconName]) || FileText;
}

/**
 * One pre-built element per icon, created once at module load. Rendering
 * `iconElement(name)` never picks a component during render, so there is no
 * component identity to change between renders (static JSX, hoisted).
 */
const ICON_ELEMENTS = Object.fromEntries(
  ICON_NAMES.map((name) => {
    const Icon = ICONS[name];
    return [name, <Icon key={name} />];
  }),
) as Record<IconName, ReactElement>;
const FALLBACK_ELEMENT = <FileText />;

/** The icon for a section, as a ready-made element (unknown names -> generic document). */
export function iconElement(name: string | undefined): ReactElement {
  return (name && ICON_ELEMENTS[name as IconName]) || FALLBACK_ELEMENT;
}

/** The pictogram square shown next to section titles (a solid sign plate). */
export function SectionIcon({
  icon,
  className,
  size = "md",
}: {
  icon: string | undefined;
  className?: string;
  size?: "sm" | "md" | "lg";
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center rounded-sm bg-plate text-plate-foreground [&_svg]:stroke-[2.25]",
        size === "sm" && "size-6 [&_svg]:size-3.5",
        size === "md" && "size-11 [&_svg]:size-[22px]",
        size === "lg" && "size-14 [&_svg]:size-7",
        className,
      )}
    >
      {iconElement(icon)}
    </span>
  );
}
