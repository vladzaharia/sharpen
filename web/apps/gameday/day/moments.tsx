import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  Clock3,
  Rows3,
  Trophy,
  UserPlus,
  UserRoundX,
  Users,
} from "lucide-react";
import { useState } from "react";
import {
  Action,
  Actions,
  Button,
  Facts,
  Foot,
  Net,
  Poster,
  Sweater,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { SOMEONE_ELSE } from "../../../../src/copy";
import { slotTitle } from "../../../../src/team/lineup-slots";
import { serverNowMs } from "../../../session-clock";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { PlaceSign } from "../../../shell/sign";
import { plural } from "../../../team/format";
import { toast } from "../../../ui";
import { gameKey } from "../data";
import { gameOutcome } from "../game-facts";
import { inGoal, openGoal, skatersIn } from "../jobs";
import { moveOp } from "../lineup-model";
import type { Game } from "../ops";
import { type Day, type JobOf, type Look, useDay, useNight } from "./context";
import { Faceoff } from "./glyphs";
import { TonightLine } from "./line";
import {
  CallAction,
  Face,
  gameLine,
  IceWords,
  LaterAction,
  placeFacts,
  TabAction,
  useGameLink,
} from "./parts";
import { Tonight } from "./tonight";
import {
  firstName,
  leftWords,
  outWords,
  shortWords,
  skaterWords,
} from "./words";

const main = buttonClass({ variant: "primary", size: "big", wide: true });

type Accepted = JobOf<"accepted">;
export const acceptedLook = (
  { game, placement }: Accepted,
  { home }: Day,
): Look => ({
  paint: "accent",
  shut: {
    sign: <PlaceSign sign="glyph:goalie-mask" name="" />,
    name: `${firstName(placement.name)} accepted`,
    fact: placement.unplaced ? "Not placed" : undefined,
  },
  opened: gameLine(game, home),
});

/** Somebody said yes. Saying yes and standing in the lineup are two things. */
export function AcceptedBody({ job, turn }: { job: Accepted; turn: Turn }) {
  const { online, home } = useDay();
  const { props, findGoalie } = useNight();
  const { game, placement } = job;
  const { ops, conflicts, send, sendInOrder, time } = props;
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const published = game.roster?.state === "published";
  const open = useGameLink(game);
  const goal = openGoal(game);
  const goalie = placement.kind === "goalie";
  const from = placement.slot;
  const place = goalie && goal && from?.startsWith("UN") ? goal.slot : null;
  const blocked =
    !online ||
    !time.lineupOpen ||
    ops.some(
      ({ payload }) => (payload as { action: string }).action === "roster-move",
    ) ||
    conflicts.some(({ kind }) => kind === "roster" || kind === "answer");
  /** The lineup is published only once the server has him in goal. */
  const putIn = async (slot: string, to: string) => {
    if (serverNowMs(game.serverClock) >= game.startsAt * 1000) return;
    setBusy(true);
    try {
      if ((await send(moveOp(game, slot, to))) !== "saved") return;
      const now = client.getQueryData<Game>(gameKey(props.guild, game.id));
      const answer = (await sendInOrder({
        action: published ? "roster-update" : "roster-publish",
        gameId: game.id,
        expectedRevision: now?.roster?.revision ?? null,
      })) as { saved?: boolean } | undefined;
      if (answer?.saved)
        toast(published ? "Lineup updated" : "Lineup published");
    } catch (error) {
      toast((error as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  const person = game.people.find(({ id }) => id === placement.personId);
  const sweater = (
    <Sweater
      side="back"
      number={person?.number}
      name={firstName(placement.name)}
      colors={home.team.jerseyColors?.home}
    />
  );
  return (
    <>
      <div className="rally-day__first">
        <Poster cap={0.112} lines={[`${firstName(placement.name)} is in`]} />
      </div>
      {goalie ? (
        <Net ice={<IceWords game={game} />}>{sweater}</Net>
      ) : (
        <div className="rally-day__sweater">{sweater}</div>
      )}
      <Facts
        items={[
          {
            icon: Rows3,
            text:
              placement.unplaced || !from
                ? "Not placed"
                : `${slotTitle(from)}, lineup not updated`,
          },
        ]}
      />
      <Foot className="rally-day__foot">
        {place && from ? (
          <Button
            variant="primary"
            size="big"
            wide
            disabled={blocked || busy}
            onClick={() => void putIn(from, place)}
          >
            {`Put ${firstName(placement.name)} in and ${published ? "update" : "publish"}`}
          </Button>
        ) : (
          <Link className={main} {...open("lineup")}>
            Review lineup
          </Link>
        )}
        <Actions>
          <CallAction person={placement.personId} name={placement.name} />
          {goalie && props.time.beforeStart && (
            <Action
              sign={<UserPlus aria-hidden />}
              disabled={!online}
              onClick={findGoalie}
            >
              {SOMEONE_ELSE}
            </Action>
          )}
          {place && <TabAction game={game} tab="lineup" />}
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Tonight of={job.id} />
    </>
  );
}

type Troubled = JobOf<"trouble">;
export const troubleLook = (
  { game, trouble }: Troubled,
  { home }: Day,
): Look => ({
  paint: "trouble",
  shut: {
    sign: <UserRoundX aria-hidden />,
    name: shortWords(trouble) ?? outWords(trouble.out) ?? "",
    fact: "Lineup",
  },
  opened: gameLine(game, home),
});
/** The net is held, and the skaters are not. */
export function TroubleBody({ job, turn }: { job: Troubled; turn: Turn }) {
  const { now } = useDay();
  const { game, trouble } = job;
  const open = useGameLink(game);
  const skaters = skatersIn(game);
  const { short, out } = trouble;
  return (
    <>
      <div className="rally-day__first">
        <Poster
          cap={0.14}
          lines={
            short
              ? [`${short.count} in`, `${short.minimum} to start`]
              : ["Late out"]
          }
        />
      </div>
      <Facts
        items={[
          ...(out.length ? [{ icon: UserRoundX, text: outWords(out) }] : []),
          ...(skaters ? [{ icon: Users, text: skaterWords(skaters) }] : []),
          {
            icon: Clock3,
            text: `Puck drop in ${leftWords(game.startsAt - now)}`,
          },
          ...placeFacts(game),
        ]}
      />
      <TonightLine />
      <Foot className="rally-day__foot">
        <Link className={main} {...open("lineup")}>
          {game.lineupEnabled === false ? "Replies" : "Review lineup"}
        </Link>
        <Actions>
          <TabAction game={game} tab="roll" />
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Tonight of={job.id} />
    </>
  );
}

type ReadyJob = JobOf<"ready">;
export const readyLook = (
  { game }: ReadyJob,
  { home, now, zone }: Day,
): Look => ({
  paint: "snow",
  shut: {
    sign: <Faceoff />,
    name: now < game.startsAt ? "Ready for puck drop" : "Game on",
    fact: <Face at={game.startsAt} zone={zone} />,
  },
  opened: gameLine(game, home),
});
export function ReadyBody({ job, turn }: { job: ReadyJob; turn: Turn }) {
  const { now } = useDay();
  const { game, roll } = job;
  const open = useGameLink(game);
  const goalie = inGoal(game);
  const under = now >= game.startsAt;
  return (
    <>
      <div className="rally-day__first">
        <Poster lines={under ? ["Game", "on"] : ["Drop the", "puck"]} />
      </div>
      <Facts
        items={[
          {
            icon: Users,
            text: roll.here
              ? `${plural(roll.here, "player")} here`
              : `${plural(game.standing.in, "player")} in`,
          },
          ...(under
            ? []
            : [
                {
                  icon: Clock3,
                  text: `Puck drop in ${leftWords(game.startsAt - now)}`,
                },
              ]),
          ...(goalie
            ? [
                {
                  sign: <PlaceSign sign="glyph:goalie-mask" name="" />,
                  text: `${firstName(goalie)} in goal`,
                },
              ]
            : []),
          ...placeFacts(game),
        ]}
      />
      <TonightLine />
      <Foot className="rally-day__foot">
        <Link className={main} {...open("lineup")}>
          <Rows3 aria-hidden />
          {game.lineupEnabled === false ? "Replies" : "Show the lines"}
        </Link>
        <Actions>
          <TabAction game={game} tab="roll" />
          <TabAction game={game} tab="after" />
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Tonight of={job.id} />
    </>
  );
}

type WrapJob = JobOf<"wrap">;
/** How the game ended, in the words of every list of played games. */
const outcomeOf = ({ game }: WrapJob, { home, now, zone }: Day) =>
  gameOutcome(
    { ...game, opponent: String(game.opponent ?? "") },
    home.team,
    now,
    zone,
  );
export const wrapLook = (job: WrapJob, day: Day): Look => {
  const outcome = outcomeOf(job, day);
  return {
    paint: "accent",
    shut: { sign: <Trophy aria-hidden />, name: "Wrap-up", fact: outcome },
    opened: gameLine(job.game, day.home, { fact: outcome }),
  };
};
export function WrapBody({ job, turn }: { job: WrapJob; turn: Turn }) {
  const { game } = job;
  const open = useGameLink(game);
  return (
    <>
      <div className="rally-day__first">
        <Poster lines={["Game", "over"]} />
      </div>
      <Facts items={placeFacts(game)} />
      <Foot className="rally-day__foot">
        <Link className={main} {...open("after")}>
          Open wrap-up <ArrowRight aria-hidden />
        </Link>
        <Actions>
          <TabAction game={game} tab="roll" />
          <TabAction game={game} tab="lineup" />
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Tonight of={job.id} />
    </>
  );
}
