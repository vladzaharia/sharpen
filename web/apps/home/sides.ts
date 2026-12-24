import { embedded, framed } from "../../client";
import type { Search } from "../../router";
import { type Sides, sidePart } from "../../shell/area";
import { scopedSearch } from "../../workspace";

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

export const homeSides: Sides = own;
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
