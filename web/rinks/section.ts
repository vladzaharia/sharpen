import { useSearch } from "@tanstack/react-router";
import { usePageChange, usePageDetail } from "../use-page-search";
import type { GuideNavigation } from "./navigation";

/** What is open in the guide of one rink, as its own place keeps it. */
export function useRinkNavigation(): GuideNavigation {
  const { section, topic } = useSearch({ strict: false });
  const change = usePageChange();
  const detail = usePageDetail("section", ["topic"]);
  return {
    section,
    topic,
    show(next, about) {
      if (next === "hockey" || next === "services")
        detail.open(next, { topic: about });
      else change({ section: next === "map" ? undefined : next, topic: about });
    },
    close: detail.close,
  };
}
