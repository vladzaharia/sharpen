import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  Clock3,
  Rows3,
  Trophy,
  UserRoundX,
  Users,
} from "lucide-react";
import {
  Actions,
  Button,
  Facts,
  Foot,
  Net,
  Poster,
  Sweater,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { slotTitle } from "../../../../src/team/lineup-slots";
import { serverNowMs } from "../../../session-clock";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { PlaceSign } from "../../../shell/sign";
import { plural } from "../../../team/format";
import { openGoal, skatersIn } from "../jobs";
import { moveOp } from "../lineup-model";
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
  const { props } = useNight();
  const { game, placement } = job;
  const { ops, conflicts, send, time } = props;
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
      <div className="rally-next__first">
        <Poster cap={0.112} lines={[`${firstName(placement.name)} is in`]} />
      </div>
      {goalie ? (
        <Net ice={<IceWords game={game} />}>{sweater}</Net>
      ) : (
        <div className="rally-next__sweater">{sweater}</div>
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
      <Foot className="rally-next__foot">
        {place && from ? (
          <Button
            variant="primary"
            size="big"
            wide
            disabled={blocked}
            aria-label={`Place in goal, ${placement.name}`}
            onClick={() => {
              if (serverNowMs(game.serverClock) < game.startsAt * 1000)
                void send(moveOp(game, from, place));
            }}
          >
            Place in goal
          </Button>
        ) : (
          <Link className={main} {...open("lineup")}>
            Review lineup
          </Link>
        )}
        <Actions>
          <CallAction person={placement.personId} name={placement.name} />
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
      <div className="rally-next__first">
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
      <Foot className="rally-next__foot">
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

const hereWords = ({ here, total }: JobOf<"roll">["roll"]) =>
  `${here} of ${total}`;
type RollJob = JobOf<"roll">;
export const rollLook = ({ game, roll }: RollJob, { home }: Day): Look => ({
  paint: "snow",
  shut: {
    sign: <PlaceSign sign="icon:clipboard-check" name="" />,
    name: "Roll call",
    fact: hereWords(roll),
  },
  opened: gameLine(game, home),
});
export function RollBody({ job, turn }: { job: RollJob; turn: Turn }) {
  const { now } = useDay();
  const { game, roll } = job;
  const open = useGameLink(game);
  const before = game.startsAt > now;
  return (
    <>
      <div className="rally-next__first">
        <Poster cap={0.1} lines={[`${hereWords(roll)} here`]} />
      </div>
      <div className="rally-next__ticks" aria-hidden="true">
        {Array.from({ length: roll.total }, (_, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a tick is its place
          <i key={at} data-on={at < roll.here || undefined} />
        ))}
      </div>
      <Facts
        items={[
          ...(before
            ? [
                {
                  icon: Clock3,
                  text: `Puck drop in ${leftWords(game.startsAt - now)}`,
                },
              ]
            : []),
          ...placeFacts(game),
        ]}
      />
      <TonightLine />
      <Foot className="rally-next__foot">
        <Link className={main} {...open("roll")}>
          Open roll call
        </Link>
        <Actions>
          <TabAction game={game} tab="lineup" />
          <TabAction game={game} tab="after" />
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Tonight of={job.id} />
    </>
  );
}

type ReadyJob = JobOf<"ready">;
export const readyLook = ({ game }: ReadyJob, { home, zone }: Day): Look => ({
  paint: "snow",
  shut: {
    sign: <Faceoff />,
    name: "Ready for puck drop",
    fact: <Face at={game.startsAt} zone={zone} />,
  },
  opened: gameLine(game, home),
});
export function ReadyBody({ job, turn }: { job: ReadyJob; turn: Turn }) {
  const { now } = useDay();
  const { game, roll } = job;
  const open = useGameLink(game);
  const goalie = game.roster?.slots.find(({ slot }) => slot === "G1")?.personId;
  const inGoal = game.people.find(({ id }) => id === goalie)?.name;
  return (
    <>
      <div className="rally-next__first">
        <Poster lines={["Drop the", "puck"]} />
      </div>
      <Facts
        items={[
          {
            icon: Users,
            text: roll.here
              ? `${plural(roll.here, "player")} here`
              : `${plural(game.standing.in, "player")} in`,
          },
          {
            icon: Clock3,
            text: `Puck drop in ${leftWords(game.startsAt - now)}`,
          },
          ...(inGoal
            ? [
                {
                  sign: <PlaceSign sign="glyph:goalie-mask" name="" />,
                  text: `${firstName(inGoal)} in goal`,
                },
              ]
            : []),
          ...placeFacts(game),
        ]}
      />
      <TonightLine />
      <Foot className="rally-next__foot">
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
const scoreOf = ({ result }: WrapJob["game"]) =>
  result?.goalsFor != null && result.goalsAgainst != null
    ? `${result.goalsFor}–${result.goalsAgainst}`
    : null;
export const wrapLook = ({ game }: WrapJob, { home }: Day): Look => ({
  paint: "accent",
  shut: {
    sign: <Trophy aria-hidden />,
    name: "Wrap-up",
    fact: scoreOf(game) ?? undefined,
  },
  opened: gameLine(game, home, { fact: scoreOf(game) ?? "Final" }),
});
export function WrapBody({ job, turn }: { job: WrapJob; turn: Turn }) {
  const { game } = job;
  const open = useGameLink(game);
  return (
    <>
      <div className="rally-next__first">
        <Poster lines={["Game", "over"]} />
      </div>
      <Facts items={placeFacts(game)} />
      <Foot className="rally-next__foot">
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
