import type { DivisionResult, DivisionSeason } from "./division";

/** League references hidden from both division reads and lineup ratings. */
export const visibleDivisionPlayer = (
  table: "division_skaters" | "division_goalies",
) =>
  `NOT EXISTS (SELECT 1 FROM excluded_league_players x WHERE x.provider = ${table}.provider AND x.league_ref = ${table}.league_ref AND x.player_ref = ${table}.player_ref)`;

/** Removing the stored division rows: kept apart from the planner so a link or a team can drop them without pulling it in. */

/** The tables of the division read. */
const DIVISION_TABLES = [
  "division_skaters",
  "division_goalies",
  "division_results",
  "division_reads",
  "division_pages",
];

/**
 * Removes the division rows of every season no team link names any more. The rows hold other teams' players by reference
 * only, so they go with the season, whoever the link was: a season removed, a link cleared or a team deleted.
 */
export function pruneDivisionRows(sql: Pick<SqlStorage, "exec">) {
  if (
    !sql
      .exec("SELECT 1 FROM sqlite_master WHERE name = 'division_reads'")
      .toArray().length
  )
    return;
  for (const table of DIVISION_TABLES)
    sql.exec(
      `DELETE FROM ${table} WHERE NOT EXISTS (SELECT 1 FROM team_league_links l WHERE l.provider = ${table}.provider AND l.league_ref = ${table}.league_ref AND l.season_ref = ${table}.season_ref)`,
    );
  // A read still on its way for a season nothing names would store into it when it lands.
  sql.exec(
    "DELETE FROM league_jobs WHERE kind = 'division-stats' AND state IN ('due','waiting') AND NOT EXISTS (SELECT 1 FROM team_league_links l WHERE l.provider = json_extract(league_jobs.payload, '$.provider') AND l.league_ref = json_extract(league_jobs.payload, '$.leagueRef') AND l.season_ref = json_extract(league_jobs.payload, '$.seasonRef'))",
  );
}

/** The rows of one season, removed when the season is archived. */
export function forgetDivisionSeason(
  sql: Pick<SqlStorage, "exec">,
  season: { provider: string; league_ref: string; season_ref: string },
) {
  for (const table of DIVISION_TABLES)
    sql.exec(
      `DELETE FROM ${table} WHERE provider = ? AND league_ref = ? AND season_ref = ?`,
      season.provider,
      season.league_ref,
      season.season_ref,
    );
  sql.exec(
    "DELETE FROM league_jobs WHERE kind = 'division-stats' AND state IN ('due','waiting') AND json_extract(payload, '$.provider') = ? AND json_extract(payload, '$.leagueRef') = ? AND json_extract(payload, '$.seasonRef') = ?",
    season.provider,
    season.league_ref,
    season.season_ref,
  );
}

/**
 * The stored games between two teams of a division, for rating them: a game against another division says nothing
 * about who is stronger in this one. A team belongs where the division read keeps its skaters.
 */
export function divisionGames(
  sql: Pick<SqlStorage, "exec">,
  season: DivisionSeason,
  divisionRef: string,
): DivisionResult[] {
  const members = new Set(
    sql
      .exec<{ team: string }>(
        "SELECT DISTINCT league_team_ref AS team FROM division_skaters WHERE provider = ? AND league_ref = ? AND season_ref = ? AND division_ref = ?",
        season.provider,
        season.leagueRef,
        season.seasonRef,
        divisionRef,
      )
      .toArray()
      .map((row) => row.team),
  );
  return divisionResults(sql, season, divisionRef).filter(
    (game) => members.has(game.homeRef) && members.has(game.awayRef),
  );
}

/** The final games stored for a division. */
export function divisionResults(
  sql: Pick<SqlStorage, "exec">,
  season: DivisionSeason,
  divisionRef: string,
): DivisionResult[] {
  return sql
    .exec<DivisionResult>(
      "SELECT game_ref AS gameRef, home_ref AS homeRef, away_ref AS awayRef, home_score AS homeScore, away_score AS awayScore, local_start AS localStart FROM division_results WHERE provider = ? AND league_ref = ? AND season_ref = ? AND division_ref = ? ORDER BY game_ref",
      season.provider,
      season.leagueRef,
      season.seasonRef,
      divisionRef,
    )
    .toArray();
}
