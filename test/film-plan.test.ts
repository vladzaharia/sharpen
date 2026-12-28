import { describe, expect, it } from "vitest";
import { filmPlan } from "../src/team/film-plan";
import type { Review } from "../src/team/film-types";

const review = (data: Partial<Review> = {}): Review => ({
  gameId: "g",
  kind: "game",
  personId: "me",
  startsAt: 100,
  number: 12,
  role: "skater",
  url: "",
  seconds: 245,
  shifts: 2,
  longest: 176,
  goalsFor: 3,
  goalsAgainst: 1,
  partners: [],
  ...data,
});

describe("film coaching", () => {
  it("uses zone work for one game, then checks for recurring change opportunities", () => {
    const latest = review({
      offensive: 0,
      defensive: 100,
      focus: "Scan early",
    });
    const first = filmPlan([
      latest,
      review({ role: "goalie" }),
      review({ personId: "other" }),
    ]);
    expect(first.before).toContain("Scan early");
    expect(first.strength).toContain("more time in your end");
    expect(first.drill).toContain("rim");
    const repeated = filmPlan([latest, review({ gameId: "old" })]);
    expect(repeated.strength).toContain("2:56");
    expect(repeated.measure).toContain("safe change");
  });

  it("takes a different route in the offensive zone", () => {
    const plan = filmPlan([review({ offensive: 65, defensive: 20 })]);
    expect(plan.during).toContain("shooting lane");
    expect(plan.measure).toContain("shots on target");
  });

  it("uses the longest overlap without attributing goals or inferring chemistry", () => {
    const plan = filmPlan([
      review({
        shifts: 1,
        longest: 245,
        partners: [
          { number: 2, seconds: 10 },
          { number: 8, seconds: 75 },
        ],
      }),
    ]);
    expect(plan.strength).toContain("#8");
    expect(plan.drill).toContain("partner");
    expect(JSON.stringify(plan)).not.toMatch(/goal|save|chemistry/i);
  });

  it("keeps goalie feedback separate without inventing shot data", () => {
    const goalie = review({ role: "goalie", goalsAgainst: 0 });
    const plan = filmPlan([goalie, review()]);
    expect(plan.before).toContain("crease");
    expect(plan.measure).toContain("skates");
    expect(JSON.stringify(plan)).not.toMatch(/save percentage|shutout|shift/i);
    expect(
      filmPlan([goalie, review({ gameId: "old", role: "goalie" })]).drill,
    ).toBe(plan.drill);
    const reset = filmPlan([goalie], "reset");
    expect(reset.drill).toContain("B traps a reachable rebound and waits");
    expect(reset.drill).toContain("fresh “ready”");
    expect(reset.measure).toContain("rebound B controls");
    const hold = filmPlan([goalie], "hold");
    expect(hold.drill).toContain("one slow pass");
    expect(hold.drill).toContain("No shots or pokes");
    expect(hold.measure).toContain("5 of 6 reachable feeds");
    expect(filmPlan([goalie], "goalieSet").drill).toContain("ready call");
  });

  it("handles missing footage without claiming an observation", () => {
    expect(filmPlan([]).strength).toContain("No shifts");
    expect(filmPlan([review({ shifts: 1, longest: 245 })]).strength).toContain(
      "puck support",
    );
  });
});
