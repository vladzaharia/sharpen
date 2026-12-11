// What a division's stored skater records add to a team's rating: pure maths, no storage, no clock. Constants and their
// sources are in rating.ts; the reads are evidence.ts's.
import {
  BORROW_W_FULL,
  BORROW_W_MIN,
  CARRY_CAP,
  CARRY_SHARE,
  CARRY_STEP_DECAY,
  GAP_CAP,
  GOAL_WEIGHT,
  NO_PRIOR,
  PIM_CAP,
  PIM_WEIGHT,
  type Prior,
  Q_STEP,
  ROLE_SHARE,
  SPREAD_MIN_GAMES,
  SPREAD_REFERENCE,
  SPREAD_SCALE_MAX,
  SPREAD_SCALE_MIN,
  TOTALS_ASSIST_WEIGHT,
  Y_MAX,
  Y_MIN,
} from "./rating";

/** A skater's season line. */
export type SkaterLine = {
  games: number;
  goals: number;
  assists: number;
  pim: number;
};
/** A line and how much of it counts: 1 for our own division, less for a borrowed one. */
export type PooledLine = SkaterLine & { lambda: number };

const clamp = (x: number, low: number, high: number) =>
  Math.min(high, Math.max(low, x));

/** Game value per game from totals: goals, assists at the totals weight, and capped penalty minutes. */
export function lineValue(line: SkaterLine): number {
  return (
    (GOAL_WEIGHT * line.goals +
      TOTALS_ASSIST_WEIGHT * line.assists -
      PIM_WEIGHT * Math.min(line.pim, PIM_CAP * line.games)) /
    line.games
  );
}

/** The weight of a division one step on, given the skater-games already pooled; `step` counts from 1. */
export function borrowWeight(step: number, pooled: number): number {
  return (
    0.5 ** (step - 1) *
    clamp((BORROW_W_FULL - pooled) / (BORROW_W_FULL - BORROW_W_MIN), 0, 1)
  );
}

/**
 * The between-player spread of game value around `centre`, in game-value units: the weighted variance of the lines with
 * enough games, less the variance that is only luck. A line's mean game value is (G + a*A - p*PIM) / GP with Poisson G
 * and A, so luck contributes (g^2 Var G + a^2 Var A) / GP^2, estimated from the line's own totals as (g^2 G + a^2 A) / GP^2; the
 * penalty term (p = 0.075, capped) is left out, so luck is slightly under-counted and the spread slightly high. Null
 * when no line has the games.
 */
export function measuredSpread(
  lines: readonly PooledLine[],
  centre: number,
): number | null {
  let weight = 0;
  let squares = 0;
  let luck = 0;
  for (const line of lines) {
    if (line.games < SPREAD_MIN_GAMES || line.lambda <= 0) continue;
    const w = line.lambda * line.games;
    weight += w;
    squares += w * (lineValue(line) - centre) ** 2;
    luck +=
      (line.lambda *
        (GOAL_WEIGHT ** 2 * line.goals +
          TOTALS_ASSIST_WEIGHT ** 2 * line.assists)) /
      line.games;
  }
  return weight > 0 ? Math.sqrt(Math.max(0, (squares - luck) / weight)) : null;
}

/**
 * The prior of a set of pooled lines, in the order given: the average game value sets both baselines and the spread
 * between players (with the share that is only luck taken out) sets the scale. No games at all is no prior.
 */
export function priorOf(
  lines: readonly PooledLine[],
  carried: Prior["carried"] = [],
): Prior {
  let weight = 0;
  let total = 0;
  for (const line of lines) {
    if (line.games <= 0 || line.lambda <= 0) continue;
    weight += line.lambda * line.games;
    total += line.lambda * line.games * lineValue(line);
  }
  const centre = weight > 0 ? total / weight : 0;
  if (!(centre > 0)) return { ...NO_PRIOR, carried };
  const sd = measuredSpread(lines, centre);
  return {
    baseline: { F: ROLE_SHARE.F * centre, D: ROLE_SHARE.D * centre },
    spread:
      sd === null
        ? 1
        : clamp(sd / SPREAD_REFERENCE, SPREAD_SCALE_MIN, SPREAD_SCALE_MAX),
    carried,
  };
}

/**
 * One record brought from another team as a single game: worth half its games up to a cap, halved for each division
 * step it came from, and scaled by a quarter per division of skill gap (positive when it came from a stronger one).
 */
export function carriedGame(
  line: SkaterLine,
  steps: number,
  gap: number,
): { w: number; y: number } {
  return {
    w:
      Math.min(CARRY_CAP, CARRY_SHARE * line.games) * CARRY_STEP_DECAY ** steps,
    y: clamp(
      lineValue(line) * Q_STEP ** clamp(gap, -GAP_CAP, GAP_CAP),
      Y_MIN,
      Y_MAX,
    ),
  };
}
