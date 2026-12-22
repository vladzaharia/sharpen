import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useState } from "react";
import { Choice, ConfirmDialog, toast } from "../../../packages/ui/src";
import { useWorkspace } from "../../workspace";
import { type PlayerGameRow, playerKey, useAct } from "./api";
import { useNeedsSignal } from "./next/signal";
import { dayInWords } from "./next/words";
import { clock, dayKey, weekday, weekdayLong } from "./shared";

/** The question at poster size, and what is left of it when it is over. */
export const SUB_ASKED = ["Can you", "sub?"];
export const SUB_ENDED = {
  taken: ["Spot", "taken"],
  closed: ["Invite", "closed"],
};

/** Until when an answer counts. A turn ends before the invitation does. */
export function subDeadline(
  { until, closesAt }: { until: number; closesAt: number },
  now: number,
  zone: string,
) {
  const day =
    dayKey(until, zone) === dayKey(now, zone) ? "" : `${weekday(until, zone)} `;
  return `${until < closesAt ? "Your turn until" : "Answer by"} ${day}${clock(until, zone)}`;
}

/** I'm in or Can't play, for a spot on another team. Passing on it is asked about first. */
export function SubAnswer({
  ask,
  game,
  now,
  gone,
  joined,
}: {
  ask: { askId: string; until: number };
  game: Pick<PlayerGameRow, "startsAt" | "timeZone">;
  now: number;
  /** Somebody else has the spot, or the invitation is over. */
  gone(state: "taken" | "closed"): void;
  /** What is shown before the words that the spot is theirs. */
  joined?(): unknown;
}) {
  const { guild } = useWorkspace();
  const client = useQueryClient();
  const act = useAct(guild);
  const noSignal = useNeedsSignal("Your answer needs a signal");
  const [sure, setSure] = useState(false);
  const mutationKey = [...playerKey(guild), "sub-reply", ask.askId];
  const busy = useIsMutating({ mutationKey }) > 0;
  const reply = useMutation({
    mutationKey,
    retry: false,
    mutationFn: async (said: "accept" | "decline") => {
      const scope = JSON.stringify(["player", guild, "sub-reply", ask.askId]);
      const answer = await act(
        ask.askId,
        "sub-reply",
        { askId: ask.askId, reply: said },
        scope,
      );
      if (!answer.ok) return toast(answer.message, "error", scope);
      const { state } = answer.data;
      const day = weekdayLong(game.startsAt, game.timeZone);
      if (state === "taken" || state === "closed") gone(state);
      else {
        if (state === "subbing") await joined?.();
        toast(
          state === "subbing" ? `You're in for ${day}` : `${day} passed on`,
          "success",
          scope,
        );
      }
      await client.invalidateQueries({ queryKey: playerKey(guild) });
    },
  });
  const day = dayInWords(game.startsAt, now, game.timeZone);
  return (
    <div data-tour="player-invite">
      <Choice
        answer
        label={`Your answer for ${day}`}
        options={[
          { value: "accept", label: "I'm in" },
          { value: "decline", label: "Can't play" },
        ]}
        value={null}
        pending={busy ? (reply.variables ?? null) : null}
        blocked={noSignal}
        onChange={(said) => {
          if (busy || now >= ask.until) return;
          if (said === "decline") setSure(true);
          else reply.mutate(said);
        }}
      />
      {sure && (
        <ConfirmDialog
          title={`Can't play ${day}?`}
          confirm="Can't play"
          cancel="Back"
          onClose={() => setSure(false)}
          onConfirm={() => {
            setSure(false);
            reply.mutate("decline");
          }}
        >
          <p>You can't take it back later.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
