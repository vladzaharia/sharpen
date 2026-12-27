import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Choice, ConfirmDialog, toast } from "../../../packages/ui/src";
import { clearToasts } from "../../../packages/ui/src/toast";
import { useCurrentPage } from "../../use-current-page";
import { useWorkspace } from "../../workspace";
import {
  gameQuery,
  type PlayerAsk,
  type PlayerGameRow,
  type PlayerGuest,
  playerKey,
  useAct,
} from "./api";
import { passing } from "./calendar-look";
import { useGameBack } from "./game-link";
import { useNeedsSignal } from "./next/signal";
import { subDeadline } from "./next/sub-words";
import { dayInWords } from "./next/words";
import { dateShort, weekdayLong } from "./shared";

/** A refusal keeps its words. What never got an answer says that it did not go. */
const notSent = (answer: { message: string; status?: number }) =>
  answer.status && answer.status < 500
    ? answer.message
    : "Your answer was not sent";

/** Until when the spot is mine to take, or is still open to all who were asked. */
export function Until({
  ask,
  now,
}: {
  ask: Pick<PlayerAsk, "until" | "closesAt" | "game">;
  now: number;
}) {
  return (
    <span
      data-tour={ask.until < ask.closesAt ? "player-turn" : "player-deadline"}
    >
      {subDeadline(ask, now, ask.game.timeZone)}
    </span>
  );
}

/** The line over the question: who asks, and until when an answer counts. */
export function AskLede({
  ask,
  now,
  team,
  timed = !ask.turnEnded,
}: {
  ask: Pick<PlayerAsk, "asker" | "turnEnded" | "until" | "closesAt" | "game">;
  now: number;
  /** Stands for a sender without a name. */
  team?: string;
  /** False where the time is said further down instead. */
  timed?: boolean;
}) {
  return (
    <>
      <span>{ask.asker ? `${ask.asker} asks` : team}</span>
      {timed && (
        <small>
          <Until ask={ask} now={now} />
        </small>
      )}
    </>
  );
}

const replyKey = (guild: string, askId?: string) => [
  ...playerKey(guild),
  "sub-reply",
  askId,
];

/** An answer to this invitation is on its way. */
export function useReplying(askId?: string) {
  const { guild } = useWorkspace();
  return useIsMutating({ mutationKey: replyKey(guild, askId) }) > 0;
}

/** I'm in or Can't play, for a spot on another team. Somebody else may have
 * been faster. Passing on it is asked about first. */
