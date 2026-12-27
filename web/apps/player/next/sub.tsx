import { useQueryClient } from "@tanstack/react-query";
import { Check, Compass, Globe, Hourglass, Shield } from "lucide-react";
import { useRef } from "react";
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
import { sideOfRink } from "../../../rinks/browse";
import { BlockButton } from "../../../shell/account/block";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { Touches } from "../../../shell/side";
import { useWorkspace } from "../../../workspace";
import { playerKey } from "../api";
import { clock, dateShort, dayNumber, subSeat, weekday } from "../shared";
import { AskLede, SubAnswer } from "../sub-answer";
import { useTripOf } from "../trip";
import { Beside } from "./beside";
import { FindIce } from "./clear";
import { type Home, type JobOf, type Look, useHome } from "./context";
import { IceNear, useIceNear } from "./ice-near";
import { ComingUp } from "./night";
import {
  Away,
  askedWho,
  crestOf,
  DirectionsAction,
  Face,
  gameLine,
  LaterAction,
  placeFacts,
  RinkDoor,
} from "./parts";
import {
  hereTimes,
  SUB_ASKED,
  SUB_ENDED,
  subBy,
  subDeadline,
} from "./sub-words";
import { askWords, teamPaint } from "./words";

/** A guest is asked by the other team, so it is that team's block. */
export function subLook({ ask, ended }: JobOf<"sub">, { now }: Home): Look {
  const { game } = ask;
  const { timeZone: zone, startsAt } = game;
  const asked = askWords(game, now, "sub");
  return {
    paint: ended ? "steel" : teamPaint(game.teamColor),
    shut: {
      sign: crestOf({ ...game, guest: { state: "asked", ...ask } }),
      name:
        ended === "taken" ? "Spot taken" : ended ? "Invite closed" : asked.name,
      // Until when it waits: the day and the time stand on the open one.
      fact: ended ? asked.fact : `By ${subBy(ask, now, zone)}`,
    },
    opened: gameLine(
      game,
      <Face
        at={startsAt}
        zone={zone}
        word={`${weekday(startsAt, zone)} ${dayNumber(startsAt, zone)}`}
      />,
    ),
  };
}

function awayTimes({ ask, ended }: JobOf<"sub">) {
  const { startsAt, timeZone } = ask.game;
  const times = hereTimes(ask, startsAt, timeZone, !!ended);
  // One line: both are on the reader's clock, and it says so once.
  const words = [times.deadline, times.puck]
    .flatMap((text) => (text ? [text[0]?.toLowerCase() + text.slice(1)] : []))
    .join(", ");
  return words ? [{ icon: Globe, text: `Your time: ${words}` }] : [];
}

export function SubBody({ job, turn }: { job: JobOf<"sub">; turn: Turn }) {
  const { now, keep, ahead } = useHome();
  const { guild } = useWorkspace();
  const { ask, ended } = job;
  const { game } = ask;
  const zone = game.timeZone;
  const ice = useIceNear();
  const client = useQueryClient();
  const trip = useTripOf()(game);
  const poster = useRef<HTMLDivElement>(null);
  const gone = ended === "taken" || ended === "closed" ? ended : null;
  // No pane for one quiet button: it stands with the others then.
  const beside = !!(
    trip ||
    ahead.length ||
    ice.length ||
    sideOfRink(game.rink)
  );
  const block = {
    guild,
    target: { source: "ask", askId: ask.askId } as const,
    onBlocked: () =>
      void client.invalidateQueries({ queryKey: playerKey(guild) }),
  };
  return (
    <>
      <div ref={poster} data-tour="player-game-time">
        <Poster
          lede={
            <AskLede
              ask={ask}
              now={now}
              team={game.teamName}
              timed={!ended && !ask.turnEnded}
            />
          }
          lines={gone ? SUB_ENDED[gone] : SUB_ASKED}
        />
      </div>
      {!ended && <Away game={game} />}
      {!ended && ask.turnEnded && (
        <Climb>Your turn ended. The spot is still open.</Climb>
      )}
      <div className="stride-next__asked" data-tour="player-position">
        <Facts
          items={[
            { icon: Shield, text: subSeat(ask) },
            ...placeFacts({ game }, { arrive: trip?.arrive }),
            ...askedWho(ask),
            ...awayTimes(job),
            ...(ask.turnEnded && !ended
              ? [
                  {
                    icon: Hourglass,
                    text: subDeadline(ask, now, zone),
                  },
                ]
              : []),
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
            onEnd={(how) => keep(job.id, how && { ...job, ended: how })}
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
              {beside ? <DetailsPlace /> : <BlockButton more {...block} />}
            </>
          )}
        </Actions>
      </Foot>
      {ended ? (
        <Beside of={job.id} />
      ) : beside ? (
        <Touches
          of={job.id}
          title={game.teamName}
          paint={teamPaint(game.teamColor)}
          fact={dateShort(game.startsAt, zone)}
        >
          {game.rink && <RinkDoor rink={game.rink} />}
          {/* The puck drop alone is on the poster already. */}
          {trip && (
            <Group name="Times">
              <RowList label="Times" cells={{ fact: true }}>
                <ListRow name="Leave" fact={clock(trip.leave, zone)} />
                <ListRow name="Arrive" fact={clock(trip.arrive, zone)} />
                <ListRow name="Puck drop" fact={clock(game.startsAt, zone)} />
              </RowList>
            </Group>
          )}
          <ComingUp rows={ahead} />
          <IceNear />
          {/* Behind "Details" on a phone, so the page has one set of three dots. */}
          <Actions>
            <BlockButton {...block} />
          </Actions>
        </Touches>
      ) : null}
    </>
  );
}
