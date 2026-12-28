import { useMedia } from "../../../shell/standing";

/** The page stands beside the film instead of under it. */
export const useWide = () => useMedia("(min-width: 68.75em)");

/** A phone on its side: no height for a page around the film. */
export const useLow = () =>
  useMedia(
    "(orientation: landscape) and (max-height: 500px) and (min-width: 35em) and (max-width: 68.74em)",
  );
