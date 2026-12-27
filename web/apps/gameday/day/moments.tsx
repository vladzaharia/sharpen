import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  ClipboardCheck,
  Clock3,
  NotebookPen,
  Repeat,
  Rows3,
  Siren,
  Tally5,
  Trophy,
  UserRoundX,
  Users,
} from "lucide-react";
import {
  Action,
  Actions,
  Facts,
  Foot,
  Net,
  Poster,
  ScoreEntry,
  Sweater,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { resultAction, SOMEONE_ELSE, UNOFFICIAL } from "../../../../src/copy";
import { slotTitle } from "../../../../src/team/lineup-slots";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { PlaceSign } from "../../../shell/sign";
import { plural } from "../../../team/format";
import { finalMark, wonWords } from "../../player/game/final";
import { isNamed } from "../../player/game/goals";
import { teamsOf } from "../game/scorers";
import { gameOutcome, skatersWords } from "../game-facts";
import { inGoal, openGoal, skatersIn } from "../jobs";
import { lineupBlocked } from "../lineup-send";
import { goalsToName } from "../night-goals";
import { effectiveMvp } from "../ops";
import { mayEnter, shownResult } from "../result";
import { rollWords } from "../roll-bar";
import { type Day, type JobOf, type Look, useDay, useNight } from "./context";
import { Faceoff } from "./glyphs";
import { TonightLine } from "./line";
import {
  CallAction,
  Face,
  gameLine,
  gameTime,
  IceWords,
  LaterAction,
  placeFacts,
  TabAction,
  useGameLink,
} from "./parts";
import { PutIn } from "./put-in";
import { Tonight } from "./tonight";
import {
  against,
  firstName,
  isPractice,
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
  paint: "snow",
  shut: {
    sign: <PlaceSign sign="glyph:goalie-mask" name="" />,
    name: `${firstName(placement.name)} is in`,
    fact: placement.unplaced ? "Not placed" : undefined,
  },
  opened: gameLine(game, home),
});

