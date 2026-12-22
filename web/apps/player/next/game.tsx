import {
  AlarmClock,
  Beer,
  ClipboardList,
  Cookie,
  Disc3,
  Droplet,
  Info,
  SquarePen,
  Users,
  WashingMachine,
} from "lucide-react";
import { type ComponentType, useState } from "react";
import {
  Action,
  Actions,
  Button,
  Climb,
  Crest,
  type Fact,
  Facts,
  Foot,
  type LateMinutes,
  LatePick,
  Notice,
  Poster,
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
  ownTeam,
  plural,
  previousTime,
  subSeat,
  useAnswerer,
} from "../shared";
import { type Home, type Look, useHome } from "./context";
import { MyCrease } from "./crease";
import { Gate } from "./gate";
import { NightPane } from "./night";
import {
  ACTION,
  crestOf,
  DirectionsAction,
  gameLine,
  inAction,
  LaterAction,
  myPaint,
  netFacts,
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
      : isPractice(game)
        ? myPaint(game, home.me)
        : tonight(job)
          ? "accent"
          : teamPaint(game.guest ? game.teamColor : game.opponentColor);
  const opened = gameLine(game);
  // My own game stands under my own crest once it is answered.
  const sign =
    tonight(job) && answer && !game.guest && !isPractice(game) ? (
      <Crest team={ownTeam(game)} size={32} decorative />
    ) : (
      crestOf(game)
    );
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
  const { time, suffix } = timeParts(startsAt, timeZone);
  if (row.mine?.status === "out") return { lede: day, lines: ["Out"] };
  if (job.kind === "waitlist" && game.waitlist)
    return {
      lede: game.waitlist.seat === "goalie" ? "Goalie waitlist" : "Waitlist",
      lines: [ordinal(game.waitlist.place)],
    };
  if (job.kind === "moved")
    return {
      lede: (
        <span className="stride-next__was">
          <WasNow was={previousTime(game).replace(` ${suffix}`, "")} now="" />
        </span>
      ),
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

/** The share of the screen that the numeral may take, where more than the facts stands under it. */
function lowered(job: GameJob, row: PlayerGameRow) {
  if (row.mine?.status === "out") return 0.24;
  if (job.kind === "waitlist") return 0.15;
  if (job.kind === "moved") return 0.22;
  if (job.hero?.lineup?.label.startsWith("G")) return 0.15;
  return undefined;
}

/** Who is in is the widest fact, so it takes the wider column. */
function paired(facts: Fact[]) {
  const at = facts.findIndex(({ icon }) => icon === Users);
  const before = facts[at - 1];
  const who = facts[at];
  if (at % 2 === 1 && before && who) facts.splice(at - 1, 2, who, before);
  return facts;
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
  const goalie = !out && !!hero?.lineup?.label.startsWith("G");
  const seat =
    home.me?.kind === "goalie" ? hero?.counts?.goalies : hero?.counts?.skaters;
  const full = !!seat?.max && seat.in >= seat.max && answer !== "in";
  return (
    <>
      {hero && !out && !isPractice(game) && openNet(hero) && (
        <Notice tone="error">{NO_GOALIE} yet</Notice>
      )}
      <div
        className="stride-next__time"
        data-art={goalie || (row.waitlist && !out) ? "" : undefined}
        data-tour="player-game-time"
      >
        <Poster cap={lowered(job, row)} {...lead(job, row, home)} />
      </div>
      {row.waitlist && !out && (
        <div className="stride-next__say" data-tour="player-waiting">
          <Climb>
            {row.waitlist.place === 1
              ? "In with the next spot"
              : `In when ${plural(row.waitlist.place, row.waitlist.seat)} drop out`}
          </Climb>
        </div>
      )}
      <Facts
        items={paired([
          ...(goalie ? netFacts(job) : []),
          ...placeFacts(job, {
            arrive: out ? undefined : trip?.arrive,
            jersey: !out,
          }),
          ...(out || goalie ? [] : spotFact(row)),
          ...(row.waitlist && seat?.max
            ? [{ icon: Users, text: `${seat.in} of ${seat.max} in` }]
            : whoFact(job)),
          ...(out
            ? []
            : row.duties.map((duty) => ({
                sign: dutySign(duty),
                text: dutyWords(duty),
              }))),
        ]).slice(0, 6)}
      />
      {goalie && <MyCrease job={job} />}
      {row.waitlist && !out && <Gate game={game} place={row.waitlist.place} />}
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
            {tonight(job) &&
              answer === "in" &&
              !game.guest &&
              !row.waitlist &&
              !row.reconfirm &&
              !isPractice(game) && (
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
