import {
  type FilmCharge,
  type FilmConfirmation,
  type FilmResult,
  isFilmConfirmation,
} from "../../platform-film";
import { type BudgetQuote, settleBudget } from "./budget";
import { totalCost } from "./budget-pricing";

type Sql = Pick<SqlStorage, "exec">;
const failure =
  "Analysis failed. The full reserved amount counts toward the budget.";

// A hold belongs to a single attempt, even after a game merge or a month change.
const matching = `FROM hone_jobs j JOIN hone_budget_jobs b
  ON b.team_id=j.team_id AND b.job_id=j.id AND b.fixture_id=j.fixture
  AND b.level=j.level AND b.created_at=j.created AND b.held=j.quote
  WHERE j.active=0`;

export function filmCharges(sql: Sql, jobId?: string): FilmCharge[] {
  // Only a retry for one specific job can see its original reservation after
  // closure. lookup still requires the matching failed outcome and settlement.
  const filter =
    jobId === undefined
      ? "j.state='uncertain' AND b.actual IS NULL"
      : "j.id=? AND j.state IN ('uncertain','failed')";
  return sql
    .exec<FilmCharge>(
      `SELECT j.id AS jobId,j.created,json_extract(b.held,'$.totalMicros') AS maxMicros
     ${matching} AND ${filter}
     ORDER BY j.created,j.id LIMIT 50`,
      ...(jobId === undefined ? [] : [jobId]),
    )
    .toArray();
}

function lookup(sql: Sql, input: FilmConfirmation) {
  const stale = { status: "stale" } as const;
  if (!isFilmConfirmation(input)) return stale;
  const row = sql
    .exec<{
      team_id: string;
      state: string;
      error: string | null;
      held: string;
      paid: number | null;
      completed: number | null;
    }>(
      `SELECT j.team_id,j.state,j.error,b.held,b.completed,json_extract(b.actual,'$.totalMicros') AS paid
     ${matching} AND j.id=? AND j.created=? AND j.state IN ('uncertain','failed')`,
      input.jobId,
      input.created,
    )
    .toArray()[0];
  if (!row) return stale;
  const hold = JSON.parse(row.held) as BudgetQuote;
  if (
    hold.jobId !== input.jobId ||
    hold.teamId !== row.team_id ||
    hold.state !== "held" ||
    hold.totalMicros !== input.maxMicros ||
    totalCost(hold) !== input.maxMicros
  )
    return stale;
  if (
    row.state === "failed" &&
    row.error === failure &&
    row.completed === 0 &&
    row.paid === input.maxMicros
  )
    return { status: "duplicate" } as const;
  if (row.state !== "uncertain" || row.completed !== null) return stale;
  return { status: "pending", hold } as const;
}

/** Check before auditing. The transaction below checks again after the audit RPC. */
export function filmStatus(sql: Sql, input: FilmConfirmation) {
  return lookup(sql, input).status;
}

export function reconcileFilm(
  storage: Pick<DurableObjectStorage, "sql" | "transactionSync">,
  input: FilmConfirmation,
  now: number,
): FilmResult {
  return storage.transactionSync((): FilmResult => {
    const { sql } = storage;
    const found = lookup(sql, input);
    if (found.status !== "pending") return { status: found.status };
    // All meters come from the original reservation. Never release a recording
    // block or infer a refund from the last partially confirmed checkpoint.
    const { hold } = found;
    const { teamId, jobId } = hold;
    settleBudget(sql, { teamId, jobId, actual: hold, completed: false }, now);
    sql
      .exec(
        `UPDATE hone_jobs SET state='failed',updated=?,error=?
       WHERE team_id=? AND id=? AND state='uncertain' AND active=0 RETURNING id`,
        now,
        failure,
        teamId,
        jobId,
      )
      .one();
    return { status: "closed" };
  });
}
