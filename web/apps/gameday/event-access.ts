import {
  type QueryClient,
  type QueryFilters,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { workspaceKey } from "../../client";
import { todayKey } from "./data";
import { privateGameUnavailable, type Viewer } from "./ops";

const eventKey = (guild: string, team: string) => [
  ...todayKey(guild),
  "events",
  team,
];
/** A link change affects both games, even if the former game is absent from the reply. */
export async function refreshEvents(
  client: QueryClient,
  guild: string,
  team: string,
) {
  await Promise.all([
    client.invalidateQueries({ queryKey: eventKey(guild, team) }),
    refreshGames(client, guild, team),
  ]);
}

function refreshGames(client: QueryClient, guild: string, team: string) {
  return Promise.all([
    client.invalidateQueries({ queryKey: [...todayKey(guild), "home", team] }),
    client.invalidateQueries(gamesOf(guild, team)),
  ]);
}

/** The team's games, and a game whose first read has not said whose it is. */
const gamesOf = (guild: string, team: string): QueryFilters => ({
  queryKey: [...workspaceKey(guild), "gameday-game"],
  predicate: ({ state }) =>
    state.data === undefined ||
    (state.data as { teamId?: string }).teamId === team,
});

// Invalidation alone joins an unfinished first read, which can predate the
// save. Such a read is dropped before the save's own answer goes in.
export async function dropReads(
  client: QueryClient,
  guild: string,
  team: string,
) {
  await Promise.all([
    client.cancelQueries({ queryKey: eventKey(guild, team) }),
    client.cancelQueries(gamesOf(guild, team)),
  ]);
}

export const viewerKey = (guild: string, team: string, viewer: Viewer) => [
  ...eventKey(guild, team),
  viewer.discordId,
  viewer.personId,
];

/** An event read or the fixture picker can be the first to see a lost
 * grant. Have the owning screens recheck before showing other private data. */
export function useEventGrant(guild: string, team: string, error: unknown) {
  const client = useQueryClient();
  const denied = privateGameUnavailable(error);
  useEffect(() => {
    if (denied) {
      void client.invalidateQueries({ queryKey: todayKey(guild), exact: true });
      void refreshGames(client, guild, team);
    }
  }, [client, denied, guild, team]);
  return !denied;
}
