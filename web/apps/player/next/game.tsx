import { useQuery } from "@tanstack/react-query";
import { AlarmClock, SquarePen, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Action,
  Actions,
  Climb,
  Crest,
  type Fact,
  Facts,
  Foot,
  Poster,
  WasNow,
} from "../../../../packages/ui/src";
import { posterShape } from "../../../../packages/ui/src/poster-shape";
import { shortLateWords, waitlistLine } from "../../../../src/copy";
import { dutySign } from "../../../duty-sign";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { useWorkspace } from "../../../workspace";
import { AnswersContext, useAnswersOf } from "../answers";
import { gameQuery, type PlayerGameRow } from "../api";
import { GameAnswer } from "../game-answer";

import { GameDetailsLink } from "../game-link";
import { NoteModal } from "../game-reply";
import type { GameJob } from "../jobs";
import { Late, LateSign, lateSign, useReturnFocus } from "../late";
import {
  ANSWER_WORDS,
  clock,
  dutyWords,
  ordinal,
  ownTeam,
  previousTime,
  standingWords,
  subSeat,
  useAnswerer,
  waitlistPromise,
} from "../shared";
import { SubSeatAnswer } from "../sub-answer";
import { lateBy } from "../trip";
import { type Home, type Look, useHome } from "./context";
import { MyCrease } from "./crease";
import { Gate } from "./gate";
import { NightPane } from "./night";
import { NoGoalie } from "./no-goalie";
import {
  ACTION,
  AtRink,
  crestOf,
  DirectionsAction,
  gameLine,
  inAction,
  LaterAction,
  myPaint,
  netFacts,
  placeFacts,
  roomOf,
  sixFacts,
  spotFact,
  whoFact,
} from "./parts";
import {
  askWords,
  dayWord,
  isPractice,
  leaveWords,
  leftWords,
  nameOf,
  openNet,
  rinkParts,
  teamPaint,
  there,
  timeParts,
} from "./words";

const tonight = ({ hero }: GameJob) => !!hero && hero.stage === "day";

/** Whether the hour at poster size is the puck drop, which then needs no clock above it. */
function hourLeads(job: GameJob, row: PlayerGameRow, home: Home) {
  if (!tonight(job) || row.mine?.status === "out") return false;
  if (job.kind === "moved" || (job.kind === "waitlist" && job.game.waitlist))
    return false;
  if (!row.mine && !row.guest) return true;
  const trip = home.tripOf(row);
  return !trip || (there(row, trip.arrive, home.now) && !roomOf(job));
}

/** The lines of a game that is ahead, in each of its moments. */
export function gameLook(job: GameJob, home: Home): Look {
  const { game } = job;
  const day = dayWord(game.startsAt, home.now, game.timeZone);
  const answer = game.guest ? "in" : game.mine?.status;
  const trip = home.tripOf(game);
  const leave = trip && !there(game, trip.arrive, home.now) && trip.leave;
  const paint =
    answer === "out"
      ? "steel"
      : isPractice(game)
        ? myPaint(game, home.me)
        : game.guest
          ? teamPaint(game.teamColor)
          : tonight(job)
            ? "accent"
            : teamPaint(game.opponentColor);
  const line = gameLine(game, undefined, home.data.teams);
  // The tour's "Game time" is the puck drop, not the hour to leave under it.
  const opened = {
    ...line,
    fact: hourLeads(job, game, home) ? undefined : (
      <span data-tour="player-game-time">{line.fact}</span>
    ),
  };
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
      shut: { sign, ...askWords(game, home.now, "moved") },
      opened: gameLine(game, day, home.data.teams),
    };
  if (job.kind === "waitlist" && game.waitlist)
    return {
      paint,
      shut: {
        sign,
        name: waitlistLine(game.waitlist.place),
        fact: `${day} ${time}`,
      },
      opened,
    };
  if (!answer)
    return {
      paint,
      shut: { sign, ...askWords(game, home.now, "answer") },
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
      fact: (!game.guest && standingWords(game)) || ANSWER_WORDS[answer],
    },
    opened,
  };
}

