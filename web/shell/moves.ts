import type { Move } from "./history";

/** How the next page takes the place of the last one: it cuts over it, and Back takes it away
 * again. A filter, a sheet with an address and a move the phone has drawn itself change at once. */
export function pageMove(
  { direction, drawn }: Move,
  { pathChanged }: { pathChanged: boolean },
  still: boolean,
): string[] | false {
  return !pathChanged || direction === "same" || drawn || still
    ? false
    : [direction];
}

/** For `defaultViewTransition`. Without types a browser would fade every filter, so there it does nothing. */
export function pageMoves(lastMove: () => Move) {
  if (!CSS.supports("selector(:active-view-transition-type(a))")) return false;
  document.documentElement.classList.add("shell-moves");
  return {
    types: (change: { pathChanged: boolean }) =>
      pageMove(
        lastMove(),
        change,
        matchMedia("(prefers-reduced-motion: reduce)").matches,
      ),
  };
}
