import { useQueryClient } from "@tanstack/react-query";
import { Check, Compass, Shield } from "lucide-react";
import { useEffect, useRef } from "react";
import {
  Actions,
  Button,
  Climb,
  Facts,
  Foot,
  outcome as finish,
  Group,
  ListRow,
  Poster,
  RowList,
} from "../../../../packages/ui/src";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { Touches } from "../../../shell/side";
import { useWorkspace } from "../../../workspace";
import { BlockButton } from "../../people-blocks";
import { playerKey } from "../api";
import type { Ending } from "../jobs";
import { clock, dateShort, dayKey, subSeat, weekday } from "../shared";
import { SubAnswer } from "../sub-answer";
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
import { dayWord, teamPaint, timeParts } from "./words";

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
  const poster = useRef<HTMLDivElement>(null);
  const passed = now >= ask.until;
  useEffect(() => {
    if (!passed || ended) return;
    if (now >= ask.closesAt) keep(job.id, { ...job, ended: "closed" });
    void client.invalidateQueries({ queryKey: playerKey(guild) });
  }, [passed, ended, now, ask.closesAt, keep, job, client, guild]);

  const turnLeft = ask.until < ask.closesAt;
  const until = `${
    dayKey(ask.until, zone) === dayKey(now, zone)
      ? ""
      : `${weekday(ask.until, zone)} `
  }${clock(ask.until, zone)}`;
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
          <SubAnswer
            ask={ask}
            game={game}
            now={now}
            gone={(state) => keep(job.id, { ...job, ended: state })}
            joined={() =>
              poster.current && finish(poster.current, { kind: "sub" })
            }
          />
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
