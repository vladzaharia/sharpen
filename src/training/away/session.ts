import { type Exercise, type ExerciseId, exercises } from "./catalog.ts";
import { workouts } from "./presets.ts";

export type StrengthState = {
  saved: ExerciseId[];
  active?: { key: string; done: number; at: number; rest?: number };
  log: { id: string; key: string; at: number }[];
};
export type StrengthChange = {
  op: "strength";
  move: "save" | "unsave" | "start" | "set" | "undo" | "stop" | "forget";
  key: string;
};

export const safety =
  "Warm up first. Clear a non-slip space. Start light, keep breathing and rest longer if needed. Stop for pain.";

const byId = new Map<string, Exercise>(exercises.map((x) => [x.id, x]));
const levels = ["Beginner", "Intermediate", "Advanced"];
export function exercise(key: string) {
  return byId.get(key);
}

export function routine(key: string) {
  const single = exercise(key);
  const plan = workouts.find((w) => w.id === key);
  const entry = single ?? plan;
  if (!entry) return;
  const moves = single ? [single] : (plan?.exercises.map(exercise) ?? []);
  if (!moves.length || !moves.every((x) => x !== undefined)) return;
  const equipment = new Set(moves.map((x) => x.equipment));
  equipment.delete("None");
  if (equipment.has("Dumbbells")) equipment.delete("Dumbbell");
  const gear = [...equipment].join(" · ") || "No equipment";
  // One advanced movement sets the bar for the whole workout.
  const level = levels.findLast((l) => moves.some((x) => x.level === l));
  return {
    key,
    title: entry.title,
    role: entry.role,
    minutes: plan?.minutes,
    moves,
    requirements: `${level} · ${gear}`,
    sets: moves.flatMap((x, index) =>
      Array.from({ length: x.sets }, (_, n) => ({ x, index, n: n + 1 })),
    ),
  };
}

export function currentSet(state?: StrengthState) {
  const current = state?.active;
  if (!current) return;
  const plan = routine(current.key);
  const set = plan?.sets[current.done];
  if (!set || !plan) return;
  return { ...set, plan, current, last: current.done + 1 === plan.sets.length };
}

export type Routine = NonNullable<ReturnType<typeof routine>>;
export type SetInfo = NonNullable<ReturnType<typeof currentSet>>;

export function workload(x: Exercise) {
  return `${x.sets} × ${x.reps}`;
}
export function equipmentLabel(equipment: string) {
  return equipment === "None" ? "No equipment" : equipment;
}
export function trainingOptions(role: Exercise["role"]) {
  const moves = exercises.filter((x) => x.role === role);
  const muscles = moves.flatMap((x) => x.muscles.toLowerCase().split(", "));
  return {
    equipment: [...new Set(moves.map((x) => x.equipment))].sort((a, b) =>
      a === "None" ? -1 : b === "None" ? 1 : a.localeCompare(b, "en"),
    ),
    muscle: [...new Set(muscles)]
      .sort()
      .map((m) => m.charAt(0).toUpperCase() + m.slice(1)),
    level: levels.filter((level) => moves.some((x) => x.level === level)),
    place: ["Home", "Gym"],
  };
}
export type TrainingFilter = {
  role: Exercise["role"];
  query?: string;
  place?: string;
  equipment?: string;
  level?: string;
  muscle?: string;
  saved?: ExerciseId[];
};

export function selectExercises(filters: TrainingFilter) {
  const { role, query, place, equipment, level, muscle, saved } = filters;
  const terms = query?.trim().toLowerCase().split(/\s+/);
  return exercises.filter((x) => {
    if (
      x.role !== role ||
      (saved && !saved.includes(x.id)) ||
      (place && x.place !== "Both" && x.place !== place) ||
      (equipment && equipment !== x.equipment) ||
      (level && x.level !== level) ||
      (muscle &&
        !x.muscles.toLowerCase().split(", ").includes(muscle.toLowerCase()))
    )
      return false;
    if (!terms?.length) return true;
    const label = [
      x.title,
      x.focus,
      x.equipment === "None" ? "bodyweight no equipment" : x.equipment,
      x.muscles,
      x.why,
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => label.includes(term));
  });
}
