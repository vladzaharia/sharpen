/**
 * Season goals, counted from what the server holds. Nothing here reads or
 * writes: Rally, Stride and the strip all get their numbers from `countGoal`.
 */
export const GOAL_KINDS = {
  wins: { average: false, atMost: false, decimals: 0, max: 200 },
  points: { average: false, atMost: false, decimals: 0, max: 400 },
  gf: { average: true, atMost: false, decimals: 1, max: 30 },
  ga: { average: true, atMost: true, decimals: 1, max: 30 },
  pp: { average: false, atMost: false, decimals: 0, max: 200 },
  pk: { average: false, atMost: true, decimals: 0, max: 200 },
  pen: { average: true, atMost: true, decimals: 1, max: 30 },
  in: { average: true, atMost: false, decimals: 0, max: 40 },
} as const;

export type GoalKind = keyof typeof GOAL_KINDS;

export const isGoalKind = (value: unknown): value is GoalKind =>
  typeof value === "string" && Object.hasOwn(GOAL_KINDS, value);

/** A number that fits its kind: above zero, within the limit, whole or one decimal. */
export function isGoalNumber(kind: GoalKind, value: unknown): value is number {
  const { decimals, max } = GOAL_KINDS[kind];
  const scale = 10 ** decimals;
  return (
    typeof value === "number" &&
    value > 0 &&
    value <= max &&
    Math.round(value * scale) / scale === value
  );
}

export type GoalGame = {
  id: string;
  startsAt: number;
  opponent: string;
  /** Final or forfeit. Otherwise it is still to come. */
  played: boolean;
  forfeit: boolean;
  result: string | null;
  goalsFor: number | null;
  goalsAgainst: number | null;
  /** Null where the game has no sheet to say. */
  ppFor: number | null;
  ppAgainst: number | null;
  penalties: number | null;
  /** How many were In at 6 PM the evening before. Null when nobody counted. */
  inCount: number | null;
};

export type GoalState = "going" | "reached" | "out" | "settled";

export type GoalCount = {
  /** Null for an average before its first game. */
  now: number | null;
  played: number;
  /** Null without a schedule. */
  left: number | null;
  /** Where a total ends at this rate. */
  rate: number | null;
  state: GoalState;
  /** The game that reached it. */
  reachedGame: string | null;
  games: { id: string; startsAt: number; opponent: string; value: number }[];
};

const oneDecimal = (value: number) => Math.round(value * 10) / 10;

const POINTS: Record<string, number> = { W: 2, T: 1, OTL: 1, SOL: 1 };

/** What a played game brought, or null when it says nothing about this kind. */
function brought(kind: GoalKind, game: GoalGame): number | null {
  if (kind === "wins")
    return game.result === null ? null : game.result === "W" ? 1 : 0;
  if (kind === "points")
    return game.result === null ? null : (POINTS[game.result] ?? 0);
  if (kind === "in") return game.inCount;
  // A total of goals keeps a forfeit's score; nothing that needs play does.
  if (game.forfeit) return null;
  if (kind === "gf") return game.goalsFor;
  if (kind === "ga") return game.goalsAgainst;
  if (kind === "pp") return game.ppFor;
  if (kind === "pk") return game.ppAgainst;
  return game.penalties;
}

/**
 * `games` are the season's, oldest first. `schedule` says the games still to
 * come are known; `over` that the last of them is played.
 */
export function countGoal(
  goal: { kind: GoalKind; number: number },
  games: readonly GoalGame[],
  season: { schedule: boolean; over: boolean },
): GoalCount {
  const { average, atMost } = GOAL_KINDS[goal.kind];
  const counted: GoalCount["games"] = [];
  let played = 0;
  let toCome = 0;
  let total = 0;
  let first: string | null = null;
  for (const game of games) {
    if (!game.played) {
      toCome++;
      continue;
    }
    played++;
    const value = brought(goal.kind, game);
    if (value === null) continue;
    counted.push({
      id: game.id,
      startsAt: game.startsAt,
      opponent: game.opponent,
      value,
    });
    total += value;
    if (!first && total >= goal.number) first = game.id;
  }
  const now = !average
    ? total
    : counted.length
      ? oneDecimal(total / counted.length)
      : null;
  const left = season.schedule ? toCome : null;
  const countTo = !average && !atMost;
  const rate =
    countTo && left !== null && played > 0
      ? Math.round((total / played) * (played + left))
      : null;

  let state: GoalState = "going";
  let reachedGame: string | null = null;
  if (countTo) {
    const perGame =
      goal.kind === "wins" ? 1 : goal.kind === "points" ? 2 : null;
    if (total >= goal.number) {
      state = "reached";
      reachedGame = first;
    } else if (season.over) state = "settled";
    else if (
      left !== null &&
      perGame !== null &&
      total + left * perGame < goal.number
    )
      state = "out";
  } else if (season.over) {
    const met =
      now !== null && (atMost ? now <= goal.number : now >= goal.number);
    state = met ? "reached" : "settled";
    if (met) reachedGame = counted.at(-1)?.id ?? null;
  } else if (atMost && left !== null) {
    // Even with nothing more against, the season would end over the number.
    const best = average
      ? oneDecimal(total / Math.max(1, counted.length + left))
      : total;
    if (best > goal.number) state = "out";
  }
  return {
    now,
    played,
    left,
    rate,
    state,
    reachedGame,
    games: counted,
  };
}
