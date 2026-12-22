import { useMediaQuery } from "@mantine/hooks";

const MOBILE_BREAKPOINT = 768;

/**
 * True below the `md` breakpoint (used by the shadcn Sidebar to switch to the
 * mobile Sheet drawer). Backed by @mantine/hooks' `useMediaQuery`; the first
 * render (SSR + hydration) reports `false`, then the real value is read.
 */
export function useIsMobile(): boolean {
  return useMediaQuery(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`, false, { getInitialValueInEffect: true }) ?? false;
}
