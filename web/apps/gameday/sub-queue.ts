import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef } from "react";
import { SUB_ASK_FAILED, SUB_LIST_FAILED } from "../../../src/copy";
import { ApiError, get, post } from "../../client";
import { toast } from "../../ui";
import { useOfflineQueue } from "../queue";
import { useHome } from "./data";
import { loadToday, todayKey } from "./game-actions";
import { useOnline } from "./gameday";
import { classifyGameday, sendFresh } from "./ops";

export type SubPerson = {
  personId: string;
  position: string;
  place: number;
  name: string;
};
export type Candidate = {
  personId: string;
  source: "waitlist" | "team" | "server";
  position: string | null;
  clash: boolean;
  off: boolean;
  name: string;
};
export type AskLine = {
  askId: string;
  kind: "skater" | "goalie";
  position: string | null;
  asked: number;
  of: number;
  current: { personId: string; until: number; name: string } | null;
  state: "asking" | "filled" | "stopped" | "ended";
};
export type SubsRead = {
  list: SubPerson[];
  candidates: { skater: Candidate[]; goalie: Candidate[] };
  asks: AskLine[];
  timeZone: string;
  csrf: string;
  viewer?: { personId: string | null };
};

export type SubPayload =
  | { action: "sub-list-save"; list: { personId: string; position: string }[] }
  | {
      action: "ask-start";
      game: string;
      kind: "skater" | "goalie";
      position?: string;
      mode: "all" | "order";
      personIds: string[];
    }
  | { action: "ask-stop"; askId: string };

export const subsKey = (guild: string, team: string, game: string) => [
  ...todayKey(guild),
  "subs",
  team,
  game,
];

/** The team's sub list, who could be asked, and the asks of one game; refreshed while open so an answer shows as it comes. */
export function useSubsRead(guild: string, team: string, game: string | null) {
  const online = useOnline();
  return useQuery({
    queryKey: subsKey(guild, team, game ?? ""),
    queryFn: ({ signal }) =>
      get<SubsRead>("/api/gameday/bench/subs", {
        guild,
        values: { team, game: game ?? "" },
        signal,
      }),
    enabled: Boolean(game),
    refetchOnMount: "always",
    refetchInterval: online ? 10_000 : false,
    retry: (count, error) => !(error instanceof ApiError) && count < 1,
  });
}

const words = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

const failed = (payload: object, error: unknown) =>
  toast(
    words(
      error,
      (payload as { action?: string }).action === "sub-list-save"
        ? SUB_LIST_FAILED
        : SUB_ASK_FAILED,
    ),
    "error",
  );

/**
 * Sub changes go through the offline queue: each is stored, shown as pending, and sent in order.
 * A refusal is toasted with the server's words and the read is fetched again, so the screen shows
 * the server's state.
 */
export function useSubQueue(
  guild: string,
  team: string,
  game: string,
  csrf: string,
  person: string | null,
) {
  const client = useQueryClient();
  const token = useRef(csrf);
  token.current = csrf;
  const key = subsKey(guild, team, game);
  const refresh = useCallback(
    () => void client.invalidateQueries({ queryKey: key }),
    [client, key],
  );
  const send = useCallback(
    (payload: object, opId: string, signal: AbortSignal) =>
      sendFresh(
        () =>
          post<{ current?: unknown }>(
            "/api/gameday/bench/subs",
            guild,
            token.current,
            { ...payload, team, requestId: opId },
            signal,
          ),
        async () => {
          const fresh = await client.fetchQuery({
            queryKey: todayKey(guild),
            queryFn: ({ signal: s }) => loadToday(guild, s),
            staleTime: 0,
          });
          token.current = fresh.csrf;
        },
      ),
    [guild, team, client],
  );
  const state = useOfflineQueue<{ current?: unknown }>(
    "gameday-subs",
    `${guild}:${person ?? ""}`,
    send,
    {
      classify: classifyGameday,
      onResult: refresh,
      onDrop: (op, error) => {
        failed(op.payload, error);
        refresh();
      },
      onHold: (op, error) => failed(op.payload, error),
    },
    Boolean(csrf),
  );
  /** Sends one change; resolves once it is stored or answered, and shows a refusal. */
  const run = useCallback(
    async (payload: SubPayload) => {
      try {
        await state.queue.send({ ...payload, team });
      } catch (error) {
        failed(payload, error);
        refresh();
      }
    },
    [state.queue, refresh, team],
  );
  return { ...state, run, refresh };
}

/** The game the team's sub screens work from: today's, else the next, else one called off or played. */
export function useSubGame(guild: string, team: string) {
  const home = useHome(guild, team);
  const data = home.data;
  const found = data
    ? (data.today ??
      data.upcoming[0] ??
      data.calledOff[0] ??
      data.played[0] ??
      null)
    : undefined;
  return {
    home,
    game: found ? { id: found.id, startsAt: found.startsAt } : found,
  };
}
