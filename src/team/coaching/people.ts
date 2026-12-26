import { InputError } from "../../errors";
import type { IceInk } from "./ice-prints";
import { iceFixtureSql } from "./ice-sql";
import { disputeFilmConflicts } from "./storage";
import type { VideoDispatch } from "./video-api";

type Sql = Pick<SqlStorage, "exec">;

/** One person can wear only one jersey per review. Even a disputed assignment
 * must not be silently replaced. Only terminal attempts without evidence can
 * use the ordinary merge collision rule. */
export function checkReviewJerseys(sql: Sql, from: string, to: string) {
  if (
    sql
      .exec(
        `WITH assignments AS (
         SELECT n.job,j.game_id,n.person_id,n.number,n.goalie,n.color
         FROM hone_numbers n JOIN hone_jobs j ON j.id=n.job
         WHERE n.person_id IN (?1,?2) AND j.state NOT IN ('failed','cancelled','withdrawn')
         UNION ALL
         SELECT NULL,f.game_id,f.person_id,json_extract(f.report,'$.number'),
           json_extract(f.report,'$.role')='goalie',0
         FROM game_film f WHERE f.person_id IN (?1,?2)
       )
       SELECT 1 FROM assignments a JOIN assignments b ON a.person_id=?1 AND b.person_id=?2
         AND (a.job=b.job OR (a.game_id=b.game_id AND (
           a.job IS b.job OR a.number IS NOT b.number OR a.goalie IS NOT b.goalie
           OR (a.color<>0 AND b.color<>0 AND a.color<>b.color))))
       LIMIT 1`,
        from,
        to,
      )
      .toArray().length
  )
    throw new InputError(
      "These players have different jerseys in the same film review.",
    );
}

/** A game can be imported a second time with the very same number. Bind
 * the move to the report assignment and import, without copying the report. */
export function filmReceipt(sql: Sql, game: SqlStorageValue, person: string) {
  return sql
    .exec<{ receipt: string }>(
      `SELECT json_array(json_extract(f.report,'$.number'),json_extract(f.report,'$.role'),
      (SELECT max(id) FROM team_audit WHERE team_id=g.team_id AND subject='film' AND after=g.id)) receipt
     FROM game_film f JOIN games g ON g.id=f.game_id
     WHERE f.game_id=? AND f.person_id=?`,
      game,
      person,
    )
    .toArray()[0]?.receipt;
}

const inInk = (test: string) =>
  `EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(request) THEN request END,'$.assignment.numbers')
    WHERE ${test})`;
const changeInks = (test: string, to: string) =>
  `UPDATE hone_jobs SET request=json_set(request,'$.assignment.numbers',(
      SELECT json_group_array(json(CASE WHEN ${test} THEN ${to} ELSE value END))
      FROM json_each(request,'$.assignment.numbers')))
    WHERE ${inInk(test)}`;

/** A review with a sweater that `who`, a test of a person's id, gave up. */
export const releasedBy = (who: string) => inInk(`value->>'$.released' ${who}`);
/** Puts the value `to` in the place of `who` in every sweater they gave up. */
export const replaceReleased = (who: string, to = "json('true')") =>
  changeInks(
    `value->>'$.released' ${who}`,
    `json_set(value,'$.released',${to})`,
  );

/** A review with a sweater that `who`, a test of an account, gave to somebody. */
export const assignedBy = (who: string) => inInk(`value->>'$.by.id' ${who}`);
export const replaceAssigned = (who: string, to: string) =>
  changeInks(`value->>'$.by.id' ${who}`, `json_set(value,'$.by.id',${to})`);
export const dropAssigned = changeInks(
  "value->>'$.by' IS NOT NULL",
  "json_remove(value,'$.by')",
);

type IceJob = { id: string; request: string };
/** Changes one sweater in the list of a session. */
function changeInk(
  sql: Sql,
  job: IceJob,
  number: number,
  color: number,
  change: (ink: IceInk) => void,
) {
  const request = JSON.parse(job.request) as VideoDispatch["request"];
  const ink = (request.assignment.numbers as IceInk[]).find(
    (p) => p.number === number && p.color === color,
  );
  if (ink) change(ink);
  sql.exec(
    "UPDATE hone_jobs SET request=?,revision=revision+1 WHERE id=?",
    JSON.stringify(request),
    job.id,
  );
}

export function claimIceJersey(
  sql: Sql,
  person: string,
  job: IceJob,
  number: number,
  color: number,
) {
  sql.exec(
    "INSERT INTO hone_numbers(job,person_id,number,goalie,color) VALUES(?,?,?,0,?)",
    job.id,
    person,
    number,
    color,
  );
  changeInk(sql, job, number, color, (ink) => {
    if (ink.released === person) delete ink.released;
    else if (ink.released) ink.released = true;
  });
}

