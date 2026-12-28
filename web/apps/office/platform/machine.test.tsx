import { describe, expect, it, vi } from "vitest";
import type { Learned } from "../../../../src/team/coaching/places/machine";
import { exceptionLines } from "./machine";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://office.example/platform/film"));
});

describe("what the learning store says is wrong", () => {
  it("counts the game records that cannot be read", () => {
    expect(
      exceptionLines([
        { what: "heads", missing: 1 },
        { what: "heads", missing: 2 },
      ]),
    ).toEqual(["1 game record can’t be read", "2 game records can’t be read"]);
  });

  it("leaves out a word it does not know, and shows no failure for it", () => {
    expect(
      exceptionLines([
        { what: "later" },
        { what: "review", part: "puck" },
      ] as unknown as Learned["exceptions"]),
    ).toEqual(["Puck: passed, waiting to go live"]);
  });
});
