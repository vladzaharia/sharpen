import {
  AlarmClock,
  Beer,
  ClipboardList,
  Cookie,
  Disc3,
  Droplet,
  Info,
  SquarePen,
  WashingMachine,
} from "lucide-react";
import { type ComponentType, useState } from "react";
import {
  Action,
  Actions,
  Button,
  Climb,
  Facts,
  Foot,
  type LateMinutes,
  LatePick,
  Net,
  Notice,
  Poster,
  Sweater,
  WasNow,
} from "../../../../packages/ui/src";
import {
  NO_GOALIE,
  RUNNING_LATE,
  runningLateWords,
  STILL_IN,
} from "../../../../src/copy";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import type { PlayerGameRow } from "../api";
import { GameAnswer } from "../game-answer";
import { GameDetailsLink } from "../game-link";
import { NoteModal } from "../game-reply";
import type { GameJob } from "../jobs";
import {
  ANSWER_WORDS,
  clock,
  dutyWords,
  ordinal,
  previousTime,
  subSeat,
  useAnswerer,
} from "../shared";
import { type Home, type Look, useHome } from "./context";
import { NightPane } from "./night";
import {
  ACTION,
  crestOf,
  DirectionsAction,
  gameLine,
  inAction,
  LaterAction,
  placeFacts,
  spotFact,
  whoFact,
} from "./parts";
import {
  dayWord,
  isPractice,
  leftWords,
  nameOf,
  openNet,
  teamPaint,
  timeParts,
} from "./words";

const DUTY_SIGNS: Record<string, ComponentType<{ "aria-hidden"?: boolean }>> = {
  beer: Beer,
  pucks: Disc3,
  water: Droplet,
  snacks: Cookie,
  laundry: WashingMachine,
  scorekeeper: ClipboardList,
};
export const dutySign = (duty: string) => {
  const Sign = DUTY_SIGNS[duty] ?? ClipboardList;
  return <Sign aria-hidden />;
};

const tonight = ({ hero }: GameJob) => !!hero && hero.stage === "day";

/** The lines of a game that is ahead, in each of its moments. */
export function gameLook(job: GameJob, home: Home): Look {
  const { game } = job;
  const day = dayWord(game.startsAt, home.now, game.timeZone);
  const answer = game.guest ? "in" : game.mine?.status;
  const leave = home.tripOf(game)?.leave;
  const paint =
    answer === "out"
      ? "steel"
      : tonight(job)
        ? "accent"
        : teamPaint(
            game.guest || isPractice(game)
              ? game.teamColor
              : game.opponentColor,
          );
  const opened = gameLine(game);
  const sign = crestOf(game);
  const time = clock(game.startsAt, game.timeZone);
  if (job.kind === "moved")
    return {
      paint,
      shut: {
        sign,
        name: `New time, ${answer === "in" ? STILL_IN.toLowerCase() : "in or out"}?`,
        fact: `${day} ${timeParts(game.startsAt, game.timeZone).time}`,
      },
      opened: gameLine(game, day),
    };
  if (job.kind === "waitlist" && game.waitlist)
    return {
      paint,
      shut: {
        sign,
        name: `Waitlist, ${ordinal(game.waitlist.place)}`,
        fact: `${day} ${timeParts(game.startsAt, game.timeZone).time}`,
      },
      opened,
    };
  if (!answer)
    return {
      paint,
      shut: { sign, name: `${nameOf(game)}, in or out?`, fact: day },
      opened,
    };
  return {
    paint,
    shut: {
      sign,
      name: tonight(job)
        ? leave
          ? `${day}, leave ${clock(leave, game.timeZone)}`
          : `${day}, ${time}`
        : `${nameOf(game)}, ${day}`,
      fact: ANSWER_WORDS[answer],
    },
    opened,
  };
}

/** What stands at poster size: the one thing to know about the game right now. */
function lead(job: GameJob, row: PlayerGameRow, home: Home) {
  const { game } = job;
  const { startsAt, timeZone } = game;
  const day = dayWord(startsAt, home.now, timeZone);
  const { time } = timeParts(startsAt, timeZone);
  if (row.mine?.status === "out") return { lede: day, lines: ["Out"] };
  if (job.kind === "waitlist" && game.waitlist)
    return {
      lede: game.waitlist.seat === "goalie" ? "Goalie waitlist" : "Waitlist",
      lines: [ordinal(game.waitlist.place)],
    };
  if (job.kind === "moved")
    return {
      lede: <WasNow was={previousTime(game)} now="" />,
      lines: [time],
    };
  if (!row.mine && !game.guest)
    return tonight(job)
      ? { lede: "In or out?", lines: [time] }
      : { lede: "In or out?", lines: [day] };
  const leave = home.tripOf(game)?.leave;
  if (leave)
    return {
      lede:
        leave > home.now
          ? `Leave in ${leftWords(leave - home.now)}`
          : "Leave now",
      lines: [timeParts(leave, timeZone).time],
    };
  return {
    lede: (
      <>
        <span>
          {isPractice(game) ? "On the ice" : "Puck drop"} in{" "}
          {leftWords(startsAt - home.now)}
        </span>
        {game.guest?.state === "accepted" && (
          <small>Subbing, {subSeat(game.guest).toLowerCase()}</small>
        )}
      </>
    ),
    lines: [tonight(job) ? time : day],
  };
}

