/** A goal of the score sheet on the film. Seconds of the film: where to start watching, and where play stopped. */
export type ReplayGoal = {
  at: number;
  stamp: number;
  forTeam: boolean;
  /** The score after it, where the whole sheet is known. */
  score?: string;
};

export const validGoals = (
  data: unknown,
  seconds: number,
): data is ReplayGoal[] =>
  Array.isArray(data) &&
  data.length <= 100 &&
  data.every(
    (goal, i) =>
      goal &&
      typeof goal === "object" &&
      Number.isFinite(goal.at) &&
      Number.isFinite(goal.stamp) &&
      0 <= goal.at &&
      goal.at <= goal.stamp &&
      goal.stamp < seconds &&
      (!i || data[i - 1].stamp < goal.stamp) &&
      typeof goal.forTeam === "boolean" &&
      (goal.score === undefined || /^\d{1,2}–\d{1,2}$/.test(goal.score)),
  );
