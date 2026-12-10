import { useQuery } from "@tanstack/react-query";
import type { GamedayHome } from "../../../src/team/gameday-home";
import { ApiError, get } from "../../client";
import { loadToday, todayKey } from "./game-actions";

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
    retry: (count, error) => !(error instanceof ApiError) && count < 1,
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
    retry: (count, error) => !(error instanceof ApiError) && count < 1,
  });
}
