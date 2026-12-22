import type { Crumb } from "~/components/app-shell";

/**
 * Routes inside the guide layout export `handle = { crumbs }`; the layout
 * renders the breadcrumb of the deepest route that has one. `data` is that
 * route's loader data (undefined when its loader threw).
 */
export interface GuideHandle<Data = unknown> {
  crumbs: (data: Data | undefined) => Crumb[];
}

export const GUEST_CRUMB: Crumb = { label: "Guest Guide", href: "/" };
export const CAREGIVER_CRUMB: Crumb = { label: "Caregiver", href: "/caregiver", reloadDocument: true };
