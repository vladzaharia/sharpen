import { describe, expect, it } from "vitest";
import type { HoneData } from "../../../src/team/coaching/view";
import { out } from "./prep-words";

const roster = [
  { id: "a", name: "Kim Lee", number: "19" },
  { id: "b", name: "Jo Park", number: "7" },
  { id: "c", name: "Alex Wu" },
  { id: "d", name: "Alex Day", number: "4" },
  { id: "e", name: "Moe Ray", number: "12" },
];
const drawn = (labels?: [string, string][]) =>
  ({
    team: "t",
    next: { id: "g" },
    practice: { roster },
    ...(labels && {
      draft: { revision: 1, evidenceVersion: "v" },
      draftRoster: { team: "t", game: "g", revision: 1, version: "v", labels },
    }),
  }) as unknown as HoneData;
const at = (line: ReturnType<typeof out>) =>
  Object.fromEntries(line.at.map((p) => [p.player.id, p.spot]));

describe("who is out", () => {
  const first: [string, string][] = [
    ["L1C", "Jo Park"],
    ["L1W1", "Alex Wu"],
    ["L1W2", "Kim Lee"],
    ["P1L", "Moe Ray"],
    ["P1R", "Alex Day"],
  ];
  it("stands and is called as the lineup says", () => {
    const line = out(drawn(first), ["a", "b", "c"]);
    expect(line.name).toBe("Line 1");
    expect(at(line)).toEqual({ a: "RW", b: "C", c: "LW" });
    const pair = out(drawn(first), ["d", "e"]);
    expect(pair.name).toBe("Pair 1");
    expect(at(pair)).toEqual({ d: "RD", e: "LD" });
  });
  it("is called by names when it is not one whole line", () => {
    const five = out(drawn(first), ["a", "b", "c", "d", "e"]);
    expect(five.name).toBe("Kim · Jo · Alex Wu · Alex Day · Moe");
    expect(at(five)).toEqual({ a: "RW", b: "C", c: "LW", d: "RD", e: "LD" });
    expect(out(drawn(first), ["a", "b"]).name).toBe("Kim · Jo");
  });
  it("fills the places in turn without a lineup", () => {
    const line = out(drawn(), ["a", "b", "c"]);
    expect(line.name).toBe("Kim · Jo · Alex Wu");
    expect(at(line)).toEqual({ a: "C", b: "LW", c: "RW" });
    expect(at(out(drawn(), ["a", "b"]))).toEqual({ a: "LD", b: "RD" });
  });
});
