import { createContext, useContext } from "react";
import { MY_PROFILE } from "../../../src/copy";
import { embedded, framed } from "../../client";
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

const account = () => import("./account-side");
export const preloadAccount = {
  onPointerDown: () => void account().catch(() => undefined),
  onFocus: () => void account().catch(() => undefined),
};

/** Inside Discord's window, or any frame, there is no account to open. */
const own: Sides =
  embedded || framed
    ? {}
    : {
        account: {
          title: "Account",
          paint: "steel",
          Side: sidePart(async () => (await account()).AccountSide),
        },
      };

export const homeSides: Sides = {
  profile: {
    title: MY_PROFILE,
    paint: "steel",
    Side: sidePart(async () => (await profile()).ProfileSide),
  },
  ...own,
};
/** With no server only the account is left, and another name is dropped from the address. */
export const noSides: Sides = own;

/** The address of a side of Home. `from=app` keeps the server from sending the person on to an
 * only app. */
export const homeSide = (name: string, guild: string) => ({
  to: "/apps" as const,
  search: (now: Search) =>
    scopedSearch(now, guild, { from: "app", side: name }),
  resetScroll: false,
});
