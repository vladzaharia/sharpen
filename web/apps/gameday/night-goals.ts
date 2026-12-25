import type { Score } from "../../../packages/ui/src";
import { NOBODY_NAMED } from "../../../src/copy";
import type { NightGoal } from "../../../src/team/night-goals";
import { assistWords, isNamed, periodWords } from "../player/game/goals";
import type { Game } from "./ops";
import { goalsOf } from "./recap-words";

/** One of our goals on the way to the server: null while nobody said anything about it. */
export type Draft = (NightGoal | null)[];

/** How many of our goals somebody scored. The one that decides a shootout is nobody's. */
export const goalsToName = (score: Score, decidedIn?: string | null) =>
  score.home - (decidedIn === "SO" && score.home > score.away ? 1 : 0);

/** The list as it stands, with room for every goal of the score. */
export const draftOf = (goals: readonly NightGoal[], total: number): Draft =>
  Array.from(
    { length: Math.max(total, goals.length) },
    (_, at) => goals[at] ?? null,
  );

/** The next goal without a word, after this one first. */
export function nextGoal(draft: Draft, at = -1) {
  const after = draft.findIndex((goal, place) => !goal && place > at);
  const next =
    after < 0 ? draft.findIndex((goal, place) => !goal && place !== at) : after;
  return next < 0 ? null : next;
}

/** What is sent: the goals up to the last one said, without anybody who may not be named any more. */
export function toSend(draft: Draft, may: readonly string[]): NightGoal[] {
  const last = draft.findLastIndex((goal) => goal !== null);
  return draft.slice(0, last + 1).map((goal) => ({
    scorerId:
      goal?.scorerId && may.includes(goal.scorerId) ? goal.scorerId : null,
    assistIds: (goal?.assistIds ?? []).filter((id) => may.includes(id)),
  }));
}

/** A helper pressed: taken off, added, or put in the place of the second one. */
export const withHelper = (goal: NightGoal, id: string): NightGoal => ({
  ...goal,
  assistIds: goal.assistIds.includes(id)
    ? goal.assistIds.filter((other) => other !== id)
    : [...goal.assistIds.slice(0, 1), id],
});

/** Who scored three or more now and did not before. */
export function hatTrick(
  before: readonly NightGoal[],
  now: readonly NightGoal[],
) {
  const of = (goals: readonly NightGoal[], id: string | null) =>
    goals.filter(({ scorerId }) => scorerId === id).length;
  return now.find(
    ({ scorerId }) =>
      scorerId && of(now, scorerId) >= 3 && of(before, scorerId) < 3,
  )?.scorerId;
}

type Who = { name: string; number: string | null };
/** Everybody a goal may name: the people of the game, and whoever the sheet names besides. */
export function namesOf(game: Pick<Game, "people" | "goalRows">) {
  const names = new Map<string, Who>();
  for (const row of game.goalRows ?? []) {
    if (row.scorerId)
      names.set(row.scorerId, {
        name: row.scorer,
        number: row.numeral ?? null,
      });
    row.assistIds?.forEach((id, at) => {
      if (id && !names.has(id))
        names.set(id, {
          name: row.assists[at] ?? "",
          number: row.assistNumerals?.[at] || null,
        });
    });
  }
  for (const { id, name, number } of game.people)
    names.set(id, { name, number: number ?? null });
  return names;
}

export type Row = {
  number: string | null;
  /** Missing on a goal nobody said anything about. */
  name?: string;
  meta?: string;
  /** The score after it, where it is known. */
  fact?: string;
};

export function draftRow(goal: NightGoal | null, names: Map<string, Who>): Row {
  if (!goal) return { number: null };
  const who = names.get(goal.scorerId ?? "");
  return {
    number: who?.number ?? null,
    name: who?.name ?? NOBODY_NAMED,
    meta: assistWords(
      goal.assistIds.flatMap((id) => names.get(id)?.name ?? []),
    ),
  };
}

/** Our goals as every page shows them, each with its score, or with its time where the sheet
 * does not reach the score. */
export function countedRows(
  game: Pick<Game, "goalRows" | "against" | "nightGoals">,
  score: Score | null,
  decidedIn?: string | null,
): Row[] {
  const steps = goalsOf(game, score, decidedIn).filter(({ ours }) => ours);
  return (game.goalRows ?? []).map((row, at) => ({
    number: row.numeral ?? null,
    name: isNamed(row.scorer) ? row.scorer : NOBODY_NAMED,
    meta: [
      assistWords(row.assists),
      [periodWords(row), row.time?.replace(/^0(?=\d:)/, "")]
        .filter(Boolean)
        .join(" "),
    ]
      .filter(Boolean)
      .join(", "),
    fact: steps[at]?.score?.join("–"),
  }));
}
