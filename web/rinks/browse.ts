import { useSearch } from "@tanstack/react-router";
import type { ReactNode } from "react";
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

/** A sheet that opens a guide, which shuts it: the guide is a page, and a sheet
 * would cover it. Back brings the sheet again, so whoever mounts this holds what
 * has to be as it was. */
export function UnderRinkGuide({ children }: { children: ReactNode }) {
  const venue = useSearch({ strict: false, select: (search) => search.venue });
  return venue ? null : children;
}
