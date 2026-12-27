import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CHANGED_SHOWING_LATEST,
  LINEUP_METHOD_FAILED,
} from "../../../src/copy";
import type { ApiError } from "../../client";
import { clearToasts, toast } from "../../ui";
import { useOfflineQueue } from "../queue";
import { loadOps, type QueueStore } from "../queue-store";
import { type Anyway, anywayOf } from "./anyway";
import { gameKey, waitlistKey } from "./data";
import { isDiscipline, refreshDiscipline } from "./discipline-ops";
import { todayKey } from "./game-actions";
import {
  type Conflict,
  classifyGameday,
  conflictRows,
  createSettle,
  type Game,
  gamedayWiring,
  isWaitlistPayload,
  type Payload,
  savedWords,
  type WaitlistAsk,
} from "./ops";
import { useReviews } from "./queue-reviews";
import type { QueueSession } from "./queues";

export type Held = { message: string; signedOut: boolean };
const toast_error = (message: string) => toast(message, "error");
const attendanceScope = (guild: string, payload: Payload) =>
  `attendance:${guild}:${payload.gameId}:${payload.action === "attendance-mark" ? payload.personId : payload.action}`;

/** Game, waitlist and suspension operations have always shared one ordered store. */
export function useGameQueue(session: QueueSession) {
  const { guild, viewer } = session;
  const client = useQueryClient();
  const [held, setHeld] = useState<Held | null>(null);
  const [anyway, setAnyway] = useState<Anyway | null>(null);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  /** Rows in conflict; read by the sender before every op. */
  const conflicted = useRef(new Set<string>());
  const counts = useRef({ saved: 0, conflicted: 0 });
  const stuck = useRef(false);
  const scope = `${guild}:${viewer?.discordId ?? ""}`;
  const reviewName = `sharpen-queue:gameday:${scope}:review`;
  const confirmations = useReviews<WaitlistAsk & { gameId: string }>(
    `sharpen-queue:gameday:${scope}:waitlist`,
  );
  const saveAsk = confirmations.save;
  const queueRef = useRef<ReturnType<typeof useOfflineQueue<unknown>>>(null);

  const loadConflicts = useCallback(
    async (store: QueueStore) => {
      const { ops } = await loadOps(store, reviewName);
      const live = ops.map((op) => op.payload as Conflict);
      conflicted.current.clear();
      for (const row of conflictRows(live)) conflicted.current.add(row);
      setConflicts(live);
    },
    [reviewName],
  );

  const settle = useRef(createSettle(() => Date.now())).current;
  const wiring = useMemo(
    () =>
      gamedayWiring({
        game: (gameId) => client.getQueryData<Game>(gameKey(guild, gameId)),
        setGame: (gameId, update) =>
          client.setQueryData<Game>(gameKey(guild, gameId), (before) =>
            before ? update(before) : before,
          ),
        queue: () => queueRef.current?.queue,
        conflicted: conflicted.current,
        saveConflict: async (record) => {
          const store = queueRef.current?.store;
          if (!store) return;
          await store.append(reviewName, record);
          await loadConflicts(store);
        },
        notice: (message) => toast_error(message),
        ask: async (gameId, ask, op) => {
          const store = queueRef.current?.store;
          if (store) await saveAsk(store, op, { ...ask, gameId });
        },
        refresh: (gameId) =>
          client.refetchQueries({
            queryKey: gameKey(guild, gameId),
            exact: true,
            type: "active",
          }),
        now: () => Date.now(),
        counts: counts.current,
      }),
    [client, guild, loadConflicts, reviewName, saveAsk],
  );

  const offline = useOfflineQueue<unknown>(
    "gameday",
    scope,
    (payload, opId, signal) => {
      const move = payload as Payload;
      return isWaitlistPayload(move)
        ? session.post(
            "/api/gameday/bench/action",
            { ...move, game: move.gameId, requestId: opId },
            signal,
          )
        : session.post("/api/gameday/action", { ...payload, opId }, signal);
    },
    {
      async beforeReplay(store) {
        await Promise.all([loadConflicts(store), confirmations.load(store)]);
      },
      classify: classifyGameday,
      team: (payload) =>
        client.getQueryData<Game>(gameKey(guild, (payload as Payload).gameId))
          ?.teamId,
      blocked: wiring.blocked,
      prepare: (op) =>
        isDiscipline(op.payload) ? op.payload : wiring.prepare(op),
      wait: settle.wait,
      async onResult(op, result) {
        setHeld(null);
        if (isDiscipline(op.payload))
          return refreshDiscipline(client, guild, op.payload, result);
        await wiring.onResult(op, result);
        const payload = op.payload as Payload;
        if (
          payload.action.startsWith("attendance-") &&
          (result as { saved?: boolean })?.saved
        )
          clearToasts(attendanceScope(guild, payload));
        // The move stays in the queue until the list shows it, so a second press never sends a stale version.
        if (isWaitlistPayload(payload))
          await client.refetchQueries({
            queryKey: waitlistKey(guild, payload.gameId),
          });
        // A publish that went over issues has no screen waiting on it: the receipt comes from here.
        if (
          (payload.action === "roster-publish" ||
            payload.action === "roster-update") &&
          payload.anyway
        )
          toast(
            payload.action === "roster-publish"
              ? "Lineup published"
              : "Lineup updated",
          );
        if (payload.action !== "attendance-mark")
          void client.invalidateQueries({
            queryKey: gameKey(guild, payload.gameId),
          });
        // Cancelling or restoring moves a game between the list and the called-off list.
        if (payload.action.startsWith("game-"))
          void client.invalidateQueries({ queryKey: todayKey(guild) });
      },
      onDrop(op, error) {
        if (isDiscipline(op.payload)) {
          const message = (error as Error).message;
          // The Suspensions page says a changed ruling itself.
          const changed = /changed/i.test(message);
          if (!changed || !window.location.pathname.includes("discipline"))
            toast_error(changed ? CHANGED_SHOWING_LATEST : message);
          return refreshDiscipline(client, guild, op.payload);
        }
        const dropped = op.payload as Payload;
        if (
          dropped.action.startsWith("attendance-") ||
          dropped.action === "league-decide"
        )
          void client.invalidateQueries({
            queryKey: gameKey(guild, dropped.gameId),
            exact: true,
          });
        // A refused move shows the list as it stands.
        if (isWaitlistPayload(dropped))
          void client.invalidateQueries({
            queryKey: waitlistKey(guild, dropped.gameId),
          });
        const ask = anywayOf(op.payload as Payload, error);
        if (ask && dropped.gameId === session.gameId) setAnyway(ask);
        else if (dropped.action.startsWith("attendance-"))
          toast(
            (error as Error).message,
            "error",
            attendanceScope(guild, dropped),
          );
        else if ((op.payload as Payload).action === "lineup-method")
          toast_error(LINEUP_METHOD_FAILED);
        else toast_error((error as Error).message);
      },
      onHold(op, error) {
        if (isDiscipline(op.payload)) toast_error((error as Error).message);
        stuck.current = true;
        setHeld({
          message: (error as Error).message,
          signedOut: (error as ApiError).status === 401,
        });
      },
      onExpired(count) {
        toast_error(
          `${count} ${count === 1 ? "change" : "changes"} not saved after 48 hours.`,
        );
      },
    },
    session.ready,
  );
  queueRef.current = offline;
  // A batch is over when nothing is on the wire and only rows waiting for review are left.
  const waiting = offline.ops.filter(wiring.blocked).length;
  if (offline.ops.length > waiting && (!navigator.onLine || offline.held))
    stuck.current = true;
  const settled = !offline.sending && offline.ops.length === waiting;
  useEffect(() => {
    if (!settled) return;
    const { saved, conflicted: toReview } = counts.current;
    if (stuck.current && saved + toReview > 0) {
      const words = savedWords({ saved, conflicted: toReview, held: waiting });
      if (toReview || waiting) toast_error(words);
      else toast(words, "success");
    }
    counts.current.saved = 0;
    counts.current.conflicted = 0;
    stuck.current = false;
  }, [settled, waiting]);
  useEffect(() => {
    if (offline.ops.length === 0) setHeld(null);
  }, [offline.ops.length]);

  return {
    offline,
    wiring,
    settle,
    conflicts,
    confirmations,
    held,
    setHeld,
    anyway,
    setAnyway,
    reviewName,
    loadConflicts,
  };
}
