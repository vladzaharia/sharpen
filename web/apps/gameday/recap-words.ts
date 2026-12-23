import type { Score } from "../../../packages/ui/src";
import type { GoalRow } from "../../../src/team/scoring";
import { plural } from "../../team/format";
import {
  assistWords,
  type GoalStep,
  goalSteps,
  periodWords,
} from "../player/game/goals";
import { firstName } from "./day/words";
import type { Game } from "./ops";

/**
 * The goals in order, shown only when the sheet's goals of both teams make the score: a short or a
 * long sheet gives a wrong running score. A shootout's deciding goal is in the score alone.
 */
export function goalsOf(
  { goalRows = [], against = [] }: Pick<Game, "goalRows" | "against">,
  score: Score | null,
  decidedIn?: string | null,
): GoalStep[] {
  if (!score || !goalRows.length) return [];
  const home = score.home - goalRows.length;
  const away = score.away - against.length;
  const whole = home === 0 && away === 0;
  const shootout =
    decidedIn === "SO" &&
    (score.home > score.away
      ? home === 1 && away === 0
      : home === 0 && away === 1);
  if (!whole && !shootout) return [];
  return goalSteps({ goalRows, against } as Parameters<typeof goalSteps>[0]);
}

/** "2 goals" and "1 assist" of one player on the sheet. */
export function sheetLine(
  rows: readonly GoalRow[] = [],
  { name, number }: { name: string; number?: string | null },
) {
  // Two players of one name are told apart by their numbers, where both are known.
  const worn = (numeral?: string) =>
    !numeral || !number || numeral === number.trim();
  const goals = rows.filter(
    (row) => row.scorer === name && worn(row.numeral),
  ).length;
  const assists = rows.filter((row) =>
    row.assists.some(
      (who, at) => who === name && worn(row.assistNumerals?.[at]),
    ),
  ).length;
  return [
    goals > 0 && plural(goals, "goal"),
    assists > 0 && plural(assists, "assist"),
  ].filter((word) => word !== false);
}

const scorerOf = (step: GoalStep, us: string, them: string) =>
  !step.ours
    ? them
    : step.ours.scorer === "Unknown"
      ? us
      : firstName(step.ours.scorer);

/** One goal as it is said: who, from whom, and when. */
export const goalWords = (step: GoalStep, us: string, them: string) =>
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

const ENDED: Record<string, string> = {
  OT: " in overtime",
  SO: " in a shootout",
};

/** The night for the group chat: the score, the goals as they fell and the MVP. */
export function recapText({
  us,
  them,
  score,
  decidedIn,
  steps,
  mvp,
}: {
  us: string;
  them: string;
  score: Score;
  decidedIn?: string | null;
  steps: GoalStep[];
  mvp?: string | null;
}) {
  return [
    `${us} ${score.home}–${score.away} ${them}${ENDED[decidedIn ?? ""] ?? ""}`,
    ...steps.map(
      (step) =>
        `${step.score[0]}–${step.score[1]} ${goalWords(step, us, them)}`,
    ),
    mvp && `MVP: ${firstName(mvp)}`,
  ]
    .filter(Boolean)
    .join("\n");
}
