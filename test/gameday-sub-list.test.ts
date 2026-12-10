import { describe, expect, it } from "vitest";
import {
  type ListedSub,
  type ListPayload,
  moveWithin,
  nextVersion,
  placed,
  withQueued,
} from "../web/apps/gameday/sub-list";

const sub = (personId: string, position: string): ListedSub => ({
  personId,
  name: personId,
  numeral: "1",
  position,
  place: 0,
});
const list = placed([
  sub("g1", "G"),
  sub("g2", "G"),
  sub("g3", "G"),
  sub("c1", "C"),
  sub("c2", "C"),
]);
const order = (rows: ListedSub[]) => rows.map((row) => row.personId);

describe("moveWithin", () => {
  it("moves inside the position and renumbers", () => {
    const next = moveWithin(list, "G", 2, 0);
    expect(order(next)).toEqual(["g3", "g1", "g2", "c1", "c2"]);
    expect(next.map((row) => row.place)).toEqual([1, 2, 3, 1, 2]);
  });
  it("leaves the list alone for a place past the end or before the start", () => {
    expect(moveWithin(list, "C", 0, 2)).toBe(list);
    expect(moveWithin(list, "C", 0, -1)).toBe(list);
    expect(moveWithin(list, "C", 5, 0)).toBe(list);
  });
});

describe("withQueued", () => {
  const move = (
    personId: string,
    to: number,
    expectedVersion: number,
  ): ListPayload => ({
    action: "move",
    personId,
    position: "G",
    to,
    expectedVersion,
  });
  it("applies waiting changes in order", () => {
    const next = withQueued(
      list,
      [],
      [
        move("g3", 1, 4),
        { action: "remove", personId: "c1", expectedVersion: 5 },
      ],
    );
    expect(order(next)).toEqual(["g3", "g1", "g2", "c2"]);
  });
  it("adds a person from the addable list, or moves a listed one", () => {
    const addable = [
      { personId: "x", name: "X", numeral: "9", positions: ["W"] },
    ];
    const next = withQueued(list, addable, [
      { action: "add", personId: "x", position: "W", expectedVersion: 1 },
      { action: "add", personId: "g1", position: "C", expectedVersion: 2 },
    ]);
    expect(next.find((row) => row.personId === "x")?.position).toBe("W");
    expect(next.find((row) => row.personId === "g1")?.position).toBe("C");
    expect(
      next.filter((row) => row.position === "C").map((r) => r.place),
    ).toEqual([1, 2, 3]);
  });
});

describe("nextVersion", () => {
  it("is the read's version with nothing waiting, else one past the last waiting change", () => {
    expect(nextVersion(7, [])).toBe(7);
    expect(
      nextVersion(7, [
        { action: "remove", personId: "a", expectedVersion: 7 },
        { action: "remove", personId: "b", expectedVersion: 8 },
      ]),
    ).toBe(9);
  });
});
