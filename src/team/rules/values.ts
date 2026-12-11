import { InputError } from "../../errors";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function whole(v: unknown, min: number, max = 1000): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max)
    throw new Error(`a whole number from ${min} to ${max}`);
  return v;
}
function object(v: unknown, keys: string[], optional: string[] = []): Json {
  if (!isObject(v)) throw new Error("an object");
  for (const key of Object.keys(v))
    if (!keys.includes(key) && !optional.includes(key))
      throw new Error(`no ${key}`);
  for (const key of keys) if (!Object.hasOwn(v, key)) throw new Error(`${key}`);
  return v;
}
const flag = (v: unknown) => {
  if (typeof v !== "boolean") throw new Error("true or false");
  return v;
};
const games = (v: unknown) => {
  const o = object(v, ["games"]);
  whole(o.games, 1);
};
const lengths = (v: unknown) => {
  const o = object(v, ["minor", "major", "misconduct"]);
  for (const k of ["minor", "major", "misconduct"]) whole(o[k], 1, 3600);
};
const steps = (
  v: unknown,
  fields: Record<string, (x: unknown) => unknown>,
): Json[] => {
  if (!Array.isArray(v) || !v.length) throw new Error("steps");
  let last = 0;
  return v.map((step) => {
    const o = object(step, ["occurrence", ...Object.keys(fields)]);
    const n = whole(o.occurrence, 1, 50);
    if (n <= last) throw new Error("steps in order");
    last = n;
    for (const [k, check] of Object.entries(fields)) check(o[k]);
    return o;
  });
};

/** Each key's typed value (design 18.4); a check throws a short description of what it wants. */
const KEYS = {
  penalty_length: (v) => {
    const o = object(v, [
      "early",
      "late",
      "carryoverReduction",
      "overtimeExpands",
    ]);
    lengths(o.early);
    lengths(o.late);
    const r = object(o.carryoverReduction, ["numerator", "denominator"]);
    const d = whole(r.denominator, 1, 10);
    if (whole(r.numerator, 0, 10) >= d)
      throw new Error("a reduction below one");
    flag(o.overtimeExpands);
  },
  three_penalty_limit: (v) => {
    const o = object(v, ["limit", "counts"]);
    whole(o.limit, 1, 20);
    const c = object(o.counts, [
      "misconduct",
      "doubleMinor",
      "penaltyShot",
      "delayedWithGoal",
      "benchMinor",
    ]);
    for (const k of Object.keys(c)) whole(c[k], 0, 5);
  },
  three_penalty_ladder: (v) => {
    const o = object(v, ["steps", "committeeFrom"]);
    const list = steps(o.steps, { games: (x) => whole(x, 1) });
    if (whole(o.committeeFrom, 1, 50) <= Number(list.at(-1)?.occurrence))
      throw new Error("a committee step after the last");
  },
  major_minimum: games,
  second_major_minimum: games,
  third_major_minimum: games,
  game_misconduct_games: games,
  match_minimum: (v, version = 2) => {
    const o = object(
      v,
      ["games", "openEnded"],
      version >= 2 ? ["ifSuspended"] : [],
    );
    if ("ifSuspended" in o && o.ifSuspended !== true)
      throw new Error("ifSuspended to be true");
    whole(o.games, 1);
    flag(o.openEnded);
  },
  window_months: (v, version = 2) => {
    const o = object(v, ["months", "rolling"]);
    whole(o.months, 1, 120);
    if (version === 1 || o.rolling !== null) flag(o.rolling);
  },
  appeal_minimum_games: games,
  appeal_days: (v) => {
    whole(object(v, ["days"]).days, 1, 365);
  },
  roster_skaters: (v) => rosterRange(v),
  roster_goalies: (v) => rosterRange(v),
  start_minimum: (v) => players(v),
  forfeit_below: (v) => players(v),
  playoff_minimum_games: (v) => {
    const o = object(v, ["fallWinter", "summer"]);
    whole(o.fallWinter, 0, 100);
    whole(o.summer, 0, 100);
  },
  division_gap: (v) => {
    whole(object(v, ["divisions"]).divisions, 1, 20);
  },
  forfeit_playoff_risk: (v) => {
    whole(object(v, ["forfeits"]).forfeits, 1, 20);
  },
  ineligible_ladder: (v) => {
    const o = object(v, ["steps"]);
    steps(o.steps, {
      effect: (x) => {
        if (!["forfeit", "playoff-ban", "season-forfeited"].includes(String(x)))
          throw new Error("an effect");
      },
      captainGamesMin: (x) => {
        if (x !== null) whole(x, 1);
      },
    });
  },
  reentry_total_games: games,
  // Unset until the league answers (design 18.4).
  served_on_forfeit: flag,
  served_across_teams: flag,
  count_game_misconduct_with_major: flag,
  count_match: flag,
  reentry_window: (v) => {
    whole(object(v, ["months"]).months, 1, 120);
  },
} satisfies Record<string, (v: unknown, version?: number) => void>;
function rosterRange(v: unknown) {
  const o = object(v, ["min", "max"]);
  if (whole(o.min, 0, 100) > whole(o.max, 0, 100))
    throw new Error("a minimum not above the maximum");
}
function players(v: unknown) {
  whole(object(v, ["players"]).players, 1, 30);
}