/** What stands at poster size: the one thing to know about the game right now. */
function lead(job: GameJob, row: PlayerGameRow, home: Home) {
  const { game } = job;
  const { startsAt, timeZone } = game;
  const day = dayWord(startsAt, home.now, timeZone);
  const { time, suffix, zone } = rinkParts(startsAt, timeZone);
  const away = zone ?? undefined;
  const half = [suffix, zone].filter(Boolean).join(" ");
  if (row.mine?.status === "out") {
    // As tall as the hour it stands for, so the answer under it keeps its place.
    const lines = ["Out"];
    const hour = posterShape([
      tonight(job)
        ? timeParts(home.tripOf(job.game)?.leave ?? startsAt, timeZone).time
        : day,
    ]);
    return {
      lede: day,
      lines,
      // Its letters stand a hair closer than they add up.
      width: Math.min(1, (0.978 * posterShape(lines).run) / hour.run),
    };
  }
  if (job.kind === "waitlist" && game.waitlist)
    return {
      lede: game.waitlist.seat === "goalie" ? "Goalie waitlist" : "Waitlist",
      lines: [ordinal(game.waitlist.place)],
    };
  if (job.kind === "moved")
    return {
      lede: (
        <span className="stride-next__was">
          <WasNow was={previousTime(game)} now="" />
        </span>
      ),
      // A moved time says which half of the day it is.
      lines: [clock(startsAt, timeZone)],
      unit: away,
    };
  if (!row.mine && !game.guest)
    return tonight(job)
      ? { lede: "In or out?", lines: [time], unit: half }
      : { lede: "In or out?", lines: [day] };
  const trip = home.tripOf(row);
  const arrived = !!trip && there(row, trip.arrive, home.now);
  if (trip && !arrived)
    return {
      // The hour under it has already moved by what I said.
      lede: lateBy(row)
        ? `Leave, ${shortLateWords(lateBy(row))}`
        : leaveWords(trip.leave, home.now, game.timeZone),
      lines: [timeParts(trip.leave, timeZone).time],
      unit: away,
    };
  return {
    lede: (
      <>
        <span>
          {isPractice(game) ? "On the ice" : "Puck drop"} in{" "}
          {leftWords(startsAt - home.now, home.now, timeZone)}
        </span>
        {game.guest?.state === "accepted" && (
          <small>Subbing, {subSeat(game.guest).toLowerCase()}</small>
        )}
      </>
    ),
    // Once I am there, the room is where to go.
    lines: [(arrived && roomOf(job)) || (tonight(job) ? time : day)],
    unit: hourLeads(job, row, home) ? half : undefined,
  };
}

