import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Choice, ConfirmDialog, toast } from "../../../packages/ui/src";
import { useWorkspace } from "../../workspace";
import { calendarTime } from "../calendar/dates";
import { type PlayerAsk, type PlayerGameRow, playerKey, useAct } from "./api";
import { useNeedsSignal } from "./next/signal";
import { dayInWords } from "./next/words";
import { clock, dayKey, weekday, weekdayLong } from "./shared";

/** Until when the spot is mine to take, or is still open to all who were asked. */
export function Until({
  ask,
  now,
}: {
  ask: Pick<PlayerAsk, "until" | "closesAt" | "game">;
  now: number;
}) {
  const zone = ask.game.timeZone;
  const mine = ask.until < ask.closesAt;
  const day =
    dayKey(ask.until, zone) === dayKey(now, zone)
      ? ""
      : `${weekday(ask.until, zone)} `;
  const { visitor } = calendarTime({ startsAt: ask.until, timeZone: zone });
  return (
    <span data-tour={mine ? "player-turn" : "player-deadline"}>
      {mine ? "Your turn until" : "Answer by"} {day}
      {clock(ask.until, zone)}
      {visitor && <small> {visitor}</small>}
    </span>
  );
}

/** I'm in or Can't play, for a spot on another team. Somebody else may have
 * been faster. Passing on it is asked about first. */
export function SubAnswer({
  ask,
  game,
  now,
  onEnd,
  joined,
}: {
  ask: Pick<PlayerAsk, "askId" | "until" | "closesAt">;
  game: Pick<PlayerGameRow, "startsAt" | "timeZone">;
  now: number;
  /** Somebody else has the spot, or the invitation is over. */
  onEnd(how: "taken" | "closed"): void;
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
  const passed = now >= ask.until;
  const closed = now >= ask.closesAt;
  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    if (!passed) return;
    if (closed) end.current("closed");
    void client.invalidateQueries({ queryKey: playerKey(guild) });
  }, [passed, closed, client, guild]);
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
      if (state === "taken" || state === "closed") end.current(state);
      else {
        if (state === "subbing") await joined?.();
        toast(
          state === "subbing" ? `You’re in for ${day}.` : `${day} passed on.`,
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
          { value: "accept", label: "I’m in" },
          { value: "decline", label: "Can’t play" },
        ]}
        value={null}
        pending={busy ? (reply.variables ?? null) : null}
        blocked={noSignal}
        onChange={(said) => {
          if (busy || passed) return;
          if (said === "decline") setSure(true);
          else reply.mutate(said);
        }}
      />
      {sure && (
        <ConfirmDialog
          title={`Can’t play ${day}?`}
          confirm="Can’t play"
          cancel="Back"
          onClose={() => setSure(false)}
          onConfirm={() => {
            setSure(false);
            reply.mutate("decline");
          }}
        >
          <p>You can’t take it back later.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
