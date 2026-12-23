import { describe, expect, it } from "vitest";
import type { Day, JobOf } from "./context";
import { wrapLook } from "./moments";

const day = {
  home: { team: { name: "Sabers" } },
  now: 10_000,
  zone: "America/Los_Angeles",
} as unknown as Day;
const fact = (game: object) =>
  wrapLook(
    {
      game: {
        opponent: "Northshore",
        startsAt: 1_000,
        endsAt: 6_000,
        status: "final",
        result: null,
        ...game,
      },
    } as unknown as JobOf<"wrap">,
    day,
  ).shut.fact;

describe("the score on the wrap-up", () => {
  it("says how the game ended", () => {
    expect(fact({ result: { goalsFor: 4, goalsAgainst: 2 } })).toBe("Won 4–2");
  });
  it("says how it was decided", () => {
    expect(
      fact({ result: { goalsFor: 2, goalsAgainst: 3, decidedIn: "OT" } }),
    ).toMatch(/^Lost .+ 2–3$/);
  });
  it("marks a score nobody has confirmed", () => {
    expect(
      fact({ result: { goalsFor: 1, goalsAgainst: 1, unofficial: true } }),
    ).toBe("Tied 1–1 · Unofficial");
  });
  it("says when no score has arrived", () => {
    expect(fact({ status: "scheduled" })).toBe("Awaiting result");
  });
});
