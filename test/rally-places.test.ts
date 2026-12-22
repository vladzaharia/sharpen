import { describe, expect, it } from "vitest";
import { rallyBar, rallyPlaces } from "../web/apps/gameday/places";

const now = {
  team: "t1",
  coaching: true,
  calendar: { view: "calendar" },
  link: (path: string) => path,
};
const names = (entries: ReturnType<typeof rallyPlaces>) =>
  entries.map((entry) => entry.name);

describe("Rally's places", () => {
  it("lists what Rally had, with Hone+ and without", () => {
    const basic = names(rallyPlaces(now, "basic"));
    expect(basic).toEqual([
      "Calendar",
      "Rulebook",
      "Players",
      "Subs",
      "Overview",
      "Settings",
    ]);
    expect(names(rallyPlaces(now, "plus"))).toContain("Goalie practice");
    expect(names(rallyPlaces(now, undefined))).not.toContain("Overview");
    expect(names(rallyPlaces({ ...now, team: undefined }, "plus"))).toEqual([
      "Calendar",
    ]);
  });

  it("ends Hone+ with the team's credits, and only there", () => {
    const training = rallyPlaces(now, "plus").filter(
      ({ group }) => group === "training",
    );
    expect(training.at(-1)).toMatchObject({ name: "Team credits" });
    for (const entries of [
      rallyPlaces(now, "basic"),
      rallyPlaces({ ...now, coaching: false }, "plus"),
    ])
      expect(names(entries)).not.toContain("Team credits");
  });

  it("puts the lineup in the bar, and the calendar without one", () => {
    const lineup = { gameId: "g1", when: "Today" };
    const bar = rallyBar("/", rallyPlaces({ ...now, lineup }, "basic"));
    expect(bar.main.name).toBe("Lineup");
    expect(bar.training?.name).toBe("Overview");
    expect(rallyBar("/", rallyPlaces(now, "basic")).main.name).toBe("Calendar");
  });
});
