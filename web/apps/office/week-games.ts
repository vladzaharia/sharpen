import { queryOptions } from "@tanstack/react-query";
import type { overviewGames } from "../../../src/team/overview-games";
import { get, workspaceKey } from "../../client";

export type Week = ReturnType<typeof overviewGames>;

/** The coming games of every team, with who is in and whose post failed. */
export const weekGamesQuery = (guild: string) =>
  queryOptions({
    queryKey: [...workspaceKey(guild), "team-overview-games"],
    queryFn: ({ signal }) =>
      get<Week>("/api/team/overview-games", { guild, signal }),
  });
