import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef } from "react";
import {
  SUB_ASK_FAILED,
  SUB_LIST_FAILED,
  subChange,
  subsNotSaved,
} from "../../../src/copy";
import { ApiError, get, post } from "../../client";
import { toast } from "../../ui";
import { useOfflineQueue } from "../queue";
import type { Op } from "../queue-store";
import { useHome } from "./data";
import { loadToday, todayKey } from "./game-actions";
import { useOnline } from "./gameday";
import { classifyGameday, sendFresh } from "./ops";
import {
  applied,
  isListPayload,
  type ListedSub,
  type ListPayload,
  type ListView,
  type Mate,
  rebase,
} from "./sub-list";

export type { ListedSub, Mate };
export type Candidate = {
  personId: string;
  source: "waitlist" | "team" | "server";
  position: string | null;
  clash: boolean;
  off: boolean;
  name: string;
};
export type AskState = "asked" | "yes" | "no" | "no-reply";
export type AskedPerson = Mate & { state: AskState; at: number | null };
export type AskLine = {
  askId: string;
  kind: "skater" | "goalie";
  position: string | null;
  asked: number;
  of: number;
  current: { personId: string; until: number; name: string } | null;
  state: "asking" | "filled" | "stopped" | "ended";
  askedPeople: AskedPerson[];
  upPersonId: string | null;
  skipped: Mate[];
  next: Mate[];
  acceptedBy: { personId: string; name: string; numeral: string } | null;
};
export type SubsRead = ListView & {
  addable: Mate[];
  candidates: { skater: Candidate[]; goalie: Candidate[] };
  asks: AskLine[];
  timeZone: string;
  csrf: string;
  viewer?: { personId: string | null };
};

export type SubPayload =
  | ListPayload
  | {
      action: "ask-start";
      game: string;
      kind: "skater" | "goalie";
      position?: string;
      mode: "all" | "order";
      personIds: string[];
    }
  | { action: "ask-stop"; askId: string };

type Answer = {
  current?: unknown;
  conflict?: { current: ListView };
};

const subsRoot = (guild: string, team: string) => [
  ...todayKey(guild),
  "subs",
  team,
];
export const subsKey = (guild: string, team: string, game: string | null) => [
  ...subsRoot(guild, team),
  game ?? "",
];

/** The team's sub list and who may be added; with a game, also who could be asked and the asks. Refreshed while open. */
export function useSubsRead(guild: string, team: string, game: string | null) {
  const online = useOnline();
  return useQuery({
    queryKey: subsKey(guild, team, game),
    queryFn: ({ signal }) =>
      get<SubsRead>("/api/gameday/bench/subs", {
        guild,
        values: { team, game },
        signal,
      }),
    refetchOnMount: "always",
    refetchInterval: online ? 10_000 : false,
    retry: (count, error) => !(error instanceof ApiError) && count < 1,
  });
}

const words = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

const failed = (payload: object, error: unknown) =>
  toast(
    words(error, isListPayload(payload) ? SUB_LIST_FAILED : SUB_ASK_FAILED),
    "error",
  );

/**
 * Sub changes go through the offline queue: each is stored, shown as pending, and sent in order.
 * A list change carries the version it expects, and the one behind it takes the version the server
 * answered with. A stale one comes back as the latest list, which replaces what is shown; the
 * changes still waiting are set against it, and any that cannot apply are named in one line.
 * A refusal is toasted with the server's words and the read is fetched again.
 */
export function useSubQueue(
  guild: string,
  team: string,
  csrf: string,
  person: string | null,
) {
  const client = useQueryClient();
  const token = useRef(csrf);
  token.current = csrf;
  const refresh = useCallback(
    () => void client.invalidateQueries({ queryKey: subsRoot(guild, team) }),
    [client, guild, team],
  );
  const send = useCallback(
    (payload: object, opId: string, signal: AbortSignal) =>
      sendFresh(
        () =>
          post<Answer>(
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
  const waiting = useRef<Op[]>([]);
  const queued = useRef<{
    remove: (ids: string[]) => Promise<unknown>;
    update: (op: Op) => Promise<unknown>;
  }>(null);
  const state = useOfflineQueue<Answer>(
    "gameday-subs",
    `${guild}:${person ?? ""}`,
    send,
    {
      classify: classifyGameday,
      onResult: async (op, result) => {
        const view = result.conflict?.current ?? (result.current as ListView);
        const known = client.getQueriesData<SubsRead>({
          queryKey: subsRoot(guild, team),
        })[0]?.[1];
        const hasList = view && Array.isArray(view.list);
        if (hasList)
          client.setQueriesData<SubsRead>(
            { queryKey: subsRoot(guild, team) },
            (read) =>
              read && { ...read, list: view.list, version: view.version },
          );
        const at = waiting.current.findIndex((entry) => entry.opId === op.opId);
        const behind = waiting.current
          .slice(at + 1)
          .filter((entry) => isListPayload(entry.payload));
        const next = behind[0];
        if (!result.conflict) {
          // The next change takes the version the server answered with, not a count.
          if (hasList && next)
            await queued.current?.update({
              ...next,
              payload: { ...next.payload, expectedVersion: view.version },
            });
          return refresh();
        }
        const current = result.conflict.current;
        const addable = known?.addable ?? [];
        const plan = rebase(
          current,
          addable,
          behind.map((entry) => ({
            opId: entry.opId,
            payload: entry.payload as ListPayload,
          })),
        );
        // A change whose effect the list already has was saved; a replay after a lost answer is one.
        const own = isListPayload(op.payload) ? op.payload : null;
        const lost = [
          ...(own && !applied(current.list, own) ? [own] : []),
          ...plan.lost.map((entry) => entry.payload),
        ];
        const nameOf = (personId: string) =>
          [...current.list, ...addable, ...(known?.list ?? [])].find(
            (who) => who.personId === personId,
          )?.name ?? "someone";
        for (const entry of plan.keep) {
          const stored = behind.find((item) => item.opId === entry.opId);
          if (stored)
            await queued.current?.update({ ...stored, payload: entry.payload });
        }
        const gone = [...plan.settled, ...plan.lost.map((entry) => entry.opId)];
        if (gone.length) await queued.current?.remove(gone);
        if (lost.length)
          toast(
            subsNotSaved(
              lost.map((change) =>
                subChange(change.action, nameOf(change.personId)),
              ),
            ),
            "neutral",
          );
        refresh();
      },
      onDrop: (op, error) => {
        failed(op.payload, error);
        refresh();
      },
      onHold: (op, error) => failed(op.payload, error),
    },
    Boolean(csrf),
  );
  waiting.current = state.ops;
  queued.current = state.queue;
  /** Sends one change; true once it is stored or answered, false when it was refused. */
  const run = useCallback(
    async (payload: SubPayload) => {
      try {
        await state.queue.send({ ...payload, team });
        return true;
      } catch (error) {
        failed(payload, error);
        refresh();
        return false;
      }
    },
    [state.queue, refresh, team],
  );
  return { ...state, run, refresh };
}

/** The game the team's ask screens work from when none is named: today's, else the next, else one called off or played. */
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
