import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "../../ui";
import { anywayOf } from "./anyway";
import { gameKey } from "./data";
import {
  type Conflict,
  type Game,
  type GamePayload,
  type Payload,
  type RosterPayload,
  stampMark,
} from "./ops";
import { useRallyQueues } from "./queues";

/** Rebuild, Publish and Update go out in turn behind every change queued before them.
 * A gate that asks first leaves its question in the queue's `anyway`. */
export function useSendInOrder(guild: string) {
  const client = useQueryClient();
  const {
    game: { offline, settle, setAnyway },
  } = useRallyQueues();
  const { queue } = offline;
  return useCallback(
    async (payload: RosterPayload | GamePayload) => {
      settle.flush();
      try {
        const answer = await queue.send(
          stampMark(
            payload,
            client.getQueryData<Game>(gameKey(guild, payload.gameId)),
            queue.ops(),
          ),
        );
        if (
          payload.action.startsWith("roster-") &&
          answer &&
          "conflict" in (answer as object)
        )
          toast("Lineup changed", "error");
        return answer;
      } catch (error) {
        const ask = anywayOf(payload as Payload, error);
        if (!ask) throw error;
        setAnyway(ask);
        return undefined;
      }
    },
    [client, guild, queue, settle, setAnyway],
  );
}

/** A lineup or its answers were changed by someone else and wait to be settled. */
export const lineupConflicted = (conflicts: Conflict[], gameId: string) =>
  conflicts.some(
    (conflict) =>
      conflict.gameId === gameId &&
      (conflict.kind === "roster" || conflict.kind === "answer"),
  );

/** When an accepted sub cannot be put in from a button. `ops` and `conflicts` are one game's. */
export const lineupBlocked = ({
  online,
  lineupOpen,
  ops,
  conflicts,
}: {
  online: boolean;
  lineupOpen: boolean;
  ops: { payload: unknown }[];
  conflicts: { kind?: string }[];
}) =>
  !online ||
  !lineupOpen ||
  ops.some(
    ({ payload }) => (payload as { action: string }).action === "roster-move",
  ) ||
  conflicts.some(({ kind }) => kind === "roster" || kind === "answer");
