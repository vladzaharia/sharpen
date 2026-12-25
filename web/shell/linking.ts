import { useRouterState } from "@tanstack/react-router";
import { useRef } from "react";

/** Whether the entry of the page at `path` says that a sign-in is being linked. The router names
 * the next address while this page is still drawn, and that entry says nothing about this one:
 * what was last read at `path` stands. Undefined where the page was left before it was drawn. */
export function useLinking(path: string) {
  const now = useRouterState({
    select: ({ location }) =>
      location.pathname === path ? !!location.state.linking : undefined,
  });
  const last = useRef(now);
  if (now !== undefined) last.current = now;
  return last.current;
}
