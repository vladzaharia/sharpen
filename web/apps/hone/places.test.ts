import { describe, expect, it } from "vitest";
import type { HubData } from "./data";
import { desk, wings } from "./places";

const data = (more: Partial<HubData> = {}) =>
  ({
    team: "t",
    hone: true,
    plus: true,
    practice: { shared: [], log: [], favorites: [], priorities: [] },
    ...more,
  }) as unknown as HubData;
const names = (of: HubData, staff = false) =>
  wings(of, staff, false).flatMap(({ doors }) => doors.map(({ name }) => name));

describe("the doors of Hone", () => {
  it("shows no film and no workouts without Hone+", () => {
    const list = wings(data({ plus: false }), false, false).map((w) => w.name);
    expect(list).toEqual(["On the ice", "In goal"]);
    expect(names(data({ plus: false }))).not.toContain("Skill plan");
  });
  it("gives a player the way to each kind of training", () => {
    expect(names(data())).toEqual(
      expect.arrayContaining([
        "My review",
        "Open ice",
        "Drills",
        "Sessions",
        "My plan",
        "Skill plan",
        "Training log",
        "Goalie drills",
        "Workouts",
      ]),
    );
  });
  it("gives a captain the team's film and nobody's workouts", () => {
    const list = names(data(), true);
    expect(list).toEqual(
      expect.arrayContaining(["Team findings", "Player coaching"]),
    );
    expect(list).not.toContain("Workouts");
    expect(list).not.toContain("Training log");
  });
  it("keeps the captain's two desks open on the home, and from players", () => {
    const open = (staff: boolean) =>
      desk(data(), staff).map(({ name }) => name);
    expect(open(true)).toEqual(["Scouting", "Manage film"]);
    expect(open(false)).toEqual([]);
    expect(names(data(), true)).not.toContain("Scouting");
    expect(names(data(), true)).not.toContain("Manage film");
  });
});
