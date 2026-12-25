import { useQuery } from "@tanstack/react-query";
import type { Suspensions } from "../../../src/team/discipline";
import { get, workspaceKey } from "../../client";
import type { MENU_READ } from "./use-jobs";

/** Suspensions across the teams: the page, a team's row and the menu's count read them once. */
export function useSuspensions(
  guild: string,
  enabled: boolean,
  read?: typeof MENU_READ,
) {
  return useQuery({
    queryKey: [...workspaceKey(guild), "team-suspended"],
    enabled,
    ...read,
    queryFn: ({ signal }) =>
      get<Suspensions>("/api/team/suspensions", { guild, signal }),
  });
}

/** Everyone sitting out: what the menu counts. */
export function useSuspended(...args: Parameters<typeof useSuspensions>) {
  const query = useSuspensions(...args);
  return { ...query, data: query.data?.suspended };
}
