import type { Score } from "../../../packages/ui/src";
import { lateMark } from "../../../src/core/results";
import type { GoalRow } from "../../../src/team/scoring";
import { plural } from "../../team/format";
import {
  assistWords,
  type GoalStep,
  goalSteps,
  isNamed,
  periodWords,
} from "../player/game/goals";
import { firstName } from "./day/words";
import type { Game } from "./ops";

/** A goal of the night. Its score stays away while nobody knows it. */
export type RecapStep = Omit<GoalStep, "score"> & {
  score?: GoalStep["score"];
};

/**
 * The goals in order, shown only when the sheet's goals of both teams make the score: a short or a
 * long sheet gives a wrong running score. A shootout's deciding goal is in the score alone.
 * Goals entered on the night are ours only and may be fewer than the score: they stand in order,
 * with the score after each only when the other team has none and all of ours are here.
 */
export function goalsOf(
  {
    goalRows = [],
    against = [],
    nightGoals,
  }: Pick<Game, "goalRows" | "against" | "nightGoals">,
  score: Score | null,
  decidedIn?: string | null,
): RecapStep[] {
  if (!score || !goalRows.length) return [];
  const home = score.home - goalRows.length;
  const away = score.away - against.length;
  const whole = home === 0 && away === 0;
  const shootout =
    decidedIn === "SO" &&
    (score.home > score.away
      ? home === 1 && away === 0
      : home === 0 && away === 1);
  const steps = goalSteps({ goalRows, against } as Parameters<
    typeof goalSteps
  >[0]);
  if (whole || shootout) return steps;
  return nightGoals?.from === "night"
    ? steps.map(({ score: _unknown, ...step }) => step)
    : [];
}

/** "2 goals" and "1 assist" of one person on the sheet. */
export function sheetLine(rows: readonly GoalRow[] = [], id: string) {
  const goals = rows.filter((row) => row.scorerId === id).length;
  const assists = rows.filter((row) => row.assistIds?.includes(id)).length;
  return [
    goals > 0 && plural(goals, "goal"),
    assists > 0 && plural(assists, "assist"),
  ].filter((word) => word !== false);
}

const scorerOf = (step: RecapStep, us: string, them: string) =>
  !step.ours
    ? them
    : isNamed(step.ours.scorer)
      ? firstName(step.ours.scorer)
      : us;

/** One goal as it is said: who, from whom, and when. */
export const goalWords = (step: RecapStep, us: string, them: string) =>
  [
    [
      scorerOf(step, us, them),
      assistWords((step.ours?.assists ?? []).map(firstName)),
    ]
      .filter(Boolean)
      .join(" "),
    [periodWords(step), step.time?.replace(/^0(?=\d:)/, "")]
      .filter(Boolean)
      .join(" "),
  ]
    .filter(Boolean)
    .join(", ");

/** The night for the group chat: the score, the day, the goals as they fell and the MVP. */
export function recapText({
  us,
  them,
  score,
  decidedIn,
  day,
  steps,
  mvp,
}: {
  us: string;
  them: string;
  score: Score;
  decidedIn?: string | null;
  /** The day it was played, as the page says it. */
  day: string;
  steps: RecapStep[];
  mvp?: string | null;
}) {
  return [
    `${us} ${score.home}–${score.away} ${them} ${lateMark(decidedIn)}`.trimEnd(),
    day,
    // A goal with neither a score nor a name says nothing the first line does not.
    ...steps
      .filter(({ score, ours }) => score || (ours && isNamed(ours.scorer)))
      .map((step) =>
        [step.score?.join("–"), goalWords(step, us, them)]
          .filter(Boolean)
          .join(" "),
      ),
    mvp && `MVP: ${firstName(mvp)}`,
  ]
    .filter(Boolean)
    .join("\n");
}
