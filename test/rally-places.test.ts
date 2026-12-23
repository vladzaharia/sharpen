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
      "Blocked people",
      "Overview",
      "Settings",
    ]);
    expect(names(rallyPlaces(now, "plus"))).toContain("Goalie practice");
    expect(names(rallyPlaces(now, undefined))).not.toContain("Overview");
    expect(names(rallyPlaces({ ...now, team: undefined }, "plus"))).toEqual([
      "Calendar",
    ]);
  });

  it("counts blocked people once there are any", () => {
    const fact = (blocked?: number) =>
      rallyPlaces({ ...now, blocked }, "basic").find(
        ({ name }) => name === "Blocked people",
      )?.fact;
    expect(fact(2)).toEqual({ text: "2" });
    expect(fact(0)).toBeUndefined();
    expect(fact()).toBeUndefined();
  });

  it("puts the lineup in the bar, and the calendar without one", () => {
    const lineup = { gameId: "g1", when: "Today" };
    const bar = rallyBar("/", rallyPlaces({ ...now, lineup }, "basic"));
    expect(bar.main?.name).toBe("Lineup");
    expect(bar.training?.name).toBe("Overview");
    expect(rallyBar("/", rallyPlaces(now, "basic")).main?.name).toBe(
      "Calendar",
    );
    // Until the day is read the room stays empty: Calendar would turn into
    // Lineup under a thumb.
    expect(rallyBar("/", rallyPlaces(now, "basic"), true).main).toBeUndefined();
  });
});
