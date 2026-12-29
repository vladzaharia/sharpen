import { describe, expect, it } from "vitest";
import type { HubData } from "./data";
import { wings } from "./places";

const practice = (shared: unknown[] = []) =>
  ({ practice: { shared } }) as unknown as HubData;
const names = (of: HubData, staff = false) =>
  wings(of, staff).flatMap(({ doors }) => doors.map(({ name }) => name));

describe("the ways to train without Hone+", () => {
  it("gives a player the drills, the plan and the log", () => {
    expect(names(practice())).toEqual([
      "Drills",
      "Sessions",
      "Basics",
      "My plan",
      "Training log",
      "OnIce Training",
      "Goalie drills",
      "First saves",
    ]);
  });
  it("gives a captain the group's plan and nobody's log", () => {
    expect(names(practice(), true)).toContain("Group plan");
    expect(names(practice(), true)).not.toContain("Training log");
  });
  it("shows shared plans where there are some", () => {
    expect(names(practice())).not.toContain("Shared plans");
    expect(names(practice([{}]))).toContain("Shared plans");
  });
});
