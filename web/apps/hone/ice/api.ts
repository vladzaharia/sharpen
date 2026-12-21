import {
  mutationOptions,
  type QueryClient,
  queryOptions,
} from "@tanstack/react-query";
import type {
  IceAction,
  IceCatalog,
  IcePreview,
} from "../../../../src/team/coaching/ice-api";
import { get, post } from "../../../client";
import { honeQuery } from "../data";
import { active, catalog, verifyPreview } from "./model";

export type Scope = { guild: string; team: string; staff: boolean };

function address({ staff }: Scope) {
  return staff ? "/api/gameday/hone/ice" : "/api/player/hone/ice";
}

export function iceQuery(scope: Scope, busy: boolean) {
  const { guild, team, staff } = scope;
  return queryOptions({
    queryKey: [...honeQuery(guild, team, staff).queryKey, "ice"],
    queryFn: async ({ signal }) => {
      const value = await get<IceCatalog>(address(scope), {
        guild,
        values: { team },
        signal,
      });
      return catalog(value, team);
    },
    enabled: !!guild && !!team,
    staleTime: 0,
    gcTime: 0,
    retry: false as const,
    refetchOnMount: "always",
    refetchOnWindowFocus: !busy,
    refetchOnReconnect: !busy,
    refetchInterval: ({ state }) =>
      !busy && !state.error && state.data?.events.some(active) ? 8000 : false,
  });
}

function currentHub(client: QueryClient, { guild, team, staff }: Scope) {
  const state = client.getQueryState(honeQuery(guild, team, staff).queryKey);
  const data = state?.data;
  if (
    state?.status === "success" &&
    data?.hone &&
    data.plus &&
    data.guildId === guild &&
    data.team === team
  )
    return data;
}

export function listed(
  client: QueryClient,
  scope: Scope,
  id: string,
  session: string,
) {
  return currentHub(client, scope)?.replays?.some(
    (game) => game.id === id && (!game.sessionId || game.sessionId === session),
  );
}

export function iceAction(scope: Scope) {
  const { guild, team } = scope;
  return mutationOptions({
    retry: false,
    gcTime: 0,
    // Never defer a confirmation until a later visit or reconnect.
    networkMode: "always",
    mutationFn: async (action: IceAction, { client }) => {
      const hub = currentHub(client, scope);
      if (!hub?.csrf) throw new Error("Open ice is unavailable.");
      const send = <T>() =>
        post<T>(address(scope), guild, hub.csrf, { team, ...action });
      if (action.action === "preview") {
        return {
          preview: verifyPreview(
            team,
            action,
            await send<IcePreview>(),
            scope.staff,
          ),
        };
      }
      return { saved: catalog(await send<IceCatalog>(), team) };
    },
  });
}
