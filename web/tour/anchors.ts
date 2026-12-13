import type { TourStep } from "../../src/core/tours";

export const DIALOG =
  'dialog[open], [role="dialog"]:not(.coach), [role="alertdialog"]';
export const POPUP = '[role="listbox"], [role="menu"], [role="tree"]';

export function target(name: string) {
  const marker = [
    ...document.querySelectorAll<HTMLElement>(
      `[data-tour="${CSS.escape(name)}"]`,
    ),
  ].find(
    (node) =>
      !node.closest(
        "[hidden], [inert], [aria-hidden=true], :disabled, [aria-disabled=true]",
      ) &&
      node.getClientRects().length &&
      getComputedStyle(node).visibility !== "hidden",
  );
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

export const shown = (step: TourStep) =>
  target(step.anchor) ??
  (step.narrowAnchor && target(step.narrowAnchor)) ??
  null;

export const over = (anchor: Element | null) => {
  const top = [...document.querySelectorAll(DIALOG)].at(-1);
  return !!top && !(anchor && top.contains(anchor));
};

export const interrupted = () =>
  Boolean(
    document.querySelector(
      `${DIALOG}, ${POPUP}, [data-tour-silent], video[autoplay], .gd-roll, .pending, [aria-busy=true]:not(.coach)`,
    ) ||
      document.activeElement?.matches(
        "input, textarea, select, [contenteditable=true]",
      ),
  );

export function returnFocus(from?: HTMLElement | null) {
  const host = [...document.querySelectorAll<HTMLElement>(DIALOG)].at(-1);
  const target =
    from?.isConnected && (!host || host.contains(from))
      ? from
      : (host?.querySelector<HTMLElement>(
          "button:not(:disabled), input:not(:disabled)",
        ) ??
        document.querySelector<HTMLElement>(
          ".app-switcher .app-wordmark, main h1",
        ));
  if (!target) return;
  if (target.matches("h1")) target.tabIndex = -1;
  target.focus({ preventScroll: true });
}

export { clearOf } from "../../packages/ui/src/tour-page-env";
