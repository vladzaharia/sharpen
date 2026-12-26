import {
  matchesRating,
  type Position,
  type Rating,
} from "../../../../src/training/platform";

export type TrainingPage = "sessions" | "skills" | "library" | "log";

export type Selection = {
  query?: string;
  expanded?: boolean;
  sort?: string;
  role?: Position;
  level?: string;
  intensity?: string;
  duration?: string;
};

export const lengths = [
  "Any length",
  "Up to 10 min",
  "11–15 min",
  "16–20 min",
  "Over 20 min",
] as const;
export function fitsTime(minutes: number, filter?: string) {
  switch (filter) {
    case lengths[1]:
      return minutes <= 10;
    case lengths[2]:
      return minutes > 10 && minutes <= 15;
    case lengths[3]:
      return minutes > 15 && minutes <= 20;
    case lengths[4]:
      return minutes > 20;
    default:
      return true;
  }
}

export function fitsTraining(
  row: { role: Position; rating: Rating; minutes?: number },
  f: Selection,
) {
  return (
    (!f.role || f.role === row.role) &&
    matchesRating(row.rating, f.level, f.intensity) &&
    (row.minutes === undefined || fitsTime(row.minutes, f.duration))
  );
}
