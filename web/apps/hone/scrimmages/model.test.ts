import { describe, expect, it } from "vitest";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import { clothFor, clothOf } from "./cloth";
import { goalsOf } from "./hour-model";

describe("a scrimmage hour", () => {
  it("keeps each goal's side when the chart is out of order", () => {
    const session = {
      goals: [
        { at: 90, forTeam: false, onIce: [] },
        { at: 30, forTeam: true, onIce: [] },
      ],
      skaters: [],
      opponent: "Kettle",
    } as unknown as Scrimmage;
    expect(goalsOf(session).map((goal) => [goal.at, goal.by])).toEqual([
      [30, "Ours"],
      [90, "Kettle"],
    ]);
  });

  it("gives one jersey one sweater colour", () => {
    const session = {
      myNumber: 7,
      myColor: 4,
      links: [{ number: 9, sweater: { color: 9 } }],
    } as unknown as Scrimmage;
    expect(clothFor(session, 7)).toEqual(clothOf(4));
    expect(clothFor(session, 9)).toEqual(clothOf(9));
    expect(clothFor(session, 11)).toBeUndefined();
  });
});
