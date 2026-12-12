import { queryOptions, useQuery } from "@tanstack/react-query";
import type { gamedayDiscipline } from "../../../src/team/gameday-captain";
import type { GamedayHome } from "../../../src/team/gameday-home";
import { ApiError, get } from "../../client";
import { loadToday, todayKey } from "./game-actions";

export const retryRead = (count: number, error: Error) =>
  !(error instanceof ApiError) && count < 1;

export const readFailure = (error: unknown, online: boolean) =>
  online && error instanceof ApiError && error.status !== 0
    ? error
    : new Error("You are offline.");

/**
 * The one place Home and the team views read the day's games, the teams and the viewer.
 * When the read changes shape, this is the file that changes.
 */
export function useToday(guild: string, enabled = true) {
  return useQuery({
    queryKey: todayKey(guild),
    queryFn: ({ signal }) => loadToday(guild, signal),
    enabled,
    refetchOnMount: "always",
    retry: retryRead,
  });
}

export type Home = GamedayHome & { timeZone: string; csrf: string };

/** One team's Home: today's game, the upcoming ones and the games called off. Refreshed with the day's games. */
export function useHome(guild: string, team: string | undefined) {
  return useQuery({
    queryKey: [...todayKey(guild), "home", team],
    queryFn: ({ signal }) =>
      get<Home>("/api/gameday/home", {
        guild,
        values: { team: team ?? "" },
        signal,
      }),
    enabled: Boolean(team),
    refetchOnMount: "always",
    retry: retryRead,
  });
}

export type TeamDiscipline = ReturnType<typeof gamedayDiscipline> & {
  csrf: string;
  viewer?: { discordId?: string | null };
};

export function disciplineQuery(guild: string, team: string) {
  return queryOptions({
    queryKey: [...todayKey(guild), "discipline", team],
    queryFn: ({ signal }) =>
      get<TeamDiscipline>("/api/gameday/discipline", {
        guild,
        values: { team },
        signal,
      }),
    retry: retryRead,
  });
}
