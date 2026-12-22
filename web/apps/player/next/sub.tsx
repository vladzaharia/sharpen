import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { Check, Compass, Shield } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Actions,
  Button,
  Choice,
  Climb,
  ConfirmDialog,
  Facts,
  Foot,
  outcome as finish,
  Group,
  ListRow,
  Poster,
  RowList,
  toast,
} from "../../../../packages/ui/src";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { Touches } from "../../../shell/side";
import { useWorkspace } from "../../../workspace";
import { BlockButton } from "../../people-blocks";
import { playerKey, useAct } from "../api";
import type { Ending } from "../jobs";
import {
  clock,
  dateShort,
  dayKey,
  subSeat,
  weekday,
  weekdayLong,
} from "../shared";
import { FindIce } from "./clear";
import { type Home, type JobOf, type Look, useHome } from "./context";
import { TIMED } from "./night";
import {
  crestOf,
  DirectionsAction,
  gameLine,
  LaterAction,
  placeFacts,
} from "./parts";
import { useNeedsSignal } from "./signal";
import { dayInWords, dayWord, teamPaint, timeParts } from "./words";

const ENDED: Partial<Record<Ending, [string, string]>> = {
  taken: ["Spot", "taken"],
  closed: ["Invite", "closed"],
};

/** A guest is asked by the other team, so it is that team's block. */
export function subLook({ ask, ended }: JobOf<"sub">, { now }: Home): Look {
  const { game } = ask;
  const { timeZone: zone, startsAt } = game;
  return {
    paint: ended ? "steel" : teamPaint(game.teamColor),
    shut: {
      sign: crestOf({ ...game, guest: { state: "asked", ...ask } }),
      name:
        ended === "taken"
          ? "Spot taken"
          : ended
            ? "Invitation closed"
            : "Can you sub?",
      fact: `${dayWord(startsAt, now, zone)} ${timeParts(startsAt, zone).time}`,
    },
    opened: gameLine(game),
  };
}

export function SubBody({ job, turn }: { job: JobOf<"sub">; turn: Turn }) {
  const { now, keep } = useHome();
  const { guild } = useWorkspace();
  const { ask, ended } = job;
  const { game } = ask;
  const zone = game.timeZone;
  const client = useQueryClient();
  const act = useAct(guild);
  const noSignal = useNeedsSignal("Your answer needs a signal");
  const [sure, setSure] = useState(false);
  const poster = useRef<HTMLDivElement>(null);
  const mutationKey = [...playerKey(guild), "sub-reply", ask.askId];
  const busy = useIsMutating({ mutationKey }) > 0;
  const passed = now >= ask.until;
  useEffect(() => {
    if (!passed || ended) return;
    if (now >= ask.closesAt) keep(job.id, { ...job, ended: "closed" });
    void client.invalidateQueries({ queryKey: playerKey(guild) });
  }, [passed, ended, now, ask.closesAt, keep, job, client, guild]);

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
      const day = weekdayLong(game.startsAt, zone);
      if (state === "taken" || state === "closed")
        keep(job.id, { ...job, ended: state });
      else {
        if (state === "subbing" && poster.current)
          await finish(poster.current, { kind: "sub" });
        toast(
          state === "subbing" ? `You're in for ${day}.` : `${day} passed on.`,
          "success",
          scope,
        );
      }
      await client.invalidateQueries({ queryKey: playerKey(guild) });
    },
  });
  const turnLeft = ask.until < ask.closesAt;
  const until = `${
    dayKey(ask.until, zone) === dayKey(now, zone)
      ? ""
      : `${weekday(ask.until, zone)} `
  }${clock(ask.until, zone)}`;
  const day = dayInWords(game.startsAt, now, zone);
  return (
    <>
      <div ref={poster} data-tour="player-game-time">
        <Poster
          lede={
            !ended && (
              <span data-tour={turnLeft ? "player-turn" : "player-deadline"}>
                {turnLeft ? "Your turn until" : "Answer by"} {until}
              </span>
            )
          }
          lines={(ended && ENDED[ended]) || ["Can you", "sub?"]}
          cap={0.2}
        />
      </div>
      {!ended && ask.turnEnded && (
        <Climb>Your turn ended. The spot is still open.</Climb>
      )}
      <div data-tour="player-position">
        <Facts
          items={[
            { icon: Shield, text: subSeat(ask) },
            ...placeFacts({ game }),
          ]}
        />
      </div>
      <Foot className="stride-next__foot">
        {ended ? (
          <Button
            variant="primary"
            size="big"
            wide
            onClick={() => keep(job.id, null)}
          >
            <Check aria-hidden />
            Got it
          </Button>
        ) : (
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
                if (busy || passed) return;
                if (said === "decline") setSure(true);
                else reply.mutate(said);
              }}
            />
          </div>
        )}
        <Actions>
          {ended ? (
            <FindIce sign={<Compass aria-hidden />} />
          ) : (
            <>
              <LaterAction {...turn} />
              <DirectionsAction rink={game.rink} />
              <DetailsPlace />
            </>
          )}
        </Actions>
      </Foot>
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
      {!ended && (
        <Touches
          of={job.id}
          title={game.teamName}
          paint={teamPaint(game.teamColor)}
          fact={dateShort(game.startsAt, zone)}
        >
          <Group name="Your spot">
            <RowList label="Your spot" cells={TIMED}>
              <ListRow
                lead={<Shield aria-hidden />}
                name={subSeat(ask)}
                meta={game.place || undefined}
                fact={clock(game.startsAt, zone)}
              />
            </RowList>
          </Group>
          <Group name="Sender">
            <BlockButton
              guild={guild}
              target={{ source: "ask", askId: ask.askId }}
              onBlocked={() =>
                void client.invalidateQueries({ queryKey: playerKey(guild) })
              }
            />
          </Group>
        </Touches>
      )}
    </>
  );
}
