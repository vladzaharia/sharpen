import { queryOptions, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { SetupView } from "../../../../src/core/onboarding";
import type { LeagueSourceView } from "../../../../src/team/league/source-view";
import { get, serversQuery, workspaceKey } from "../../../client";
import { useWorkspace } from "../../../workspace";

/** The league each team follows. The key and shape are those of the settings page, which changes it. */
export const leagueQuery = (guild: string) =>
  queryOptions({
    queryKey: [...workspaceKey(guild), "team-league-source"],
    queryFn: ({ signal }) =>
      get<LeagueSourceView & { csrf: string }>("/api/team/league-source", {
        guild,
        signal,
      }),
  });

/** The equipment source being chosen on this page and whether it differs from the stored one. */
export function usePool(equipment: SetupView["equipment"], editable: boolean) {
  const { guild } = useWorkspace();
  const servers = useQuery(serversQuery());
  const [chosen, setChosen] = useState<string>();
  const shown = !!equipment && !equipment.exclusive;
  const members = equipment?.members ?? [];
  const sources = (servers.data?.servers ?? []).filter(
    (server) => server.id !== guild && server.administrator === true,
  );
  const source = sources.find((server) => members.includes(server.id));
  const current = source?.id ?? (members.length > 1 ? "" : "own");
  const value =
    chosen &&
    (chosen === "own" || sources.some((server) => server.id === chosen))
      ? chosen
      : current;
  return {
    shown,
    editable,
    sources,
    value,
    choose: setChosen,
    reset: () => setChosen(undefined),
    changed: shown && editable && !!value && value !== current,
    /** Leaving shared equipment cannot be undone, so it is confirmed first. */
    leaving: value === "own" && !!equipment?.shared,
    poolId: equipment?.id,
  };
}
export type Pool = ReturnType<typeof usePool>;
