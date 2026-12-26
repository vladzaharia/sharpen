import { hiddenSql } from "../league/hidden";
export type TeamNumber = (
  personId: string,
  fallback: string | null | undefined,
) => string;

/** Display only. Match registrationTeams' current roster in one read for
 * this team. A number never identifies a person or confirms a film link. */
export function teamNumbers(
  sql: Pick<SqlStorage, "exec">,
  teamId: string,
): TeamNumber {
  const numbers = new Map<string, string>();
  const rows = sql
    .exec<{ person_id: string; roster_number: string }>(
      `SELECT pl.person_id, r.roster_number
       FROM available_league_links l
       JOIN teams t ON t.id=l.team_id AND t.archived_at IS NULL
       JOIN league_roster r ON r.provider=l.provider AND r.league_ref=l.league_ref
         AND r.season_ref=l.season_ref AND r.league_team_ref=l.league_team_ref AND r.removed_at IS NULL
       JOIN player_league_links pl ON pl.provider=r.provider AND pl.league_ref=r.league_ref
         AND pl.player_ref=r.player_ref AND pl.conflict IS NULL
       JOIN people p ON p.id=pl.person_id AND p.merged_into IS NULL
       WHERE NOT ${hiddenSql(sql, "r.provider", "r.league_ref", "r.player_ref")}
         AND l.team_id=?1 AND l.conflict IS NULL AND l.confirmed_at=(
         SELECT max(confirmed_at) FROM available_league_links WHERE team_id=?1 AND conflict IS NULL
       )`,
      teamId,
    )
    .toArray();
  for (const { person_id, roster_number } of rows) {
    if (!/^\d{1,2}$/.test(roster_number)) continue;
    const current = numbers.get(person_id);
    // Keep a conflict blank even if another row agrees with the fallback.
    numbers.set(
      person_id,
      current === undefined || current === roster_number ? roster_number : "",
    );
  }
  return (personId, fallback) => numbers.get(personId) ?? fallback ?? "";
}
