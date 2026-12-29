/** What stands on the home of training, in rank. */
export type HoneJob = "drill" | "plan" | "sessions" | "games";

/** What to train, then the rest. Nothing that is not there. */
export const honeJobs = (has: {
  drill: boolean;
  plan: boolean;
  games: boolean;
}): HoneJob[] =>
  (["drill", "plan", "sessions", "games"] as const).filter(
    (id) => id === "sessions" || has[id],
  );
