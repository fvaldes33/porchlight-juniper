/**
 * The assistant dock's layout, remembered in a cookie (like the shadcn
 * sidebar's `sidebar_state`) so the server renders the same layout the
 * browser will show: no phone-to-desktop swap and no panel popping open on
 * load. A non-sensitive UI preference; shared by the guide layout's loader
 * and the browser.
 *
 * Value: `<w|n>.<1|0>.<px>`: wide or narrow screen, panel open or collapsed,
 * last open width.
 */
export const DOCK_COOKIE = "ask_dock";
export const DOCK_MIN_WIDTH = 300;
export const DOCK_DEFAULT_WIDTH = 400;
const DOCK_MAX_WIDTH = 1200;
const ONE_YEAR = 60 * 60 * 24 * 365;

export interface DockState {
  /** Last known: the screen is at least Tailwind's `lg` (desktop dock, not the phone drawer). */
  wide: boolean;
  /** The desktop panel is open (not collapsed to its rail). */
  open: boolean;
  /** Its last open width, in px. */
  width: number;
}

const DOCK_VALUE = /^([wn])\.([01])\.(\d{1,4})$/;

/**
 * The saved layout, or a first-visit guess: phones (by `Sec-CH-UA-Mobile`
 * or user agent) get the drawer, everyone else the open dock.
 */
export function parseDock(value: string | null | undefined, headers: Headers): DockState {
  const match = value ? DOCK_VALUE.exec(value) : null;
  if (match) {
    const width = Math.min(DOCK_MAX_WIDTH, Math.max(DOCK_MIN_WIDTH, Number(match[3])));
    return { wide: match[1] === "w", open: match[2] === "1", width };
  }
  const mobile = headers.get("Sec-CH-UA-Mobile") === "?1" || /Mobi|Android|iPhone|iPod/i.test(headers.get("User-Agent") ?? "");
  return { wide: !mobile, open: true, width: DOCK_DEFAULT_WIDTH };
}

export function saveDock(state: DockState): void {
  const value = `${state.wide ? "w" : "n"}.${state.open ? 1 : 0}.${Math.round(state.width)}`;
  document.cookie = `${DOCK_COOKIE}=${value}; path=/; max-age=${ONE_YEAR}; samesite=lax`;
}
