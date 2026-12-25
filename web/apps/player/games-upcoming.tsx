import { Temporal } from "@js-temporal/polyfill";
import { useContext, useState } from "react";
import { Group } from "../../../packages/ui/src";
import { intoView } from "../../../packages/ui/src/in-view";
import { wearOf } from "../../../packages/ui/src/wear";
import { matchupName, OPPONENT_FALLBACK } from "../../../src/copy";
import { awayZone, weekdayOf } from "../../../src/core/game-clock";
import { Crest, DayBlock, gameTime } from "../../brand";
import { Styles } from "../../shell/styles";
import { Badge, Button, Panel } from "../../ui";
import { CalendarTime } from "../calendar/row";
import { type Waits, waitsOf } from "../calendar/waits";
import aboveStyles from "../calendar/week-above.css?url";
import { WeekBoard } from "../calendar/week-board";
import boardStyles from "../calendar/week-board.css?url";
import { gamePlan, onDay, weekAhead } from "../calendar/week-marks";
import type { PlayerGameRow, PlayerGames } from "./api";
import { gameLook } from "./calendar-look";
import { GameAnswer } from "./game-answer";
import { GameDetailsLink, gamePlaceLink } from "./game-link";
import {
  AnswerBlock,
  addDays,
  clock,
  DutyLine,
  dateShort,
  dayKey,
  dayNumber,
  GameClock,
  GuestGame,
  monthName,
  needsAnswer,
  opponentTeam,
  ownTeam,
  previousTime,
  TimeChangedBadge,
  useAnswerer,
  useNow,
  WaitlistLine,
  weekday,
} from "./shared";

/** Keep the game link and its controls separate keyboard targets. */
function GameItem({
  row,
  compact = false,
  score,
  bar,
  children,
}: {
  row: PlayerGameRow;
  compact?: boolean;
  score?: React.ReactNode;
  bar?: Waits;
  children?: React.ReactNode;
}) {
  const cancelled = row.state === "cancelled" || row.state === "postponed";
  /* The rail marks what else waits; a bar already says "In or out?". */
  const rail = !compact && !bar && needsAnswer(row);
  const date = dateShort(row.startsAt, row.timeZone);
  const place = gamePlaceLink(row);
  return (
    <li
      data-game={row.id}
      data-bar={bar}
      data-wear={wearOf(row.id)}
      className={`player-game${rail ? " player-game--rail" : ""}${cancelled || compact ? " player-game--quiet" : ""}`}
    >
      <div className="player-tv-row">
        <GameDetailsLink
          className="player-teams player-tv"
          origin="games"
          gameId={row.id}
        >
          <time
            className="player-tv__day"
            dateTime={dayKey(row.startsAt, row.timeZone)}
            title={date}
          >
            <DayBlock
              weekday={weekday(row.startsAt, row.timeZone)}
              date={dayNumber(row.startsAt, row.timeZone)}
            />
            {monthName(row.startsAt, row.timeZone)}
          </time>
          <span className="player-tv__match">
            <span className="player-tv__side">
              <Crest team={ownTeam(row)} size={22} decorative />
              <b>
                {row.kind === "practice"
                  ? matchupName(row.teamName, row)
                  : row.teamName}
              </b>
            </span>
            {row.kind !== "practice" && (
              <>
                <span className="player-tv__vs">vs</span>
                <span className="player-tv__side">
                  <Crest team={opponentTeam(row)} size={22} decorative />
                  <b>{row.opponent || OPPONENT_FALLBACK}</b>
                </span>
              </>
            )}
          </span>
        </GameDetailsLink>
        <span className="player-tv__when">
          {score ??
            (cancelled ? (
              <s>{clock(row.startsAt, row.timeZone)}</s>
            ) : awayZone(
                row.startsAt,
                row.timeZone,
                Temporal.Now.timeZoneId(),
              ) ? (
              <CalendarTime startsAt={row.startsAt} timeZone={row.timeZone} />
            ) : (
              <span className="calendar-time">
                {clock(row.startsAt, row.timeZone)}
              </span>
            ))}
          {!place && row.place && (
            <span className="player-tv__place">{row.place}</span>
          )}
        </span>
        {place && <span className="player-tv__place">{place}</span>}
      </div>
      {cancelled ? (
        <Badge>{row.state === "cancelled" ? "Cancelled" : "Postponed"}</Badge>
      ) : (
        children
      )}
    </li>
  );
}

/** A game that moved is answered with the same control as on Next. */
function Moved({ row, now }: { row: PlayerGameRow; now: number }) {
  return <GameAnswer row={row} now={now} answerer={useAnswerer(row)} />;
}

function UpcomingRow({
  row,
  compact,
  now,
}: {
  row: PlayerGameRow;
  compact: boolean;
  now: number;
}) {
  const stage = gameTime({ ...row, now, practice: row.kind === "practice" });
  const underway = stage.stage === "started" || stage.stage === "ended";
  const showNotes =
    row.reconfirm ||
    row.previousStartsAt ||
    row.waitlist ||
    row.duties.length > 0;
  return (
    <GameItem
      row={row}
      compact={compact}
      bar={waitsOf(gameLook(row, now))}
      score={underway ? <b>{stage.label}</b> : null}
    >
      {!compact && showNotes ? (
        <div className="player-game__notes">
          {row.reconfirm ? <TimeChangedBadge /> : null}
          {row.previousStartsAt ? <s>was {previousTime(row)}</s> : null}
          <WaitlistLine row={row} />
          {row.duties.map((duty) => (
            <DutyLine duty={duty} key={duty} as="span" />
          ))}
        </div>
      ) : null}
      {row.guest ? (
        <GuestGame row={row} />
      ) : !compact && stage.stage === "scheduled" ? (
        row.reconfirm ? (
          <Moved row={row} now={now} />
        ) : (
          <AnswerBlock
            row={row}
            label={`Your answer for ${matchupName(row.teamName, row)}, ${dateShort(row.startsAt, row.timeZone)}`}
          />
        )
      ) : null}
    </GameItem>
  );
}

export function Upcoming({ data }: { data: PlayerGames }) {
  const now = useNow(useContext(GameClock));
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
      : data.games;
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
        `.player-games__list > [data-game="${CSS.escape(found.row.id)}"]`,
      );
      if (!item) return;
      intoView(item);
      item.querySelector<HTMLElement>("a")?.focus({ preventScroll: true });
    });
  }
  const list = (
    <Panel className="player-games__panel">
      <ul
        className="player-rows player-games__list"
        aria-label="Upcoming games"
      >
        {before.map((row) => (
          <UpcomingRow key={row.id} row={row} compact={false} now={now} />
        ))}
        {divider !== null && after.length ? (
          <li className="player-divider" aria-label="Further out">
            After {dateShort(addDays(divider, zone, -1), zone)}
          </li>
        ) : null}
        {after.map((row) => (
          <UpcomingRow key={row.id} row={row} compact now={now} />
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
          {games.length > 0 && list}
        </Group>
      ) : (
        list
      )}
    </>
  );
}
