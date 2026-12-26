import { expect, test } from "vitest";
import { countsLine, marksOf, racksOf } from "./roster-words";

const player = {
  personId: "1",
  name: "Bo",
  number: "8",
  rank: null,
  positions: [],
  hasContact: true,
  suspended: false,
  removable: false,
  known: { discord: null, league: null, missing: null },
};

test("a suspension and a missing contact are both said", () => {
  expect(marksOf({ ...player, suspended: true, hasContact: false })).toEqual([
    "suspended",
    "contact",
  ]);
  expect(
    marksOf({
      ...player,
      known: { discord: null, league: null, missing: "discord" },
    }),
  ).toEqual(["discord"]);
  expect(marksOf(player)).toEqual([]);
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
