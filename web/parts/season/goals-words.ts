import { SEASON_GOAL_HEADS, SEASON_GOAL_NAMES } from "../../../src/copy";
import {
  GOAL_KINDS,
  type GoalKind,
  isGoalNumber,
} from "../../../src/team/season-goals";
import type { TeamGoals } from "../../apps/player/api";
import { plural } from "../../apps/player/shared";

export type SeasonGoals = NonNullable<TeamGoals["goals"]>;
export type SeasonGoal = SeasonGoals["goals"][number];
export type GoalCounts = NonNullable<SeasonGoals["counts"]>[number];

const STARTS_AT: Record<GoalKind, number> = {
  wins: 12,
  points: 24,
  gf: 4,
  ga: 2.5,
  pp: 6,
  pk: 6,
  pen: 1.5,
  in: 11,
};

/** Counted up to a number, so that every game can only bring it closer. */
export const countsUp = (kind: GoalKind) =>
  !GOAL_KINDS[kind].average && !GOAL_KINDS[kind].atMost;

export const stepOf = (kind: GoalKind) => (GOAL_KINDS[kind].decimals ? 0.1 : 1);

/** Where the team stands: an average always says its tenth. */
export const nowWords = (kind: GoalKind, now: number | null) =>
  now === null ? "–" : GOAL_KINDS[kind].average ? now.toFixed(1) : String(now);

export const numberWords = (kind: GoalKind, number: number) =>
  GOAL_KINDS[kind].decimals ? number.toFixed(1) : String(number);

/** "goals a game", under a number. */
export const unitOf = (kind: GoalKind) => SEASON_GOAL_NAMES[kind].toLowerCase();

/** The number a new goal starts from, never one that is reached already. */
export const firstNumber = (kind: GoalKind, now: number | null = null) =>
  countsUp(kind)
    ? Math.min(GOAL_KINDS[kind].max, Math.max(STARTS_AT[kind], (now ?? 0) + 1))
    : STARTS_AT[kind];

/** How much of the season is played. Without a schedule it is not known. */
export const shareOf = ({
  played,
  left,
}: {
  played: number;
  left: number | null;
}) => (left === null || !(played + left) ? null : played / (played + left));

/**
 * How far up the ice the puck is, 0 to 1. A total is the part of the number that is done. An average
 * is the part of the season that is played times how well it goes, so that above the dashed line is
 * ahead of the number. Only a goal reached is in the net.
 */
export function farOf(goal: SeasonGoal) {
  if (goal.state === "reached") return 1;
  const { kind, number, now } = goal;
  if (now === null) return 0;
  if (countsUp(kind)) return Math.min(0.94, now / number);
  const ratio = GOAL_KINDS[kind].atMost
    ? number / Math.max(0.1, now)
    : now / number;
  return Math.min(0.94, (shareOf(goal) ?? 0.5) * ratio);
}

/** A game that did its part, for its dot. */
export const didItsPart = ({ kind, number }: SeasonGoal, value: number) =>
  countsUp(kind)
    ? value > 0
    : GOAL_KINDS[kind].atMost
      ? value <= number
      : value >= number;

const ENDS = {
  going: "",
  reached: ", reached",
  out: ", out of reach",
  settled: ", missed",
};
export const goalWords = (goal: SeasonGoal) =>
  `${SEASON_GOAL_NAMES[goal.kind]}, ${goal.now === null ? "no games yet" : nowWords(goal.kind, goal.now)}, goal ${numberWords(goal.kind, goal.number)}${GOAL_KINDS[goal.kind].atMost ? " at most" : ""}${ENDS[goal.state]}`;

const COUNTED = ["None", "One", "Two", "Three"];
/** The two or three words over the ice, and the line above them. */
export function headOf(
  { goals, over, counts }: Pick<SeasonGoals, "over" | "goals" | "counts">,
  season?: string,
  record?: string,
): { lede?: string; lines: readonly string[] } {
  const any = goals[0] ?? counts?.[0];
  const all = any && any.left !== null ? any.played + any.left : null;
  const game = !any
    ? season
    : all === null
      ? plural(any.played, "game")
      : any.played
        ? `Game ${any.played} of ${all}`
        : plural(all, "game");
  if (!goals.length) return { lede: game, lines: SEASON_GOAL_HEADS.none };
  if (over) {
    const met = goals.filter(({ state }) => state === "reached").length;
    return {
      lede: [season, record].filter(Boolean).join(", ") || undefined,
      lines:
        met === goals.length
          ? SEASON_GOAL_HEADS.reached
          : goals.length === 1
            ? SEASON_GOAL_HEADS.missed
            : [`${COUNTED[met]} of ${COUNTED[goals.length]?.toLowerCase()}`],
    };
  }
  const told = (goal: SeasonGoal) =>
    `${numberWords(goal.kind, goal.number)} ${unitOf(goal.kind)}`;
  const out = goals.find(({ state }) => state === "out");
  if (out)
    return { lede: `${told(out)}, out of reach`, lines: SEASON_GOAL_HEADS.out };
  const reached = goals.find(({ state }) => state === "reached");
  if (reached) return { lede: told(reached), lines: SEASON_GOAL_HEADS.reached };
  return { lede: game, lines: SEASON_GOAL_HEADS.going };
}

/** What is wrong with a number typed for a goal. */
export function numberError(
  kind: GoalKind,
  text: string,
  now: number | null | undefined,
) {
  const number = Number(text.trim().replace(",", ".") || Number.NaN);
  if (!isGoalNumber(kind, number)) return "Enter a number";
  if (countsUp(kind) && now != null && number <= now)
    return `Already at ${now}`;
  return null;
}

/** The pucks of the strip, left to right, none over another and none past the net. */
export function stripPlaces(goals: SeasonGoal[]) {
  const places = goals
    .map((goal) => ({ goal, x: 0.05 + farOf(goal) * 0.77 }))
    .sort((a, b) => a.x - b.x);
  for (const [index, place] of places.entries()) {
    const before = places[index - 1];
    if (before) place.x = Math.max(place.x, before.x + 0.115);
  }
  const past = Math.max(0, (places.at(-1)?.x ?? 0) - 0.87);
  for (const place of places) place.x -= past;
  return places;
}