export type RuleKey = keyof typeof KEYS;
export const VALUE_KEYS = Object.keys(KEYS) as RuleKey[];
const isRuleKey = (key: string): key is RuleKey => Object.hasOwn(KEYS, key);

/**
 * Revision files and overrides carry their schema version. Every reader retains
 * the earlier keys and validates historical values against their original shape.
 * Each list is frozen once a file uses it: adding a key to `KEYS` means a new
 * version, never an edit here, so existing files keep their hashes. A version
 * that adds keys also needs the validator to refuse a child that inherits a
 * key its parent's version does not read.
 */
const V1_KEYS = Object.freeze([
  "penalty_length",
  "three_penalty_limit",
  "three_penalty_ladder",
  "major_minimum",
  "second_major_minimum",
  "third_major_minimum",
  "game_misconduct_games",
  "match_minimum",
  "window_months",
  "appeal_minimum_games",
  "appeal_days",
  "roster_skaters",
  "roster_goalies",
  "start_minimum",
  "forfeit_below",
  "playoff_minimum_games",
  "division_gap",
  "forfeit_playoff_risk",
  "ineligible_ladder",
  "reentry_total_games",
  "served_on_forfeit",
  "served_across_teams",
  "count_game_misconduct_with_major",
  "count_match",
  "reentry_window",
] as const);
export const SCHEMA_VERSIONS: Readonly<Record<number, readonly RuleKey[]>> = {
  1: V1_KEYS,
  2: V1_KEYS,
};
/** The version new revision files and overrides are written in. */
export const SCHEMA_VERSION = 2;

/** The keys a schema version reads, or null when no reader knows that version. */
export const keysOf = (version: unknown): readonly RuleKey[] | null =>
  typeof version === "number" && Object.hasOwn(SCHEMA_VERSIONS, version)
    ? (SCHEMA_VERSIONS[version] ?? null)
    : null;

/** What a value needs under a schema version, or null when it fits. */
export function checkValue(
  key: string,
  value: unknown,
  version: number,
): string | null {
  const keys = keysOf(version);
  if (!keys) return `schema version ${version} has no reader`;
  if (!isRuleKey(key) || !keys.includes(key)) return `no key ${key}`;
  try {
    KEYS[key](value, version);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

/**
 * Keys whose value is one number, and that number's field: the only keys a
 * book may mark as a floor (rulebook design 2.7).
 */
export const FLOOR_FIELDS: Readonly<
  Partial<Record<RuleKey, "games" | "days" | "players">>
> = {
  major_minimum: "games",
  second_major_minimum: "games",
  third_major_minimum: "games",
  game_misconduct_games: "games",
  appeal_minimum_games: "games",
  reentry_total_games: "games",
  appeal_days: "days",
  start_minimum: "players",
  forfeit_below: "players",
};

/** The value as stored JSON, or null to unset it. Throws an InputError naming the key. */
export function validateValue(key: string, value: unknown): string | null {
  const check = isRuleKey(key) ? KEYS[key] : undefined;
  if (!check) throw new InputError("Choose a rule value.", "key");
  if (value === null || value === undefined) return null;
  try {
    check(value, SCHEMA_VERSION);
  } catch (error) {
    throw new InputError(
      `That value needs ${(error as Error).message}.`,
      "value",
    );
  }
  return JSON.stringify(value);
}
