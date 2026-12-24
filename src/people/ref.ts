import { keyOf } from "../team/coaching/report-key";

/** How an address names a league player nobody holds: the league's own ids stay out of it. */
export const leagueRowRef = (key: string) => `league-${keyOf(key)}`;
