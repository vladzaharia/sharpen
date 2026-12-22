import { type Feel, sendFeel } from "./bridge";

const strength: Feel[] = ["tick", "light", "time", "success", "failure"];
let pending: Feel | undefined;

/** One feel per 60 ms; the stronger one wins. */
export function feel(kind: Feel) {
  if (pending) {
    if (strength.indexOf(kind) > strength.indexOf(pending)) pending = kind;
    return;
  }
  pending = kind;
  setTimeout(() => {
    const strongest = pending;
    pending = undefined;
    try {
      if (strongest) sendFeel(strongest);
    } catch {
      // A touch is never worth an error on screen.
    }
  }, 60);
}
