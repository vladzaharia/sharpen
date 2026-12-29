import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import {
  askedToo,
  SUB_ASK_FAILED,
  SUB_LIST_FAILED,
  subChange,
  subNotTold,
  subReplyStood,
  subsNotSaved,
} from "../../../src/copy";
import type { GamedayHome } from "../../../src/team/gameday-home";
import { get } from "../../client";
import { LIVE_POLL_MS } from "../../poll";
import { clockForRead } from "../../session-clock";
import { toastHeld } from "../../sign-in-again";
import { toast } from "../../ui";
import { useOfflineQueue } from "../queue";
import { loadOps, type Op } from "../queue-store";
import { retryRead, useHome } from "./data";
import { todayKey } from "./game-actions";
import { useOnline } from "./gameday";
import { classifyGameday } from "./ops";
import type { QueueSession } from "./queues";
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
  out?: true;
  name: string;
  availableUntil?: number;
  alsoAt?: string[];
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
  now: number;
  /** How many are expected to come, for a Captain where it differs from the In count. */
  will?: number | null;
  game?: { startsAt: number; scheduled: boolean } | null;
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
      availableOnly?: true;
      /** A second goalie beside the one already asked. */
      too?: true;
    }
  | { action: "ask-stop"; askId: string }
  /** What the sub said outside the app. */
  | {
      action: "ask-reply";
      askId: string;
      personId: string;
      reply: "accept" | "decline";
    };

/** How the server says the sub stands after an answer. */
type ReplyStands = "subbing" | "taken" | "passed" | "closed";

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
export function useSubsRead(
  guild: string,
  team: string,
  game: string | null,
  enabled = true,
) {
  const online = useOnline();
  return useQuery({
    queryKey: subsKey(guild, team, game),
    enabled,
    queryFn: (query) =>
      get<SubsRead>("/api/gameday/bench/subs", {
        guild,
        values: { team, game },
        signal: query.signal,
      }).then(clockForRead(query)),
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: online ? LIVE_POLL_MS : false,
    retry: retryRead,
  });
}

const origin = (op: Op) => (op.payload as { team: string }).team;

const words = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

const reason = (payload: object, error: unknown) =>
  words(error, isListPayload(payload) ? SUB_LIST_FAILED : SUB_ASK_FAILED);

const failed = (payload: object, error: unknown) =>
  toast(reason(payload, error), "error");

/**
 * Sub changes go through the offline queue: each is stored, shown as pending, and sent in order.
 * A list change carries the version it expects, and the one behind it takes the version the server
 * answered with. A stale one comes back as the latest list, which replaces what is shown; the
 * changes still waiting are set against it, and any that cannot apply are named in one line.
 * A refusal is toasted with the server's words and the read is fetched again.
 */
