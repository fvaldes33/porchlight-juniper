import { useCallback, useSyncExternalStore } from "react";

/**
 * From SafetyRadar's editor assistant: read synchronously on the client, so the
 * first client render already has the right layout. The server (and
 * hydration) answers `serverValue`: here false, so phones never get a desktop
 * layout flash; the desktop dock appears right after hydration.
 */
export function useMediaQuery(query: string, serverValue = false): boolean {
  // Stable per query: a new subscribe function would resubscribe every render.
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => serverValue,
  );
}