/** Somebody said yes. Saying yes and standing in the lineup are two things. */
export function AcceptedBody({ job, turn }: { job: Accepted; turn: Turn }) {
  const { online, home } = useDay();
  const { props, findGoalie } = useNight();
  const { game, placement } = job;
  const { ops, conflicts, sendInOrder, time } = props;
  const open = useGameLink(game);
  const goal = openGoal(game);
  const goalie = placement.kind === "goalie";
  const from = placement.slot;
  const place = goalie && goal && from?.startsWith("UN") ? goal.slot : null;
  const blocked = lineupBlocked({
    online,
    lineupOpen: time.lineupOpen,
    ops,
    conflicts,
  });
  const person = game.people.find(({ id }) => id === placement.personId);
  const sweater = (
    <Sweater
      side="back"
      number={person?.number}
      name={placement.name}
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
        {place ? (
          <PutIn
            game={game}
            person={placement}
            to={place}
            send={sendInOrder}
            blocked={blocked}
          />
        ) : (
          <Link className={main} {...open("lineup")}>
            Review lineup
          </Link>
        )}
        <Actions>
          <CallAction person={placement.personId} name={placement.name} />
          {goalie && props.time.beforeStart && (
            <Action
              sign={<Repeat aria-hidden />}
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
  const { now, zone } = useDay();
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
            text: `In ${leftWords(game.startsAt - now, now, zone)}`,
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
      <Tonight of={job.id} drawn />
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
  // The poster under it says "Drop the puck".
  opened: gameLine(
    game,
    home,
    now < game.startsAt
      ? { fact: gameTime(<Face at={game.startsAt} zone={zone} />) }
      : undefined,
  ),
});
export function ReadyBody({ job, turn }: { job: ReadyJob; turn: Turn }) {
  const { now, zone } = useDay();
  const { game, roll } = job;
  const open = useGameLink(game);
  const goalie = inGoal(game);
  const under = now >= game.startsAt;
  /** From the whistle on, the score is what is pressed next. */
  const enter = under && mayEnter(game, now * 1000);
  const lines = game.lineupEnabled === false ? "Replies" : "Show the lines";
  return (
    <>
      <div className="rally-day__first">
        <Poster lines={under ? ["Game", "on"] : ["Drop the", "puck"]} />
      </div>
      <Facts
        items={[
          {
            icon: Users,
            text: roll.here ? rollWords(roll) : skatersWords(game.standing),
          },
          ...(under
            ? []
            : [
                {
                  icon: Clock3,
                  text: `In ${leftWords(game.startsAt - now, now, zone)}`,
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
      {!under && <TonightLine />}
      <Foot className="rally-day__foot">
        {enter ? (
          <Link className={main} {...open("after")}>
            <Tally5 aria-hidden />
            {resultAction(false)}
          </Link>
        ) : (
          <Link className={main} {...open("lineup")}>
            <Rows3 aria-hidden />
            {lines}
          </Link>
        )}
        <Actions>
          {enter && <TabAction game={game} tab="lineup" />}
          <TabAction game={game} tab="roll" />
          {under && !enter && <TabAction game={game} tab="after" />}
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
      {under && <TonightLine />}
      <Tonight of={job.id} drawn />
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
export const wrapLook = (job: WrapJob, day: Day): Look => ({
  paint: "accent",
  shut: {
    sign: <NotebookPen aria-hidden />,
    name: "Wrap-up",
    fact: outcomeOf(job, day),
  },
  opened: gameLine(
    job.game,
    day.home,
    job.game.result
      ? {
          fact: (
            <>
              {finalMark({ decidedIn: job.game.result.decidedIn })}
              {job.game.result.unofficial && <small>{UNOFFICIAL}</small>}
            </>
          ),
        }
      : undefined,
  ),
});
/** The score first, then what of the night nobody has said. */
export function WrapBody({ job, turn }: { job: WrapJob; turn: Turn }) {
  const { home, now } = useDay();
  const { props, roll } = useNight();
  const { game } = job;
  const open = useGameLink(game);
  const { queued, saved } = shownResult(game, props.ops);
  const shown = queued ?? saved;
  const score =
    shown?.goalsFor != null && shown.goalsAgainst != null
      ? { home: Number(shown.goalsFor), away: Number(shown.goalsAgainst) }
      : null;
  const goals = score ? goalsToName(score, shown?.decidedIn) : 0;
  const named = game.goalRows?.filter(({ scorer }) => isNamed(scorer)).length;
  const mvp = effectiveMvp(game, props.ops);
  const enter = !score && mayEnter(game, now * 1000);
  // A practice has no score to wait for.
  const dark = !score && !isPractice(game);
  return (
    <>
      {score && (
        <div className="rally-day__board">
          <ScoreEntry {...teamsOf(props)} value={score} readOnly />
        </div>
      )}
      <div className="rally-day__first">
        <Poster
          cap={score ? 0.105 : undefined}
          lines={
            score
              ? [wonWords(home.team.name, against(game), score)]
              : dark
                ? ["Game over"]
                : ["Game", "over"]
          }
        />
      </div>
      {dark && (
        <div className="rally-day__board rally-day__board--dark">
          <ScoreEntry {...teamsOf(props)} value={null} readOnly />
        </div>
      )}
      {score && !isPractice(game) && (
        <Facts
          items={[
            {
              icon: Trophy,
              text: mvp ? `${firstName(mvp.name)} is MVP` : "No MVP",
            },
            ...(roll.total
              ? [
                  {
                    icon: ClipboardCheck,
                    text: `${roll.total - roll.missing} of ${roll.total} marked`,
                  },
                ]
              : []),
            ...(goals > 0 && named !== undefined
              ? [
                  {
                    icon: Siren,
                    text:
                      named < goals
                        ? `${named} of ${plural(goals, "goal")}`
                        : plural(goals, "goal"),
                  },
                ]
              : []),
          ]}
        />
      )}
      <Foot className="rally-day__foot">
        <Link className={main} {...open("after")}>
          {enter ? (
            <>
              <Tally5 aria-hidden />
              {resultAction(false)}
            </>
          ) : (
            <>
              Open wrap-up <ArrowRight aria-hidden />
            </>
          )}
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
