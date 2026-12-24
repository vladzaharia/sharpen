import { InputError } from "../errors";
import type { BudgetQuote } from "../team/coaching/budget";
import { type CreditFeature, features, goalieVideoCredits } from "./catalog";
import {
  type CreditCharge,
  type CreditSql,
  checkCredits,
  creditBalance,
  reserveCredits,
} from "./ledger";

/** Only use a validated Workshop assignment. Neither the upload subject,
 * jersey matches nor the identity of a subsequent viewer decide the payer.
 * Open ice is paid by whom the order names, checked before it gets here. */
type Film = {
  kind: string;
  skills?: boolean;
  sessionKind?: string;
  goalieSeconds?: number;
  payer?: Payer;
};
export type Payer = "team" | "player";
type Initiator = {
  teamId: string;
  staff: boolean;
  userId: string;
  now: number;
};
type Quote = Pick<BudgetQuote, "jobId" | "level" | "duplicate" | "upgrade">;

export const filmReference = (id: string) => `hone:${id}`;

// A tenth of the Regular team month, so one player cannot use up the team's.
export const PLAYER_DAILY_CREDITS = 30;

function playerDay(sql: CreditSql, who: Initiator) {
  return sql
    .exec<{ spent: number }>(
      `SELECT coalesce(sum(c.amount),0) spent FROM credit_entries c
       JOIN hone_jobs j ON c.reference='hone:'||j.id
       WHERE c.team_id=? AND c.account='' AND j.owner=? AND c.state IN ('reserved','used') AND c.created_at>?`,
      who.teamId,
      who.userId,
      who.now - 86400,
    )
    .one().spent;
}

function featureOf(level: Quote["level"], film: Film): CreditFeature {
  if (level === "quick") return "quick";
  if (level === "medium") return "basic";
  if (level === "deep") return "deep";
  if (film.goalieSeconds !== undefined) return "goalie";
  if (film.sessionKind)
    return film.sessionKind === "drop-in" ? "dropIn" : "stickPuck";
  if (film.skills) return "skills";
  if (film.kind === "scrimmage" || film.kind === "practice") return film.kind;
  return "game";
}

export function filmCharge(who: Initiator, q: Quote, film: Film): CreditCharge {
  const feature = featureOf(q.level, film);
  const amount =
    feature === "goalie"
      ? goalieVideoCredits(film.goalieSeconds ?? 0)
      : features[feature].credits - (q.upgrade ? features.basic.credits : 0);
  if (feature !== "quick" && (!Number.isSafeInteger(amount) || amount < 1))
    throw new InputError("Check the review details.");
  return {
    teamId: who.teamId,
    userId:
      (feature === "dropIn" || feature === "stickPuck") &&
      (film.payer ?? (who.staff ? "team" : "player")) === "player"
        ? who.userId
        : null,
    reference: filmReference(q.jobId),
    feature,
    amount: q.duplicate ? 0 : amount,
  };
}

export function checkFilmCredits(
  sql: CreditSql,
  who: Initiator,
  charge: CreditCharge,
  commit: boolean,
) {
  if (!charge.amount) return;
  const balance = creditBalance(sql, charge, who.now);
  // A goalie can spend team credits on the net camera, but cannot read
  // the team's balance from Stride, including through a declined quote.
  if (!who.staff && !charge.userId && charge.amount > balance.available)
    throw new InputError("There aren’t enough team credits for this video.");
  checkCredits(balance, charge.amount, charge.userId !== null);
  // The day's first video goes through at any length: one long clip costs more than the share.
  const spent = who.staff || charge.userId ? 0 : playerDay(sql, who);
  if (spent && spent + charge.amount > PLAYER_DAILY_CREDITS)
    throw new InputError("You’ve used your share of team credits for today.");
  if (commit && !reserveCredits(sql, charge, who.now))
    throw new InputError("This review has already been requested.");
}
