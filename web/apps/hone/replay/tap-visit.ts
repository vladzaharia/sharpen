// Whether a shift was the reader: what is asked next, what an answer changes and
// what a refused one leaves. Nothing here is drawn, sent or played.
import { tryIn } from "../../../../src/core/game-clock";
import type {
  TapAnswered,
  TapPress,
  TapQuestion,
  TapShift,
  Taps,
} from "../../../../src/team/coaching/record/tap-types";
import { ApiError } from "../../../client";
import { replayClock } from "./clock";

export type Visit = {
  taps: Taps;
  /** Left for the next visit. */
  skipped: readonly string[];
  /** Taken back just now: this one is asked before the others. */
  first?: string;
  /** Why the last press was not kept. `again`: it did not arrive, and can be sent once more.
   * `thrown`: a session that ran out offers Sign in. */
  said?: { words: string; thrown: Error; again?: TapPress };
};

export const visit = (taps: Taps): Visit => ({ taps, skipped: [] });

/** The question that stands, or none: nothing is asked twice in one visit. */
export function asks({ taps, skipped, first }: Visit): TapQuestion | undefined {
  const left = taps.ask.filter(({ shift }) => !skipped.includes(shift));
  return left.find(({ shift }) => shift === first) ?? left[0];
}

/** "2 of 3": what was skipped has had its turn too. */
export function turn({ taps, skipped }: Visit) {
  const passed = taps.ask.filter(({ shift }) => skipped.includes(shift));
  const at = taps.answered.length + passed.length + 1;
  return `${Math.min(at, taps.questions)} of ${taps.questions}`;
}

export const skip = (now: Visit, shift: string): Visit => ({
  ...now,
  skipped: [...now.skipped, shift],
  said: undefined,
});

/** The server kept the press, and this is how things stand after it. */
export const kept = (now: Visit, taps: Taps, press: TapPress): Visit => ({
  taps,
  skipped: now.skipped.filter((shift) => shift !== press.shift),
  first: press.answer === null ? press.shift : undefined,
});

/** Nothing was changed: the question stays, with the words of the refusal. */
export const refused = (
  now: Visit,
  error: unknown,
  press: TapPress,
): Visit => ({
  ...now,
  said: {
    thrown: error as Error,
    ...(error instanceof ApiError && error.status < 500 && !error.foreign
      ? {
          words: error.status === 429 ? tryIn(error.retryAfter) : error.message,
        }
      : { words: "Couldn't save", again: press }),
  },
});

/** The shifts were counted anew, so the ones on the page answer to nothing. */
export const outdated = (error: unknown) =>
  error instanceof ApiError &&
  error.status === 400 &&
  error.message.startsWith("Film changed");

export const notice = ({ answer }: TapPress) =>
  answer === "me"
    ? "Added to My shifts"
    : answer === "not"
      ? "Left out of My shifts"
      : undefined;

export const shiftCount = (count: number) =>
  count === 1 ? "1 shift" : `${count} shifts`;

/** What a player saw when asked, and so the time by which they know the shift. */
type Seen = TapShift & Pick<TapAnswered, "clip">;
export const into = ({ clip }: Seen) => replayClock(clip.from);

export const askedShift = (shift: Seen) =>
  `Shift ${shift.number} of ${shift.of}, ${into(shift)} into the film`;

export const answeredShift = (shift: Seen) =>
  `Shift ${shift.number}, ${into(shift)}`;

type Span = { from: number; to: number };

/** Starts agree to a tenth of a second. */
const same = (a: number, b: number) => Math.abs(a - b) < 0.06;

/** The reader's shifts as the last answer says them, before the film's record is
 * read again. `seen`: every shift that was asked about. */
export const shiftsNow = (
  held: readonly Span[],
  mine: readonly number[],
  seen: readonly Span[],
): Span[] =>
  mine.flatMap((start) => {
    const one = [...held, ...seen].find(({ from }) => same(from, start));
    return one ? [{ from: one.from, to: one.to }] : [];
  });
