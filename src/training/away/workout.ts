import { type Exercise, type ExerciseId, exercises } from "./catalog.ts";

export const limits = {
  exercises: 12,
  sets: 12,
  routines: 24,
  name: 56,
  note: 200,
  rest: 600,
  history: 50,
} as const;
export const kinds = ["Working", "Warm-up", "Drop"] as const;
export type SetKind = (typeof kinds)[number];
export type LoadUnit = "kg" | "lb";
/** The unit until a person picks one. */
export const DEFAULT_LOAD_UNIT: LoadUnit = "lb";
// Weight is the total external load. Changing units never rewrites a saved set.
// The exercise defines whether value counts reps or seconds, per side or total.
export type Dose = { value: number; grams?: number; kind?: SetKind };
export type Attempt = Dose & { order?: number };
export type Movement = {
  id: ExerciseId;
  sets: Attempt[];
  rest: number;
  note?: string;
  // Alternate this exercise with the following one.
  pair?: true;
};
export type Workout = { name: string; lines: Movement[]; note?: string };
export type SavedWorkout = Workout & { id: string; at: number };

import type { Measured } from "../timing.ts";

export { elapsedSeconds } from "../timing.ts";
export type ActiveWorkout = Measured & {
  key: string;
  done: number;
  at: number;
  rest?: number;
  paused?: number;
  sheet?: Workout;
};
export type WorkoutLog = Measured & {
  id: string;
  key: string;
  at: number;
  sheet?: Workout;
  unit?: LoadUnit;
};
export type SetEdit = { exercise: ExerciseId; set: number; dose: Dose };
export type WorkoutChange = { op: "workout" } & (
  | { move: "empty" }
  | { move: "unit"; unit: LoadUnit }
  | { move: "save-routine"; sheet: Workout; id?: string }
  | { move: "delete-routine" | "use-routine" | "repeat"; id: string }
  | { move: "start-sheet"; sheet: Workout }
  | ({ key: string; edits?: SetEdit[] } & Action)
);
export type Action =
  | {
      move:
        | "update"
        | "pause"
        | "resume"
        | "finish"
        | "skip-rest"
        | "extend-rest";
    }
  | { move: "name"; name: string; note?: string }
  | {
      move: "insert" | "remove" | "earlier" | "later" | "add-set";
      exercise: ExerciseId;
    }
  | { move: "swap"; exercise: ExerciseId; replacement: ExerciseId }
  | {
      move: "configure";
      exercise: ExerciseId;
      rest: number;
      note?: string;
      pair?: boolean;
    }
  | { move: "remove-set" | "uncheck"; exercise: ExerciseId; set: number }
  | {
      move: "check" | "edit";
      exercise: ExerciseId;
      set: number;
      dose: Dose;
    };
export const byId = new Map<string, Exercise>(exercises.map((x) => [x.id, x]));
export function movementFor(id: ExerciseId): Exercise {
  const x = byId.get(id);
  if (!x) throw new RangeError("Unknown exercise");
  return x;
}
export function measure(x: Exercise) {
  const timed = x.reps.includes("sec");
  const sides = x.reps.endsWith("each side");
  const value = Number.parseInt(x.reps, 10);
  const units = timed ? "sec" : "reps";
  return {
    timed,
    sides,
    value,
    units,
    max: timed ? 3600 : 999,
    label: units + (sides ? " each side" : ""),
  };
}
export function grams(weight: number, unit: LoadUnit) {
  return Math.round(weight * (unit === "kg" ? 1000 : 453.59237));
}
export function weightText(value: number | undefined, unit: LoadUnit) {
  if (!value) return "";
  return String(
    Number((value / (unit === "kg" ? 1000 : 453.59237)).toFixed(2)),
  );
}
export function targetText(x: Exercise, value: number) {
  const { timed, sides } = measure(x);
  const label = timed ? "sec" : value === 1 ? "rep" : "reps";
  return `${value} ${label}${sides ? " each side" : ""}`;
}
export function doseText(x: Exercise, dose: Dose, unit: LoadUnit) {
  return [
    dose.grams && `${weightText(dose.grams, unit)} ${unit}`,
    targetText(x, dose.value),
  ]
    .filter(Boolean)
    .join(" × ");
}
export function target({ value, grams, kind }: Attempt): Dose {
  return {
    value,
    ...(grams ? { grams } : {}),
    ...(kind && kind !== "Working" ? { kind } : {}),
  };
}
export function movement(x: Exercise): Movement {
  return {
    id: x.id,
    rest: x.rest,
    sets: Array.from({ length: x.sets }, () => ({ value: measure(x).value })),
  };
}
export function prescribe(name: string, moves: Exercise[]): Workout {
  return { name, lines: moves.map(movement) };
}
export function repeatSheet(sheet: Workout): Workout {
  return {
    name: sheet.name,
    ...(sheet.note && { note: sheet.note }),
    lines: sheet.lines.map((line) => ({
      ...line,
      sets: line.sets.map(target),
    })),
  };
}
export function setCount(sheet: Workout) {
  return sheet.lines.reduce((total, l) => total + l.sets.length, 0);
}
export function completed(sheet: Workout) {
  return sheet.lines.flatMap((l) =>
    l.sets
      .filter((s) => s.order !== undefined)
      .map((set) => ({ line: l, set })),
  );
}
/** Said after a dose that is for one side at a time. */
export const sideWord = (x: Parameters<typeof measure>[0]) =>
  measure(x).sides ? " each side" : "";
