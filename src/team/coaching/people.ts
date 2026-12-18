import { InputError } from "../../errors";

type Sql = Pick<SqlStorage, "exec">;

/** One person can wear only one jersey per review. Even a disputed assignment
 * must not be silently replaced. Only terminal attempts without evidence can
 * use the ordinary merge collision rule. */
export function checkReviewJerseys(sql: Sql, from: string, to: string) {
  if (
    sql
      .exec(
        `SELECT 1 FROM hone_numbers a JOIN hone_numbers b ON b.job=a.job
       JOIN hone_jobs j ON j.id=a.job
       WHERE a.person_id=? AND b.person_id=?
         AND j.state NOT IN ('failed','cancelled','withdrawn') LIMIT 1`,
        from,
        to,
      )
      .toArray().length
  )
    throw new InputError(
      "These players have different jerseys in the same film review.",
    );
}

/** A link or unlink changes who can read both identities. A permanent join
 * retires only the dropped person. Shares are never inherited or restored. */
export function withdrawSkates(
  sql: Sql,
  from: string,
  to: string,
  discordId: string,
) {
  const changed = [from, discordId ? to : null] as const;
  sql.exec(
    `DELETE FROM hone_skates WHERE owner_person IN (?1,?2)
      OR id IN (SELECT skate FROM hone_skaters WHERE person_id IN (?1,?2))
      OR EXISTS (SELECT 1 FROM json_each(hone_skates.plan,'$.participants') WHERE value IN (?1,?2))`,
    ...changed,
  );
  // Keep the account's drills, favorites and history. Clear the whole selection
  // so another player never inherits the goalie slot. A staff owner can share
  // without skating, so expire their outstanding confirmation too.
  const affected = `EXISTS (SELECT 1 FROM json_each(hone_practice.data,'$.plan.participants') WHERE value IN (?1,?2))`;
  sql.exec(
    `UPDATE hone_practice SET revision=revision+1,
       data=CASE WHEN ${affected} THEN json_set(data,'$.plan.participants',json_array()) ELSE data END
     WHERE ${affected} OR owner=?3`,
    ...changed,
    discordId || null,
  );
}
