import { ApiError, get, workspaceKey } from "../../client";
import type { PlayersView } from "./players-list";

export const playersQuery = (guild: string, team: string, status: string) => ({
  queryKey: [...workspaceKey(guild), "team-players", team, status],
  queryFn: async ({ signal }: { signal: AbortSignal }) => {
    const data = await get<PlayersView>("/api/team/players", {
      guild,
      signal,
      values: { team, status },
    });
    if (data.guildId !== guild || !data.manager)
      throw new ApiError("Players unavailable.", 403);
    return data;
  },
  retry: (count: number, error: Error) =>
    !(error instanceof ApiError && error.status < 500) && count < 2,
});
