import { describe, expect, it } from "vitest";
import { filmDrill, filmPlan } from "../src/team/film-plan";
import type { Review } from "../src/team/film-types";
import { catalogEntry } from "../src/training/summary";

const game: Review = {
  gameId: "last",
  personId: "wing",
  startsAt: 100,
  number: 19,
  role: "skater",
  url: "",
  seconds: 720,
  shifts: 15,
  longest: 82,
  goalsFor: 2,
  goalsAgainst: 1,
  partners: [],
};
const net = { ...game, role: "goalie" as const };

describe("practice from a film report", () => {
  it.each([
    [filmPlan([game]), "moving-catch", "Receiving in stride", false],
    [
      filmPlan([{ ...game, partners: [{ number: 7, seconds: 190 }] }]),
      "moving-catch",
      "Receiving in stride",
      false,
    ],
    [
      filmPlan([{ ...game, longest: 105 }]),
      "covered-change",
      "Changing with cover",
      false,
    ],
    [
      filmPlan([{ ...game, defensive: 60, offensive: 20 }]),
      "low-outlet",
      "Breakout support",
      false,
    ],
    [
      filmPlan([{ ...game, defensive: 20, offensive: 60 }]),
      "catch-release",
      "Quick release",
      false,
    ],
    [
      filmPlan([net], "goalieSet"),
      "lateral-feed-save",
      "Tracking a lateral pass",
      true,
    ],
    [filmPlan([net], "hold"), "cover-slow-feed", "Freezing the puck", true],
    [
      filmPlan([net], "reset"),
      "reset-after-save",
      "Reading a second chance",
      true,
    ],
  ] as const)("matches the exercise to %s → %s", (plan, id, skill, goalie) => {
    expect(catalogEntry(filmDrill(plan))).toMatchObject({
      id,
      summary: { skill, goalie },
    });
  });
});
