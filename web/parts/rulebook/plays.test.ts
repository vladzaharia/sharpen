import { describe, expect, it } from "vitest";
import usah from "../../../src/team/rules/books/usah/2025-29-r2.json";
import { endOf, PLAYS, placeAt, RULE_PLAYS } from "./plays";

describe("the plays on the ice", () => {
  it("belong to rules that are in the book, each with a case to open", () => {
    const keys = new Set(usah.entries.map((rule) => rule.key));
    for (const [rule, [play, first]] of Object.entries(RULE_PLAYS)) {
      expect(keys, rule).toContain(rule);
      expect(PLAYS[play].cases[first], rule).toBeDefined();
    }
  });

  it("name only what is on the ice, within the play", () => {
    for (const play of Object.values(PLAYS))
      for (const one of play.cases) {
        const on = { ...one.us, ...one.them };
        if (typeof one.tag?.at === "string")
          expect(on).toHaveProperty(one.tag.at);
        for (const [second] of one.marks ?? [])
          expect(second).toBeLessThanOrEqual(endOf(play, one));
      }
  });

  it("move along a road and stand at its ends", () => {
    const road = PLAYS.line.cases[1]?.puck ?? [];
    expect(placeAt(road, -1)).toEqual([-80, 3]);
    expect(placeAt(road, 0.7)).toEqual([-85.35, 1]);
    expect(placeAt(road, 9)).toEqual([-91.2, -1.2]);
  });
});
