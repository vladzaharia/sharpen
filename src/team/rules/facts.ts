import { Temporal } from "@js-temporal/polyfill";
import type { JerseyColors } from "../../core/jerseys";
import { teamMarks } from "../team-marks";
import { rulesAt, seasonKey } from "./resolve";
import { boundSets, seedForBook } from "./store";
import type { RuleKey } from "./values";

type Sql = Pick<SqlStorage, "exec">;

type Lengths = { minor: number; major: number; misconduct: number };
type Games = { games: number };
type Range = { min: number; max: number };

/** The numbers a rulebook page draws, as `values.ts` checks them. Each is the value the team's own checks use. */
export type FactValues = {
  /** Seconds. */
  penalty_length: {
    early: Lengths;
    late: Lengths;
    carryoverReduction: { numerator: number; denominator: number };
    overtimeExpands: boolean;
  };
  three_penalty_limit: { limit: number };
  three_penalty_ladder: {
    steps: { occurrence: number; games: number }[];
    committeeFrom: number;
  };
  major_minimum: Games;
  second_major_minimum: Games;
  third_major_minimum: Games;
  playoff_minimum_games: { fallWinter: number; summer: number };
  roster_skaters: Range;
  roster_goalies: Range;
  start_minimum: { players: number };
  appeal_days: { days: number };
  division_gap: { divisions: number };
  reentry_total_games: Games;
};
export type FactKey = keyof FactValues;
export const FACT_KEYS = [
  "penalty_length",
  "three_penalty_limit",
  "three_penalty_ladder",
  "major_minimum",
  "second_major_minimum",
  "third_major_minimum",
  "playoff_minimum_games",
  "roster_skaters",
  "roster_goalies",
  "start_minimum",
  "appeal_days",
  "division_gap",
  "reentry_total_games",
] as const satisfies readonly (FactKey & RuleKey)[];

export type RuleFacts = {
  /** The decided values only, each with the publication it was read from. */
  claims: { [K in FactKey]?: { value: FactValues[K]; set: string } };
  us: JerseyColors | null;
  them: JerseyColors | null;
};

type Fixture = {
  provider: string | null;
  league_ref: string | null;
  season_ref: string | null;
  opponent_team_id: string | null;
};

/** The rules in force for a team today, by the season of its next game, and the two jerseys of that game. */
export function rulesFacts(
  sql: Sql,
  { teamId, now, zone }: { teamId: string; now: number; zone: string },
): RuleFacts {
  const date = Temporal.Instant.fromEpochMilliseconds(now * 1000)
    .toZonedDateTimeISO(zone)
    .toPlainDate()
    .toString();
  const game = (where: string) =>
    sql
      .exec<Fixture>(
        `SELECT provider, league_ref, season_ref, opponent_team_id FROM games WHERE team_id = ? AND ${where} LIMIT 1`,
        teamId,
        now,
      )
      .toArray()[0];
  const next = game(
    "starts_at > ? AND status = 'scheduled' ORDER BY starts_at, id",
  );
  const played = next ?? game("starts_at <= ? ORDER BY starts_at DESC, id");
  const marks = teamMarks(sql, [teamId, next?.opponent_team_id]);
  const colors = (id: string | null | undefined) =>
    (id && marks.get(id)?.jerseyColors) || null;

  const season = seasonKey(played ?? {});
  const rules = rulesAt(sql, { teamId, date, season });
  const sets = boundSets(sql);
  const seed = rules.book && seedForBook(rules.book);
  const league =
    sets.league &&
    seed?.provider === sets.league.provider &&
    seed.leagueRef === sets.league.league_ref
      ? sets.league.id
      : null;
  const from = (origin: string) => {
    if (origin === sets.league?.id || origin === sets.usah?.id) return origin;
    const book = origin.startsWith("override:") ? origin.split(":")[1] : origin;
    if (book === "usah") return sets.usah?.id ?? null;
    return book === rules.book ? league : null;
  };
  const claims: RuleFacts["claims"] = {};
  for (const key of FACT_KEYS) {
    const claim = rules.claim(key);
    const set = claim && from(claim.origin);
    // A stored value passed its key's check in values.ts before it was written.
    if (claim && set)
      Object.assign(claims, { [key]: { value: claim.value, set } });
  }
  return { claims, us: colors(teamId), them: colors(next?.opponent_team_id) };
}

/** A player on several teams reads the rules of the one that plays next and has a rulebook. */
export function playerFacts(
  sql: Sql,
  teams: readonly string[],
  at: { now: number; zone: string },
): RuleFacts | null {
  const next = new Map(
    sql
      .exec<{ team_id: string; at: number }>(
        "SELECT team_id, MIN(starts_at) AS at FROM games WHERE starts_at > ? AND status = 'scheduled' GROUP BY team_id",
        at.now,
      )
      .toArray()
      .map((row) => [row.team_id, row.at]),
  );
  const when = (team: string) => next.get(team) ?? Number.MAX_SAFE_INTEGER;
  for (const teamId of [...teams].sort((a, b) => when(a) - when(b))) {
    const facts = rulesFacts(sql, { teamId, ...at });
    if (Object.keys(facts.claims).length) return facts;
  }
  return null;
}
