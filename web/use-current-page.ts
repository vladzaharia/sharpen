import {
  type HistoryLocation,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useCallback, useLayoutEffect, useRef } from "react";

function entryKey(state: HistoryLocation["state"]) {
  return state.__TSR_key ?? state.key;
}

/** Capture this check when starting work. A late result can still update
 * data, but only the page that started it may change the destination. */
export function useCurrentPage(): () => boolean {
  const router = useRouter();
  const key = useRouterState({
    select: ({ status, location, resolvedLocation }) => {
      const key = entryKey(location.state);
      // Something else beside the page is no other page, also while it loads.
      return status === "idle" ||
        (resolvedLocation && entryKey(resolvedLocation.state) === key)
        ? key
        : undefined;
    },
  });
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  return useCallback(() => {
    // History moves before the next page finishes loading. A repeated visit
    // to the same URL has a new key, and a grant change can unmount in place.
    return (
      mounted.current &&
      !!key &&
      key === entryKey(router.history.location.state)
    );
  }, [key, router]);
}

/** An overlay can own a newer history entry at the same URL. Resume the
 * pending filter when Back returns to the entry where the user typed. */
export function useDraftPage() {
  const router = useRouter();
  const isCurrent = useCurrentPage();
  const owner = useRef<string | undefined>(undefined);
  const markInput = useCallback(() => {
    owner.current = entryKey(router.history.location.state);
  }, [router]);
  const isDraftCurrent = useCallback(
    () =>
      isCurrent() && owner.current === entryKey(router.history.location.state),
    [isCurrent, router],
  );
  return { markInput, isDraftCurrent };
}