/** The share of the screen that the numeral may take, where more than the facts stands under it. */
function lowered(job: GameJob, row: PlayerGameRow) {
  if (row.mine?.status === "out") return undefined;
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

/** The waitlist line, with whoever goes on before me where "Who's in" names them to me. */
function Waiting({
  game,
  waitlist,
}: {
  game: PlayerGameRow;
  waitlist: NonNullable<PlayerGameRow["waitlist"]>;
}) {
  const { guild } = useWorkspace();
  const who = useQuery(gameQuery(guild, game.id)).data?.whoIsIn;
  const key = waitlist.seat === "goalie" ? "goalieWaitlist" : "waitlist";
  const ahead = (
    who?.groups.find((group) => group.key === key)?.rows ?? []
  ).filter((row) => (row.place ?? waitlist.place) < waitlist.place);
  return (
    <div className="stride-next__say" data-tour="player-waiting">
      <Climb>
        {waitlistPromise(waitlist)}
        {ahead.length > 0 && (
          <small>Behind {ahead.map((row) => row.name).join(", ")}</small>
        )}
      </Climb>
    </div>
  );
}

/** That the waitlist let me in, told on the first look at it on this device. */
function MovedUp({ mark }: { mark: string }) {
  const [news] = useState(() => !localStorage.getItem(mark));
  useEffect(() => localStorage.setItem(mark, "1"), [mark]);
  return news ? (
    <div className="stride-next__say">
      <Climb>You’re in</Climb>
    </div>
  ) : null;
}

export function GameBody(props: { job: GameJob; turn: Turn }) {
  return (
    <AnswersContext.Provider value={useAnswersOf(props.job.game)}>
      <GameCard {...props} />
    </AnswersContext.Provider>
  );
}

function GameCard({ job, turn }: { job: GameJob; turn: Turn }) {
  const home = useHome();
  const { game, hero } = job;
  const answerer = useAnswerer(game, "heard");
  const { row } = answerer;
  const [panel, setPanel] = useState<"late" | "note" | null>(null);
  const back = useReturnFocus();
  const answer = game.guest ? "in" : row.mine?.status;
  const out = answer === "out";
  const trip = home.tripOf(row);
  const goalie = !out && !!hero?.lineup?.label.startsWith("G");
  const seat =
    home.me?.kind === "goalie" ? hero?.counts?.goalies : hero?.counts?.skaters;
  const noGoalie = !!hero && !out && !isPractice(game) && openNet(hero);
  const full = !!seat?.max && seat.in >= seat.max && answer !== "in";
  const factsOf = (out: boolean) =>
    sixFacts(
      [
        ...(goalie ? netFacts(job) : []),
        ...placeFacts(job, {
          arrive:
            out || !trip || there(row, trip.arrive, home.now)
              ? undefined
              : trip.arrive,
          jersey: !out,
          // At poster size already.
          room: !(trip && there(row, trip.arrive, home.now)),
        }),
      ],
      out || goalie ? [] : spotFact(row),
      out
        ? []
        : row.duties.map((duty) => ({
            sign: dutySign(duty),
            text: dutyWords(duty),
          })),
      row.waitlist && seat?.max
        ? [{ icon: Users, text: `${seat.in} of ${seat.max} in` }]
        : whoFact(job),
    );
  const shown = factsOf(out);
  // What an Out takes away leaves its lines free: the answer keeps its place.
  const most = useRef(0);
  most.current = Math.max(most.current, factsOf(false).length);
  const free = Array.from({ length: most.current - shown.length }, () => ({
    text: <span />,
  }));
  return (
    <>
      {noGoalie && <NoGoalie />}
      <div
        className="stride-next__time"
        data-art={goalie || (row.waitlist && !out) ? "" : undefined}
        data-tour="player-game-time"
      >
        <Poster cap={lowered(job, row)} {...lead(job, row, home)} />
        <AtRink game={game} />
      </div>
      {row.waitlist && !out && <Waiting game={game} waitlist={row.waitlist} />}
      {!!row.mine?.movedUpAt && game.state === "scheduled" && (
        <MovedUp
          key={row.mine.movedUpAt}
          mark={`sharpen:moved-up:${game.id}:${row.mine.movedUpAt}`}
        />
      )}
      <Facts items={[...paired(shown), ...free]} />
      {goalie && <MyCrease job={job} />}
      {row.waitlist && !out && <Gate game={game} place={row.waitlist.place} />}
      {panel === "late" ? (
        <Late
          key={job.id}
          className="stride-next__foot"
          answerer={answerer}
          close={() => {
            back.want();
            setPanel(null);
          }}
        />
      ) : (
        <Foot className="stride-next__foot">
          {game.guest?.state === "accepted" && (
            <SubSeatAnswer
              seat={game.guest}
              game={game}
              now={home.now}
              left={async () => false}
            />
          )}
          {!game.guest && (
            <GameAnswer
              row={game}
              now={home.now}
              answerer={answerer}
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
                  ref={back.opener}
                  sign={<AlarmClock aria-hidden />}
                  onClick={() => setPanel("late")}
                >
                  <LateSign words={lateSign(row)} />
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
                {inAction(crestOf(game), "Game")}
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
