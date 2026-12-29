import { describe, expect, it } from "vitest";
import type { ReplayGoal } from "../../../../src/team/coaching/replay-goals";
import type { RecapStep } from "../../gameday/recap-words";
import { playsAt } from "./found";

const row = (key: string, score?: [number, number]) =>
  ({
    key,
    score,
    ours: key.startsWith("us") ? { scorer: "Hollander" } : undefined,
  }) as unknown as RecapStep;
const goal = (at: number, forTeam: boolean, score?: string): ReplayGoal => ({
  ...{ at, stamp: at + 25, forTeam },
  ...(score && { score }),
});
const sheet = [row("us-1", [1, 0]), row("them-1", [1, 1]), row("us-2", [2, 1])];
const plays = (steps: RecapStep[], found: ReplayGoal[]) => [
  ...playsAt(steps, found),
];

describe("the goals of the sheet on the film", () => {
  it("knows a goal by its side and the score after it", () => {
    expect(plays(sheet, [goal(90, true, "2–1")])).toEqual([["us-2", 90]]);
    expect(plays(sheet, [goal(90, false, "2–1")])).toEqual([]);
    expect(plays(sheet, [goal(90, true, "3–1")])).toEqual([]);
  });

  it("goes by the order without a score, only when the film has every goal of the side", () => {
    expect(plays(sheet, [goal(10, true), goal(90, true)])).toEqual([
      ["us-1", 10],
      ["us-2", 90],
    ]);
    expect(plays(sheet, [goal(10, true)])).toEqual([]);
  });

  it("goes by the order where the sheet has no score", () => {
    expect(plays([row("us-1")], [goal(10, true, "1–0")])).toEqual([
      ["us-1", 10],
    ]);
  });

  it("never gives the goals of one team to the other", () => {
    const wrong = [goal(10, true, "1–0"), goal(90, true, "2–0")];
    expect(plays(sheet, wrong)).toEqual([["us-1", 10]]);
  });
});
