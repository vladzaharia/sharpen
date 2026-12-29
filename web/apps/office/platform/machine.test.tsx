import { describe, expect, it, vi } from "vitest";
import type { Learned } from "../../../../src/team/coaching/places/machine";
import { besideLines, exceptionLines, WHY } from "./machine";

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
        { what: "games", side: "later", needed: 2 },
      ] as unknown as Learned["exceptions"]),
    ).toEqual([]);
  });

  it("says which part has nothing to start from", () => {
    expect(
      exceptionLines([
        { what: "empty", part: "numbers" },
        { what: "empty", part: "puck" },
      ]),
    ).toEqual([
      "Numbers: nothing to start from",
      "Puck: nothing to start from",
    ]);
  });

  it("tells films without a rink map from films that failed", () => {
    expect(WHY.resting).toBe("Films failed three times");
    expect(WHY.no_map).toBe("Only films without a rink map");
  });

  it("says at once that the machine runs an older version", () => {
    expect(exceptionLines([], "behind")).toEqual([
      "The machine runs an older version",
    ]);
    expect(exceptionLines([], "no_film")).toEqual([]);
  });

  it("says what each missing game is for", () => {
    expect(
      exceptionLines([
        { what: "games", part: "numbers", side: "teach", needed: 3 },
        { what: "games", part: "puck", side: "choose", needed: 1 },
        { what: "games", part: "numbers", side: "exam", needed: 2 },
        { what: "games", part: "puck", side: "trial", needed: 4 },
      ]),
    ).toEqual([
      "Numbers: 3 more games needed for teaching",
      "Puck: 1 more game needed for choosing",
      "Numbers: 2 more games needed for the exam",
      "Puck: 4 more games needed for the trial",
    ]);
  });

  it("says what went back and what is too long", () => {
    expect(
      exceptionLines([
        { what: "back", part: "numbers", bar: "sure" },
        { what: "back", part: "puck", bar: null },
        { what: "long", films: 1 },
      ]),
    ).toEqual([
      "Numbers: went back, fewer sure numbers",
      "Puck: went back",
      "1 film too long to read",
    ]);
  });

  it("tells a failed trial from a failed exam, each with its reason", () => {
    expect(
      exceptionLines([
        { what: "failed", part: "numbers", bar: "sure" },
        { what: "failed", part: "numbers", bar: "sure", trial: true },
        { what: "failed", part: "puck", bar: "longer", trial: true },
        { what: "failed", part: "puck", bar: "better", trial: true },
        { what: "failed", part: "puck", bar: "fall", trial: true },
        { what: "failed", part: "numbers", bar: "complete", trial: true },
        { what: "failed", part: "numbers", bar: "form" },
        { what: "failed", part: "numbers", bar: "again" },
        { what: "failed", part: "puck", bar: "stuck" },
        { what: "failed", part: "puck", bar: null, trial: true },
        { what: "back", part: "numbers", bar: "ran" },
      ]),
    ).toEqual([
      "Numbers: exam failed, not sure enough",
      "Numbers: trial failed, fewer sure numbers",
      "Puck: trial failed, too slow",
      "Puck: trial failed, too few games better",
      "Puck: trial failed, one game much worse",
      "Numbers: trial failed, games not read whole",
      "Numbers: exam failed, no graphics form",
      "Numbers: exam failed, already tried",
      "Puck: exam failed, stuck too long",
      "Puck: trial failed",
      "Numbers: went back, didn’t run",
    ]);
  });

  it("names what waits for nights, and a count that never came", () => {
    expect(
      exceptionLines([
        { what: "form", part: "numbers", nights: 3 },
        { what: "teaching", part: "puck", nights: 5 },
        { what: "trial", part: "puck", nights: 4 },
        { what: "watch", part: "numbers", nights: 1 },
        { what: "broken", part: "puck", nights: 3 },
        { what: "games", part: "puck", side: "watch", needed: 2 },
        { what: "uncounted" },
        { what: "released", part: "numbers" },
      ]),
    ).toEqual([
      "Numbers: no graphics form for 3 nights",
      "Puck: teaching stuck for 5 nights",
      "Puck: trial stuck for 4 nights",
      "Numbers: watch stuck for 1 night",
      "Puck: failing for 3 nights",
      "Puck: 2 more games needed for the watch",
      "Numbers: not counted yet",
      "Numbers: released network failing",
    ]);
  });

  it("says how far a trial or watch is, of its own part only", () => {
    const beside: Learned["beside"] = [
      { part: "numbers", stage: "watch", done: 3, of: 5 },
      { part: "numbers", stage: "trial", done: 5, of: 5, passed: true },
      { part: "puck", stage: "trial", done: 0, of: 5 },
    ];
    expect(besideLines(beside, "numbers")).toEqual([
      "watch 3 of 5 games",
      "trial passed",
    ]);
    expect(besideLines(beside, "puck")).toEqual(["trial 0 of 5 games"]);
    expect(besideLines(undefined, "puck")).toEqual([]);
  });
});
