import { describe, expect, it } from "vitest";
import { benchWords, skatersOf } from "./places";

type Input = Parameters<typeof benchWords>[0];
const people = ["Dee Roy", "Hollander", "Sam Fox", "Moe Day"].map(
  (name, at) => ({
    id: `p${at}`,
    name,
  }),
) as Input["people"];
const roster = {} as Input["roster"];
const answers: Input["answers"] = [];
const out = (personId: string) =>
  [{ personId, status: "out" }] as Input["answers"];

describe("who stands on the bench", () => {
  it("names the goalie and counts forwards and defense apart", () => {
    expect(
      benchWords({ people, roster, answers } as Input, [
        { slot: "G1", personId: "p0" },
        { slot: "L1W1", personId: "p1" },
        { slot: "L1C", personId: null },
        { slot: "P1L", personId: "p2" },
        { slot: "P1R", personId: "p3" },
      ]),
    ).toEqual({ goalie: "Dee in goal", skaters: "1 forward, 2 defense" });
  });
  it("says that nobody is in goal", () => {
    expect(
      benchWords({ people, roster, answers } as Input, [
        { slot: "G1", personId: null },
        { slot: "L1W1", personId: "p1" },
      ]).goalie,
    ).toBe("No goalie");
  });
  it("leaves out a posted goalie who is out", () => {
    expect(
      benchWords({ people, roster, answers: out("p0") } as Input, [
        { slot: "G1", personId: "p0" },
        { slot: "L1W1", personId: "p1" },
      ]),
    ).toEqual({ goalie: "No goalie", skaters: "1 forward, 0 defense" });
  });
  it("leaves a maybe out of the skaters, on every screen that counts them", () => {
    const maybe = [{ personId: "p1", status: "maybe" }] as Input["answers"];
    const places = [
      { slot: "L1W1", personId: "p1" },
      { slot: "L1C", personId: "p2" },
      { slot: "P1L", personId: "p3" },
    ];
    expect(skatersOf(places, maybe)).toEqual({ forwards: 1, defenders: 1 });
    expect(
      benchWords({ people, roster, answers: maybe } as Input, places).skaters,
    ).toBe("1 forward, 1 defense");
  });
  it("counts who said yes while there is no lineup", () => {
    expect(
      benchWords(
        {
          people,
          roster: null,
          answers,
          fallbackLineup: ["p0", "p1", "p2"],
          fallbackGoalies: ["p0"],
        } as unknown as Input,
        [],
      ),
    ).toEqual({ goalie: "Dee in goal", skaters: "2 skaters" });
  });
});
