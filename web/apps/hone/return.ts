import { useLayoutEffect, useRef } from "react";

export type Origin = { top: number; focus?: string };
function name(element: Element) {
  return element.getAttribute("aria-label") || element.textContent || undefined;
}

export function saveOrigin(pane: HTMLElement | null): Origin {
  const focus = document.activeElement;
  return {
    top: pane?.closest(".app-page")?.scrollTop ?? 0,
    focus: focus && pane?.contains(focus) ? name(focus) : undefined,
  };
}
export function restoreOrigin(content: HTMLElement | null, origin?: Origin) {
  if (!content) return;
  content.closest(".app-page")?.scrollTo(0, origin?.top ?? 0);
  const target =
    origin?.focus &&
    Array.from(
      content.querySelectorAll<HTMLElement>("button,a[href],select"),
    ).find((el) => name(el) === origin.focus);
  (target || content).focus({ preventScroll: true });
}
export function useOrigin(origin?: Origin) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => restoreOrigin(ref.current, origin), [origin]);
  return ref;
}