export function releaseIceJersey(
  sql: Sql,
  person: string,
  job: IceJob,
  number: number,
  color: number,
) {
  const removed = sql.exec(
    "DELETE FROM hone_numbers WHERE job=? AND number=? AND color=? AND person_id=? AND disputed=0",
    job.id,
    number,
    color,
    person,
  );
  if (removed.rowsWritten !== 1)
    throw new InputError("Session changed. Open it again.");
  changeInk(sql, job, number, color, (ink) => {
    // Never auto-link a removed print again, even if the wearer later changes.
    delete ink.automatic;
    ink.released = ink.released ? true : person;
  });
}

/**
 * A Captain or Alternate says who wore a sweater, or that nobody did. Their word counts more than who took it before. A
 * sweater they gave to nobody opens again only by hand.
 */
export function assignIceJersey(
  sql: Sql,
  person: string | null,
  job: IceJob,
  number: number,
  color: number,
  by: NonNullable<IceInk["by"]>,
) {
  sql.exec(
    "DELETE FROM hone_numbers WHERE job=? AND number=? AND color=?",
    job.id,
    number,
    color,
  );
  if (person !== null)
    sql.exec(
      "INSERT INTO hone_numbers(job,person_id,number,goalie,color) VALUES(?,?,?,0,?)",
      job.id,
      person,
      number,
      color,
    );
  changeInk(sql, job, number, color, (ink) => {
    delete ink.automatic;
    if (person === null) ink.released = true;
    else delete ink.released;
    ink.by = by;
  });
}

// A captain may have updated reports or confirmed a new sweater between
// link and unlink. Check again after both tables reach their final state.
export function recheckFilm(sql: Sql, from: string, to: string) {
  // The undo log already restored any matches made before the account link.
  // Do not leave a later self-match attached to a now unclaimed roster row.
  for (const job of sql
    .exec<{ id: string; request: string; number: number; color: number }>(
      `SELECT j.id,j.request,n.number,n.color
     FROM hone_numbers n JOIN hone_jobs j ON n.job=j.id
     WHERE n.person_id=?1 AND n.disputed=0 AND j.active=1 AND j.state='complete'
       AND NOT EXISTS (SELECT 1 FROM profiles WHERE person_id=?1)
       AND ${iceFixtureSql}`,
      to,
    )
    .toArray())
    releaseIceJersey(sql, to, job, job.number, job.color);

  for (const { game_id } of sql
    .exec<{ game_id: string }>(
      `SELECT DISTINCT j.game_id FROM hone_numbers n JOIN hone_jobs j ON n.job=j.id
     JOIN game_film f ON f.game_id=j.game_id
     WHERE n.person_id IN (?1,?2) OR f.person_id IN (?1,?2)`,
      from,
      to,
    )
    .toArray())
    disputeFilmConflicts(sql, game_id);
}

/** A link or unlink changes who can read both identities. A permanent join
 * retires only the dropped person. Shares are never inherited or restored.
 * Return the teams to refresh once attendance and lineup locks have moved. */
export function withdrawSkates(
  sql: Sql,
  from: string,
  to: string,
  discordId: string,
) {
  const changed = [from, discordId ? to : null] as const;
  const teams = new Set<string>();
  // Never pass an archived jersey review to another account on a merge or unlink.
  if (
    sql
      .exec(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='hone_scrimmage_links'",
      )
      .toArray().length
  ) {
    for (const { team_id, local_date } of sql
      .exec<{ team_id: string; local_date: string }>(
        "DELETE FROM hone_scrimmage_links WHERE person_id IN (?1,?2) RETURNING team_id,local_date",
        ...changed,
      )
      .toArray()) {
      teams.add(team_id);
      sql.exec(
        "UPDATE hone_scrimmages SET revision=revision+1 WHERE team_id=? AND local_date=?",
        team_id,
        local_date,
      );
    }
  }
  sql.exec(
    `DELETE FROM hone_skates WHERE owner_person IN (?1,?2)
      OR id IN (SELECT skate FROM hone_skaters WHERE person_id IN (?1,?2))
      OR EXISTS (SELECT 1 FROM json_each(hone_skates.plan,'$.participants') WHERE value IN (?1,?2))`,
    ...changed,
  );
  // Keep the account's drills, favorites and history. Clear the whole selection
  // so another player never inherits the goalie slot. A staff owner can share
  // without skating, so expire their outstanding confirmation too.
  const affected = (key: string) =>
    `EXISTS (SELECT 1 FROM json_each(hone_practice.data,'$.${key}.participants') WHERE value IN (?1,?2))`;
  const clear = (key: string, value: string) =>
    `CASE WHEN ${affected(key)} THEN json_set(${value},'$.${key}.participants',json_array()) ELSE ${value} END`;
  sql.exec(
    `UPDATE hone_practice SET revision=revision+1,
       data=${clear("otherPlan", clear("plan", "data"))}
     WHERE ${affected("plan")} OR ${affected("otherPlan")} OR owner=?3`,
    ...changed,
    discordId || null,
  );
  return teams;
}
