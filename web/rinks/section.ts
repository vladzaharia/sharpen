import { useSearch } from "@tanstack/react-router";
import { usePageChange, usePageDetail } from "../use-page-search";
import type { GuideNavigation } from "./navigation";

/** What is open in the guide of one rink, as its own place keeps it. */
export function useRinkNavigation(): GuideNavigation {
  const { section, topic, place } = useSearch({ strict: false });
  const change = usePageChange();
  const detail = usePageDetail("section", ["topic"]);
  const chosen = usePageDetail("place");
  return {
    section,
    topic,
    place,
    show(next, about) {
      if (next === "hockey" || next === "services")
        detail.open(next, { topic: about });
      else
        change({
          section: next === "map" ? undefined : next,
          topic: about,
          place: undefined,
        });
    },
    choose(next) {
      if (!next) chosen.close();
      // From place to place is one step, so Back closes it at once.
      else if (place && !section) change({ place: next }, true);
      else chosen.open(next, { section: undefined, topic: undefined });
    },
    close: detail.close,
  };
}
