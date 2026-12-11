import { describe, expect, it } from "vitest";
import {
  type ListedSub,
  type ListPayload,
  moveWithin,
  nextVersion,
  placed,
  rebase,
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

describe("rebase", () => {
  const current = { list, version: 7 };
  const mate = [
    { personId: "n1", name: "Nils", numeral: "21", positions: ["D"] },
  ];
  const wait = (opId: string, payload: ListPayload) => ({ opId, payload });
  const add = (personId: string, position: string): ListPayload => ({
    action: "add",
    personId,
    position,
    expectedVersion: 1,
  });
  const remove = (personId: string): ListPayload => ({
    action: "remove",
    personId,
    expectedVersion: 1,
  });
  const move = (
    personId: string,
    position: string,
    to: number,
  ): ListPayload => ({
    action: "move",
    personId,
    position,
    to,
    expectedVersion: 1,
  });

  it("settles an add of someone already listed there", () => {
    const out = rebase(current, mate, [wait("a", add("g1", "G"))]);
    expect(out).toEqual({ keep: [], settled: ["a"], lost: [] });
  });

  it("settles a remove of someone already gone", () => {
    const out = rebase(current, mate, [wait("a", remove("zz"))]);
    expect(out.settled).toEqual(["a"]);
    expect(out.keep).toEqual([]);
  });

  it("loses a move of someone no longer listed, or to a place that is not there", () => {
    const out = rebase(current, mate, [
      wait("a", move("zz", "G", 1)),
      wait("b", move("c1", "C", 9)),
    ]);
    expect(out.lost.map((entry) => entry.opId)).toEqual(["a", "b"]);
    expect(out.keep).toEqual([]);
  });

  it("settles a replay that is already applied and keeps the ones behind it", () => {
    const out = rebase(current, mate, [
      wait("a", move("g1", "G", 1)),
      wait("b", move("g3", "G", 1)),
      wait("c", remove("c2")),
    ]);
    expect(out.settled).toEqual(["a"]);
    expect(
      out.keep.map((entry) => [entry.opId, entry.payload.expectedVersion]),
    ).toEqual([
      ["b", 7],
      ["c", 8],
    ]);
  });

  it("does not count a no-op toward the version", () => {
    const out = rebase(current, mate, [
      wait("a", remove("zz")),
      wait("b", add("n1", "D")),
      wait("c", add("n1", "D")),
      wait("d", remove("c1")),
    ]);
    expect(out.settled).toEqual(["a", "c"]);
    expect(
      out.keep.map((entry) => [entry.opId, entry.payload.expectedVersion]),
    ).toEqual([
      ["b", 7],
      ["d", 8],
    ]);
  });
});
