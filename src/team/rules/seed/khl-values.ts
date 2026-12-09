import type { SeedValue } from "./types";

/** Values the guidelines state (design 18.4). Lengths are in seconds. Values no document gives are not seeded and read as unset. */
export const KHL_VALUES: SeedValue[] = [
  {
    key: "penalty_length",
    entryKey: "penalty-lengths",
    value: {
      early: { minor: 180, major: 420, misconduct: 600 },
      late: { minor: 120, major: 300, misconduct: 600 },
      carryoverReduction: { numerator: 1, denominator: 3 },
      overtimeExpands: false,
    },
  },
  {
    key: "three_penalty_limit",
    entryKey: "three-penalty-ejection",
    value: {
      limit: 3,
      counts: {
        misconduct: 1,
        doubleMinor: 2,
        penaltyShot: 1,
        delayedWithGoal: 1,
        benchMinor: 0,
      },
    },
  },
  {
    key: "three_penalty_ladder",
    entryKey: "three-penalty-ladder",
    value: {
      steps: [
        { occurrence: 3, games: 1 },
        { occurrence: 4, games: 2 },
        { occurrence: 5, games: 4 },
        { occurrence: 6, games: 8 },
      ],
      committeeFrom: 7,
    },
  },
  { key: "major_minimum", entryKey: "major", value: { games: 2 } },
  { key: "second_major_minimum", entryKey: "two-majors", value: { games: 4 } },
  {
    key: "third_major_minimum",
    entryKey: "three-majors",
    value: { games: 20 },
  },
  {
    key: "game_misconduct_games",
    entryKey: "game-misconduct",
    value: { games: 1 },
  },
  {
    key: "match_minimum",
    entryKey: "match",
    value: { games: 1, openEnded: true },
  },
  {
    key: "window_months",
    entryKey: "three-penalty-ladder",
    value: { months: 12, rolling: true },
  },
  { key: "appeal_minimum_games", entryKey: "appeals", value: { games: 3 } },
  { key: "appeal_days", entryKey: "appeals", value: { days: 7 } },
  {
    key: "roster_skaters",
    entryKey: "roster-size",
    value: { min: 9, max: 24 },
  },
  { key: "roster_goalies", entryKey: "roster-size", value: { min: 1, max: 1 } },
  { key: "start_minimum", entryKey: "start-minimum", value: { players: 6 } },
  { key: "forfeit_below", entryKey: "start-minimum", value: { players: 4 } },
  {
    key: "playoff_minimum_games",
    entryKey: "playoff-eligibility",
    value: { fallWinter: 8, summer: 4 },
  },
  { key: "division_gap", entryKey: "two-division", value: { divisions: 2 } },
  { key: "forfeit_playoff_risk", entryKey: "forfeits", value: { forfeits: 3 } },
  {
    key: "ineligible_ladder",
    entryKey: "ineligible-player",
    value: {
      steps: [
        { occurrence: 1, effect: "forfeit", captainGamesMin: 2 },
        { occurrence: 2, effect: "playoff-ban", captainGamesMin: 10 },
        { occurrence: 3, effect: "season-forfeited", captainGamesMin: null },
      ],
    },
  },
  {
    key: "reentry_total_games",
    entryKey: "twenty-games",
    value: { games: 20 },
  },
];
