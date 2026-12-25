import { useQuery } from "@tanstack/react-query";
import { appHref, embedded, profileQuery } from "./client";
import type { Search } from "./router";
import { HOME_ME, playerPaths } from "./routes";
import { scopedSearch } from "./workspace";

/** The member's own profile: its page in Stride when they hold the app, else the one in Home. */
export const ownProfilePath = (player: boolean | undefined) =>
  player ? playerPaths.me : HOME_ME;

/** Installed Stride opens its own host's personal links itself. Only Stride, and Discord's window
 * where no app claims a link, keep theirs; anywhere else it is the page in Home. */
const staysInStride = (pathname: string) =>
  embedded || pathname.startsWith(playerPaths.home);

/** A link to one's own page: `stays` in Stride and in Discord's window. */
export const personalLink = <T>(guild: string, pathname: string, stays: T) =>
  staysInStride(pathname)
    ? stays
    : {
        to: HOME_ME,
        search: (now: Search) => scopedSearch(now, guild, { side: undefined }),
      };

/** `personalLink` for a plain anchor, from a page that is not Stride's. */
export const personalHref = (guild: string, stays: string) =>
  appHref(embedded ? stays : `${HOME_ME}?${new URLSearchParams({ guild })}`);

/** The account beside Home, from a page of another app. */
export const homeAccountHref = (guild: string) =>
  appHref(
    `/apps?${new URLSearchParams({ from: "app", guild, side: "account" })}`,
  );

/** A door to My profile. */
export const ownProfileDoor = (
  player: boolean | undefined,
  guild: string,
  search: Search,
  pathname: string,
) =>
  personalLink(guild, pathname, {
    to: ownProfilePath(player),
    search: { ...search, side: undefined },
  });

/** `ownProfilePath` for the server in view, read from the profile already loaded; never fetches. */
export function useOwnProfilePath(guild: string) {
  const own = useQuery({ ...profileQuery(guild), enabled: false });
  return ownProfilePath(own.data?.player);
}