export function recorded(sheet: Workout): Workout {
  // A partial finish keeps only checked work. Never pair an orphan with a
  // different movement when an intervening exercise is left out.
  const lines = sheet.lines.flatMap((line, i) => {
    const sets = line.sets.filter((s) => s.order !== undefined);
    if (!sets.length) return [];
    const { pair, ...rest } = line;
    return [
      {
        ...rest,
        sets,
        ...(pair && sheet.lines[i + 1]?.sets.some((s) => s.order !== undefined)
          ? { pair: true as const }
          : {}),
      },
    ];
  });
  return { ...sheet, lines };
}
export function nextSet(sheet: Workout, skip?: Movement) {
  for (let index = 0; index < sheet.lines.length; index++) {
    const line = sheet.lines[index];
    if (!line) continue;
    const partner = line.pair ? sheet.lines[index + 1] : undefined;
    for (
      let n = 0;
      n < Math.max(line.sets.length, partner?.sets.length ?? 0);
      n++
    ) {
      const first = line.sets[n];
      if (line !== skip && first && first.order === undefined)
        return { line, index, n: n + 1, set: first };
      const other = partner?.sets[n];
      if (partner && partner !== skip && other && other.order === undefined)
        return { line: partner, index: index + 1, n: n + 1, set: other };
    }
    if (partner) index++;
  }
}

export function secondsLeft(active: ActiveWorkout, now: number) {
  return Math.max(0, (active.rest ?? 0) + active.at - (active.paused ?? now));
}
export function workoutTotals(sheet: Workout) {
  let volume = 0,
    reps = 0,
    seconds = 0;
  for (const line of sheet.lines) {
    const { timed, sides } = measure(movementFor(line.id));
    for (const set of line.sets) {
      const n = set.value * (sides ? 2 : 1);
      if (timed) seconds += n;
      else {
        reps += n;
        volume += n * (set.grams ?? 0);
      }
    }
  }
  return { sets: setCount(sheet), reps, seconds, volume };
}
export function previousSet(log: WorkoutLog[], id: ExerciseId, index: number) {
  for (const item of log) {
    const line = item.sheet?.lines.find((line) => line.id === id);
    if (line) return line.sets[index] ?? line.sets.at(-1);
  }
}
export function milestones(entry: WorkoutLog, earlier: WorkoutLog[]) {
  const records: {
    id: ExerciseId;
    kind: "Load" | "Reps" | "Time";
    value: number;
  }[] = [];
  for (const line of entry.sheet?.lines ?? []) {
    const timed = measure(movementFor(line.id)).timed;
    const history = earlier.flatMap(
      (item) => item.sheet?.lines.find((l) => l.id === line.id)?.sets ?? [],
    );
    const working = (s: Attempt) => s.kind !== "Warm-up";
    const prior = history.filter(working),
      current = line.sets.filter(working);
    if (!prior.length || !current.length) continue;
    const load = Math.max(...current.map((s) => s.grams ?? 0));
    if (load > Math.max(...prior.map((s) => s.grams ?? 0))) {
      records.push({ id: line.id, kind: "Load", value: load });
      continue;
    }
    // Compare rep and hold records at equal load.
    const comparable = prior.filter((s) => (s.grams ?? 0) === load);
    const best = Math.max(
      ...current.filter((s) => (s.grams ?? 0) === load).map((s) => s.value),
    );
    if (comparable.length && best > Math.max(...comparable.map((s) => s.value)))
      records.push({ id: line.id, kind: timed ? "Time" : "Reps", value: best });
  }
  return records;
}
