import type { LeagueSource } from "../source";
import type { SourceId } from "../sources";
import { khlSource } from "./khl/index";

/** Each registered source's runtime, one per descriptor in `LEAGUE_SOURCES`. Look one up with `leagueSource`. */
export const SOURCE_RUNTIMES: Readonly<Record<SourceId, LeagueSource>> = {
  khl: khlSource,
};
