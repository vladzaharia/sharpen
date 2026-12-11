import { LEAGUE_SOURCES } from "../src/team/league/sources";
import { SOURCE_RUNTIMES } from "../src/team/league/sources/runtimes";

/** A registered source that reads a schedule and nothing else: no roster, no logos. */
export const SCHEDULE_ONLY = "sched";

export async function withScheduleOnlySource<T>(run: () => Promise<T>) {
  const sources = LEAGUE_SOURCES as unknown as Record<string, unknown>;
  const runtimes = SOURCE_RUNTIMES as unknown as Record<string, unknown>;
  sources[SCHEDULE_ONLY] = {
    ...LEAGUE_SOURCES.khl,
    id: SCHEDULE_ONLY,
    scopes: { schedule: ["schedule"] },
  };
  runtimes[SCHEDULE_ONLY] = { ...SOURCE_RUNTIMES.khl, id: SCHEDULE_ONLY };
  try {
    return await run();
  } finally {
    delete sources[SCHEDULE_ONLY];
    delete runtimes[SCHEDULE_ONLY];
  }
}
