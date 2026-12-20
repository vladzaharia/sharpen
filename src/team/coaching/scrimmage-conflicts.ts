import { attendanceAgrees, filmDateAgrees } from "../smartmatch/evidence";
import { shirtColors } from "./replay-print";

type Sql = Pick<SqlStorage, "exec">;

// A class can contain the entire scrimmage. Adjacent ice times are distinct.
// A matching chart also identifies the session after a clock correction,
// including for skaters whose own report was entered manually.
export const sameSession = `g.team_id=s.team_id AND g.kind='scrimmage'
  AND g.status IN ('scheduled','final') AND g.archived_at IS NULL
  AND ((g.starts_at<json_extract(s.report,'$.endsAt')
    AND g.ends_at>json_extract(s.report,'$.startsAt') AND g.ends_at>g.starts_at)
    OR (g.local_date=s.local_date AND EXISTS (
      SELECT 1 FROM game_film f JOIN json_each(s.report,'$.skaters') sk
        ON CASE WHEN sk.type='object' THEN sk.value->>'$.url' END=json_extract(f.report,'$.url')
      WHERE f.game_id=g.id AND json_extract(f.report,'$.url')<>'' AND ${filmDateAgrees}
    )))`;

// Read raw links on both admission and playback. Filtering withheld links
// here would make the conflicting assignment disappear from both checks.
const charts = `FROM games g JOIN hone_scrimmages s ON ${sameSession}
  JOIN hone_scrimmage_links l ON l.team_id=s.team_id AND l.local_date=s.local_date`;

export function chartAssignments(sql: Sql, gameId: string) {
  return sql
    .exec<{
      person_id: string;
      number: number;
      goalie: number;
      revision: number;
    }>(
      `SELECT l.person_id,l.number,0 goalie,s.revision ${charts}
       WHERE g.id=? ORDER BY s.local_date,l.number`,
      gameId,
    )
    .toArray();
}

const assigned = `f.game_id=g.id AND json_extract(f.report,'$.role')='skater'
  AND ${filmDateAgrees}
  AND (f.person_id=l.person_id OR json_extract(f.report,'$.number')=l.number)`;

// Old practice and scrimmage jobs stored only a number. Require the exact
// print and role once in the original request before trusting a color.
const sweater = (row: "n" | "owner") => `CASE
  WHEN j.kind NOT IN ('practice','scrimmage') THEN ${row}.color=0
  WHEN NOT json_valid(j.request) THEN 0
  WHEN json_type(j.request,'$.assignment.numbers')='array'
    AND json_array_length(j.request,'$.assignment.numbers')<=50 THEN (
    SELECT count(*)=1 AND max(
      json_type(link.value,'$.color')='integer'
      AND json_extract(link.value,'$.color') BETWEEN 1 AND ${shirtColors.length - 1}
      AND json_type(link.value,'$.goalie')=CASE ${row}.goalie WHEN 1 THEN 'true' ELSE 'false' END
    )
    FROM json_each(j.request,'$.assignment.numbers') link
    WHERE CASE WHEN link.type='object' THEN
      json_type(link.value,'$.number')='integer' AND json_extract(link.value,'$.number')=${row}.number
      AND json_extract(link.value,'$.color')=${row}.color
      ELSE 0 END
  )
  ELSE 0 END`;

export const sessionSweater = sweater("n");

// Re-evaluate imported jersey assignments, including rows written before
// conflict invalidation existed. A second wearer is possible at practice
// only when the same receipt independently confirms both different colors.
export const filmAgrees = `NOT EXISTS (
  SELECT 1 FROM game_film f JOIN games g ON g.id=f.game_id
  WHERE f.game_id=j.game_id AND ${filmDateAgrees} AND (
    (f.person_id=n.person_id AND (
      json_extract(f.report,'$.number') IS NOT n.number OR
      json_extract(f.report,'$.role') IS NOT CASE n.goalie WHEN 1 THEN 'goalie' ELSE 'skater' END
    )) OR (f.person_id<>n.person_id AND json_extract(f.report,'$.number')=n.number
      AND NOT EXISTS (
        SELECT 1 FROM hone_numbers owner JOIN people who ON who.id=owner.person_id
        LEFT JOIN attendance a ON a.game_id=g.id AND a.person_id=owner.person_id
        WHERE j.kind=g.kind AND j.kind IN ('practice','scrimmage')
          AND owner.job=n.job AND owner.person_id=f.person_id AND owner.number=n.number
          AND owner.disputed=0 AND who.merged_into IS NULL AND ${attendanceAgrees}
          AND owner.goalie=(json_extract(f.report,'$.role')='goalie')
          AND n.color<>owner.color AND ${sweater("owner")}
      ))
  )
)`;

