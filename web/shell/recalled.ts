import type { Level } from "../../src/shell/level";

/** What the training place showed here last, as `public/asset-guard.js` or this page noted it. */
export function recalledTraining(): Level | undefined {
  const kept =
    typeof document === "undefined"
      ? undefined
      : document.documentElement.dataset.training;
  return kept === "plus" ? "plus" : kept === "training" ? "basic" : undefined;
}
