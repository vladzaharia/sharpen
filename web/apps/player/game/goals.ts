import { NOBODY_NAMED } from "../../../../src/copy";
import type { PlayerGame } from "../api";

type Played = NonNullable<PlayerGame["played"]>;
type When = { period: number | null; overtime?: true; time: string | null };
export type GoalStep = When & {
  key: string;
  /** Missing on a goal against us. */
  ours?: NonNullable<Played["goalRows"]>[number];
  /** After this goal. */
  score: [us: number, them: number];
};

/** Both teams' goals as they fell. Without theirs, ours alone. */
export function goalSteps({
  goalRows = [],
  against = [],
}: Pick<Played, "goalRows" | "against">): GoalStep[] {
  const steps: GoalStep[] = [];
  let them = 0;
  for (let us = 0; us <= goalRows.length; us++) {
    for (const goal of against)
      if (goal.after === us)
        steps.push({
          ...goal,
          key: `them-${++them}`,
          score: [us, them],
        });
    const ours = goalRows[us];
    if (ours)
      steps.push({ ...ours, key: `us-${us + 1}`, ours, score: [us + 1, them] });
  }
  return steps;
}

/** Whether the scorer is a person. A sheet and a Captain may both leave the name out. */
export const isNamed = (scorer: string) =>
  scorer !== "Unknown" && scorer !== NOBODY_NAMED;

/** Whether any goal says when it fell. Goals entered on the night never do. */
export const isTimed = (steps: readonly When[]) =>
  steps.some(({ period, overtime, time }) => !!(period || overtime || time));

export const periodWords = ({ period, overtime }: When) =>
  overtime ? "OT" : period ? (["1st", "2nd", "3rd"][period - 1] ?? "") : "";

/** From the left edge to the right one, in percent. A sheet says only when a goal
 * fell inside its period, so the goals of a period share its width in turn. Goals without
 * any period share the whole night. */
export function spread(steps: GoalStep[]) {
  if (!isTimed(steps))
    return steps.map((_, i) => ((i + 1) / (steps.length + 1)) * 88);
  const third = (step: GoalStep) =>
    step.overtime ? 2 : Math.max(0, (step.period ?? 1) - 1);
  const least = Math.min(13.6, 86 / Math.max(1, steps.length));
  const at = steps.map((step) => {
    const mates = steps.filter((other) => third(other) === third(step));
    const period = 88 / 3;
    // Two that would crowd stand at its two ends, so neither lies on a period's line.
    const room = period - 14.2;
    if (
      mates.length > 1 &&
      period / (mates.length + 1) < least &&
      (mates.length - 1) * least <= room
    )
      return (
        third(step) * period +
        1.2 +
        (mates.indexOf(step) * room) / (mates.length - 1)
      );
    const place = (mates.indexOf(step) + 1) / (mates.length + 1);
    return (third(step) + place) * period;
  });
  for (let i = 1; i < at.length; i++)
    at[i] = Math.max(at[i] ?? 0, (at[i - 1] ?? 0) + least);
  for (let i = at.length - 1; i >= 0; i--)
    at[i] = Math.min(
      at[i] ?? 0,
      i === at.length - 1 ? 88 : (at[i + 1] ?? 0) - least,
    );
  return at;
}

/** "from Sam and Moe". */
export const assistWords = (names: string[]) =>
  names.length ? `from ${names.join(" and ")}` : "";
