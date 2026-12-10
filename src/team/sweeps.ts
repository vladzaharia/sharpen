import type { Core } from "../core/module";
import { assignDuties, dutyGames, nextDutyWake } from "./duties";
import { quietTimes } from "./posts";
import { advanceAsks, nextAskWake } from "./sub-asks";

/** The earlier of the wakes that are set; each is read apart, so one that throws costs only itself. */
const earliest = (...reads: (() => number | null)[]) => {
  let next: number | null = null;
  for (const read of reads)
    try {
      const at = read();
      if (at !== null && (next === null || at < next)) next = at;
    } catch {
      // This wake is skipped.
    }
  return next;
};

/**
 * The next moment a team sweep is due, epoch seconds: a sub ask moving on, or a game entering the duty window. Null when
 * none is. Never throws, so the alarm always gets a time. `now` is the alarm's clock.
 */
export function teamWake(
  sql: SqlStorage,
  now = Math.floor(Date.now() / 1000),
): number | null {
  return earliest(
    () => nextAskWake(sql),
    () => nextDutyWake(sql, now),
  );
}

const logFailure = (event: string, error: unknown, game?: string) =>
  console.error(
    JSON.stringify({
      event,
      module: "team",
      game,
      error: error instanceof Error ? error.message : String(error),
    }),
  );

/**
 * The team's timed work, run by the alarm. Sub asks move on in one transaction, so a restart resumes from what is stored.
 * Duties are given out afterwards, one transaction per game: a game that fails is logged and holds back neither the asks
 * nor the duties of other games; once all are tried the sweep throws, and the next one comes after its backoff.
 */
export function runTeamSweeps(core: Pick<Core, "storage">, now: number) {
  const quiet = quietTimes(core);
  if (!quiet) return;
  const { storage } = core;
  storage.transactionSync(() => advanceAsks(storage.sql, now, quiet));
  let games: string[] = [];
  try {
    games = dutyGames(storage.sql, now);
  } catch (error) {
    logFailure("team_duties_failed", error);
  }
  let failed = 0;
  for (const id of games)
    try {
      storage.transactionSync(() => assignDuties(storage.sql, id, now));
    } catch (error) {
      failed++;
      logFailure("team_duties_failed", error, id);
    }
  // The step fails, so its backoff applies; without it a game that keeps failing has no rows and wakes the alarm again at once.
  if (failed)
    throw new Error(`Duties failed for ${failed} of ${games.length} games`);
}
