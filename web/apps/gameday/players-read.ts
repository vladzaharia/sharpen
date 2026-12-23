import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { GamedayPlayers } from "../../../src/team/gameday-home";
import { get } from "../../client";
import { retryRead, todayKey } from "./data";

/** The team's players, from the same read as the page that lists them. */
export function usePlayers(guild: string, team: string, enabled = true) {
  return useQuery({
    queryKey: [...todayKey(guild), "players", team],
    queryFn: ({ signal }) =>
      get<GamedayPlayers>("/api/gameday/players", {
        guild,
        values: { team },
        signal,
      }),
    enabled,
    retry: retryRead,
  });
}

/** The number each player wears. */
export function useNumbers(guild: string, team: string) {
  const { data } = usePlayers(guild, team);
  return useMemo(
    () =>
      new Map(
        data?.groups.flatMap(({ players }) =>
          players.map(({ personId, number }) => [personId, number] as const),
        ),
      ),
    [data],
  );
}
