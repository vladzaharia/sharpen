import type {
  Scrimmage,
  ScrimmageSkater,
} from "../../../../src/team/coaching/scrimmage-types";
import { scoring } from "./score";

export type Goal = ReturnType<typeof scoring>["goals"][number] & {
  forTeam: boolean;
  /** Who scored it. */
  by: string;
  /** Ours less theirs once it was in. */
  lead: number;
  /** Where the film starts for it. */
  from: number;
};
export type Shift = { index: number; from: number; to: number };

export const lengthOf = (session: Scrimmage) =>
  Math.max(1, session.endsAt - session.startsAt);

export function goalsOf(session: Scrimmage): Goal[] {
  let lead = 0;
  return scoring(session).goals.map((goal, i) => {
    const forTeam = session.goals[i]?.forTeam ?? false;
    lead += forTeam ? 1 : -1;
    return {
      ...goal,
      forTeam,
      by: forTeam ? "Ours" : session.opponent,
      lead,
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

/** What the film shows at a second. A goal is on from where its film starts until just after it. */
export function goalAt(goals: readonly Goal[], seconds: number) {
  return goals.find(({ from, at }) => seconds >= from && seconds <= at + 2);
}
export const shiftAt = (shifts: readonly Shift[], seconds: number) =>
  shifts.find(({ from, to }) => seconds >= from && seconds < to);

/** The score when the film stands at a second. */
export const scoreAt = (goals: readonly Goal[], seconds: number) =>
  goals.findLast(({ at }) => at <= seconds)?.title ?? "0–0";

/** Where the arrows lead: every goal, or every shift of the skater. */
export function stopsOf(goals: readonly Goal[], shifts: readonly Shift[]) {
  const stops = shifts.length ? shifts : goals;
  return [...new Set(stops.map(({ from }) => from))].sort((a, b) => a - b);
}

/** The lead as steps from left to right, between 0 (top) and 1 (bottom). */
export function stepsOf(goals: readonly Goal[], length: number) {
  const leads = [0, ...goals.map(({ lead }) => lead)];
  const top = Math.max(1, ...leads);
  const low = Math.min(0, ...leads);
  const y = (lead: number) => (top - lead) / (top - low);
  return {
    even: y(0),
    steps: leads.map((lead, i) => ({
      lead,
      from: i ? (goals[i - 1]?.at ?? 0) / length : 0,
      to: (goals[i]?.at ?? length) / length,
      y: y(lead),
    })),
  };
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
