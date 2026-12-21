import { type BudgetConfig, monthConfig } from "../team/coaching/budget";
import { limitMicros, reserveMicros } from "../team/coaching/budget-pricing";
import { teamMemberIds } from "../team/whos-in";
import type { CreditEntry } from "./catalog";
import {
  balances,
  type CreditPage,
  type CreditSql,
  creditMonth,
  pageSize,
} from "./ledger";

// This is the only credit projection containing USD, operators or other
// accounts. Include archived teams and historical provider-only receipts.
function teamsForReport(sql: CreditSql) {
  return sql
    .exec<{ id: string; name: string; archived: number }>(
      `WITH known AS (
       SELECT id FROM teams UNION SELECT team_id FROM credit_entries UNION SELECT team_id FROM hone_budget_months
     )
     SELECT k.id,coalesce(t.name,k.id) name,(t.id IS NULL OR t.archived_at IS NOT NULL) archived
     FROM known k LEFT JOIN teams t ON t.id=k.id
     ORDER BY archived,name COLLATE NOCASE,k.id`,
    )
    .toArray();
}

function roster(sql: CreditSql, teamId: string) {
  return sql
    .exec<{ userId: string; name: string; number: string }>(
      `SELECT f.discord_id userId,coalesce(nullif(p.name,''),nullif(m.name,''),f.discord_id) name,p.number
     FROM profiles f JOIN people p ON p.id=f.person_id LEFT JOIN members m ON m.id=f.discord_id
     WHERE p.id IN (SELECT value FROM json_each(?)) AND p.merged_into IS NULL AND m.left_at IS NULL
     ORDER BY name COLLATE NOCASE,userId`,
      JSON.stringify(teamMemberIds(sql, teamId)),
    )
    .toArray();
}

type Funding = (teamId: string) => BudgetConfig | undefined;

// A checkpoint is cumulative confirmed spending within the original hold.
// Show it immediately, leaving just the unused part on hold. A final receipt
// replaces the checkpoint. Neither projection changes the authorization.
const filmCosts = `WITH receipts AS (
  SELECT team_id,job_id,month,coalesce(actual,metered) usage,
    CASE WHEN actual IS NULL THEN held->>'$.totalMicros' END ceiling
  FROM hone_budget_jobs
), amounts AS (
  SELECT team_id,job_id,month,ceiling,
    usage->>'$.openaiMicros' openai,usage->>'$.anthropicMicros' anthropic,
    usage->>'$.recordingMicros' recording,usage->>'$.processingMicros' processing,
    usage->>'$.attemptMicros' attempts
  FROM receipts
), jobs AS (
  SELECT *,openai+anthropic+recording+processing+attempts cost FROM amounts
)`;

function costs(
  sql: CreditSql,
  teamId: string,
  month: string,
  current?: Funding,
) {
  // The first debit freezes a month. Never reprice receipts against a
  // later policy or expose provider credentials in this projection.
  const rates = monthConfig(sql, teamId, month) ?? current?.(teamId);
  const fixed = rates ? rates.fixedMicros + rates.subscriptionMicros : 0;
  const { staging } = sql
    .exec<{ staging: number }>(
      "SELECT coalesce(sum(micros),0) staging FROM hone_budget_staging WHERE team_id=? AND month=?",
      teamId,
      month,
    )
    .one();
  const jobs = sql
    .exec<{
      openai: number;
      anthropic: number;
      recording: number;
      processing: number;
      attempts: number;
      held: number;
    }>(
      `${filmCosts}
     SELECT coalesce(sum(openai),0) openai,coalesce(sum(anthropic),0) anthropic,
       coalesce(sum(recording),0) recording,coalesce(sum(processing),0) processing,
       coalesce(sum(attempts),0) attempts,
       coalesce(sum(ceiling-coalesce(cost,0)),0) held
     FROM jobs WHERE team_id=? AND month=?`,
      teamId,
      month,
    )
    .one();
  const total =
    fixed +
    staging +
    jobs.openai +
    jobs.anthropic +
    jobs.recording +
    jobs.processing +
    jobs.attempts;
  const limit = rates?.monthlyLimitMicros ?? limitMicros;
  return {
    fixed,
    staging,
    ...jobs,
    total,
    funding: rates
      ? {
          limit,
          reserve: reserveMicros,
          uncommitted: limit - reserveMicros - total - jobs.held,
        }
      : null,
  };
}

export type ReportPage = CreditPage & { teamId?: string };
export function platformCredits(
  sql: CreditSql,
  now: number,
  page: ReportPage = {},
  funding?: Funding,
) {
  const teams = teamsForReport(sql);
  const teamId = page.teamId ?? teams[0]?.id;
  const team = teams.find((t) => t.id === teamId);
  if (!team || !teamId) return { teams, report: null };
  const current = creditMonth(now);
  const months = [
    current,
    ...sql
      .exec<{ month: string }>(
        `SELECT month FROM credit_entries WHERE team_id=?1 AND month<?2
      UNION SELECT month FROM hone_budget_months WHERE team_id=?1 AND month<?2 ORDER BY month DESC`,
        teamId,
        current,
      )
      .toArray()
      .map((row) => row.month),
  ];
  const month = page.month ?? current;
  if (!months.includes(month)) return { teams, report: null };
  const balance = balances(sql, teamId, now);
  const players = team.archived
    ? []
    : roster(sql, teamId).map((p) => ({ ...p, balance: balance(p.userId) }));
  const summary = sql
    .exec<{ used: number; reserved: number; granted: number }>(
      `SELECT coalesce(sum(amount) FILTER (WHERE state='used'),0) used,
       coalesce(sum(amount) FILTER (WHERE state='reserved'),0) reserved,
       coalesce(sum(amount) FILTER (WHERE state='granted'),0) granted
     FROM credit_entries WHERE team_id=? AND month=?`,
      teamId,
      month,
    )
    .one();
  const entries = sql
    .exec<
      CreditEntry & {
        userId: string | null;
        operatorId: string | null;
        cost: number | null;
        held: number | null;
      }
    >(
      `${filmCosts}
     SELECT e.id,e.created_at AS at,e.amount,e.feature,e.state,nullif(e.account,'') userId,e.operator_id operatorId,
       b.cost,b.ceiling-coalesce(b.cost,0) held
     FROM credit_entries e LEFT JOIN jobs b ON b.team_id=e.team_id AND b.job_id=substr(e.reference,6) AND e.reference LIKE 'hone:%'
     WHERE e.team_id=? AND e.month=? AND e.id<? ORDER BY e.id DESC LIMIT ?`,
      teamId,
      month,
      page.before ?? Number.MAX_SAFE_INTEGER,
      pageSize + 1,
    )
    .toArray();
  return {
    teams,
    report: {
      teamId,
      month,
      months,
      balance: balance(null),
      players,
      summary,
      costs: costs(sql, teamId, month, month === current ? funding : undefined),
      entries: entries.slice(0, pageSize),
      more: entries.length > pageSize,
    },
  };
}
export type PlatformCredits = ReturnType<typeof platformCredits>;
