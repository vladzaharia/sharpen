import { useQueryClient } from "@tanstack/react-query";
import type { GameAnnouncement } from "../../../src/team/announcements";
import { clearToasts, toast } from "../../ui";
import { useOfflineQueue } from "../queue";
import { gameKey, todayKey } from "./data";
import { classifyGameday } from "./ops";
import { useReviews } from "./queue-reviews";
import type { QueueSession } from "./queues";

type Target = { team: string; gameId: string; audience: "team" };
type Existing = Target & { announcementId: string; expectedVersion: number };
export type AnnouncementChange =
  | (Target & { action: "announcement-add"; text: string })
  | (Existing & { action: "announcement-edit"; text: string })
  | (Existing & { action: "announcement-remove" });

type Answer =
  | { saved: true; changed: boolean; current: GameAnnouncement | null }
  | { conflict: { current: GameAnnouncement; by: string | null; at: number } };

export const waitingForGame = (op: object, team: string, gameId: string) => {
  const change = op as AnnouncementChange;
  return (
    change.team === team &&
    change.gameId === gameId &&
    change.audience === "team"
  );
};

/** A withdrawn grant must never turn into a new post if the person is later
 * made captain again. A stale page still follows the normal token refresh. */
export function classifyTeamWrite(error: unknown) {
  const { status, code } = (error ?? {}) as { status?: number; code?: string };
  if (status === 403 && code !== "stale-page") return "drop";
  return classifyGameday(error);
}

export function useAnnouncementQueue(session: QueueSession) {
  const { guild, viewer, team, gameId } = session;
  const client = useQueryClient();
  const scope = `${guild}:${viewer?.discordId}:${viewer?.personId}`;
  const drafts = useReviews<AnnouncementChange>(
    `sharpen-queue:gameday-announcements:${scope}:review`,
  );
  const receipt = (target: Target) =>
    `announcement:${scope}:${target.team}:${target.gameId}`;
  const failure = (id: string) => `announcement-failure:${scope}:${id}`;
  const refresh = async (target: Target) => {
    // A replay may acknowledge an earlier version. Read the authorized game
    // rather than inserting a receipt that may already have been withdrawn.
    await Promise.all([
      client.invalidateQueries({
        queryKey: gameKey(guild, target.gameId),
        exact: true,
      }),
      client.invalidateQueries({
        queryKey: [...todayKey(guild), "home", target.team],
      }),
    ]);
  };
  const refused = (target: Target, error: unknown) => {
    clearToasts(receipt(target));
    const status = (error as { status?: number }).status;
    if (status === 401 || status === 403)
      void client.invalidateQueries({ queryKey: todayKey(guild), exact: true });
    void refresh(target);
  };
  const offline = useOfflineQueue<Answer>(
    "gameday-announcements",
    scope,
    (payload, requestId, signal) =>
      session.post<Answer>(
        "/api/gameday/bench/events",
        { ...payload, requestId },
        signal,
      ),
    {
      classify: classifyTeamWrite,
      beforeReplay: drafts.load,
      async onResult(op, answer, awaiting) {
        const change = op.payload as AnnouncementChange;
        const here = change.team === team && change.gameId === gameId;
        clearToasts(failure(op.opId));
        await refresh(change);
        if ("conflict" in answer) {
          if (!awaiting || !here) await drafts.save(offline.store, op, change);
        } else if (here) {
          toast(
            change.action === "announcement-remove"
              ? "Announcement removed."
              : change.action === "announcement-edit"
                ? "Announcement saved."
                : "Announcement posted.",
            "success",
            receipt(change),
          );
        }
      },
      onDrop(op, error) {
        const target = op.payload as Target;
        refused(target, error);
        if (target.team === team)
          toast((error as Error).message, "error", failure(op.opId));
      },
      onHold(op, error) {
        const target = op.payload as Target;
        if (target.team === team)
          toast((error as Error).message, "error", failure(op.opId));
        if ((error as { status?: number }).status === 401)
          refused(target, error);
      },
    },
    session.ready,
  );
  return {
    offline,
    drafts,
    async save(change: AnnouncementChange) {
      clearToasts(receipt(change));
      try {
        return await offline.queue.send(change);
      } catch (error) {
        refused(change, error);
        throw error;
      }
    },
  };
}
