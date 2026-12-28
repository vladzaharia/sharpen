import type {
  Scrimmage,
  ScrimmageSkater,
} from "../../../../src/team/coaching/scrimmage-types";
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

/** Moves tabs apart that would lie on one another, and none past the ends. */
export function spread(places: readonly number[], gap: number, width: number) {
  const out = places.map((place) => Math.max(gap / 2, place));
  for (let i = 1; i < out.length; i++)
    out[i] = Math.max(out[i] ?? 0, (out[i - 1] ?? 0) + gap);
  let end = width - gap / 2;
  for (let i = out.length - 1; i >= 0; i--) {
    out[i] = Math.min(out[i] ?? 0, end);
    end = (out[i] ?? 0) - gap;
  }
  return out;
}
