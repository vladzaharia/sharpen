// My shifts, back to back: which one plays, where it lies on the game line, and how
// long they are together.
import { iceTime } from "../../../../src/team/film-facts";
import type { Window } from "./timeline";

export { iceTime, shiftFilm } from "../../../../src/team/film-facts";

export type Reel = {
  shifts: readonly Window[];
  /** The one that plays, counted from 0. */
  at: number;
  /** All of them have been played. */
  over?: boolean;
  /** Where the game was left for them. */
  back: { seconds: number; playing: boolean };
};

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
