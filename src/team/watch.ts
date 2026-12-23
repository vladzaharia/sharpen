import type { Core } from "../core/module";
import { leagueLinked } from "./league/active";
import {
  type DivisionSeason,
  type DivisionSkater,
  divisionSkaters,
} from "./league/division";
import { opponentDivision } from "./opponent-division";

type Sql = Pick<SqlStorage, "exec">;

/** An opposing skater to look out for: the published figures only. */
export type WatchPlayer = {
  name: string;
  games: number;
  goals: number;
  assists: number;
  points: number;
  /** Sweater number as the league or a game sheet gave it; null when neither did. */
  number: string | null;
};

/** A skater needs this many games before the points per game mean anything. */
export const WATCH_MIN_GAMES = 3;
const WATCH_MAX = 3;

/** Up to three of a team's skaters by points per game, then points, goals and name. Nobody under three games or without a point. */
export function topWatch(
  rows: DivisionSkater[],
  numberOf: (row: DivisionSkater) => string | null = () => null,
): WatchPlayer[] {
  return rows
    .filter((row) => row.games >= WATCH_MIN_GAMES && row.points > 0)
    .sort(
      (a, b) =>
        b.points / b.games - a.points / a.games ||
        b.points - a.points ||
        b.goals - a.goals ||
        a.name.localeCompare(b.name),
    )
    .slice(0, WATCH_MAX)
    .map((row) => ({
      name: row.name,
      games: row.games,
      goals: row.goals,
      assists: row.assists,
      points: row.points,
      number: numberOf(row),
    }));
}

/** The number on the league's roster, else on the newest sheet of a game we hold this season. */
function sweaterNumber(
  sql: Sql,
  season: DivisionSeason,
  row: DivisionSkater,
): string | null {
  return (
    sql
      .exec<{ number: string | null }>(
        `SELECT COALESCE(
           (SELECT NULLIF(roster_number, '') FROM league_roster WHERE provider = ?1 AND league_ref = ?2
              AND season_ref = ?3 AND league_team_ref = ?4 AND player_ref = ?5 AND removed_at IS NULL),
           (SELECT s.sheet_number FROM game_player_stats s JOIN games g ON g.provider = s.provider
              AND g.league_ref = s.league_ref AND g.game_ref = s.game_ref
              WHERE s.provider = ?1 AND s.league_ref = ?2 AND g.season_ref = ?3 AND s.league_team_ref = ?4
              AND s.player_ref = ?5 AND s.sheet_number <> '' ORDER BY s.fetched_at DESC LIMIT 1)
         ) AS number`,
        season.provider,
        season.leagueRef,
        season.seasonRef,
        row.leagueTeamRef,
        row.playerRef,
      )
      .toArray()[0]?.number ?? null
  );
}

/** The opponent's players to look out for in a game; empty without a league link, an opponent in the league, or stored stats. */
export function watchOf(
  sql: Sql,
  game: Record<string, SqlStorageValue>,
): WatchPlayer[] {
  if (typeof game.team_id !== "string" || !leagueLinked(sql, game.team_id))
    return [];
  const found = opponentDivision(sql, game);
  if (!found) return [];
  return topWatch(
    divisionSkaters(
      sql as Core["storage"]["sql"],
      found.season,
      found.division,
      found.opponentRef,
    ),
    (row) => sweaterNumber(sql, found.season, row),
  );
}
