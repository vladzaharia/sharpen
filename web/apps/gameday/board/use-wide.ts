import { useSyncExternalStore } from "react";

const query = "(min-width: 68.75em)";
/** Whether a pane stands beside the page: the list of players is there then, and under the benches otherwise. */
export const useWide = () =>
  useSyncExternalStore(
    (changed) => {
      const list = matchMedia(query);
      list.addEventListener("change", changed);
      return () => list.removeEventListener("change", changed);
    },
    () => matchMedia(query).matches,
  );
