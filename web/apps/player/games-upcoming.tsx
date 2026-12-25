import { Temporal } from "@js-temporal/polyfill";
import { CalendarX } from "lucide-react";
import { useState } from "react";
import { Group } from "../../../packages/ui/src";
import { intoView } from "../../../packages/ui/src/in-view";
import { paintProps } from "../../../packages/ui/src/paint";
import { wearOf } from "../../../packages/ui/src/wear";
import { matchupName } from "../../../src/copy";
import { awayZone, weekdayOf } from "../../../src/core/game-clock";
import { Crest } from "../../brand";
import { Styles } from "../../shell/styles";
import { Button, Panel } from "../../ui";
import type { DayLook } from "../calendar/model";
import { CalendarTime } from "../calendar/row";
import { Cone } from "../calendar/signs";
import { waitsOf } from "../calendar/waits";
import aboveStyles from "../calendar/week-above.css?url";
import { WeekBoard } from "../calendar/week-board";
import boardStyles from "../calendar/week-board.css?url";
import { gamePlan, onDay, weekAhead } from "../calendar/week-marks";
import type { PlayerGameRow, PlayerGames } from "./api";
import { calledOff, gameLook, isAhead } from "./calendar-look";
import { GameAnswer } from "./game-answer";
import { GameDetailsLink } from "./game-link";
import { PlaceLine, versusOf } from "./games-lead";
import { isPractice, teamPaint, timeParts } from "./next/words";
import {
  ANSWER_WORDS,
  addDays,
  DutyLine,
  dateShort,
  dayKey,
  dayNumber,
  GuestGame,
  monthName,
  needsAnswer,
  opponentTeam,
  useAnswerer,
  weekday,
} from "./shared";

/** The big number of a day, with its month once that is another one. */
function Day({ row, now }: { row: PlayerGameRow; now: number }) {
  const { startsAt, timeZone } = row;
  const month = monthName(startsAt, timeZone);
  return (
    <time
      className="player-game__day"
      dateTime={dayKey(startsAt, timeZone)}
      title={dateShort(startsAt, timeZone)}
    >
      <small>
        {month === monthName(now, timeZone)
          ? weekday(startsAt, timeZone)
          : month}
      </small>
      <b>{dayNumber(startsAt, timeZone)}</b>
    </time>
  );
}

/** When it starts, struck through once it is off. Another zone says both clocks. */
function When({ row }: { row: PlayerGameRow }) {
  const { startsAt, timeZone } = row;
  const { time, suffix } = timeParts(startsAt, timeZone);
  const Time = calledOff(row) ? "s" : "span";
  return (
    <span className="player-game__when">
      <Time>
        {time}
        <small>{suffix}</small>
      </Time>
      {!calledOff(row) &&
        awayZone(startsAt, timeZone, Temporal.Now.timeZoneId()) && (
          <CalendarTime startsAt={startsAt} timeZone={timeZone} visitorOnly />
        )}
    </span>
  );
}

/** What stands under the matchup. An answer that the control beside it shows is not said twice. */
function said(look: DayLook, row: PlayerGameRow, answered: boolean) {
  if (look.off)
    return [
      { sign: <CalendarX aria-hidden />, text: look.off, waits: undefined },
    ];
  const own: string[] = Object.values(ANSWER_WORDS);
  return (look.states ?? []).filter(
    ({ text }) =>
      !(answered && own.includes(text)) &&
      !(row.guest && !answered && text !== "Can you sub?"),
  );
}

/** One game to come. The answer always stands at the row's end, or across its foot where the
 * row is narrow. */
