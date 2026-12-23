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

/** The one rule of "in view": the head stands under what lies over the page, and
 * as much of the rest as fits is seen. All of it in view, nothing moves. The
 * head's `scroll-margin` says how much lies over the page. */
export function intoView(head: HTMLElement, whole: Element = head) {
  const box = scrollerOf(head)?.getBoundingClientRect();
  const style = getComputedStyle(head);
  const top = (box?.top ?? 0) + (Number.parseFloat(style.scrollMarginTop) || 0);
  const bottom =
    (box?.bottom ?? innerHeight) -
    (Number.parseFloat(style.scrollMarginBottom) || 0);
  if (
    head.getBoundingClientRect().top >= top - 1 &&
    whole.getBoundingClientRect().bottom <= bottom + 1
  )
    return;
  head.scrollIntoView({
    block: "start",
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "instant"
      : "smooth",
  });
}
