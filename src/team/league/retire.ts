import type { Core } from "../../core/module";
import { queueForget } from "./stop";
import { jobStreakKey, triedKey } from "./sync";

/**
 * The job ids the cadence retired (design 3.1): the daily schedule check, the early polls and the settled pull of a
 * result, and the old sheet rounds. The planner emits none of them; the plan-test golden asserts so against its own

 * pattern (a pattern stays under the 50 bytes the database allows), and `retireLeagueJobs` removes what a deploy found already queued.
 */
export const GONE_SHAPES = [
  "schedule-check:*:d[0-9][0-9][0-9][0-9]-*-*",
  "results:*:t[123]",
  "results:*:csv",
  "results:*:late",
  "results:*:settle",
  "results:*:correct",
  "results:*:poll",
  "game-sheet:*:final:*",
  "game-sheet:*:r12:*",
  "game-sheet:*:r48:*",
  "game-sheet:*:late-*:*",
] as const;

/** The marker that says the retirement ran, and its value (the cadence design's version). */
export const CADENCE_KEY = "league-cadence";
const CADENCE = 2;

/** Whether this server's queued jobs are already of the current cadence. */
export const retired = (core: Pick<Core, "storage">) =>
  core.storage.kv.get<number>(CADENCE_KEY) === CADENCE;

/**
 * Retires the queued jobs of the old cadence, once, in the caller's transaction (design 3.2). The prune at the end of
 * `planJobs` misses rows that are due now, waiting or retrying; those go here. A waiting job's request is dropped from
 * the feed after the commit, and a response already in flight matches no waiting row, so it does nothing. Done, failed
 * and skipped rows stay for the pruner. Running it again changes nothing.
 */
export function retireLeagueJobs(core: Core): void {
  if (retired(core)) return;
  core.storage.transactionSync(() => retire(core));
}

function retire(core: Core): void {
  const { sql, kv } = core.storage;
  const where = GONE_SHAPES.map(() => "id GLOB ?").join(" OR ");
  const rows = sql
    .exec<{
      id: string;
      state: string;
      request_key: string | null;
      payload: string;
    }>(
      `SELECT id, state, request_key, payload FROM league_jobs WHERE state IN ('due', 'waiting') AND (${where})`,
      ...GONE_SHAPES,
    )
    .toArray();
  const forget: Record<string, string[]> = {};
  for (const row of rows) {
    sql.exec("DELETE FROM league_jobs WHERE id = ?", row.id);
    kv.delete(jobStreakKey(row.id));
    kv.delete(triedKey(row.id));
  }
  for (const row of rows) {
    if (row.state !== "waiting" || !row.request_key) continue;
    // A live job waiting on the same request still wants its answer.
    if (
      sql
        .exec(
          "SELECT 1 FROM league_jobs WHERE state = 'waiting' AND request_key = ? LIMIT 1",
          row.request_key,
        )
        .toArray().length
    )
      continue;
    const { provider } = JSON.parse(row.payload) as { provider: string };
    forget[provider] = [...(forget[provider] ?? []), row.request_key];
  }
  for (const [provider, keys] of Object.entries(forget))
    queueForget(kv, provider, keys);
  kv.put(CADENCE_KEY, CADENCE);
}
