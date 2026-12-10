import type { Core } from "../core/module";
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

/** The team's timed work, run by the alarm: sub asks move on. One transaction, so a restart resumes from what is stored. */
export function runTeamSweeps(core: Pick<Core, "storage">, now: number) {
  const quiet = quietTimes(core);
  if (!quiet) return;
  core.storage.transactionSync(() => advanceAsks(core.storage.sql, now, quiet));
}
