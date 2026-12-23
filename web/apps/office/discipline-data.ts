import { useQuery, useQueryClient } from "@tanstack/react-query";
import { clearToasts, toast } from "../../../packages/ui/src";
import { counted, gamesLeft } from "../../../src/copy";
import type { disciplineView } from "../../../src/team/discipline";
import { ApiError, get, workspaceKey } from "../../client";
import { useRosterDenial } from "../../office-roster";
import { withServerClock } from "../../session-clock";
import { useWrite } from "../../use-write";
import { useWorkspace } from "../../workspace";

export type View = NonNullable<ReturnType<typeof disciplineView>> & {
  csrf: string;
  guildId?: string;
};
export type Suspension = View["suspensions"][number];
export type Held = View["reviews"][number];
export type Warning = View["warnings"][number];
export type Member = { personId: string; name: string; number: string };
export type Run = (
  payload: { action: string; [key: string]: unknown },
  done?: () => void,
) => void;
export type Action = {
  run: Run;
  busy: boolean;
  error: Error | null;
  reset: () => void;
  /** Reads the record again after a change from somewhere else. */
  reread: () => void;
};

const keyOf = (guild: string, teamId: string) =>
  [...workspaceKey(guild), "team-discipline", teamId] as const;

export function useDiscipline(teamId: string, enabled = true) {
  const { guild } = useWorkspace();
  return useQuery({
    queryKey: keyOf(guild, teamId),
    enabled,
    queryFn: async ({ signal }) => {
      const data = await get<View>("/api/team/discipline", {
        guild,
        values: { team: teamId },
        signal,
      });
      if (data.teamId !== teamId || (data.guildId && data.guildId !== guild))
        throw new Error("Discipline unavailable.");
      return withServerClock(data);
    },
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
}

const SAID: Record<string, string> = {
  "susp-appeal": "Appeal recorded.",
  "warning-dismiss": "Likely suspension dismissed.",
  "warning-restore": "Likely suspension is back.",
};

/** Every write of the page. A confirm or a form passes `done` and shows the refusal itself. */
export function useDisciplineAction(teamId: string, data?: View): Action {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data?.csrf ?? "", "team");
  const client = useQueryClient();
  const denied = useRosterDenial(guild, "team-discipline");
  const receipt = `${guild}:discipline:${teamId}`;
  const reread = () =>
    void client.invalidateQueries({ queryKey: keyOf(guild, teamId) });
  const send = async (payload: Parameters<Run>[0], done?: () => void) => {
    if (!data?.manager || write.isPending) return;
    clearToasts(receipt);
    try {
      await write.mutateAsync(
        payload.action === "susp-add" ? { teamId, ...payload } : payload,
      );
      done?.();
      toast(SAID[payload.action] ?? "Saved.", "success", {
        scope: receipt,
        // A dismissal raises the warning's version by one, so it can be taken straight back.
        ...(payload.action === "warning-dismiss" && {
          undo: () =>
            void write
              .mutateAsync({
                action: "warning-restore",
                id: payload.id,
                expectedVersion: Number(payload.expectedVersion) + 1,
              })
              .then(
                () =>
                  toast(
                    SAID["warning-restore"] ?? "Saved.",
                    "success",
                    receipt,
                  ),
                (error: Error) => toast(error.message, "error", receipt),
              ),
        }),
      });
    } catch (error) {
      if (denied(error)) return;
      if (error instanceof ApiError && error.status === 400 && !error.field)
        reread();
      if (!done)
        toast(
          error instanceof Error ? error.message : "Unable to save.",
          "error",
        );
    }
  };
  return {
    run: (payload, done) => void send(payload, done),
    busy: write.isPending,
    error: write.error,
    reset: write.reset,
    reread,
  };
}

export const lengthOf = (games: number | null) =>
  games === null ? gamesLeft(null) : counted(games, "game");

/** What a person still sits out, from the one standing the dashboard and the profile both read. */
export const owedOf = (data: View, personId: string) => {
  const standing = data.standing[personId];
  return standing && (standing.openEnded || standing.remaining > 0)
    ? gamesLeft(standing.openEnded ? null : standing.remaining)
    : "";
};
