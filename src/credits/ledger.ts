import { gameDateTime } from "../core/game-clock";
import { InputError } from "../errors";
import { lineupSettings } from "../team/smartmatch/method";
import { DEFAULT_TIMEZONE } from "../zones";
import {
  type CreditBalance,
  type CreditEntry,
  type CreditFeature,
  type CreditPlan,
  type CreditStatement,
  type CreditTotals,
  creditWords,
  plans,
  type TeamCredits,
} from "./catalog";

export type CreditSql = Pick<SqlStorage, "exec">;
// The Workshop supplies the server. A team and each of its accounts are
// separate payers, even when the player is also a captain.
export type CreditAccount = { teamId: string; userId: string | null };
export type CreditCharge = CreditAccount & {
  reference: string;
  feature: CreditFeature;
  amount: number;
};

export const creditMonth = (now: number) =>
  gameDateTime(now, DEFAULT_TIMEZONE)
    .toPlainDate()
    .toPlainYearMonth()
    .toString();

export function initCredits(sql: CreditSql) {
  // Keep receipts independent of a recording's retention or a roster edit.
  // An empty account is reserved for team transactions.
  sql.exec(`CREATE TABLE IF NOT EXISTS credit_entries (
    id INTEGER PRIMARY KEY,
    team_id TEXT NOT NULL,
    account TEXT NOT NULL,
    reference TEXT NOT NULL UNIQUE,
    month TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    amount INTEGER NOT NULL CHECK(amount>0),
    included INTEGER NOT NULL CHECK(included>=0),
    feature TEXT,
    operator_id TEXT,
    state TEXT NOT NULL CHECK(state IN ('granted','reserved','used','released')),
    settled_at INTEGER,
    CHECK ((state='granted')=(operator_id IS NOT NULL)),
    CHECK ((state='granted')=(feature IS NULL)),
    CHECK ((state='reserved')=(settled_at IS NULL))
  );
  CREATE INDEX IF NOT EXISTS credit_account_month ON credit_entries(team_id,account,month,id);
  CREATE INDEX IF NOT EXISTS credit_team_month ON credit_entries(team_id,month,id);`);
}

export function teamPlan(sql: CreditSql, teamId: string): CreditPlan {
  return lineupSettings(sql, teamId).honePlusEnabled ? "regular" : "none";
}

type Totals = {
  account: string;
  grants: number;
  overage: number;
  monthlyUse: number;
  used: number;
  reserved: number;
};

/** Use the month's inclusion first, even when an earlier reservation is
 * released out of order. Only the excess draws on non-expiring grants.
 * A purchase admitted on No Credit always draws on grants. Switching plans
 * in either direction must not recharge those credits or create a second
 * allowance for the month. */
export function balances(
  sql: CreditSql,
  teamId: string,
  now: number,
  account?: string,
) {
  const month = creditMonth(now);
  const plan = teamPlan(sql, teamId);
  const totals = new Map<string, Totals>();
  for (const row of sql.exec<Totals>(
    `WITH periods AS (
      SELECT account,month,max(included) allowance,
        sum(CASE WHEN state='granted' THEN amount ELSE 0 END) grants,
        sum(CASE WHEN state IN ('used','reserved') AND included>0 THEN amount ELSE 0 END) eligible,
        sum(CASE WHEN state='used' THEN amount ELSE 0 END) used,
        sum(CASE WHEN state='reserved' THEN amount ELSE 0 END) reserved
      FROM credit_entries WHERE team_id=?1 AND month<=?2 ${account === undefined ? "" : "AND account=?3"}
      GROUP BY account,month
    )
    SELECT account,sum(grants) grants,sum(used+reserved-min(eligible,allowance)) overage,
      sum(CASE WHEN month=?2 THEN eligible ELSE 0 END) monthlyUse,
      sum(CASE WHEN month=?2 THEN used ELSE 0 END) used,
      sum(CASE WHEN month=?2 THEN reserved ELSE 0 END) reserved
    FROM periods GROUP BY account`,
    teamId,
    month,
    ...(account === undefined ? [] : [account]),
  ))
    totals.set(row.account, row);
  return (userId: string | null): CreditBalance => {
    const data = totals.get(userId ?? "");
    const included = plans[plan][userId === null ? "team" : "player"];
    const used = data?.used ?? 0;
    const reserved = data?.reserved ?? 0;
    const grantBalance = data ? data.grants - data.overage : 0;
    return {
      plan,
      month,
      included,
      used,
      reserved,
      grantBalance,
      available: Math.max(0, included - (data?.monthlyUse ?? 0)) + grantBalance,
    };
  };
}

export function creditBalance(
  sql: CreditSql,
  { teamId, userId }: CreditAccount,
  now: number,
) {
  return balances(sql, teamId, now, userId ?? "")(userId);
}

export function checkCredits(
  balance: CreditBalance,
  amount: number,
  personal: boolean,
) {
  if (!Number.isSafeInteger(amount) || amount < 0)
    throw new InputError("Check the credit amount.");
  if (amount > balance.available) {
    const who = personal ? "You have" : "Your team has";
    throw new InputError(
      `This needs ${creditWords(amount)}. ${who} ${creditWords(balance.available)} left.`,
    );
  }
}

