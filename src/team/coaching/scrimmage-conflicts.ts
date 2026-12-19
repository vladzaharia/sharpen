import { attendanceAgrees, filmDateAgrees } from "../smartmatch/evidence";

type Sql = Pick<SqlStorage, "exec">;

// A class can contain the entire scrimmage. Adjacent ice times are distinct.
// A matching chart also identifies the session after a clock correction,
// including for skaters whose own report was entered manually.
const sameSession = `g.team_id=s.team_id AND g.kind='scrimmage'
  AND g.status IN ('scheduled','final') AND g.archived_at IS NULL
  AND ((g.starts_at<json_extract(s.report,'$.endsAt')
    AND g.ends_at>json_extract(s.report,'$.startsAt') AND g.ends_at>g.starts_at)
    OR (g.local_date=s.local_date AND EXISTS (
      SELECT 1 FROM game_film f JOIN json_each(s.report,'$.skaters') sk
        ON json_extract(sk.value,'$.url')=json_extract(f.report,'$.url')
      WHERE f.game_id=g.id AND json_extract(f.report,'$.url')<>'' AND ${filmDateAgrees}
    )))`;

const assigned = `f.game_id=g.id AND json_extract(f.report,'$.role')='skater'
  AND ${filmDateAgrees}
  AND (f.person_id=l.person_id OR json_extract(f.report,'$.number')=l.number)`;

// Use the same test for a proposed link and every read of an existing link.
// Missing attendance is normal. A correction can clear an attendance conflict.
export const scrimmageEligible = `json_extract(r.value,'$.role')='skater'
  AND NOT EXISTS (
    SELECT 1 FROM games g LEFT JOIN attendance a ON a.game_id=g.id AND a.person_id=l.person_id
    WHERE ${sameSession} AND (NOT (${attendanceAgrees})
      OR EXISTS (SELECT 1 FROM game_film f WHERE ${assigned}))
  )`;

export function scrimmageConflict(
  sql: Sql,
  teamId: string,
  date: string,
  number: number,
  personId: string,
): boolean {
  return !sql
    .exec(
      `SELECT 1 FROM hone_scrimmages s
     JOIN (SELECT ?3 number,?4 person_id) l
     JOIN json_each(s.report,'$.skaters') r ON json_extract(r.value,'$.number')=l.number
     WHERE s.team_id=?1 AND s.local_date=?2 AND ${scrimmageEligible}`,
      teamId,
      date,
      number,
      personId,
    )
    .toArray().length;
}

// A Rally assignment supersedes both the old jersey owner and the player's
// old jersey. Resolve it while the source rows still exist in the transaction.
export function supersedeScrimmageLinks(
  sql: Sql,
  teamId: string,
  gameId: string,
  personId?: string,
) {
  const removed = sql
    .exec<{ local_date: string }>(
      `DELETE FROM hone_scrimmage_links AS l WHERE l.team_id=?1 AND EXISTS (
      SELECT 1 FROM hone_scrimmages s JOIN games g ON g.id=?2
      JOIN game_film f ON f.game_id=g.id
      WHERE s.team_id=l.team_id AND s.local_date=l.local_date
        AND (?3 IS NULL OR f.person_id=?3) AND ${sameSession} AND ${assigned}
    ) RETURNING local_date`,
      teamId,
      gameId,
      personId ?? null,
    )
    .toArray();
  for (const date of new Set(removed.map((r) => r.local_date)))
    sql.exec(
      "UPDATE hone_scrimmages SET revision=revision+1 WHERE team_id=? AND local_date=?",
      teamId,
      date,
    );
}
