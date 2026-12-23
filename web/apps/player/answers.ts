import { useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useMemo, useRef } from "react";
import { ApiError, post } from "../../client";
import { toast } from "../../ui";
import { useOfflineQueue } from "../queue";
import { defaultClassify, type Outcome } from "../queue-controller";
import type { Op } from "../queue-store";
import type {
  ActionName,
  Actions,
  AnswerStatus,
  PlayerGameRow,
  PlayerHome,
} from "./api";

/** What a person says about a game waits for a signal. Everything else in Stride needs one. */
const WAITING = [
  "answer",
  "still-in",
  "running-late",
  "on-time",
  "note",
] as const satisfies ActionName[];
export type WaitingAction = (typeof WAITING)[number];
export const waits = (action: ActionName): action is WaitingAction =>
  (WAITING as readonly ActionName[]).includes(action);

type Said = {
  [Name in WaitingAction]: { action: Name } & Actions[Name]["body"];
}[WaitingAction];
const said = (op: Op) => op.payload as Said;

/** What stands after a change that has not been sent. */
export function withWaiting(row: PlayerGameRow, ops: readonly Op[]) {
  const mine = ops.map(said).filter(({ gameId }) => gameId === row.id);
  if (!mine.length) return { row, pending: false };
  let next: NonNullable<PlayerGameRow["mine"]> = row.mine ?? {
    status: "in",
    late: false,
    runningLate: null,
    leavesEarly: false,
    note: "",
    away: false,
    version: 0,
  };
  let { reconfirm } = row;
  for (const change of mine) {
    if (change.action === "answer") {
      next = { ...next, status: change.status };
      reconfirm = false;
    } else if (change.action === "still-in") reconfirm = false;
    else if (change.action === "note") next = { ...next, note: change.note };
    else if (change.action === "running-late")
      next = {
        ...next,
        late: true,
        runningLate: { at: 0, minutes: change.minutes ?? null },
      };
    else next = { ...next, late: false, runningLate: null };
  }
  return { row: { ...row, mine: next, reconfirm }, pending: true };
}

/** Home with what the person has said since. Next and the bar both count from it. */
export function withSaid<Home extends Pick<PlayerHome, "hero" | "stream">>(
  data: Home,
  ops: readonly Op[],
): Home {
  if (!ops.length) return data;
  const said = (row: PlayerGameRow) => withWaiting(row, ops).row;
  return {
    ...data,
    hero: data.hero && { ...data.hero, game: said(data.hero.game) },
    stream: data.stream.map((item) => {
      if (!("game" in item)) return item;
      const game = said(item.game);
      // Once it is answered it asks for nothing, though the answer still waits.
      return game.mine && !game.reconfirm
        ? {
            kind: "game" as const,
            actBy: null,
            startsAt: game.startsAt,
            game,
          }
        : { ...item, game };
    }),
  };
}

/** A second change of a game follows the first one, whose version nobody knows yet. The time the
 * person saw still goes along, so a moved game refuses both. */
export function followed(change: Said, ops: readonly Op[]): Said {
  if (!ops.some((op) => said(op).gameId === change.gameId)) return change;
  const { expectedVersion: _, ...rest } = change;
  return rest as Said;
}

/** Signed out or not allowed right now: it stays. Anything else the server refuses never passes. */
export function classify(error: unknown): Outcome {
  const status = error instanceof ApiError ? error.status : undefined;
  return status === 401 || status === 403 ? "hold" : defaultClassify(error);
}

export function useAnswers(
  guild: string,
  viewer: string | undefined,
  csrf: string | undefined,
) {
  const client = useQueryClient();
  const remove = useRef<(ops: string[]) => void>(undefined);
  const { queue, ops } = useOfflineQueue<unknown>(
    "player",
    `${guild}:${viewer ?? ""}:answers`,
    (payload, requestId, signal) =>
      post(
        "/api/player/action",
        guild,
        csrf ?? "",
        { ...payload, requestId },
        signal,
      ),
    {
      classify,
      onResult(_op, _answer, awaited) {
        // The screen that waits for the answer reads again itself.
        if (!awaited)
          void client.invalidateQueries({
            predicate: ({ queryKey }) => queryKey.includes("player"),
          });
      },
      onDrop(op, error) {
        const { gameId } = said(op);
        remove.current?.(
          latest.current
            .filter((o) => o !== op && said(o).gameId === gameId)
            .map(({ opId }) => opId),
        );
        toast((error as Error).message, "error", `answer-${gameId}`);
        void client.invalidateQueries({
          predicate: ({ queryKey }) => queryKey.includes("player"),
        });
      },
    },
    !!viewer && !!csrf,
  );
  const latest = useRef(ops);
  latest.current = ops;
  remove.current = (gone) => void queue.remove(gone);
  return useMemo(
    () => ({
      ops,
      /** Undefined while it waits. Throws what the server refuses at once. */
      send: (change: Said) => queue.send(followed(change, queue.ops())),
    }),
    [ops, queue],
  );
}
export type Answers = ReturnType<typeof useAnswers>;

const NONE: Answers = {
  ops: [],
  send: () => Promise.reject(new Error("Couldn’t save that.")),
};
export const AnswersContext = createContext<Answers>(NONE);

/** The game with what the person has said since, and whether that still waits. */
export function useWaiting(row: PlayerGameRow) {
  const { ops } = useContext(AnswersContext);
  return useMemo(() => withWaiting(row, ops), [row, ops]);
}

export const ANSWER_WAITS: Record<WaitingAction, string> = {
  answer: "Answer will send",
  "still-in": "Answer will send",
  "running-late": "Change will send",
  "on-time": "Change will send",
  note: "Note will send",
};
export type { AnswerStatus };
