import { useSyncExternalStore } from "react";

const side = "(min-width: 68.75em)";

function changed(tell: () => void) {
  const media = matchMedia(side);
  media.addEventListener("change", tell);
  return () => media.removeEventListener("change", tell);
}

/** The page stands beside the film instead of under it. */
export const useWide = () =>
  useSyncExternalStore(
    changed,
    () => matchMedia(side).matches,
    () => false,
  );
