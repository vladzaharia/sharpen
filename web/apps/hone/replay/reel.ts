// My shifts, back to back: which one plays, where it lies on the game line, and how
// long they are together.
import type { Window } from "./timeline";

export type Reel = {
  shifts: readonly Window[];
  /** The one that plays, counted from 0. */
  at: number;
  /** All of them have been played. */
  over?: boolean;
  /** Where the game was left for them. */
  back: { seconds: number; playing: boolean };
};

type Span = { from: number; to: number };

/** The shifts as film: none ends after it, and none is empty. */
export const shiftFilm = (spans: readonly Span[], end: number): Window[] =>
  spans.flatMap(({ from, to }) => {
    const shift = { start: Math.max(0, from), end: Math.min(to, end) };
    return shift.end > shift.start ? [shift] : [];
  });

/** Seconds on the ice, for every place that says them. */
export const iceTime = (shifts: readonly Window[]) =>
  shifts.reduce((sum, { start, end }) => sum + end - start, 0);

/** Where each shift lies when the line is nothing but shifts: parts of its width. */
export function endToEnd(shifts: readonly Window[]) {
  const whole = iceTime(shifts) || 1;
  let start = 0;
  return shifts.map((shift) => {
    const width = (shift.end - shift.start) / whole;
    const block = { start, width };
    start += width;
    return block;
  });
}

/** The shift under a place on that line. */
export const shiftAt = (shifts: readonly Window[], part: number) => {
  const i = endToEnd(shifts).findIndex((b) => part < b.start + b.width);
  return i < 0 ? shifts.length - 1 : i;
};

export const shiftWord = ({ at, shifts }: Pick<Reel, "at" | "shifts">) =>
  `Shift ${at + 1} of ${shifts.length}`;

export const allShifts = (count: number) =>
  count === 1 ? "1 shift" : `All ${count} shifts`;
