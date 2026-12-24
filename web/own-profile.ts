import { useQuery } from "@tanstack/react-query";
import { homeSide } from "./apps/home/sides";
import { appHref, embedded, profileQuery } from "./client";
import type { Search } from "./router";
import { playerPaths } from "./routes";

/** The member's own profile: the Player app's Profile when they hold the app, else the dashboard's page. */
export const ownProfilePath = (player: boolean | undefined) =>
  player ? playerPaths.profile : ("/profile" as const);

/** Installed Stride opens its own host's personal links itself. Only Stride, and Discord's window
 * where no app claims a link, keep theirs; anywhere else it is the profile beside Home. */
const staysInStride = (pathname: string) =>
  embedded || pathname.startsWith(playerPaths.home);

/** A link to one's own page: `stays` in Stride and in Discord's window. */
export const personalLink = <T>(guild: string, pathname: string, stays: T) =>
  staysInStride(pathname) ? stays : homeSide("profile", guild);

/** `personalLink` for a plain anchor, from a page that is not Stride's. */
export const personalHref = (guild: string, stays: string) =>
  appHref(
    embedded
      ? stays
      : `/apps?${new URLSearchParams({ from: "app", guild, side: "profile" })}`,
  );

/** A door to My profile. Where it stays, it opens beside Stride's Next for those who hold the
 * app, else the dashboard's page. */
export const ownProfileDoor = (
  player: boolean | undefined,
  guild: string,
  search: Search,
  pathname: string,
) =>
  personalLink(
    guild,
    pathname,
    player
      ? { to: playerPaths.home, search: { ...search, side: "profile" } }
      : { to: "/profile" as const, search },
  );

/** `ownProfilePath` for the server in view, read from the profile already loaded; never fetches. */
export function useOwnProfilePath(guild: string) {
  const own = useQuery({ ...profileQuery(guild), enabled: false });
  return ownProfilePath(own.data?.player);
}
