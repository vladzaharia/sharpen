import { volumeOf } from "./motion.js";

/** What a phone lets you feel: a choice, something landing, an outcome, a
 * clock on zero, a refusal. */
export type FeelKind = "tick" | "light" | "success" | "time" | "failure";

let tell: ((kind: FeelKind) => void) | undefined;

/** For `ComponentProvider`, the one place that knows the device. */
export function feelThrough(feel: typeof tell): () => void {
  tell = feel;
  return () => {
    if (tell === feel) tell = undefined;
  };
}

/** Silent in the calm volume, of the element or of the page. */
export function feel(kind: FeelKind, element?: Element) {
  if (volumeOf(element ?? document.documentElement) !== "calm") tell?.(kind);
}