export function SubAnswer({
  ask,
  game,
  now,
  onEnd,
  joined,
  left,
}: {
  ask: Pick<PlayerAsk, "askId" | "until" | "closesAt">;
  game: Pick<PlayerGameRow, "id" | "startsAt" | "timeZone">;
  now: number;
  /** Somebody else has the spot, or the invitation is over. Null: the spot is mine after all. */
  onEnd(how: "taken" | "closed" | null): void;
  /** What is shown before the words that the spot is theirs. */
  joined?(): unknown;
  /** Leaves a page that passing closes. True when nothing is to be read again. */
  left?(): Promise<boolean>;
}) {
  const { guild } = useWorkspace();
  const client = useQueryClient();
  const navigate = useNavigate();
  const back = useGameBack();
  const isCurrent = useCurrentPage();
  const act = useAct(guild);
  const noSignal = useNeedsSignal("Your answer needs a signal");
  const [sure, setSure] = useState(false);
  const day = dayInWords(game.startsAt, now, game.timeZone);
  const mutationKey = replyKey(guild, ask.askId);
  const busy = useReplying(ask.askId);
  const won = useRef<string>(undefined);
  const passed = now >= ask.until;
  const { read, end: closed } = passing(now, ask, { busy, won: won.current });
  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    if (!read) return;
    if (closed) end.current("closed");
    void client.invalidateQueries({ queryKey: playerKey(guild) });
  }, [read, closed, client, guild]);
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
      if (!answer.ok) return toast(notSent(answer), "error", scope);
      const { state } = answer.data;
      // A passed or lost spot takes the game away with it. A passed one leaves
      // the game's page; a lost one stays readable. Neither reads it again.
      const { queryKey } = gameQuery(guild, game.id);
      const detail = client.getQueryCache().find({ queryKey });
      const open = state !== "subbing" && detail?.isActive();
      if (state === "taken" || state === "closed") end.current(state);
      else {
        if (state === "subbing") {
          won.current = ask.askId;
          end.current(null);
          await joined?.();
        }
        toast(
          state === "subbing"
            ? `You’re in for ${day}.`
            : `You’re out for ${day}.`,
          "success",
          scope,
        );
        if (state === "passed" && (await left?.())) return;
      }
      if (open && state === "passed" && isCurrent()) {
        await navigate(back);
        detail?.reset();
      }
      await client.invalidateQueries({
        queryKey: playerKey(guild),
        predicate: (query) => !open || query !== detail,
      });
    },
  });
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
          if (said === "decline") {
            clearToasts(
              JSON.stringify(["player", guild, "sub-reply", ask.askId]),
            );
            setSure(true);
          } else reply.mutate(said);
        }}
      />
      {sure && (
        <ConfirmDialog
          title={`Can’t play ${day}?`}
          confirm="Can’t play"
          cancel="Go back"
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

/** A spot I said yes to: In, or Can't play, which gives it back and takes the
 * game off my games. */
export function SubSeatAnswer({
  seat,
  game,
  now,
  left,
}: {
  seat: Extract<PlayerGuest, { state: "accepted" }>;
  game: PlayerGameRow;
  now: number;
  /** Leaves the page, which is no longer mine to read. True when nothing is to be read again. */
  left(): Promise<boolean>;
}) {
  const { guild } = useWorkspace();
  const client = useQueryClient();
  const act = useAct(guild);
  const noSignal = useNeedsSignal("Your answer needs a signal");
  const [sure, setSure] = useState(false);
  const mutationKey = replyKey(guild, seat.askId);
  const busy = useReplying(seat.askId);
  const reply = useMutation({
    mutationKey,
    retry: false,
    mutationFn: async (said: "accept" | "decline") => {
      const scope = JSON.stringify(["player", guild, "sub-reply", seat.askId]);
      const answer = await act(
        seat.askId,
        "sub-reply",
        { askId: seat.askId, reply: said },
        scope,
      );
      if (!answer.ok) return toast(notSent(answer), "error", scope);
      const { state } = answer.data;
      if (state === "passed") {
        toast("Spot given back", "success", scope);
        if (await left()) return;
      } else if (state === "subbing")
        toast(
          `You’re in for ${dayInWords(game.startsAt, now, game.timeZone)}.`,
          "success",
          scope,
        );
      await client.invalidateQueries({ queryKey: playerKey(guild) });
    },
  });
  // After a moved time, or an Out said for me, In is not chosen until I say it.
  const held = game.mine?.status === "in" && !game.reconfirm;
  return (
    <div className="stride-next__answer">
      <Choice
        answer
        label={`Your answer for ${dayInWords(game.startsAt, now, game.timeZone)}`}
        options={[
          { value: "accept", label: "In" },
          { value: "decline", label: "Can’t play" },
        ]}
        value={held ? "accept" : null}
        pending={busy ? (reply.variables ?? null) : null}
        blocked={noSignal}
        onChange={(said) => {
          if (busy) return;
          if (said === "decline") {
            clearToasts(
              JSON.stringify(["player", guild, "sub-reply", seat.askId]),
            );
            setSure(true);
          } else if (!held) reply.mutate(said);
        }}
      />
      {sure && (
        <ConfirmDialog
          title="Give the spot back?"
          confirm="Give it back"
          cancel="Keep spot"
          onClose={() => setSure(false)}
          onConfirm={() => {
            setSure(false);
            reply.mutate("decline");
          }}
        >
          <p>The Captain sees this.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
