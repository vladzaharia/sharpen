import type { FactKey, RuleFacts } from "../../../src/team/rules/facts";
import type { Rule } from "./lists";

/** What a league may leave out is left out: every number here is in force for the team. */
type Claims = RuleFacts["claims"];
type Entry = Pick<Rule, "key" | "rule_set_id" | "title" | "body" | "edited">;

export const plainMinutes = (seconds: number) =>
  seconds % 60 ? clock(seconds) : String(seconds / 60);
export const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
const games = (count: number) => `${count} ${count === 1 ? "game" : "games"}`;
const minutes = (seconds: number) =>
  seconds % 60 ? clock(seconds) : `${seconds / 60} min`;

/** The rule each number is written in. */
export const FACT_RULES = {
  penalty_length: ["penalty-lengths", "third-period-carryover"],
  three_penalty_limit: ["three-penalty-ejection"],
  three_penalty_ladder: ["three-penalty-ladder"],
  major_minimum: ["major"],
  second_major_minimum: ["two-majors"],
  third_major_minimum: ["three-majors"],
  playoff_minimum_games: ["playoff-eligibility"],
  roster_skaters: ["roster-size"],
  roster_goalies: ["roster-size"],
  start_minimum: ["start-minimum"],
  appeal_days: ["appeals"],
  division_gap: ["two-division"],
  reentry_total_games: ["twenty-games"],
} as const satisfies Record<FactKey, readonly string[]>;

/** A decided value, when this rule of this book is the one it is written in. */
export function claimOf<K extends FactKey>(
  rule: Pick<Entry, "key" | "rule_set_id">,
  claims: Claims | undefined,
  key: K,
) {
  const claim = claims?.[key];
  const rules: readonly string[] = FACT_RULES[key];
  return claim?.set === rule.rule_set_id && rules.includes(rule.key)
    ? (claim.value as NonNullable<Claims[K]>["value"])
    : undefined;
}

export type Numbered = { lines: string[]; fine?: string };

/** The number a rule comes down to, large. */
export function numberOf(
  rule: Entry,
  claims: Claims | undefined,
): Numbered | undefined {
  const lengths = claimOf(rule, claims, "penalty_length");
  if (lengths && rule.key === "penalty-lengths")
    return { lines: [minutes(lengths.early.minor)] };
  const limit = claimOf(rule, claims, "three_penalty_limit");
  if (limit) return { lines: [`${limit.limit} and out`] };
  const ladder = claimOf(rule, claims, "three_penalty_ladder");
  if (ladder)
    return {
      lines: [ladder.steps.map((step) => step.games).join(", "), "games"],
    };
  for (const key of [
    "major_minimum",
    "second_major_minimum",
    "third_major_minimum",
    "reentry_total_games",
  ] as const) {
    const least = claimOf(rule, claims, key);
    if (least) return { lines: [games(least.games)] };
  }
  const playoff = claimOf(rule, claims, "playoff_minimum_games");
  if (playoff)
    return {
      lines: [games(playoff.fallWinter)],
      ...(playoff.summer !== playoff.fallWinter && {
        fine: `${playoff.summer} in summer`,
      }),
    };
  const skaters = claimOf(rule, claims, "roster_skaters");
  if (skaters) return { lines: [`${skaters.min} to ${skaters.max}`] };
  const appeal = claimOf(rule, claims, "appeal_days");
  if (appeal)
    return { lines: [`${appeal.days} ${appeal.days === 1 ? "day" : "days"}`] };
  const start = claimOf(rule, claims, "start_minimum");
  if (start) return { lines: [`${start.players} to start`] };
  return undefined;
}

export type Fact<R = Rule> = {
  scene: "box" | "pucks" | "games" | "net" | "bench";
  name: string;
  over: string;
  lines: string[];
  fine?: string;
  /** How many are drawn, or how many seconds the clock starts with. */
  count: number;
  rule: R;
};

/** What the front of the book says, one at a time: the numbers of the league first. */
export function frontFacts<R extends Entry>(
  entries: R[],
  claims: Claims | undefined,
  bookName: (id: string) => string | undefined,
): Fact<R>[] {
  const at = (key: FactKey) => {
    const claim = claims?.[key];
    const rule = entries.find(
      (one) => one.key === FACT_RULES[key][0] && one.rule_set_id === claim?.set,
    );
    return rule && { rule, number: numberOf(rule, claims) };
  };
  const facts: Fact<R>[] = [];
  const minor = at("penalty_length");
  const lengths = claims?.penalty_length?.value;
  if (minor?.number && lengths) {
    const { early, late } = lengths;
    facts.push({
      scene: "box",
      name: "Minor",
      over: "Minor penalty",
      lines: minor.number.lines,
      fine: [
        bookName(minor.rule.rule_set_id),
        late.minor !== early.minor &&
          `${plainMinutes(late.minor)} in the third`,
      ]
        .filter(Boolean)
        .join(", "),
      count: early.minor,
      rule: minor.rule,
    });
  }
  const third = at("three_penalty_limit");
  const limit = claims?.three_penalty_limit?.value.limit;
  if (third?.number && limit)
    facts.push({
      scene: "pucks",
      name: limit === 3 ? "Third penalty" : "Penalty limit",
      over: "Penalties in a game",
      lines: third.number.lines,
      count: limit,
      rule: third.rule,
    });
  const playoffs = at("playoff_minimum_games");
  const least = claims?.playoff_minimum_games?.value.fallWinter;
  if (playoffs?.number && least)
    facts.push({
      scene: "games",
      name: "Playoffs",
      over: "To play in the playoffs",
      ...playoffs.number,
      count: least,
      rule: playoffs.rule,
    });
  // The league's words, not a number: said only while they are the book's own.
  const goalie = entries.find(
    (one) =>
      one.key === "playoff-goalie-sub" &&
      !one.edited &&
      /higher division/.test(one.body),
  );
  if (goalie)
    facts.push({
      scene: "net",
      name: "Goalie subs",
      over: goalie.title,
      lines: ["Same level", "or lower"],
      count: 1,
      rule: goalie,
    });
  const start = at("start_minimum");
  const players = claims?.start_minimum?.value.players;
  if (start?.number && players)
    facts.push({
      scene: "bench",
      name: "To start",
      over: "Skaters and goalie",
      lines: start.number.lines,
      count: players,
      rule: start.rule,
    });
  return facts.slice(0, 4);
}
