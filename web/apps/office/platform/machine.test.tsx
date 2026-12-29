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
        { what: "games", side: "later", needed: 2 },
      ] as unknown as Learned["exceptions"]),
    ).toEqual([]);
  });

  it("says what each missing game is for", () => {
    expect(
      exceptionLines([
        { what: "games", part: "numbers", side: "teach", needed: 3 },
        { what: "games", part: "puck", side: "choose", needed: 1 },
        { what: "games", part: "numbers", side: "exam", needed: 2 },
        { what: "games", part: "puck", side: "trial", needed: 4 },
        { what: "games", needed: 2 },
      ]),
    ).toEqual([
      "Numbers: 3 more games needed for teaching",
      "Puck: 1 more game needed for choosing",
      "Numbers: 2 more games needed for the exam",
      "Puck: 4 more games needed for the trial",
      "Nothing to do: 2 more games needed for the exam",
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
});
