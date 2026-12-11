import type { LeagueSource } from "../source";
import { assertPoliteness, type SourceId } from "../sources";
import { icalSource } from "./ical/index";
import { khlSource } from "./khl/index";

/** Each registered source's runtime, one per descriptor in `LEAGUE_SOURCES`. Look one up with `leagueSource`. */
export const SOURCE_RUNTIMES: Readonly<Record<SourceId, LeagueSource>> = {
  khl: khlSource,
  ical: icalSource,
};

// A runtime whose limits are missing or not positive never loads: the same check the descriptors pass.
for (const [id, runtime] of Object.entries(SOURCE_RUNTIMES))
  assertPoliteness(id, runtime.politeness);
