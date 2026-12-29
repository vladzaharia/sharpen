import type {
  Scrimmage,
  ScrimmageSkater,
} from "../../../../src/team/coaching/scrimmage-types";
import { replayClock } from "../replay/clock";
import { scoring } from "../scrimmages/score";

export type Goal = ReturnType<typeof scoring>["goals"][number] & {
  forTeam: boolean;
  /** Who scored it. */
  by: string;
  /** Where the film starts for it. */
  from: number;
};
export type Shift = { index: number; from: number; to: number };

export const lengthOf = (session: Scrimmage) =>
  Math.max(1, session.endsAt - session.startsAt);

export function goalsOf(session: Scrimmage): Goal[] {
  return scoring(session).goals.map((goal) => {
    const { forTeam } = goal;
    return {
      ...goal,
      forTeam,
      by: forTeam ? "Ours" : session.opponent,
      from: goal.watchAt ?? goal.at,
    };
  });
}

/** The recorded shifts on the clock of the film. */
export function shiftsOf(session: Scrimmage, skater: ScrimmageSkater): Shift[] {
  const length = lengthOf(session);
  return skater.shiftStarts.flatMap((at, index) => {
    const from = Math.max(0, at);
    const to = Math.min(length, at + (skater.shiftSeconds[index] ?? 0));
    return to > from ? [{ index, from, to }] : [];
  });
}

/** Hangs each flag at its time. Ours have the first row and theirs the second.
 * One that would lie on an earlier flag hangs below it, so no pole runs behind
 * the words of another either; when the rows run out it moves along. */
export function hang(
  flags: readonly { at: number; ours: boolean }[],
  wide: number,
) {
  const last = Math.max(0, 1 - wide);
  for (let rows = Math.min(3, flags.length + 1); ; rows++) {
    const out: { at: number; row: number }[] = [];
    for (const flag of flags) {
      let at = Math.min(last, Math.max(0, flag.at, out.at(-1)?.at ?? 0));
      const over = () => out.filter((other) => other.at + wide > at);
      let row = Math.max(flag.ours ? 0 : 1, ...over().map((o) => o.row + 1));
      if (row >= rows) {
        at = Math.max(...out.map((other) => other.at + wide));
        row = flag.ours ? 0 : 1;
      }
      out.push({ at, row });
    }
    // With a row for each of them, none has to move.
    if (rows > flags.length || (out.at(-1)?.at ?? 0) <= last + 1e-9) return out;
  }
}

/** The times under the strip, as many as have room beside one another. */
export function ticksOf(length: number, most: number) {
  const step =
    [60, 120, 300, 600, 1200, 1800].find(
      (each) => (length * 0.92) / each <= Math.min(4, Math.max(1, most)),
    ) ?? 3600;
  return Array.from({ length: 6 }, (_, n) => n * step)
    .filter((tick) => tick < length * 0.92)
    .map((tick) => ({ words: replayClock(tick), at: tick / length }));
}