const lateNow = (row: PlayerGameRow) => row.mine?.runningLate != null;

export function GameBody({ job, turn }: { job: GameJob; turn: Turn }) {
  const home = useHome();
  const { game, hero } = job;
  const answerer = useAnswerer(game);
  const { row } = answerer;
  const [panel, setPanel] = useState<"late" | "note" | null>(null);
  const answer = game.guest ? "in" : row.mine?.status;
  const out = answer === "out";
  const trip = home.tripOf(game);
  const goalie = hero?.lineup?.label.startsWith("G");
  const seat =
    home.me?.kind === "goalie" ? hero?.counts?.goalies : hero?.counts?.skaters;
  const full = !!seat?.max && seat.in >= seat.max && answer !== "in";
  return (
    <>
      {hero && !out && !isPractice(game) && openNet(hero) && (
        <Notice tone="error">{NO_GOALIE} yet</Notice>
      )}
      <div data-tour="player-game-time">
        <Poster {...lead(job, row, home)} />
      </div>
      {row.waitlist && !out && (
        <div data-tour="player-waiting">
          <Climb>
            {row.waitlist.place === 1
              ? "In with the next spot"
              : `In when ${row.waitlist.place} drop out`}
          </Climb>
        </div>
      )}
      <Facts
        items={[
          ...placeFacts(job, { arrive: out ? undefined : trip?.arrive }),
          ...(out ? [] : spotFact(row)),
          ...whoFact(job),
          ...(out
            ? []
            : row.duties.map((duty) => ({
                sign: dutySign(duty),
                text: dutyWords(duty),
              }))),
        ].slice(0, 6)}
      />
      {goalie && !out && (
        <Net>
          <Sweater
            side="back"
            number={home.me?.numeral || null}
            name={home.me?.name}
            label="You in goal"
          />
        </Net>
      )}
      {panel === "late" ? (
        <Late job={job} answerer={answerer} close={() => setPanel(null)} />
      ) : (
        <Foot className="stride-next__foot">
          {!game.guest && (
            <GameAnswer
              row={game}
              answerer={answerer}
              now={home.now}
              full={full}
            />
          )}
          <Actions>
            {tonight(job) && answer === "in" && !game.guest && (
              <Action
                data-tour="player-late"
                sign={<AlarmClock aria-hidden />}
                onClick={() => setPanel("late")}
              >
                {lateNow(row)
                  ? runningLateWords(row.mine?.runningLate?.minutes)
                  : RUNNING_LATE}
              </Action>
            )}
            {!tonight(job) && <LaterAction {...turn} />}
            {answer && !game.guest ? (
              <Action
                sign={<SquarePen aria-hidden />}
                aria-haspopup="dialog"
                onClick={() => setPanel("note")}
              >
                {row.mine?.note ? "Edit note" : "Add note"}
              </Action>
            ) : (
              <GameDetailsLink
                guide
                origin="home"
                gameId={game.id}
                className={ACTION}
              >
                {inAction(<Info aria-hidden />, "Game details")}
              </GameDetailsLink>
            )}
            <DirectionsAction rink={game.rink} />
            <DetailsPlace />
          </Actions>
        </Foot>
      )}
      {panel === "note" && (
        <NoteModal row={row} onClose={() => setPanel(null)} />
      )}
      <NightPane job={job} />
    </>
  );
}

/** A press is the answer. The minutes stand in the place of the answer until Done. */
function Late({
  job,
  answerer: { row, isBusy, runningLate, onTime },
  close,
}: {
  job: GameJob;
  answerer: ReturnType<typeof useAnswerer>;
  close(): void;
}) {
  const [pressed, setPressed] = useState<LateMinutes | null>(null);
  const minutes = row.mine?.runningLate?.minutes ?? null;
  const busy = isBusy("running-late");
  return (
    <Foot className="stride-next__foot">
      <LatePick
        value={lateNow(row) ? ((minutes ?? null) as LateMinutes | null) : 0}
        pending={busy ? pressed : null}
        onChange={(next) => {
          setPressed(next);
          void (next === 0 ? onTime() : runningLate(next));
        }}
      />
      <div className="stride-next__late" key={job.id}>
        <p>Captains and Alternates see it</p>
        <Button variant="primary" onClick={close}>
          Done
        </Button>
      </div>
      {/* While the minutes are picked, nothing else is offered. */}
      <span hidden>
        <DetailsPlace />
      </span>
    </Foot>
  );
}
