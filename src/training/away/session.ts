import {
  effortLabels,
  levels,
  matchesRating,
  matchesWords,
  type Position,
  peakRating,
  positionName,
  type Rating,
} from "../platform.ts";
import { type Exercise, type ExerciseId, exerciseIds } from "./catalog.ts";
import { exerciseLabel, movementsFor, otherPosition } from "./positions.ts";
import { workouts } from "./presets.ts";
import {
  type ActiveWorkout,
  byId,
  type LoadUnit,
  limits,
  movementFor,
  nextSet,
  prescribe,
  type SavedWorkout,
  type Workout,
  type WorkoutLog,
} from "./workout.ts";

export type StrengthState = {
  saved: ExerciseId[];
  plan?: ExerciseId[];
  active?: ActiveWorkout;
  log: WorkoutLog[];
  routines?: SavedWorkout[];
  unit?: LoadUnit;
};
export type StrengthChange = {
  op: "strength";
  move:
    | "save"
    | "unsave"
    | "add"
    | "remove"
    | "earlier"
    | "later"
    | "copy"
    | "start"
    | "set"
    | "undo"
    | "stop"
    | "forget";
  key: string;
};

export const safety =
  "Warm up first. Clear a non-slip space. Start light, keep breathing and rest longer if needed. Stop for pain.";

export function exercise(key: string) {
  return byId.get(key);
}

export const planLimit = limits.exercises;

// An active workout or log entry must keep its original order when the
// plan changes. Use the append-only index so the snapshot fits Discord IDs.
export function planKey(ids: readonly ExerciseId[]) {
  if (!ids.length || ids.length > planLimit || new Set(ids).size !== ids.length)
    return;
  const indexes = ids.map((id) => exerciseIds.indexOf(id));
  if (indexes.some((i) => i < 0 || i >= 36 ** 2)) return;
  return `p-${indexes.map((i) => i.toString(36).padStart(2, "0")).join("")}`;
}

function snapshot(key: string) {
  if (key.length > 2 + 2 * planLimit || !/^p-(?:[a-z0-9]{2})+$/.test(key))
    return;
  const ids: ExerciseId[] = [];
  for (let at = 2; at < key.length; at += 2) {
    const id = exerciseIds[Number.parseInt(key.slice(at, at + 2), 36)];
    if (!id) return;
    ids.push(id);
  }
  if (planKey(ids) !== key) return;
  return ids;
}

export function exerciseRating(x: Exercise): Rating {
  return {
    difficulty: x.level === "Beginner" ? 1 : x.level === "Intermediate" ? 2 : 3,
    intensity: x.intensity,
  };
}

export function routine(key: string) {
  if (typeof key !== "string") return;
  const single = exercise(key);
  const preset = workouts.find((w) => w.id === key);
  const custom = snapshot(key);
  const moves = single
    ? [single]
    : ((custom ?? preset?.exercises)?.map(exercise) ?? []);
  if (!moves.length || !moves.every((x) => x !== undefined)) return;
  const first = moves[0];
  if (!first) return;
  const equipment = new Set(moves.map((x) => x.equipment));
  equipment.delete("None");
  if (equipment.has("Dumbbells")) equipment.delete("Dumbbell");
  const gear =
    [...equipment]
      .map((item, i) => (i ? item.toLowerCase() : item))
      .join(", ") || "No equipment";
  const rating = peakRating(moves.map(exerciseRating));
  const level = levels[rating.difficulty];
  const position = single
    ? exerciseLabel(single)
    : moves.every((x) => x.role === first.role)
      ? positionName(first.role)
      : "Skater + goalie";
  return {
    key,
    title: single?.title ?? preset?.title ?? "My workout",
    role: first.role,
    position,
    custom: !!custom,
    minutes: preset?.minutes,
    moves,
    rating,
    gear,
    requirements: `${level}, ${gear.toLowerCase()}`,
    sets: moves.flatMap((x, index) =>
      Array.from({ length: x.sets }, (_, n) => ({ x, index, n: n + 1 })),
    ),
  };
}

export function defaultSheet(key: string) {
  const plan = routine(key);
  return plan && prescribe(plan.title, plan.moves);
}
export function loggedSheet(item: WorkoutLog) {
  return item.sheet ?? defaultSheet(item.key);
}
/** Existing clients only sent a count and the latest check-in. Rebuild the
 * prescribed order for those sessions without inventing a start time. */
