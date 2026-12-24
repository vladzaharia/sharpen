import {
  type Exercise,
  type ExerciseId,
  exercises,
} from "../../../../src/training/away/catalog";
import { plannedMinutes } from "../../../../src/training/away/generate";
import { workouts } from "../../../../src/training/away/presets";
import {
  equipmentLabel,
  exerciseRating,
  loggedSheet,
  routine,
  type StrengthChange,
  type StrengthState,
  type TrainingFilter,
} from "../../../../src/training/away/session";
import {
  doseText,
  type LoadUnit,
  type Movement,
  measure,
  milestones,
  movementFor,
  prescribe,
  type SavedWorkout,
  type Workout,
  type WorkoutLog,
  weightText,
} from "../../../../src/training/away/workout";
import {
  type Position,
  peakRating,
  type Rating,
} from "../../../../src/training/platform";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";
import { plural } from "../../../team/format";
import type { Tools } from "../away/tools";

export type Tab = "sessions" | "skills" | "library" | "log";
export type Filters = Omit<TrainingFilter, "saved"> & {
  max?: number;
  sort?: string;
  only?: "Saved" | "In plan";
};
/** What every workout page may do. */
export type Room = Tools & {
  role?: Position;
  change: (move: StrengthChange["move"], key: string) => Promise<boolean>;
  browse: (tab: Tab) => void;
};
/** A workout as the pages show it: one of ours, a routine or a mix. */
export type Work = {
  id: string;
  name: string;
  sheet: Workout;
  minutes: number;
  rating: Rating;
  gear: string;
  role?: Position;
  own?: SavedWorkout;
};

export const HARD = ["", "Beginner", "Intermediate", "Advanced"];
export const TENSE = ["", "Low", "Medium", "High"];
export const LONGEST = 20;
export const lower = (text: string) =>
  text.charAt(0).toLowerCase() + text.slice(1);

export function ofSheet(id: string, sheet: Workout): Work {
  const moves = sheet.lines.map((l) => movementFor(l.id));
  const kit = new Set(moves.map((x) => x.equipment));
  kit.delete("None");
  if (kit.has("Dumbbells")) kit.delete("Dumbbell");
  return {
    id,
    name: sheet.name,
    sheet,
    minutes: plannedMinutes(sheet),
    rating: peakRating(moves.map(exerciseRating)),
    gear: [...kit].join(", ") || "No equipment",
  };
}
export const ofRoutine = (item: SavedWorkout): Work => ({
  ...ofSheet(`routine-${item.id}`, item),
  own: item,
});
export function ofKey(key: string): Work | undefined {
  const plan = routine(key);
  if (!plan) return;
  return {
    ...ofSheet(key, prescribe(plan.title, plan.moves)),
    minutes: plan.minutes ?? plannedMinutes(prescribe(plan.title, plan.moves)),
    role: plan.role,
  };
}
export const presets = workouts.flatMap(({ id }) => ofKey(id) ?? []);
export const strong = ({ rating, gear }: Work) =>
  `${HARD[rating.difficulty]}, ${lower(gear)}`;

export const lineOf = (x: Exercise) =>
  prescribe(x.title, [x]).lines[0] as Movement;
export const both = (x: Exercise) => !!measure(x).sides;
/** "3 × 8", or "4 sets" where they differ. */
export function short(line: Movement) {
  const values = line.sets.map((s) => s.value);
  const x = movementFor(line.id);
  return values.every((v) => v === values[0])
    ? `${values.length} × ${values[0]}${measure(x).timed ? " s" : ""}`
    : plural(values.length, "set");
}
export const uneven = (line: Movement) =>
  new Set(line.sets.map((s) => `${s.value}|${s.grams ?? 0}`)).size > 1;
/** Every set in words, or how many of the same one. */
export function setWords(line: Movement, unit: LoadUnit) {
  const x = movementFor(line.id);
  const words = line.sets.map((s) =>
    [s.kind, doseText(x, s, unit)].filter(Boolean).join(" "),
  );
  return words.length > 1 && words.every((w) => w === words[0])
    ? `${words.length} × ${words[0]}`
    : words.join(", ");
}
export const gearOf = (x: Exercise) => equipmentLabel(x.equipment);

const part = (at: number, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: DEFAULT_TIMEZONE,
    ...options,
  }).format(at * 1000);
export const dayOf = (at: number) => part(at, { day: "numeric" });
export const monthOf = (at: number) => part(at, { month: "short" });
export const dateOf = (at: number) =>
  part(at, { month: "short", day: "numeric" });
export const monthName = (at: number) => part(at, { month: "long" });
export const inMonth = (at: number) =>
  part(at, { month: "numeric", year: "numeric" });

export type Logged = { item: WorkoutLog; sheet: Workout };
export const logged = (log: readonly WorkoutLog[]) =>
  log.flatMap((item): Logged[] => {
    const sheet = loggedSheet(item);
    return sheet ? [{ item, sheet }] : [];
  });
export const lastDone = (state: StrengthState, work: Work) =>
  state.log.find(
    (l) => l.key === work.id || (work.own && l.sheet?.name === work.name),
  );
export function newBests(state: StrengthState, item: WorkoutLog) {
  const at = state.log.indexOf(item);
  return at < 0 ? [] : milestones(item, state.log.slice(at + 1));
}
export const bestWords = (
  { kind, value }: { kind: string; value: number },
  unit: LoadUnit,
) =>
  kind === "Load"
    ? `${weightText(value, unit)} ${unit}`
    : kind === "Time"
      ? `${value} s`
      : plural(value, "rep");

export const works = (x: Exercise, muscle: string) =>
  x.muscles.toLowerCase().split(", ").includes(muscle.toLowerCase());
export const MUSCLES = [
  "Quads",
  "Glutes",
  "Hamstrings",
  "Calves",
  "Inner thighs",
  "Outer hips",
  "Hip flexors",
  "Abs",
  "Obliques",
  "Core",
  "Chest",
  "Back",
  "Upper back",
  "Lats",
  "Shoulders",
  "Rear shoulders",
  "Rotator cuff",
  "Biceps",
  "Triceps",
  "Forearms",
  "Shins",
  "Feet",
].filter((m) => exercises.some((x) => works(x, m)));
/** The part of the body that is pressed, in the words of the catalogue. */
export const PRESSED: Record<string, string> = {
  quad: "Quads",
  glute: "Glutes",
  ham: "Hamstrings",
  calf: "Calves",
  inner: "Inner thighs",
  hip: "Outer hips",
  flexor: "Hip flexors",
  abs: "Abs",
  side: "Obliques",
  chest: "Chest",
  back: "Upper back",
  lat: "Lats",
  cap: "Shoulders",
  rear: "Rear shoulders",
  bi: "Biceps",
  tri: "Triceps",
  fore: "Forearms",
  shin: "Shins",
};
export const idsOf = (sheet: Workout): ExerciseId[] =>
  sheet.lines.map((l) => l.id);

/** What a list of movements or workouts shows in each row. */
export const ROW = { lead: true, fact: true };
/** A name on its poster: one line while it is short, else two of like length. */
export function linesOf(name: string): string[] {
  const words = name.split(" ");
  if (name.length < 15 || words.length < 2) return [name];
  const cuts = words
    .slice(1)
    .map((_, i) => [
      words.slice(0, i + 1).join(" "),
      words.slice(i + 1).join(" "),
    ]);
  const longest = (lines: string[]) =>
    Math.max(...lines.map((line) => line.length));
  return cuts.reduce((best, cut) =>
    longest(cut) < longest(best) ? cut : best,
  );
}
