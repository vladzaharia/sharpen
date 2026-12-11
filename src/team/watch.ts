import type { Core } from "../core/module";
import { leagueLinked } from "./league/active";
import { type DivisionSkater, divisionSkaters } from "./league/division";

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
  const { team_id, provider, league_ref, season_ref, opponent_ref } = game;
  if (
    typeof team_id !== "string" ||
    typeof provider !== "string" ||
    typeof league_ref !== "string" ||
    typeof season_ref !== "string" ||
    typeof opponent_ref !== "string"
  )
    return [];
  if (!leagueLinked(sql, team_id)) return [];
  const division = sql
    .exec<{ division: string }>(
      "SELECT division FROM league_teams WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ?",
      provider,
      league_ref,
      season_ref,
      opponent_ref,
    )
    .toArray()[0]?.division;
  if (!division) return [];
  return topWatch(
    divisionSkaters(
      sql as Core["storage"]["sql"],
      { provider, leagueRef: league_ref, seasonRef: season_ref },
      division,
      opponent_ref,
    ),
  );
}
