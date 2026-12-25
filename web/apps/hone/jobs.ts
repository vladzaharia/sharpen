/** What stands on Hone's home, in rank. */
export type HoneJob =
  | "clips"
  | "step"
  | "drill"
  | "prep"
  | "plan"
  | "scrimmages"
  | "sessions"
  | "games"
  | "work";

export type Has = {
  /** The team has Hone+. */
  plus: boolean;
  staff: boolean;
  clips: boolean;
  /** One skill to work on, for a player. */
  step: boolean;
  drill: boolean;
  next: boolean;
  plan: boolean;
  scrimmages: boolean;
  games: boolean;
  /** Has a workout to go on with, or a plan or log of workouts. */
  workout: boolean;
};

/** Film first, then what to train, then the rest. Nothing that is not there. */
export function honeJobs(has: Has): { id: HoneJob }[] {
  const { plus, staff } = has;
  const order: [HoneJob, boolean][] = plus
    ? [
        ["clips", has.clips],
        ["step", !staff && has.step],
        ["drill", has.drill],
        ["prep", has.next],
        ["plan", has.plan],
        ["scrimmages", has.scrimmages],
        ["work", !staff && has.workout],
        ["games", has.games],
      ]
    : [
        ["drill", has.drill],
        ["plan", has.plan],
        ["sessions", true],
        ["games", has.games],
      ];
  return order.flatMap(([id, there]) => (there ? { id } : []));
}

/** What is open before anybody chose: a workout that was begun, else the first. */
export const firstOpen = (
  jobs: readonly { id: HoneJob }[],
  begun: boolean,
): HoneJob | null =>
  begun && jobs.some(({ id }) => id === "work")
    ? "work"
    : (jobs[0]?.id ?? null);

const day = (at: number, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", {
    ...options,
    timeZone: "America/Los_Angeles",
  }).format(at * 1000);

/** "Sunday" within a week, "Dec 13" beyond it. */
export const dayName = (at: number, now: number) =>
  Math.abs(now - at) < 6 * 86400
    ? day(at, { weekday: "long" })
    : day(at, { month: "short", day: "numeric" });
