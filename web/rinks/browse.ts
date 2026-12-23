import { useRouter, useSearch } from "@tanstack/react-router";
import { useEffect } from "react";
import { playerPaths } from "../../src/core/player-paths";
import {
  gameSheet,
  type RinkGuideId,
  rinkGuideFor,
} from "../../src/core/rink-guides";
import type { Search } from "../router";
import { rallyRinks } from "../routes";
import { useSide } from "../shell/area";
import { usePageChange } from "../use-page-search";
import { scopedSearch } from "../workspace";
import { rinkSide } from "./address";
import type { GuideSection } from "./navigation";

/** Opens the guide of one rink beside the page, or the place where all of them are. Only the
 * facility, sheet and public guide choices are in the address. */
export function useRinkBrowser() {
  const side = useSide();
  const router = useRouter();
  function show(
    id?: RinkGuideId,
    sheet?: number,
    page?: GuideSection,
    topic?: string,
  ) {
    if (id) return side.open(rinkSide(id, sheet, page, topic));
    const { pathname, search } = router.state.location;
    const { guild = "" } = search as Search;
    void router.navigate({
      to: pathname.startsWith("/apps/gameday") ? rallyRinks : playerPaths.rinks,
      search: scopedSearch(search as Search, guild, { side: undefined }),
    });
  }
  return { show };
}

/** The side for the rink a game or a session names, with its sheet of ice. */
export function sideOfRink(rink?: string | null) {
  const guide = rinkGuideFor(rink);
  return guide && rink ? rinkSide(guide.id, gameSheet(guide, rink)) : undefined;
}

/** A rink without a guide is looked for by its name. */
export const findInMaps = (rink: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(rink)}`;

/** The guide was a tab of its game: `tab=rink`. The game opens with it beside, once it is read. */
export function useRinkTab(rink: string | null | undefined, tab?: string) {
  const change = usePageChange();
  const search = useSearch({ strict: false });
  const asked = search.tab === "rink" && rink !== undefined;
  useEffect(() => {
    if (!asked) return;
    const { section, topic } = search;
    const side = sideOfRink(rink);
    change(
      {
        tab,
        entry: undefined,
        section: undefined,
        topic: undefined,
        side:
          side &&
          [side, section !== "map" && section, section !== "map" && topic]
            .filter(Boolean)
            .join("/"),
      },
      true,
    );
  });
}