export function activeSheet(current: ActiveWorkout) {
  if (current.sheet) return current.sheet;
  const sheet = defaultSheet(current.key);
  sheet?.lines
    .flatMap((l) => l.sets)
    .slice(0, current.done)
    .forEach((s, i) => {
      s.order = i + 1;
    });
  return sheet;
}
export function sheetKey(sheet: Workout) {
  return planKey(sheet.lines.map((line) => line.id)) ?? "empty";
}
export function currentSet(state?: StrengthState) {
  const current = state?.active;
  if (!current) return;
  const sheet = activeSheet(current);
  if (!sheet) return;
  const step = nextSet(sheet);
  if (!step) return;
  const { line, index, n, set } = step;
  const original = routine(current.key) ?? routine(sheetKey(sheet));
  if (!original) return;
  const moves = sheet.lines.map((l) => movementFor(l.id));
  const plan = {
    ...original,
    title: sheet.name,
    moves,
    sets: sheet.lines.flatMap((l) => l.sets),
  };
  // A pair can send us back to an earlier exercise. Follow the same order
  // as the editor, skipping any remaining sets of the current movement.
  const next = nextSet(sheet, line);
  return {
    nextMove: next && moves[next.index],
    x: movementFor(line.id),
    line,
    index,
    n,
    set,
    plan,
    current,
    last: current.done + 1 === plan.sets.length,
  };
}

export type Routine = NonNullable<ReturnType<typeof routine>>;

export function workload(x: Exercise) {
  return `${x.sets} × ${x.reps}`;
}
export function equipmentLabel(equipment: string) {
  return equipment === "None" ? "No equipment" : equipment;
}
export function trainingOptions(role?: Position) {
  const moves = movementsFor(role);
  const muscles = moves.flatMap((x) => x.muscles.toLowerCase().split(", "));
  return {
    equipment: [...new Set(moves.map((x) => x.equipment))].sort((a, b) =>
      a === "None" ? -1 : b === "None" ? 1 : a.localeCompare(b, "en"),
    ),
    muscle: [...new Set(muscles)]
      .sort()
      .map((m) => m.charAt(0).toUpperCase() + m.slice(1)),
    level: levels.slice(1),
    intensity: effortLabels.slice(1),
    place: ["Home", "Gym"],
  };
}
export type TrainingFilter = {
  role?: Position;
  query?: string;
  place?: string;
  equipment?: string;
  level?: string;
  intensity?: string;
  muscle?: string;
  saved?: ExerciseId[];
};

export function movementWords(x: Exercise) {
  const other = otherPosition(x);
  return [
    exerciseLabel(x),
    ...(other ? [other.focus, other.why] : []),
    x.title,
    x.focus,
    x.equipment === "None" ? "bodyweight no equipment" : x.equipment,
    x.muscles,
    x.why,
    x.level,
    effortLabels[x.intensity],
    x.role,
    x.place === "Both" ? "home gym" : x.place,
  ];
}

/** A workout must fit the whole location and gear constraint. A search for
 * "no equipment" cannot match just the warm-up of a weighted workout. */
export function matchesWorkout(plan: Routine, filters: TrainingFilter) {
  const { place, equipment, query = "", level, intensity, role } = filters;
  if (role && plan.role !== role) return false;
  if (!matchesRating(plan.rating, level, intensity)) return false;
  if (place && plan.moves.some((x) => x.place !== "Both" && x.place !== place))
    return false;
  const noGear = /\bno[\s-]+(?:equipment|gear)\b/gi;
  const search = query.replace(noGear, "");
  if (
    (equipment === "None" || search !== query) &&
    plan.moves.some((x) => x.equipment !== "None")
  )
    return false;
  if (equipment && !plan.moves.some((x) => x.equipment === equipment))
    return false;
  return matchesWords(search, [
    plan.title,
    plan.position,
    plan.gear,
    levels[plan.rating.difficulty],
    effortLabels[plan.rating.intensity],
    ...plan.moves.flatMap((x) => [x.title, x.focus, x.muscles, x.why]),
    ...["Home", "Gym"].filter((place) =>
      plan.moves.every((x) => x.place === "Both" || x.place === place),
    ),
  ]);
}

export function selectExercises(filters: TrainingFilter) {
  const { role, query, place, equipment, level, intensity, muscle, saved } =
    filters;
  return movementsFor(role).filter(
    (x) =>
      (!saved || saved.includes(x.id)) &&
      (!place || x.place === "Both" || x.place === place) &&
      (!equipment || equipment === x.equipment) &&
      matchesRating(exerciseRating(x), level, intensity) &&
      (!muscle ||
        x.muscles.toLowerCase().split(", ").includes(muscle.toLowerCase())) &&
      (!query || matchesWords(query, movementWords(x))),
  );
}
