import { type Position, positionName, type Rank } from "../platform.ts";
import type { Exercise } from "./catalog.ts";
import { movementsFor } from "./positions.ts";
import { exerciseRating } from "./session.ts";
import {
  limits,
  type Movement,
  measure,
  movement,
  movementFor,
  type Workout,
} from "./workout.ts";

export const timeOptions = [8, 12, 15, 20, 30, 45] as const;
export type Request = {
  role: Position;
  minutes: (typeof timeOptions)[number];
  level: Rank;
  intensity: Rank;
  place: "Home" | "Gym";
  equipment: string;
  focus?: string;
};
export const defaultRequest: Request = {
  role: "skater",
  minutes: 15,
  level: 1,
  intensity: 2,
  place: "Home",
  equipment: "None",
};

// This is a planning estimate. The log and health exports always use measured time.
export function estimatedSeconds(line: Movement) {
  const { timed, sides } = measure(movementFor(line.id));
  const work = line.sets.reduce(
    (n, s) => n + s.value * (timed ? 1 : 3) * (sides ? 2 : 1),
    0,
  );
  return work + line.rest * (line.sets.length - 1) + 30;
}
export function plannedMinutes(sheet: Workout) {
  return Math.ceil(
    sheet.lines.reduce((sum, l) => sum + estimatedSeconds(l), 0) / 60,
  );
}
export function eligible(r: Request) {
  return movementsFor(r.role).filter(
    (x) =>
      (x.place === "Both" || x.place === r.place) &&
      (x.equipment === "None" ||
        r.equipment === "Any" ||
        x.equipment === r.equipment ||
        (r.equipment === "Dumbbells" && x.equipment === "Dumbbell")) &&
      exerciseRating(x).difficulty <= r.level &&
      x.intensity <= r.intensity,
  );
}

export function focuses(r: Request) {
  return [...new Set(eligible(r).map((x) => x.focus))].sort();
}

/** Keep complete prescriptions, including rest. Lead with the chosen hockey
 * skill, then vary the focus to avoid filling the whole slot with the same
 * movement pattern. A new suggestion rotates the catalog without randomness. */
export function suggest(r: Request, variation = 0): Workout | undefined {
  const pool = eligible(r);
  if (!pool.length) return;
  let budget = r.minutes * 60;
  const offset = variation % pool.length;
  const choices = [...pool.slice(offset), ...pool.slice(0, offset)];
  const lines: Movement[] = [];
  const counts = new Map<string, number>();
  function score(x: Exercise) {
    const count = counts.get(x.focus) ?? 0;
    const asked = x.focus === r.focus;
    const extraGear = x.equipment !== "None" && r.equipment !== "Any";
    return (
      (asked && !count ? 16 : 0) -
      count * 8 +
      (extraGear ? 2 : 0) +
      (x.intensity === r.intensity ? 1 : 0)
    );
  }
  while (choices.length && lines.length < limits.exercises) {
    const best = choices.reduce((best, x) =>
      score(x) > score(best) ? x : best,
    );
    choices.splice(choices.indexOf(best), 1);
    const line = movement(best);
    const cost = estimatedSeconds(line);
    if (cost > budget) continue;
    lines.push(line);
    counts.set(best.focus, (counts.get(best.focus) ?? 0) + 1);
    budget -= cost;
  }
  if (!lines.length || (r.focus && !counts.has(r.focus))) return;
  return { name: r.focus ?? `${positionName(r.role)} workout`, lines };
}

/** Some rotations have the same first choices after focus and effort are
 * applied. Only offer another workout if the visible prescription changes. */
export function another(request: Request, variant: number) {
  const count = eligible(request).length;
  const ids = (n: number) =>
    suggest(request, n)
      ?.lines.map((line) => line.id)
      .join("/");
  const current = ids(variant);
  for (let offset = 1; offset < count; offset++) {
    const next = (variant + offset) % count;
    if (ids(next) !== current) return next;
  }
}
