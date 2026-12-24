import { useQuery } from "@tanstack/react-query";
import type { Sitting } from "../../../src/team/discipline";
import { get, workspaceKey } from "../../client";
import type { MENU_READ } from "./use-jobs";

/** Everyone sitting out, across the teams: the page and the menu's count read it once. */
export function useSuspended(
  guild: string,
  enabled: boolean,
  read?: typeof MENU_READ,
) {
  return useQuery({
    queryKey: [...workspaceKey(guild), "team-suspended"],
    enabled,
    ...read,
    queryFn: async ({ signal }) =>
      (
        await get<{ suspended: Sitting[] }>("/api/team/suspensions", {
          guild,
          signal,
        })
      ).suspended,
  });
}
