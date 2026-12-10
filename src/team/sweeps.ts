import type { Core } from "../core/module";
import { assignDuties, dutyGames } from "./duties";
import { quietTimes } from "./posts";
import { advanceAsks, nextAskWake } from "./sub-asks";

/** The next moment a team sweep is due, epoch seconds; null when none is. Never throws, so the alarm always gets a time. */
export function teamWake(sql: SqlStorage): number | null {
  try {
    return nextAskWake(sql);
  } catch {
    return null;
  }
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
 * Duties are given out afterwards, one transaction per game: a game that fails is logged and skipped, and holds back
 * neither the asks nor the duties of other games. It is tried again by the next sweep.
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
  for (const id of games)
    try {
      storage.transactionSync(() => assignDuties(storage.sql, id, now));
    } catch (error) {
      logFailure("team_duties_failed", error, id);
    }
}
