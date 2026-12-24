import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  AlarmClock,
  Check,
  Clock3,
  Compass,
  Globe,
  Hourglass,
  Info,
  SquarePen,
  Trophy,
} from "lucide-react";
import { useState } from "react";
import {
  Action,
  Button,
  Climb,
  type Fact,
  type LateMinutes,
  LatePick,
  Notice,
  ScoreEntry,
  WasNow,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { NO_GOALIE, RUNNING_LATE, runningLateWords } from "../../../src/copy";
import { gameDateTime } from "../../../src/core/game-clock";
import { HERO_FROM_HOUR } from "../../../src/player/timing";
import { playerPaths } from "../../routes";
import { DetailsPlace } from "../../shell/place";
import { usePageDetail } from "../../use-page-search";
import { useWorkspace } from "../../workspace";
import { untilWords } from "../calendar/dates";
import { FindIceMain, useFindIce } from "../calendar/find-ice";
import { hereFact } from "../calendar/here";
import { Opened } from "../calendar/opened";
import { useHoldReturn } from "../calendar/return";
import { Puck } from "../calendar/signs";
import { dayAnd } from "../calendar/words";
import { gameQuery, type PlayerGameRow } from "./api";
import { usePlayerIdentity } from "./app";
import {
  calledOff,
  endedFor,
  inviteOver,
  isAhead,
  isOver,
  withDuties,
} from "./calendar-look";
import { CalendarGamePane } from "./calendar-pane";
import { dutySign } from "./duties";
import { GameAnswer } from "./game-answer";
import { GameDetailsLink } from "./game-link";
import { NoteModal } from "./game-reply";
import {
  ACTION,
  askedWho,
  DirectionsAction,
  inAction,
  placeFacts,
  spotFact,
  whoFact,
} from "./next/parts";
import { hereTimes, SUB_ASKED, SUB_ENDED, subDeadline } from "./next/sub-words";
import {
  dayWord,
  finalWords,
  isPractice,
  openNet,
  scoreOf,
  teamPaint,
} from "./next/words";
import {
  clock,
  clubSearch,
  dutyWords,
  NoShowBadge,
  opponentTeam,
  ordinal,
  ownTeam,
  previousTime,
  subSeat,
  useAnswerer,
} from "./shared";
import { AskLede, SubAnswer, useReplying } from "./sub-answer";
import { useTripOf } from "./trip";

const PLACE = {
  origin: "schedule",
  className: "cal-place rink-place-link",
} as const;

type Props = {
  row: PlayerGameRow;
  now: number;
  /** The game this one collides with, where the calendar has it. */
  near?: PlayerGameRow;
};

/** A game or practice of mine, opened in the calendar. */
export function CalendarGame({ row, now, near }: Props) {
  if (calledOff(row)) return <CalledOff row={row} now={now} />;
  if (isOver(row, now)) return <Done row={row} now={now} />;
  if (row.guest) return <Guest row={row} now={now} near={near} />;
  return <Ahead row={row} now={now} near={near} />;
}

const detailsWords = (row: PlayerGameRow) =>
  isPractice(row) ? "Practice details" : "Game details";

function DetailsLink({
  row,
  main,
  words = detailsWords(row),
}: {
  row: PlayerGameRow;
  main?: boolean;
  words?: string;
}) {
  return (
    <GameDetailsLink
      guide
      origin="schedule"
      gameId={row.id}
      className={
        main
          ? buttonClass({ variant: "primary", size: "big", wide: true })
          : ACTION
      }
    >
      {main ? words : inAction(<Info aria-hidden />, words)}
    </GameDetailsLink>
  );
}

function CalledOff({ row, now }: Props) {
  const postponed = row.state === "postponed";
  const look = useFindIce();
  return (
    <Opened
      lines={[postponed ? "Postponed" : "Cancelled"]}
      cap={0.17}
      width={1}
      place={placeFacts({ game: row }, PLACE)}
      mine={postponed && <Climb>No new time yet</Climb>}
      answer={
        <>
          {look ? <FindIceMain look={look} /> : <DetailsLink row={row} main />}
        </>
      }
      actions={
        <>
          {look && <DetailsLink row={row} />}
          <DetailsPlace />
        </>
      }
    >
      <CalendarGamePane row={row} now={now} />
    </Opened>
  );
}

function Done({ row, now }: Props) {
  const { guild } = useWorkspace();
  const score = scoreOf(row);
  const { lede, lines, say } = finalWords(row, now);
  return (
    <Opened
      board={
        score && (
          <div className="cal-board">
            <ScoreEntry
              readOnly
              value={score}
              home={{ ...ownTeam(row), paint: teamPaint(row.teamColor) }}
              away={{
                ...opponentTeam(row),
                paint: teamPaint(row.opponentColor),
              }}
            />
          </div>
        )
      }
      lede={lede}
      lines={lines}
      cap={0.15}
      aside={untilWords(row.startsAt, row.endsAt, row.timeZone)}
      facts={[
        ...(score && lines[0] !== "Final"
          ? [{ sign: <Puck />, text: lines.join(", ") }]
          : []),
        ...placeFacts({ game: row }, PLACE),
        ...(score
          ? [
              {
                icon: Clock3,
                text: untilWords(row.startsAt, row.endsAt, row.timeZone),
              },
            ]
          : []),
      ]}
      mine={
        <>
          {say && <Climb>{say}</Climb>}
          {row.mark && <NoShowBadge />}
        </>
      }
      answer={
        <DetailsLink row={row} main words={score ? "The recap" : undefined} />
      }
      actions={
        <>
          {!isPractice(row) && (
            <Link
              className={ACTION}
              to={playerPaths.games}
              search={clubSearch(guild, { segment: "results" })}
            >
              {inAction(<Trophy aria-hidden />, "Results")}
            </Link>
          )}
          <DetailsPlace />
        </>
      }
    >
      <CalendarGamePane row={row} now={now} />
    </Opened>
  );
}

/** A game of another team I was asked to sub for, or do. */
function Guest({ row, now, near }: Props) {
  const { close } = usePageDetail("replyGame");
  const findIce = useFindIce();
  const [gone, setGone] = useState<{
    askId: string;
    how: "taken" | "closed";
  } | null>(null);
  const { guest, startsAt, timeZone } = row;
  const askId = guest?.state === "asked" ? guest.askId : undefined;
  const replying = useReplying(askId);
  const trip = useTripOf()(row);
  const ended =
    endedFor(gone, askId) ??
    (guest && !replying && inviteOver(guest, now) ? "closed" : null);
  if (!guest) return null;
  if (ended)
    return (
      <Opened
        lines={SUB_ENDED[ended]}
        cap={0.26}
        width={1}
        place={placeFacts({ game: row }, PLACE)}
        answer={
          <Button variant="primary" size="big" wide onClick={close}>
            <Check aria-hidden /> Got it
          </Button>
        }
        actions={
          findIce && (
            <Action sign={<Compass aria-hidden />} onClick={findIce}>
              Find ice
            </Action>
          )
        }
      />
    );
  const asked = guest.state === "asked" && isAhead(row, now) ? guest : null;
  const seat = guest.state === "closed" ? null : subSeat(guest);
  const here = asked && hereTimes(asked, startsAt, timeZone, false).deadline;
  return (
    <Opened
      {...(asked
        ? {
            lede: <AskLede ask={{ ...asked, game: row }} now={now} />,
            lines: SUB_ASKED,
          }
        : {
            lede: dayAnd(dayWord(startsAt, now, timeZone), "Subbing"),
            lines: [clock(startsAt, timeZone)],
          })}
      aside={untilWords(row.startsAt, row.endsAt, timeZone)}
      place={placeFacts({ game: row }, { ...PLACE, arrive: trip?.arrive })}
      who={asked ? askedWho(asked) : []}
      facts={[
        ...(seat ? spotFact({ ...row, spot: row.spot ?? seat }) : []),
        ...(asked?.turnEnded
          ? [{ icon: Hourglass, text: subDeadline(asked, now, timeZone) }]
          : []),
        ...(here ? [{ icon: Globe, text: here }] : []),
        ...hereFact(row.startsAt, row.timeZone),
      ]}
      mine={
        asked?.turnEnded && (
          <Climb>Your turn ended. The spot is still open.</Climb>
        )
      }
      answer={
        asked && (
          <SubAnswer
            ask={asked}
            game={row}
            now={now}
            onEnd={(how) => setGone(how && { askId: asked.askId, how })}
            joined={close}
          />
        )
      }
      actions={
        <>
          {!asked && <DetailsLink row={row} />}
          <DirectionsAction rink={row.rink} />
          <DetailsPlace />
        </>
      }
    >
      <CalendarGamePane row={row} now={now} near={near} />
    </Opened>
  );
}

/** What stands at poster size over my own game, before it is over. */
function lead(row: PlayerGameRow, now: number) {
  const { startsAt, timeZone } = row;
  const status = row.mine?.status;
  if (startsAt <= now) return { lines: ["On the ice"], cap: 0.16 };
  const lines = [clock(startsAt, timeZone)];
  if (row.reconfirm)
    return { lede: <WasNow was={previousTime(row)} now="" />, lines };
  const said =
    row.clash && row.clashWith && status !== "out"
      ? `with ${row.clashWith.name.split(" vs ")[0]} at ${clock(row.clashWith.startsAt, timeZone)}`
      : row.waitlist && status !== "out"
        ? `${ordinal(row.waitlist.place)} on the ${row.waitlist.seat} waitlist`
        : status === "in"
          ? "You’re in"
          : status === "maybe"
            ? "Maybe"
            : status === "out"
              ? "You’re out"
              : "In or out?";
  return { lede: dayAnd(dayWord(startsAt, now, timeZone), said), lines };
}

function Ahead({ row: game, now, near }: Props) {
  const { guild } = useWorkspace();
  const { data: me } = usePlayerIdentity();
  const more = useQuery(gameQuery(guild, game.id));
  useHoldReturn(more.isLoading);
  const hero = more.data?.hero;
  const answerer = useAnswerer(game);
  const { row, isBusy, runningLate, onTime } = answerer;
  const [panel, setPanel] = useState<"late" | "note" | null>(null);
  const [minutes, setMinutes] = useState<LateMinutes | null>(null);
  const trip = useTripOf()(game);
  const status = row.mine?.status;
  const out = status === "out";
  const open = isAhead(row, now);
  const seat =
    me?.kind === "goalie" ? hero?.counts?.goalies : hero?.counts?.skaters;
  const full = !!seat?.max && seat.in >= seat.max && status !== "in";
  const local = gameDateTime(now, row.timeZone);
  const lateOpen =
    open &&
    !row.reconfirm &&
    status === "in" &&
    local
      .toPlainDate()
      .equals(gameDateTime(row.startsAt, row.timeZone).toPlainDate()) &&
    local.hour >= HERO_FROM_HOUR;
  const late = row.mine?.runningLate;
  const who = whoFact({ game: row, hero });
  const kept = withDuties<Fact>(
    [
      ...placeFacts(
        { game: row, hero },
        { ...PLACE, arrive: out ? undefined : trip?.arrive },
      ),
      ...hereFact(row.startsAt, row.timeZone),
      ...(out ? [] : spotFact(row)),
    ],
    out
      ? []
      : row.duties.map((duty) => ({
          sign: dutySign(duty),
          text: dutyWords(duty),
        })),
    who,
  );
  const facts = kept.filter((fact) => !who.includes(fact));
  return (
    <Opened
      {...lead(row, now)}
      aside={untilWords(row.startsAt, row.endsAt, row.timeZone)}
      place={facts.slice(0, 1)}
      who={kept.filter((fact) => who.includes(fact))}
      facts={facts.slice(1)}
      mine={
        hero &&
        open &&
        !out &&
        !isPractice(game) &&
        openNet(hero) && <Notice tone="error">{NO_GOALIE} yet</Notice>
      }
      answer={
        <>
          {panel === "late" ? (
            <>
              <LatePick
                value={
                  late ? ((late.minutes ?? null) as LateMinutes | null) : 0
                }
                pending={isBusy("running-late") ? minutes : null}
                onChange={(next) => {
                  setMinutes(next);
                  void (next === 0 ? onTime() : runningLate(next));
                }}
              />
              <div className="cal-late">
                <p>Captains and Alternates see it</p>
                <Button variant="primary" onClick={() => setPanel(null)}>
                  Done
                </Button>
              </div>
            </>
          ) : (
            open && (
              <GameAnswer
                row={game}
                answerer={answerer}
                now={now}
                full={full}
              />
            )
          )}
        </>
      }
      actions={
        <>
          {open && status && (
            <Action
              sign={<SquarePen aria-hidden />}
              aria-haspopup="dialog"
              onClick={() => setPanel("note")}
            >
              {row.mine?.note ? "Edit note" : "Add note"}
            </Action>
          )}
          <DirectionsAction rink={row.rink} />
          {lateOpen && panel !== "late" && (
            <Action
              sign={<AlarmClock aria-hidden />}
              onClick={() => setPanel("late")}
            >
              {late ? runningLateWords(late.minutes) : RUNNING_LATE}
            </Action>
          )}
          <DetailsLink row={row} />
          <DetailsPlace />
        </>
      }
    >
      {panel === "note" && (
        <NoteModal row={row} onClose={() => setPanel(null)} />
      )}
      <CalendarGamePane
        row={row}
        now={now}
        hero={hero}
        who={more.data?.whoIsIn}
        trip={trip}
        near={near}
      />
    </Opened>
  );
}
