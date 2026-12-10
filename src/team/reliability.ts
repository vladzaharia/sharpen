type Sql = Pick<SqlStorage, "exec">;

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
): Reliability {
  const row = sql
    .exec<Reliability>(
      `WITH asked AS (
         SELECT g.id, g.starts_at FROM games g
         WHERE g.status = 'final' AND g.archived_at IS NULL${teamId ? " AND g.team_id = ?" : ""}
           AND (EXISTS (SELECT 1 FROM team_players p WHERE p.team_id = g.team_id AND p.person_id = ? AND g.starts_at >= p.added_at)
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
      personId,
      personId,
      personId,
      personId,
      personId,
    )
    .one();
  return row;
}
