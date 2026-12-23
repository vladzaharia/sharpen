import { createContext, useContext } from "react";
import { MY_PROFILE } from "../../../src/copy";
import type { Search } from "../../router";
import { type Sides, sidePart } from "../../shell/area";
import { scopedSearch } from "../../workspace";
import type { SheetHost } from "../player/profile-sheet";

/** What Home knows of the server its sides are about. */
export const HomeSideContext = createContext<SheetHost & { guild: string }>({
  guild: "",
  title: MY_PROFILE,
  leaving: null,
  saved: () => undefined,
});
export const useHomeSide = () => useContext(HomeSideContext);

const profile = () => import("./profile-side");
/** For an entry's link: the side's code is on its way when the press lands. */
export const preloadProfile = {
  onPointerDown: () => void profile().catch(() => undefined),
  onFocus: () => void profile().catch(() => undefined),
};

export const homeSides: Sides = {
  profile: {
    title: MY_PROFILE,
    paint: "steel",
    Side: sidePart(async () => (await profile()).ProfileSide),
  },
};
/** With no server there is nothing to open, and the name is dropped from the address. */
export const noSides: Sides = {};

/** The address of a side of Home. `from=app` keeps the server from sending the person on to an
 * only app. */
export const homeSide = (name: string, guild: string) => ({
  to: "/apps" as const,
  search: (now: Search) =>
    scopedSearch(now, guild, { from: "app", side: name }),
  resetScroll: false,
});