function UpcomingRow({
  row,
  compact,
  now,
  teams,
}: {
  row: PlayerGameRow;
  compact: boolean;
  now: number;
  teams: boolean;
}) {
  const answerer = useAnswerer(row);
  const look = gameLook(answerer.row, now);
  const ahead = isAhead(row, now);
  const answers = !row.guest && ahead && !compact;
  const states = said(look, row, answers);
  const paint = calledOff(row)
    ? "steel"
    : teamPaint(isPractice(row) ? row.teamColor : row.opponentColor);
  return (
    <li
      data-game={row.id}
      data-bar={
        waitsOf(look) ??
        (ahead && !compact && needsAnswer(answerer.row) ? "answer" : undefined)
      }
      data-wear={wearOf(row.id)}
      data-off={look.off ? "" : undefined}
      className="player-game"
    >
      <Day row={row} now={now} />
      <span className="player-game__tile" aria-hidden {...paintProps(paint)}>
        {isPractice(row) ? (
          <Cone />
        ) : (
          <Crest team={opponentTeam(row)} size={38} decorative />
        )}
      </span>
      <span className="player-game__says">
        <GameDetailsLink
          className="player-game__open"
          origin="games"
          gameId={row.id}
        >
          {versusOf(row)}
        </GameDetailsLink>
        <span className="player-game__meta">
          {teams && <span>{row.teamName}</span>}
          {(row.place || row.rink) && !look.off && (
            <span>
              <PlaceLine game={row} />
            </span>
          )}
        </span>
        {(states.length > 0 || (!compact && row.duties.length > 0)) && (
          <span className="player-game__states">
            {states.map(({ sign, text, waits }) => (
              <span key={text} data-waits={waits}>
                {sign} {text}
              </span>
            ))}
            {!look.off &&
              !compact &&
              row.duties.map((duty) => (
                <DutyLine duty={duty} key={duty} as="span" />
              ))}
          </span>
        )}
      </span>
      <When row={row} />
      {row.guest && !look.off ? (
        <div className="player-game__answer">
          <GuestGame row={row} />
        </div>
      ) : (
        answers && (
          <div className="player-game__answer">
            <GameAnswer
              row={row}
              now={now}
              answerer={answerer}
              label={`Your answer for ${matchupName(row.teamName, row)}, ${dateShort(row.startsAt, row.timeZone)}`}
            />
          </div>
        )
      )}
    </li>
  );
}

export function Upcoming({
  data,
  now,
  lead,
}: {
  data: PlayerGames;
  now: number;
  /** Leads the page above, so the whole list leaves it out. */
  lead?: PlayerGameRow;
}) {
  const zone = data.timeZone;
  const plans = data.games.map((row) => ({ row, plan: gamePlan(row, now) }));
  const week = weekAhead(
    plans.map(({ plan }) => plan),
    now,
    zone,
  );
  // One day of the week, chosen on the board. Another week starts whole.
  const [picked, setPicked] = useState({ first: "", day: "" });
  const only = week && picked.first === week.first ? picked.day : "";
  const setOnly = (day: string) => setPicked({ first: week?.first ?? "", day });
  const games =
    week && only
      ? plans
          .filter(({ plan }) => onDay(plan, only, week.first, zone))
          .map(({ row }) => row)
      : data.games.filter((row) => row.id !== lead?.id);
  const teams = data.teams.length > 1;
  const divider = only ? null : data.divider;
  const before =
    divider === null ? games : games.filter((row) => row.startsAt < divider);
  const after =
    divider === null ? [] : games.filter((row) => row.startsAt >= divider);
  function choose({ key }: { key: string }) {
    const found = plans.find(({ plan }) => plan.key === key);
    if (!found || !week) return;
    if (only && !onDay(found.plan, only, week.first, zone)) setOnly("");
    // The row is drawn once a chosen day has let it back.
    requestAnimationFrame(() => {
      const item = document.querySelector<HTMLElement>(
        `:is(.player-games__list > li, .player-lead)[data-game="${CSS.escape(found.row.id)}"]`,
      );
      if (!item) return;
      intoView(item);
      item.querySelector<HTMLElement>("a")?.focus({ preventScroll: true });
    });
  }
  const list = games.length > 0 && (
    <Panel className="player-games__panel">
      <ul
        className="player-rows player-games__list"
        aria-label="Upcoming games"
      >
        {before.map((row) => (
          <UpcomingRow
            key={row.id}
            row={row}
            compact={false}
            now={now}
            teams={teams}
          />
        ))}
        {divider !== null && after.length ? (
          <li className="player-divider" aria-label="Further out">
            After {dateShort(addDays(divider, zone, -1), zone)}
          </li>
        ) : null}
        {after.map((row) => (
          <UpcomingRow key={row.id} row={row} compact now={now} teams={teams} />
        ))}
      </ul>
    </Panel>
  );
  return (
    <>
      <Styles href={aboveStyles} />
      {week && (
        <div className="calendar-week-above">
          <Styles href={boardStyles} />
          <WeekBoard
            days={week.days}
            chosen={null}
            day={only || null}
            choose={choose}
            chooseDay={(day) => setOnly(day === only ? "" : day)}
          />
        </div>
      )}
      {only ? (
        <Group
          name={
            games.length ? (
              weekdayOf(only, true)
            ) : (
              <span role="status">Nothing on {weekdayOf(only, true)}</span>
            )
          }
          action={
            <Button
              variant="quiet"
              className="calendar-week-above__back"
              onClick={() => setOnly("")}
            >
              All games
            </Button>
          }
        >
          {list}
        </Group>
      ) : (
        list
      )}
    </>
  );
}
