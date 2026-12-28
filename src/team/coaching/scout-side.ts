// Which color on a film is the opponent's: the numbers read there are held against who dressed for both teams.
// Pure: nothing is kept, and no single player is named in the answer.
import type { NumberRow } from "./record/carry";
import type { Head, Side } from "./record/form";

/** The numbers one team dressed. */
export type TeamSheet = {
  skaters: readonly number[];
  goalies: readonly number[];
};

// The limit for an answer, set before it was counted on made-up games. Below any of these it stays open.
/** How much likelier the answer has to be than its opposite, all readings weighed together. */
const ODDS = 100;
/** Numbers read in the color the answer gives them that only that team has. */
const FEWEST = 3;
/** And this many of them for each one that only the other team has. */
const AGREE = 2;

/** A team with fewer numbers than this has no whole sheet. */
export const WHOLE = 5;
// The least and the most doubt about a number as read: one that is sure can still be wrong.
const LEAST_DOUBT = 0.15;
const MOST_DOUBT = 0.9;
// Of the wrong readings, this many are one digit away from the sweater; the rest are any number.
const NEAR = 0.5;
/** How many numbers lie one digit away from a sweater's, about. */
const NEIGHBOURS = 18;

/** One digit read wrong, lost or added. */
function misread(read: number, worn: number) {
  const [a, b] = [`${read}`, `${worn}`];
  if (a.length !== b.length)
    return a.length < b.length ? b.includes(a) : a.includes(b);
  return [...a].filter((digit, i) => digit !== b[i]).length === 1;
}

/** How likely this reading is of somebody on that team. */
function chance(read: number, team: ReadonlySet<number>, doubt: number) {
  let near = 0;
  for (const worn of team) if (misread(read, worn)) near++;
  return (
    ((team.has(read) ? 1 - doubt : 0) + doubt * ((NEAR * near) / NEIGHBOURS)) /
      team.size +
    (doubt * (1 - NEAR)) / 100
  );
}

/**
 * The side of the record that is `theirs`, the other being `other`'s. Null is open: no whole sheet of both teams, the
 * two colors not told apart, or too little read to say. Goalies, a number listed twice on one team and a number both
 * teams have say nothing.
 */
export function scoutSide(
  rows: readonly NumberRow[],
  sides: Head["sides"],
  theirs: TeamSheet | undefined,
  other: TeamSheet | undefined,
): Side {
  if (!theirs || !other || sides.a === null || sides.b === null) return null;
  if (sides.a === sides.b) return null;
  const teams = [theirs, other].map(
    (team) => new Set([...team.skaters, ...team.goalies]),
  ) as [Set<number>, Set<number>];
  if (teams.some((team) => team.size < WHOLE)) return null;
  const nothing = new Set([...theirs.goalies, ...other.goalies]);
  for (const { skaters } of [theirs, other])
    skaters.forEach((n, i) => {
      if (skaters.indexOf(n) !== i) nothing.add(n);
    });
  for (const n of teams[0]) if (teams[1].has(n)) nothing.add(n);

  // One say for each number in each color, however many stretches it was read on.
  const doubts = new Map<string, [side: 1 | -1, n: number, doubt: number]>();
  for (const [, n, color, , sure] of rows) {
    if (n === null || nothing.has(n)) continue;
    const side = color === sides.a ? 1 : color === sides.b ? -1 : 0;
    if (!side) continue;
    const key = `${side}/${n}`;
    const doubt = (doubts.get(key)?.[2] ?? 1) * (1 - sure / 100);
    doubts.set(key, [side, n, doubt]);
  }

  // Above zero: side a is theirs.
  let weight = 0;
  // Numbers that only one team has: those that speak for side a being theirs, and against.
  const only = { a: 0, b: 0 };
  for (const [side, n, all] of doubts.values()) {
    const doubt = Math.min(MOST_DOUBT, Math.max(LEAST_DOUBT, all));
    weight +=
      side * Math.log(chance(n, teams[0], doubt) / chance(n, teams[1], doubt));
    const has = teams[0].has(n) ? 1 : teams[1].has(n) ? -1 : 0;
    if (has) only[has === side ? "a" : "b"]++;
  }
  if (Math.abs(weight) < Math.log(ODDS)) return null;
  const answer = weight > 0 ? "a" : "b";
  const against = only[answer === "a" ? "b" : "a"];
  return only[answer] >= FEWEST && only[answer] >= AGREE * against
    ? answer
    : null;
}
