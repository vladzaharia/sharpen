import { describe, expect, it } from "vitest";
import {
  countedRows,
  draftOf,
  goalsToName,
  hatTrick,
  nextGoal,
  toSend,
  withHelper,
} from "./night-goals";

const goal = (scorerId: string | null, ...assistIds: string[]) => ({
  scorerId,
  assistIds,
});

describe("our goals on the night", () => {
  it("leaves the goal of a shootout to nobody", () => {
    expect(goalsToName({ home: 3, away: 2 }, "SO")).toBe(2);
    expect(goalsToName({ home: 2, away: 3 }, "SO")).toBe(2);
    expect(goalsToName({ home: 3, away: 2 }, "OT")).toBe(3);
  });
  it("goes on to the next goal without a word, then to the earlier ones", () => {
    const draft = [null, goal("p1"), null, null];
    expect(nextGoal(draft)).toBe(0);
    expect(nextGoal(draft, 0)).toBe(2);
    expect(nextGoal(draft, 3)).toBe(0);
    expect(nextGoal([goal("p1"), null], 1)).toBeNull();
  });
  it("sends the list up to the last goal said, without anybody who left it", () => {
    const draft = [null, goal("p1", "p2", "p9"), goal("p9", "p1"), null];
    expect(toSend(draft, ["p1", "p2"])).toEqual([
      goal(null),
      goal("p1", "p2"),
      goal(null, "p1"),
    ]);
    expect(toSend(draftOf([], 2), ["p1"])).toEqual([]);
  });
  it("keeps two helpers at most", () => {
    expect(withHelper(goal("p1"), "p2").assistIds).toEqual(["p2"]);
    expect(withHelper(goal("p1", "p2", "p3"), "p4").assistIds).toEqual([
      "p2",
      "p4",
    ]);
    expect(withHelper(goal("p1", "p2", "p3"), "p2").assistIds).toEqual(["p3"]);
  });
  it("knows a new hat trick", () => {
    const two = [goal("p1"), goal(null), goal("p1")];
    expect(hatTrick(two, [...two, goal("p1")])).toBe("p1");
    expect(hatTrick([...two, goal("p1")], [...two, goal("p1")])).toBe(
      undefined,
    );
    expect(hatTrick([], [goal(null), goal(null), goal(null)])).toBe(undefined);
  });
  it("shows the league's goals with the score after each and when they fell", () => {
    expect(
      countedRows(
        {
          goalRows: [
            {
              period: 2,
              time: "04:10",
              scorer: "Hollander",
              numeral: "19",
              assists: ["Dunlop"],
            },
          ],
          against: [{ period: 1, time: "01:00", after: 0 }],
        },
        { home: 1, away: 1 },
      ),
    ).toEqual([
      {
        number: "19",
        name: "Hollander",
        meta: "from Dunlop, 2nd 4:10",
        fact: "1–1",
      },
    ]);
  });
});
