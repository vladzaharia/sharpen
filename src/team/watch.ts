import type { Core } from "../core/module";
import { leagueLinked } from "./league/active";
import { type DivisionSkater, divisionSkaters } from "./league/division";
import { opponentDivision } from "./opponent-division";

type Sql = Pick<SqlStorage, "exec">;

/** An opposing skater to look out for: the published figures only. */
export type WatchPlayer = {
  name: string;
  games: number;
  goals: number;
  assists: number;
  points: number;
};

/** A skater needs this many games before the points per game mean anything. */
export const WATCH_MIN_GAMES = 3;
const WATCH_MAX = 3;

/** Up to three of a team's skaters by points per game, then points, goals and name. Nobody under three games or without a point. */
export function topWatch(rows: DivisionSkater[]): WatchPlayer[] {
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
    .map(({ name, games, goals, assists, points }) => ({
      name,
      games,
      goals,
      assists,
      points,
    }));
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
  );
}
