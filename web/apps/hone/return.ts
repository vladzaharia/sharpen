import { useLayoutEffect, useRef } from "react";
import { scrollerOf } from "../scroller";

export type Origin = { top: number; focus?: string };
/** What stands beside the page belongs to it, though the shell holds it elsewhere. */
const BESIDE = ".shell-side__own";
function name(element: Element) {
  return element.getAttribute("aria-label") || element.textContent || undefined;
}

export function saveOrigin(pane: HTMLElement | null): Origin {
  const focus = document.activeElement;
  return {
    top: scrollerOf(pane)?.scrollTop ?? 0,
    focus:
      focus && (pane?.contains(focus) || focus.closest(BESIDE))
        ? name(focus)
        : undefined,
  };
}
/** `start` is what a page without a return position stands at. */
export function restoreOrigin(
  content: HTMLElement | null,
  origin?: Origin,
  start?: string,
) {
  if (!content) return;
  scrollerOf(content)?.scrollTo(0, origin?.top ?? 0);
  const target =
    origin?.focus &&
    [content, ...document.querySelectorAll(BESIDE)]
      .flatMap((place) => [
        ...place.querySelectorAll<HTMLElement>("button,a[href],select"),
      ])
      .find((el) => name(el) === origin.focus);
  (target || content).focus({ preventScroll: true });
  if (!origin && start)
    content.querySelector(start)?.scrollIntoView({ block: "start" });
}
export function useOrigin(origin?: Origin, start?: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(
    () => restoreOrigin(ref.current, origin, start),
    [origin, start],
  );
  return ref;
}
