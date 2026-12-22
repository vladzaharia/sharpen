import { isMutationId } from "../core/ledger";
import { InputError } from "../errors";
import { isSnowflake } from "../protocol";
import { teamAccount } from "../team/ranks";
import { type CreditGrant, MAX_GRANT } from "./catalog";
import { type CreditSql, creditMonth } from "./ledger";

export function validGrant(input: unknown): input is CreditGrant {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const grant = input as CreditGrant;
  return (
    Object.keys(input).length === 4 &&
    isMutationId(grant.requestId) &&
    typeof grant.teamId === "string" &&
    grant.teamId.length > 0 &&
    grant.teamId.length <= 128 &&
    (grant.userId === null || isSnowflake(grant.userId)) &&
    Number.isSafeInteger(grant.amount) &&
    grant.amount > 0 &&
    grant.amount <= MAX_GRANT
  );
}

export type GrantResult =
  | "duplicate"
  | "granted"
  | "invalid"
  | "unavailable"
  | "conflict";

export function checkGrant(
  sql: CreditSql,
  grant: CreditGrant,
  operator: string,
) {
  if (!validGrant(grant) || !isSnowflake(operator)) return "invalid";
  const { teamId, userId, amount, requestId } = grant;
  const row = sql
    .exec<{
      team_id: string;
      account: string;
      amount: number;
      operator_id: string;
    }>(
      "SELECT team_id,account,amount,operator_id FROM credit_entries WHERE reference=?",
      `grant:${requestId}`,
    )
    .toArray()[0];
  if (row)
    return row.team_id === teamId &&
      row.account === (userId ?? "") &&
      row.amount === amount &&
      row.operator_id === operator
      ? "duplicate"
      : "conflict";
  if (
    !sql
      .exec("SELECT 1 FROM teams WHERE id=? AND archived_at IS NULL", teamId)
      .toArray().length
  )
    return "unavailable";
  if (userId) {
    const person = sql
      .exec<{ person_id: string }>(
        `SELECT f.person_id FROM profiles f JOIN people p ON p.id=f.person_id
       LEFT JOIN members m ON m.id=f.discord_id
       WHERE f.discord_id=? AND m.left_at IS NULL AND p.merged_into IS NULL`,
        userId,
      )
      .toArray()[0];
    if (!person || !teamAccount(sql, person.person_id, teamId))
      return "unavailable";
  }
  return "new";
}

export function giveCredits(
  sql: CreditSql,
  grant: CreditGrant,
  operator: string,
  now: number,
): GrantResult {
  const status = checkGrant(sql, grant, operator);
  if (status !== "new") return status;
  if (!Number.isSafeInteger(now)) throw new InputError("Check the grant date.");
  sql.exec(
    `INSERT INTO credit_entries(team_id,account,reference,month,created_at,amount,included,state,operator_id,settled_at)
     VALUES(?,?,?,?,?,?,0,'granted',?,?)`,
    grant.teamId,
    grant.userId ?? "",
    `grant:${grant.requestId}`,
    creditMonth(now),
    now,
    grant.amount,
    operator,
    now,
  );
  return "granted";
}