export function useSubQueue(session: QueueSession) {
  const { guild, team, viewer } = session;
  const client = useQueryClient();
  const refreshTeam = useCallback(
    (id: string) => client.invalidateQueries({ queryKey: subsRoot(guild, id) }),
    [client, guild],
  );
  const refresh = useCallback(() => refreshTeam(team), [team, refreshTeam]);
  const state = useOfflineQueue<Answer>(
    "gameday-subs",
    `${guild}:discord:${viewer?.discordId}`,
    (payload, requestId, signal) =>
      session.post<Answer>(
        "/api/gameday/bench/subs",
        { ...payload, requestId },
        signal,
      ),
    {
      classify: classifyGameday,
      // Changes stored under the person's id join the queue named by their sign-in.
      beforeReplay: async (store) => {
        if (viewer?.personId)
          await store.move(
            `sharpen-queue:gameday-subs:${guild}:${viewer.personId}`,
            `sharpen-queue:gameday-subs:${guild}:discord:${viewer.discordId}`,
          );
      },
      onResult: async (op, result) => {
        const owner = origin(op);
        const { told, acceptedBy, reply, askedPeople } = (result.current ??
          {}) as Partial<AskLine & { told: boolean; reply: ReplyStands }>;
        const said = op.payload as SubPayload;
        if (said.action === "ask-start" && said.too && !result.conflict) {
          const added = askedPeople?.find(
            (one) => one.personId === said.personIds[0],
          );
          if (added) toast(askedToo(added.name.split(" ")[0]!), "success");
        }
        // An earlier answer stands: the press changed nothing.
        if (
          said.action === "ask-reply" &&
          reply &&
          reply !== (said.reply === "accept" ? "subbing" : "passed")
        )
          toast(
            subReplyStood(
              reply,
              askedPeople?.find((one) => one.personId === said.personId)
                ?.name ?? "They",
            ),
            "neutral",
          );
        if (told === false && acceptedBy)
          toast(subNotTold(acceptedBy.name), "neutral");
        const view = result.conflict?.current ?? (result.current as ListView);
        const known = client.getQueriesData<SubsRead>({
          queryKey: subsRoot(guild, owner),
        })[0]?.[1];
        const hasList = view && Array.isArray(view.list);
        if (hasList)
          client.setQueriesData<SubsRead>(
            { queryKey: subsRoot(guild, owner) },
            (read) =>
              read && { ...read, list: view.list, version: view.version },
          );
        // The controller has already re-read storage under the sender lock. A React render
        // may still be behind, particularly on reload or after switching teams.
        const waiting = state.queue.ops();
        const at = waiting.findIndex((entry) => entry.opId === op.opId);
        const behind =
          at < 0
            ? []
            : waiting
                .slice(at + 1)
                .filter(
                  (entry) =>
                    origin(entry) === owner && isListPayload(entry.payload),
                );
        const next = behind[0];
        if (!result.conflict) {
          // The next change takes the version the server answered with, not a count.
          if (hasList && next)
            await state.queue.update({
              ...next,
              payload: { ...next.payload, expectedVersion: view.version },
            });
          // An answered person takes no second press before the read says so.
          if (said.action === "ask-reply") await refreshTeam(owner);
          else void refreshTeam(owner);
          return;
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
            await state.queue.update({ ...stored, payload: entry.payload });
        }
        const gone = [...plan.settled, ...plan.lost.map((entry) => entry.opId)];
        if (gone.length) await state.queue.remove(gone);
        if (lost.length && owner !== team) toast(SUB_LIST_FAILED, "error");
        else if (lost.length)
          toast(
            subsNotSaved(
              lost.map((change) =>
                subChange(change.action, nameOf(change.personId)),
              ),
            ),
            "neutral",
          );
        refreshTeam(owner);
      },
      onDrop: (op, error) => {
        failed(op.payload, error);
        refreshTeam(origin(op));
      },
      onHold: (op, error) => toastHeld(error, reason(op.payload, error)),
    },
    session.ready,
  );
  // Early installs used an empty suffix for managers without a person. No actor
  // is stored on those records, so they can never safely inherit a later session.
  const legacy = useQuery({
    queryKey: ["gameday-unattributed-subs", guild],
    queryFn: async () =>
      (await loadOps(state.store, `sharpen-queue:gameday-subs:${guild}:`)).ops
        .length > 0,
    enabled: session.ready,
    networkMode: "always",
  });
  const ops = useMemo(
    () => state.ops.filter((op) => origin(op) === team),
    [state.ops, team],
  );
  /**
   * Sends one change; true once it is stored or answered, false when it was refused.
   * `saved` is called only when the server answered that this change was made.
   */
  const run = useCallback(
    async (payload: SubPayload, saved?: () => void) => {
      try {
        const answer = await state.queue.send({ ...payload, team });
        if (answer && !answer.conflict) saved?.();
        return true;
      } catch (error) {
        failed(payload, error);
        refresh();
        return false;
      }
    },
    [state.queue, refresh, team],
  );
  return {
    ...state,
    ops,
    run,
    refresh,
    legacy: legacy.data,
    sending: ops.some((op) => op.opId === state.sending) ? state.sending : null,
    held: ops.some((op) => op.opId === state.held) ? state.held : null,
  };
}

/** The game the team's ask screens work from when none is named: today's, else the next, else one called off or played. */
/** The game the sub list is read for: the one that comes next, else the last. */
export const subGame = (home: GamedayHome) =>
  home.today ?? home.upcoming[0] ?? home.calledOff[0] ?? home.played[0] ?? null;

export function useSubGame(guild: string, team: string) {
  const home = useHome(guild, team, false, true);
  const data = home.data;
  const found = data ? subGame(data) : undefined;
  return {
    home,
    game: found ? { id: found.id, startsAt: found.startsAt } : found,
  };
}
