import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { matchupName } from "../../../src/copy";
import { ApiError, post } from "../../client";
import { saidIn } from "../../themes/wear";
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
  TeamEvent,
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
/** `about` names the game in a refusal, also after a reload. It is not sent. */
const said = (op: Op) => op.payload as Said & { about?: string };
const names = new Map<string, string>();

/** What stands after a change that has not been sent. */
export function withWaiting(row: PlayerGameRow, ops: readonly Op[]) {
  const mine = ops.map(said).filter(({ gameId }) => gameId === row.id);
  if (!mine.length) return { row, pending: false, answering: false };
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
  // Being late or a note leaves the answer itself saved.
  const answering = mine.some(
    ({ action }) => action === "answer" || action === "still-in",
  );
  return { row: { ...row, mine: next, reconfirm }, pending: true, answering };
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

const WHAT: Record<WaitingAction, string> = {
  answer: "answer",
  "still-in": "answer",
  "running-late": "change",
  "on-time": "change",
  note: "note",
};

/** What goes with a refused change: the rest of that game's, but an answer is sent for itself. */
export function refused(op: Op, waiting: readonly Op[], reason: string) {
  const { gameId, about = "a game" } = said(op);
  const gone = waiting.filter((other) => {
    const { action, gameId: game } = said(other);
    return (
      other.opId !== op.opId && game === gameId && WHAT[action] !== "answer"
    );
  });
  const what = [
    ...new Set([op, ...gone].map((one) => WHAT[said(one).action])),
  ].join(" and ");
  return {
    gone: gone.map(({ opId }) => opId),
    words: `Your ${what} for ${about} ${what.includes(" and ") ? "were" : "was"} not saved. ${reason}`,
  };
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
  const [stopped, setStopped] = useState<Error>();
  const { queue, ops } = useOfflineQueue<unknown>(
    "player",
    `${guild}:${viewer ?? ""}:answers`,
    (payload, requestId, signal) => {
      const { about: _, ...body } = payload as Said & { about?: string };
      return post(
        "/api/player/action",
        guild,
        csrf ?? "",
        { ...body, requestId },
        signal,
      );
    },
    {
      classify,
      onHold(_op, error) {
        setStopped(error as Error);
      },
      onResult(_op, result, awaited) {
        setStopped(undefined);
        // A second answer waits behind the first: its "In" lands here.
        const said = (result as Partial<Actions["answer"]["result"]> | null)
          ?.answer;
        if (!awaited && said?.status === "in" && !said.waitlisted) saidIn();
        // The screen that waits for the answer reads again itself.
        if (!awaited)
          void client.invalidateQueries({
            predicate: ({ queryKey }) => queryKey.includes("player"),
          });
      },
      onDrop(op, error) {
        setStopped(undefined);
        const { gone, words } = refused(
          op,
          latest.current,
          (error as Error).message,
        );
        remove.current?.(gone);
        toast(words, "error", `answer-${op.opId}`);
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
  const resend = useCallback(() => {
    setStopped(undefined);
    void queue.replay();
  }, [queue]);
  return useMemo(
    () => ({
      ops,
      held: stopped && ops.length ? { error: stopped, resend } : undefined,
      /** Undefined while it waits. Throws what the server refuses at once. */
      send: (change: Said) =>
        queue.send({
          ...followed(change, queue.ops()),
          about: names.get(change.gameId),
        }),
    }),
    [ops, queue, stopped, resend],
  );
}
export type Answers = ReturnType<typeof useAnswers>;

const NONE: Answers = {
  ops: [],
  held: undefined,
  send: () => Promise.reject(new Error("Couldn’t save that.")),
};
export const AnswersContext = createContext<Answers>(NONE);

/** The game with what the person has said since, and whether that still waits. */
export function useWaiting(row: PlayerGameRow) {
  const { ops } = useContext(AnswersContext);
  names.set(row.id, matchupName(row.teamName, row));
  return useMemo(() => withWaiting(row, ops), [row, ops]);
}

export const ANSWER_WAITS: Record<WaitingAction, string> = {
  answer: "Answer will send",
  "still-in": "Answer will send",
  "running-late": "Change will send",
  "on-time": "Change will send",
  note: "Note will send",
};
/** A saved event answer stands until a read is as new: an older one that lands late draws nothing
 * over it. A cancelled event is what the read says. */
export function eventShown(
  event: TeamEvent,
  latest?: Actions["event-answer"]["result"],
) {
  const ahead =
    !event.cancelled &&
    latest?.answer.eventId === event.id &&
    latest.answer.version > (event.myAnswerVersion ?? -1)
      ? latest
      : undefined;
  return {
    value: ahead?.answer.status ?? event.myAnswer,
    counts: ahead?.counts ?? event.counts,
    version: ahead?.answer.version ?? event.myAnswerVersion,
  };
}

export type { AnswerStatus };
