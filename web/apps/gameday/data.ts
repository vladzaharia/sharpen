import { useQuery } from "@tanstack/react-query";
import { ApiError } from "../../client";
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
