import { describe, expect, it } from "vitest";
import { honeJobs } from "./jobs";

describe("the home of training", () => {
  it("puts what to train first", () => {
    expect(honeJobs({ drill: true, plan: true, games: true })).toEqual([
      "drill",
      "plan",
      "sessions",
      "games",
    ]);
  });
  it("leaves out what is not there", () => {
    expect(honeJobs({ drill: false, plan: false, games: false })).toEqual([
      "sessions",
    ]);
  });
});
