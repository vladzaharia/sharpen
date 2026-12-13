import { useRouter, useRouterState } from "@tanstack/react-router";
import { useCallback, useLayoutEffect, useRef } from "react";

/** Capture this check when starting work. A late result can still update
 * data, but only the page that started it may change the destination. */
export function useCurrentPage(): () => boolean {
  const router = useRouter();
  const key = useRouterState({
    select: (state) =>
      state.status === "idle"
        ? (state.location.state.__TSR_key ?? state.location.state.key)
        : undefined,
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
    const entry = router.history.location.state;
    return mounted.current && !!key && key === (entry.__TSR_key ?? entry.key);
  }, [key, router]);
}
