import { useSearch } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import type { RinkGuideId } from "../../src/core/rink-guides";
import { usePageDetail } from "../use-page-search";
import type { GuideSection } from "./navigation";

/** A guide can sit on top of a game, a session, an unsaved search or a team
 * event. Only the facility, sheet and public guide choices travel with it. */
export function useRinkBrowser() {
  const detail = usePageDetail("venue", ["pad", "venuePage", "venueTopic"]);
  function show(
    id?: RinkGuideId,
    sheet?: number,
    page?: GuideSection,
    topic?: string,
  ) {
    detail.open(id ?? "seattle", {
      pad: sheet?.toString(),
      venuePage: page === "map" ? undefined : page,
      venueTopic: topic,
    });
  }
  return { show, close: detail.close };
}

/** Mount this with the selected event. On reload the event may arrive after
 * the guide, when opening a new sheet would put it above the guide. Keep an
 * already open sheet mounted so Back retains its controls and focus. */
export function UnderRinkGuide({ children }: { children: ReactNode }) {
  const venue = useSearch({ strict: false, select: (search) => search.venue });
  const [deferred, setDeferred] = useState(!!venue);
  if (deferred && !venue) setDeferred(false);
  return deferred ? null : children;
}
