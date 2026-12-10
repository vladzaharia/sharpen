import { teamMembership } from "./league/matching";

type Sql = Pick<SqlStorage, "exec">;

/** The season key is `<provider>:<league_ref>:<season_ref>`; a league ref may hold colons. */
export function seasonClause(seasonId: string | undefined): [string, string[]] {
  if (!seasonId) return ["", []];
  const first = seasonId.indexOf(":");
  const last = seasonId.lastIndexOf(":");
  if (first < 0 || last <= first) return [" AND 0", []];
  return [
    " AND g.provider = ? AND g.league_ref = ? AND g.season_ref = ?",
    [
      seasonId.slice(0, first),
      seasonId.slice(first + 1, last),
      seasonId.slice(last + 1),
    ],
  ];
}

export type Reliability = {
  /** Games answered before the start. */
  answered: number;
  /** Games the person was asked about: final games of the team from when they joined, or any they answered. */
  of: number;
  /** Games marked No-show while In. */
  noShows: number;
  /** Games with a roll call mark Here, Late or No-show: the "of N" under No-shows. */
  played: number;
};

/**
 * Reliability over final games, for one team or every team the person is on
 * ("Answered 11 of 11 · No-shows 1 of 9"). Read only; the caller decides who
 * may see it (the player and that team's Captains and Alternates).
 */
export function reliability(
  sql: Sql,
  personId: string,
  teamId?: string,
  seasonId?: string,
): Reliability {
  const [season, seasonArgs] = seasonClause(seasonId);
  const teams = (
    teamId
      ? [teamId]
      : sql
          .exec<{ id: string }>("SELECT id FROM teams")
          .toArray()
          .map((t) => t.id)
  ).filter((id) =>
    teamMembership(sql as SqlStorage, id).some(
      (m) => m.personId === personId && (m.discord || m.league),
    ),
  );
  const row = sql
    .exec<Reliability>(
      `WITH asked AS (
         SELECT g.id, g.starts_at FROM games g
         WHERE g.status = 'final' AND NOT (g.archived_at IS NOT NULL AND g.game_ref LIKE 'upload:%')${teamId ? " AND g.team_id = ?" : ""}${season}
           AND (g.team_id IN (${teams.map(() => "?").join(",") || "NULL"})
             OR EXISTS (SELECT 1 FROM team_players p WHERE p.team_id = g.team_id AND p.person_id = ? AND g.starts_at >= p.added_at)
             OR EXISTS (SELECT 1 FROM availability a WHERE a.game_id = g.id AND a.person_id = ?))
       )
       SELECT
         COUNT(*) AS "of",
         COALESCE(SUM(EXISTS (SELECT 1 FROM availability_log l WHERE l.game_id = asked.id AND l.person_id = ? AND l.at < asked.starts_at)), 0) AS answered,
         COALESCE(SUM(EXISTS (SELECT 1 FROM attendance t JOIN availability a ON a.game_id = t.game_id AND a.person_id = t.person_id
           WHERE t.game_id = asked.id AND t.person_id = ? AND t.status = 'no_show' AND a.status = 'in')), 0) AS noShows,
         COALESCE(SUM(EXISTS (SELECT 1 FROM attendance t WHERE t.game_id = asked.id AND t.person_id = ? AND t.status IN ('here','late','no_show'))), 0) AS played
       FROM asked`,
      ...(teamId ? [teamId] : []),
      ...seasonArgs,
      ...teams,
      personId,
      personId,
      personId,
      personId,
      personId,
    )
    .one();
  return row;
}
