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

/** The goals in order. A sheet with more goals than the score is about another score. */
export function goalsOf(
  { goalRows = [], against = [] }: Pick<Game, "goalRows" | "against">,
  score: Score | null,
): GoalStep[] {
  if (!score || !goalRows.length) return [];
  if (goalRows.length > score.home || against.length > score.away) return [];
  return goalSteps({ goalRows, against } as Parameters<typeof goalSteps>[0]);
}

/** "2 goals" and "1 assist" of one player on the sheet. */
export function sheetLine(
  rows: readonly GoalRow[] = [],
  { name, number }: { name: string; number?: string | null },
) {
  const goals = rows.filter(
    (row) =>
      row.scorer === name &&
      (!row.numeral || !number || row.numeral === number.trim()),
  ).length;
  const assists = rows.filter((row) => row.assists.includes(name)).length;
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
