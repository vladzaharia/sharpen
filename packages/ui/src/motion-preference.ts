import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { play, prefersReducedMotion } from "./motion.js";

function subscribe(listener: () => void) {
  const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  media?.addEventListener("change", listener);
  return () => media?.removeEventListener("change", listener);
}

// Server output and the first hydration pass must be identical and still.
const initial = () => true;
export function useReducedMotion() {
  return useSyncExternalStore(subscribe, prefersReducedMotion, initial);
}

// The ticker track takes focus for scrolling. Its individual results are
// outside the previous and next buttons and can change independently.
const target =
  "button, input, textarea, select, summary, label, a[href], [contenteditable=true], [tabindex]:not([tabindex='-1'], .ui-ticker > ol), [role=button], [role=switch], [role=tab], [role=radio], [role=checkbox], [role=slider], [role=option], [role=menuitem], [role=link]";

// In addition to play's check for nested controls, skip a detail inside
// an action. Such a detail is part of that action's visual hit target.
export function animateResult(
  node: HTMLElement,
  kind: "pop" | "receipt" | "count",
) {
  if (node.closest(target) || node.querySelector(target)) return null;
  return play(node, kind, node.ownerDocument.defaultView ?? undefined);
}

export function useResultChange<T extends HTMLElement>(
  value: boolean | string,
  kind: "pop" | "receipt",
  motion: boolean,
) {
  const node = useRef<T>(null);
  const previous = useRef(value);
  useLayoutEffect(() => {
    const changed = value !== previous.current;
    previous.current = value;
    if (!changed || !node.current || !motion) return;
    const animation = animateResult(node.current, kind);
    return () => animation?.cancel();
  }, [value, kind, motion]);
  return node;
}
