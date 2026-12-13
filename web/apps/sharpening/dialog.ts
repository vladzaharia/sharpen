import { useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { useLayoutEffect, useState } from "react";
import { dashboardQuery } from "../../client";
import { isGrindPath } from "../../routes";
import { useWorkspace } from "../../workspace";

declare module "@tanstack/react-router" {
  interface HistoryState {
    grindDialog?: string;
  }
}

/** Back dismisses the task. Keep the reviewed values in this server's mounted view only. */
export function useWorkDialog<T>() {
  const grind = useLocation({
    select: (location) => isGrindPath(location.pathname),
  });
  const marker = useLocation({
    select: (location) => location.state.grindDialog,
  });
  const navigate = useNavigate();
  const router = useRouter();
  const [entry, setEntry] = useState<{ id?: string; value: T }>();
  const active = entry?.id === marker || !grind ? entry : undefined;
  useLayoutEffect(() => {
    if (!grind || !marker) return;
    // Going forward after Back must not revive an unsaved confirmation.
    return () =>
      setEntry((current) => (current?.id === marker ? undefined : current));
  }, [grind, marker]);
  function show(value?: T) {
    if (!grind) {
      setEntry(value === undefined ? undefined : { value });
      return;
    }
    if (value !== undefined) {
      const id = active?.id ?? crypto.randomUUID();
      setEntry({ id, value });
      if (!active)
        void navigate({
          to: ".",
          search: true,
          state: (previous) => ({ ...previous, grindDialog: id }),
          resetScroll: false,
        });
    } else if (active) {
      // A delayed save must not dismiss a later task or navigate a different page.
      setEntry((current) => (current === active ? undefined : current));
      if (router.history.location.state.grindDialog === active.id)
        router.history.back();
    }
  }
  return { grind, value: active?.value, show };
}

export function useDashboardRefresh(close: () => void) {
  const { guild } = useWorkspace();
  const client = useQueryClient();
  return async function refresh() {
    // Close the rejected form before reloading. A failed read must not reopen it.
    const page = window.location.href;
    close();
    await client.resetQueries({
      queryKey: dashboardQuery(guild).queryKey,
      exact: true,
    });
    // The previous trigger left with the old list.
    if (
      window.location.href === page &&
      document.activeElement === document.body
    )
      document.getElementById("main")?.focus({ preventScroll: true });
  };
}