/** Called by the feature in its own transaction, before dispatch. Retrying
 * a reference never changes its payer, price, month or terminal outcome. */
export function reserveCredits(
  sql: CreditSql,
  charge: CreditCharge,
  now: number,
) {
  const { teamId, userId, reference, feature, amount } = charge;
  if (!reference || !teamId || userId === "")
    throw new InputError("Choose a credit account.");
  const existing = sql
    .exec<{
      team_id: string;
      account: string;
      feature: string;
      amount: number;
    }>(
      "SELECT team_id,account,feature,amount FROM credit_entries WHERE reference=?",
      reference,
    )
    .toArray()[0];
  if (existing) {
    if (
      existing.team_id !== teamId ||
      existing.account !== (userId ?? "") ||
      existing.feature !== feature ||
      existing.amount !== amount
    )
      throw new InputError("This credit request has changed.");
    return false;
  }
  const balance = creditBalance(sql, charge, now);
  checkCredits(balance, amount, userId !== null);
  if (!amount) return false;
  sql.exec(
    `INSERT INTO credit_entries(team_id,account,reference,month,created_at,amount,included,feature,state)
     VALUES(?,?,?,?,?,?,?,?,'reserved')`,
    teamId,
    userId ?? "",
    reference,
    balance.month,
    now,
    amount,
    balance.included,
    feature,
  );
  return true;
}

export function settleCredits(
  sql: CreditSql,
  teamId: string,
  reference: string,
  completed: boolean,
  now: number,
  // The part of the work that was delivered, out of what was ordered.
  { done, of } = { done: 1, of: 1 },
) {
  // Legacy work predating credits has no reservation and is never back-billed.
  sql.exec(
    `UPDATE credit_entries SET state=?,settled_at=?,
      amount=max(1,CAST(amount*?/? AS INTEGER)) WHERE team_id=? AND reference=? AND state='reserved'`,
    completed ? "used" : "released",
    now,
    completed ? done : 1,
    completed ? of : 1,
    teamId,
    reference,
  );
}

export type CreditPage = { month?: string; before?: number };
export const pageSize = 50;

export function creditTotals(
  sql: CreditSql,
  teamId: string,
  month: string,
  account?: string,
) {
  return sql
    .exec<CreditTotals>(
      `SELECT coalesce(sum(amount) FILTER (WHERE state='used'),0) used,
       coalesce(sum(amount) FILTER (WHERE state='reserved'),0) reserved,
       coalesce(sum(amount) FILTER (WHERE state='granted'),0) granted
     FROM credit_entries WHERE team_id=? AND month=? ${account === undefined ? "" : "AND account=?"}`,
      teamId,
      month,
      ...(account === undefined ? [] : [account]),
    )
    .one();
}

export function creditKinds(
  sql: CreditSql,
  { teamId, userId }: CreditAccount,
  month: string,
) {
  return sql
    .exec<TeamCredits["kinds"][number]>(
      `SELECT feature,sum(amount) used,count(*) count FROM credit_entries
     WHERE team_id=? AND account=? AND month=? AND state='used' AND amount>0 AND feature IS NOT NULL
     GROUP BY feature ORDER BY used DESC,feature`,
      teamId,
      userId ?? "",
      month,
    )
    .toArray();
}

export function creditStatement(
  sql: CreditSql,
  account: CreditAccount,
  now: number,
  page: CreditPage = {},
): CreditStatement {
  const balance = creditBalance(sql, account, now);
  const scope = [account.teamId, account.userId ?? ""] as const;
  const months = [
    balance.month,
    ...sql
      .exec<{ month: string }>(
        "SELECT DISTINCT month FROM credit_entries WHERE team_id=? AND account=? AND month<? ORDER BY month DESC",
        ...scope,
        balance.month,
      )
      .toArray()
      .map((row) => row.month),
  ];
  const month = page.month ?? balance.month;
  if (!months.includes(month))
    throw new InputError("Choose a month with activity.");
  // An append-only receipt number within this account and month is stable
  // as new entries arrive. The server-wide row id would reveal other activity.
  const entries = sql
    .exec<CreditEntry>(
      `WITH activity AS (
        SELECT row_number() OVER (ORDER BY id) receipt,created_at AS at,amount,feature,state
        FROM credit_entries WHERE team_id=? AND account=? AND month=?
      )
      SELECT receipt AS id,at,amount,feature,state FROM activity
      WHERE receipt<? ORDER BY receipt DESC LIMIT ?`,
      ...scope,
      month,
      page.before ?? Number.MAX_SAFE_INTEGER,
      pageSize + 1,
    )
    .toArray();
  return {
    balance,
    month,
    months,
    summary: creditTotals(sql, account.teamId, month, account.userId ?? ""),
    entries: entries.slice(0, pageSize),
    more: entries.length > pageSize,
  };
}
