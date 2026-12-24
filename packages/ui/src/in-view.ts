import { prefersReducedMotion } from "./motion.js";

/** What scrolls an element, or `null` when the page does. */
function scrollerOf(element: Element) {
  for (
    let up = element.parentElement;
    up && up !== document.body && up !== document.documentElement;
    up = up.parentElement
  )
    if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
  return null;
}

/** Scrolls by so much, at once. */
export const scrollOn = (element: Element, top: number) =>
  (scrollerOf(element) ?? window).scrollBy({ top, behavior: "instant" });

/** Where on the screen the part that scrolls begins. */
export const topOf = (element: Element) =>
  scrollerOf(element)?.getBoundingClientRect().top ?? 0;

const KEYS = new Set([
  " ",
  "ArrowDown",
  "ArrowUp",
  "End",
  "Home",
  "PageDown",
  "PageUp",
]);
/** The reader has moved the page by hand since they last asked for something.
 * Heard from the start: they may do so while rows are still on their way. */
export let byHand = false;
if (typeof window !== "undefined") {
  const heard = { capture: true, passive: true };
  const moved = () => {
    byHand = true;
  };
  addEventListener("wheel", moved, heard);
  addEventListener("touchmove", moved, heard);
  addEventListener(
    "keydown",
    (event) => {
      if (KEYS.has(event.key)) moved();
    },
    heard,
  );
  for (const type of ["click", "popstate"])
    addEventListener(
      type,
      () => {
        byHand = false;
      },
      heard,
    );
}

/** The one rule of "in view": all of it is seen when it fits between what lies
 * over the page, and else its head first. All of it in view, nothing moves. The
 * head's `scroll-margin` says what lies under it and what room it asks for
 * above, which gives way when the end would be cut. */
export function intoView(
  head: HTMLElement,
  whole: Element = head,
  behavior: ScrollBehavior = prefersReducedMotion() ? "instant" : "smooth",
) {
  const scroller = scrollerOf(head);
  const box = scroller?.getBoundingClientRect();
  const style = getComputedStyle(head);
  const lead =
    (box?.top ?? 0) + (Number.parseFloat(style.scrollMarginTop) || 0);
  // Under something that stays, the head never gives way.
  const edge = style.getPropertyValue("--under")
    ? lead
    : (box?.top ?? 0) +
      (Number.parseFloat(style.getPropertyValue("--safe-top")) || 0);
  const bottom =
    (box?.bottom ?? innerHeight) -
    (Number.parseFloat(style.scrollMarginBottom) || 0);
  const at = head.getBoundingClientRect().top;
  const end = whole.getBoundingClientRect().bottom;
  if (at >= edge - 1 && end <= bottom + 1) return;
  (scroller ?? window).scrollBy({
    top: Math.max(at - lead, Math.min(end - bottom, at - edge)),
    behavior,
  });
}
