/** Removing the stored division rows: kept apart from the planner so a link or a team can drop them without pulling it in. */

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
  for (const table of [
    "division_skaters",
    "division_results",
    "division_reads",
  ])
    sql.exec(
      `DELETE FROM ${table} WHERE NOT EXISTS (SELECT 1 FROM team_league_links l WHERE l.provider = ${table}.provider AND l.league_ref = ${table}.league_ref AND l.season_ref = ${table}.season_ref)`,
    );
}

/** The rows of one season, removed when the season is archived. */
export function forgetDivisionSeason(
  sql: Pick<SqlStorage, "exec">,
  season: { provider: string; league_ref: string; season_ref: string },
) {
  for (const table of [
    "division_skaters",
    "division_results",
    "division_reads",
  ])
    sql.exec(
      `DELETE FROM ${table} WHERE provider = ? AND league_ref = ? AND season_ref = ?`,
      season.provider,
      season.league_ref,
      season.season_ref,
    );
}