// A chart confirms a person and number only. Players may reuse that number
// if the same job confirms distinct colors for them and the chart owner.
const conflicts = `(
  (n.person_id=l.person_id AND (n.number<>l.number OR n.goalie<>0 OR n.disputed<>0))
  OR (n.number=l.number AND n.person_id<>l.person_id AND NOT EXISTS (
    SELECT 1 FROM hone_numbers owner JOIN people who ON who.id=owner.person_id
    LEFT JOIN attendance a ON a.game_id=g.id AND a.person_id=owner.person_id
    WHERE owner.job=n.job AND owner.person_id=l.person_id AND owner.number=l.number
      AND owner.goalie=0 AND owner.disputed=0 AND who.merged_into IS NULL AND ${attendanceAgrees}
      AND n.goalie=0 AND n.color<>owner.color AND ${sessionSweater} AND ${sweater("owner")}
  ))
)`;

// Recheck from the job side too, including after a schedule correction.
export const chartAgrees = `(j.kind<>'scrimmage' OR NOT EXISTS (
  SELECT 1 ${charts} WHERE g.id=j.game_id AND ${conflicts}
))`;

// The analysis must still belong to this schedule. A merged game can have
// an older job on a different clock, which cannot supply observations.
export const scrimmageJob = `j.game_id=g.id AND j.team_id=g.team_id
  AND j.kind='scrimmage' AND j.level='own' AND g.ends_at>g.starts_at
  AND j.starts_at=g.starts_at AND (j.ends_at IS NULL OR j.ends_at=g.ends_at)
  AND (j.state IN ('reserved','running') OR (j.state='complete' AND j.active=1))`;

// Legacy imports only constrained the outer array. Never parse a scalar as
// JSON, or let two rows for the same jersey become two private reports.
export const chartNumber = `CASE WHEN r.type='object' AND l.number BETWEEN 0 AND 99
    THEN json_type(r.value,'$.number')='integer' AND r.value->>'$.number'=l.number END`;

// Use the same test for a proposed link and every read of an existing link.
// Evaluate the session window once for attendance, imports and analysis.
function eligibility(analysis: string) {
  return `CASE WHEN r.type='object' THEN r.value->>'$.role' END='skater'
  AND (SELECT count(*) FROM json_each(s.report,'$.skaters') other
    WHERE CASE WHEN other.type='object' THEN other.value->>'$.number'=l.number END)=1
  AND NOT EXISTS (
    SELECT 1 FROM games g LEFT JOIN attendance a ON a.game_id=g.id AND a.person_id=l.person_id
    WHERE ${sameSession} AND (NOT (${attendanceAgrees})
      OR EXISTS (SELECT 1 FROM game_film f WHERE ${assigned})${analysis})
  )`;
}

// The original view must still work before team-0060 adds the color column.
export const legacyScrimmageEligible = eligibility("");
export const scrimmageEligible = eligibility(`
      OR EXISTS (SELECT 1 FROM hone_jobs j JOIN hone_numbers n ON n.job=j.id
        WHERE ${scrimmageJob} AND ${conflicts})`);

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
     JOIN json_each(s.report,'$.skaters') r ON ${chartNumber}
     WHERE s.team_id=?1 AND s.local_date=?2 AND ${scrimmageEligible}`,
      teamId,
      date,
      number,
      personId,
    )
    .toArray().length;
}

// A Rally import replaces both the old jersey owner and the player's old
// jersey. A job dispute alone retires only that person's matching chart
// link, before withdrawing the job can erase the record of the dispute.
export function supersedeScrimmageLinks(
  sql: Sql,
  teamId: string,
  gameId: string,
  personId?: string,
) {
  const removed = sql
    .exec<{ local_date: string; number: number; automatic: number }>(
      `SELECT l.local_date,l.number,l.automatic FROM scrimmage_assignments AS l WHERE l.team_id=?1 AND EXISTS (
      SELECT 1 FROM hone_scrimmages s JOIN games g ON g.id=?2
      WHERE s.team_id=l.team_id AND s.local_date=l.local_date AND ${sameSession}
        AND (EXISTS (SELECT 1 FROM game_film f
          WHERE (?3 IS NULL OR f.person_id=?3) AND ${assigned})
        OR (l.person_id=?3 AND EXISTS (
          SELECT 1 FROM hone_jobs j JOIN hone_numbers n ON n.job=j.id
          WHERE ${scrimmageJob} AND n.person_id=l.person_id AND n.number=l.number AND n.disputed=1
        )))
    )`,
      teamId,
      gameId,
      personId ?? null,
    )
    .toArray();
  for (const row of removed) {
    const table = row.automatic
      ? "hone_scrimmage_roster"
      : "hone_scrimmage_links";
    sql.exec(
      `DELETE FROM ${table} WHERE team_id=? AND local_date=? AND number=?`,
      teamId,
      row.local_date,
      row.number,
    );
  }
  for (const date of new Set(removed.map((r) => r.local_date)))
    sql.exec(
      "UPDATE hone_scrimmages SET revision=revision+1 WHERE team_id=? AND local_date=?",
      teamId,
      date,
    );
}
