import { expect, test } from "vitest";
import { countsLine, markOf, racksOf } from "./roster-words";

const player = {
  personId: "1",
  name: "Bo",
  number: "8",
  rank: null,
  positions: [],
  hasContact: true,
  suspended: false,
  removable: false,
};

test("a suspension is said before a missing contact", () => {
  expect(markOf({ suspended: true, hasContact: false })).toBe("suspended");
  expect(markOf({ suspended: false, hasContact: false })).toBe("contact");
  expect(markOf({ suspended: false, hasContact: true })).toBeNull();
});

test("the counts leave out who has no position and what has nobody", () => {
  expect(
    countsLine([
      { kind: "skater", position: "C", players: [player, player] },
      { kind: "skater", position: "W", players: [] },
      { kind: "goalie", position: "G", players: [player] },
      { kind: null, position: null, players: [player] },
    ]),
  ).toBe("Centers 2, Goalies 1");
});

test("the last rack holds the rest", () => {
  expect(racksOf([1, 2, 3, 4, 5], 4)).toEqual([[1, 2, 3, 4], [5]]);
  expect(racksOf([], 4)).toEqual([]);
});
