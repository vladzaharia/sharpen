/** What scrolls the page an element stands in: the page of an old frame, the main part of the
 * shell from 1100 px, and below that the document. */
export function scrollerOf(element?: Element | null): HTMLElement | null {
  const old = element?.closest<HTMLElement>(".app-page");
  if (old) return old;
  const main = element?.closest<HTMLElement>(".shell-shell__main");
  if (!main) return null;
  return getComputedStyle(main).overflowY === "auto"
    ? main
    : (document.scrollingElement as HTMLElement | null);
}

/** The part of the window that a scroller shows its page in. */
export function viewOf(scroller: HTMLElement) {
  if (scroller !== document.scrollingElement)
    return scroller.getBoundingClientRect();
  return new DOMRect(0, 0, scroller.clientWidth, scroller.clientHeight);
}
