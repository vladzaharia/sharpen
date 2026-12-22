import { Link } from "@tanstack/react-router";
import { useContext } from "react";
import { matchupName, OPPONENT_FALLBACK } from "../../../src/copy";
import { Crest, DayBlock, gameTime } from "../../brand";
import { playerPaths } from "../../routes";
import { Badge, Panel } from "../../ui";
import { useWorkspace } from "../../workspace";
import { CalendarTime } from "../calendar/row";
import type { PlayerGameRow, PlayerGames } from "./api";
import { GameDetailsLink, gamePlaceLink } from "./game-link";
import { ALL_TEAMS } from "./quick-settings";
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
  PlayerEmpty,
  playerSearch,
  previousTime,
  Reconfirm,
  TimeChangedBadge,
  useNow,
  WaitlistLine,
  weekday,
} from "./shared";

const _ALL = ALL_TEAMS.id;

/** Keep the game link and its controls separate keyboard targets. */
function GameItem({
  row,
  compact = false,
  score,
  children,
}: {
  row: PlayerGameRow;
  compact?: boolean;
  score?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const cancelled = row.state === "cancelled" || row.state === "postponed";
  const rail = !compact && needsAnswer(row);
  const date = dateShort(row.startsAt, row.timeZone);
  const place = gamePlaceLink(row, "games");
  return (
    <li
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
            ) : (
              <CalendarTime startsAt={row.startsAt} timeZone={row.timeZone} />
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
          <Reconfirm row={row} />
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
  const { guild } = useWorkspace();
  const now = useNow(useContext(GameClock));
  if (!data.games.length)
    return (
      <PlayerEmpty
        action={
          <Link
            className="button button--primary"
            to={playerPaths.schedule}
            search={playerSearch(guild)}
          >
            View calendar
          </Link>
        }
      >
        No games coming up.
      </PlayerEmpty>
    );
  const divider = data.divider;
  const before =
    divider === null
      ? data.games
      : data.games.filter((row) => row.startsAt < divider);
  const after =
    divider === null ? [] : data.games.filter((row) => row.startsAt >= divider);
  return (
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
            After{" "}
            {dateShort(addDays(divider, data.timeZone, -1), data.timeZone)}
          </li>
        ) : null}
        {after.map((row) => (
          <UpcomingRow key={row.id} row={row} compact now={now} />
        ))}
      </ul>
    </Panel>
  );
}
