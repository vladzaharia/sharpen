import { KHL_LEAGUE_REF } from "../../league/sources/khl/refs";
import { KRAKEN_BOOK } from "../books/books";
import data from "../books/khl/2026-09-15-r2.json" with { type: "json" };
import type { Revision } from "../books/types";
import parent from "../books/usah/2025-29-r2.json" with { type: "json" };
import { leagueValues, seedRevision } from "./revision";
import type { SeedSet } from "./types";

const revision = data as unknown as Revision;
const previousId = `${KRAKEN_BOOK}:${KHL_LEAGUE_REF}:2026-09-15`;

export const KHL_2026_09_15: SeedSet = {
  id: `${previousId}:reference-2`,
  previousIds: [previousId],
  authority: "league",
  provider: KRAKEN_BOOK,
  leagueRef: KHL_LEAGUE_REF,
  title: "Kraken Hockey League guidelines",
  revisionLabel: "rev 9/15/2026",
  ...seedRevision(revision, "league"),
  values: leagueValues(revision, parent as unknown as Revision, {
    penalty_length: "penalty-lengths",
    three_penalty_limit: "three-penalty-ejection",
    three_penalty_ladder: "three-penalty-ladder",
    major_minimum: "major",
    second_major_minimum: "two-majors",
    third_major_minimum: "three-majors",
    game_misconduct_games: "game-misconduct",
    match_minimum: "match",
    window_months: "three-penalty-ladder",
    appeal_minimum_games: "appeals",
    appeal_days: "appeals",
    roster_skaters: "roster-size",
    roster_goalies: "roster-size",
    start_minimum: "start-minimum",
    forfeit_below: "start-minimum",
    playoff_minimum_games: "playoff-eligibility",
    division_gap: "two-division",
    forfeit_playoff_risk: "forfeits",
    ineligible_ladder: "ineligible-player",
    reentry_total_games: "twenty-games",
  }),
};
