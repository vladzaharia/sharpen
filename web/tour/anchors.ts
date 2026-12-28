import type { TourStep } from "../../src/core/tours";

export const DIALOG =
  'dialog[open], [role="dialog"]:not(.coach), [role="alertdialog"]';
export const POPUP = '[role="listbox"], [role="menu"], [role="tree"]';

/** `behind` is the page where a modal sheet hides all of it from readers: what
 * hides the whole page does not take its controls away. */
export function target(name: string, behind?: Element | null) {
  const markers = [
    ...document.querySelectorAll<HTMLElement>(
      `[data-tour="${CSS.escape(name)}"]`,
    ),
  ].filter((node) => {
    const gone = node.closest(
      "[hidden], [inert], [aria-hidden=true], :disabled, [aria-disabled=true]",
    );
    return (
      (!gone ||
        (!!behind &&
          gone.contains(behind) &&
          gone.matches("[inert], [aria-hidden=true]"))) &&
      node.getClientRects().length &&
      getComputedStyle(node).visibility !== "hidden"
    );
  });
  // A wide screen keeps the page's own control next to the task that repeats
  // it: the one in the task is the one to point at.
  const top = [...document.querySelectorAll(LAYER)].at(-1);
  const marker =
    markers.find((node) => top?.contains(node)) ??
    markers.find((node) => !over(node)) ??
    markers[0];
  // Composite controls may name one precise part. Keep that choice in
  // feature markup so the shared engine never guesses a list position.
  const selector = marker?.dataset.tourControl;
  if (!selector) return marker;
  const control = marker.querySelector<HTMLElement>(selector);
  return control?.getClientRects().length &&
    !control.matches(":disabled, [aria-disabled=true]")
    ? control
    : undefined;
}

export const shown = (step: TourStep, behind?: Element | null) =>
  target(step.anchor, behind) ??
  (step.narrowAnchor ? target(step.narrowAnchor, behind) : undefined) ??
  null;

/** A dialog, or the task a desktop stands in the side pane in its place. */
export const LAYER = `${DIALOG}, .shell-side--task`;

/** Grind's pair beside the bench shows no button of its own: the bench's, which
 * stays beside it, is the one to use. */
const beside = (top: Element, anchor: Element) =>
  top.matches(".grind-pair--behind") && !!anchor.closest(".grind-bench__pair");

export const over = (anchor: Element | null) => {
  const top = [...document.querySelectorAll(LAYER)].at(-1);
  return !!top && !(anchor && (top.contains(anchor) || beside(top, anchor)));
};

/** A read or a write in hand: what comes next on the page may not be there yet. */
const LOADING = ".pending, [aria-busy=true]:not(.coach)";
export const loading = () => !!document.querySelector(LOADING);

/** The menu where it takes the place of the page, not where it stands beside it. */
const PLACES = '.shell-everything:is([data-view="page"], [data-view="wide"])';

/** Whether an invitation would be in the way. A layer that holds its anchor is where the person
 * is, and a chosen option is not typing. */
export const interrupted = (anchor: Element | null = null) =>
  over(anchor) ||
  [...document.querySelectorAll(PLACES)].some(
    (menu) => menu.getClientRects().length > 0,
  ) ||
  Boolean(
    document.querySelector(
      `${POPUP}, [data-tour-silent], video[autoplay], .gd-roll, ${LOADING}`,
    ) ||
      document.activeElement?.matches(
        "input:not([type=radio], [type=checkbox]), textarea, select, [contenteditable=true]",
      ),
  );

/** The name of the app in the header, where a tour is asked for. */
export const APP_MARK = '.app-switcher .app-wordmark, [data-tour="shell-apps"]';

export function returnFocus(from?: HTMLElement | null) {
  const host = [...document.querySelectorAll<HTMLElement>(DIALOG)].at(-1);
  const target =
    from?.isConnected && (!host || host.contains(from))
      ? from
      : (host?.querySelector<HTMLElement>(
          "button:not(:disabled), input:not(:disabled)",
        ) ?? document.querySelector<HTMLElement>(`${APP_MARK}, main h1`));
  if (!target) return;
  if (target.matches("h1")) target.tabIndex = -1;
  target.focus({ preventScroll: true });
}

export { clearOf } from "./page-env";
