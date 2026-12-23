import { useQuery } from "@tanstack/react-query";
import { profileQuery } from "./client";
import type { Search } from "./router";
import { playerPaths } from "./routes";

/** The member's own profile: the Player app's Profile when they hold the app, else the dashboard's page. */
export const ownProfilePath = (player: boolean | undefined) =>
  player ? playerPaths.profile : ("/profile" as const);

/** A door to My profile: beside Stride's Next when they hold the app, else the dashboard's page. */
export const ownProfileDoor = (player: boolean | undefined, search: Search) =>
  player
    ? { to: playerPaths.home, search: { ...search, side: "profile" } }
    : { to: "/profile" as const, search };

/** `ownProfilePath` for the server in view, read from the profile already loaded; never fetches. */
export function useOwnProfilePath(guild: string) {
  const own = useQuery({ ...profileQuery(guild), enabled: false });
  return ownProfilePath(own.data?.player);
}
