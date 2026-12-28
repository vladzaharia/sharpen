import { describe, expect, it } from "vitest";
import { placeOf } from "../src/shell/places";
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
      "Season",
      "Team events",
      "Rulebook",
      "Players",
      "Subs",
      "Duties",
      "Suspensions",
      "Blocked people",
      "Overview",
      "Settings",
    ]);
    // With Hone+ the goalies stand within OnIce Training.
    expect(names(rallyPlaces(now, "plus"))).not.toContain("Goalie training");
    expect(names(rallyPlaces(now, "basic"))).toContain("Goalie training");
    expect(names(rallyPlaces(now, undefined))).not.toContain("Overview");
    expect(names(rallyPlaces({ ...now, team: undefined }, "plus"))).toEqual([
      "Calendar",
    ]);
  });

  it("marks the place that a page of Hone+ belongs to", () => {
    const link = (
      path: string,
      values: { section?: string; detail?: string } = {},
    ) =>
      values.section
        ? `${path}?${new URLSearchParams({ section: values.section, ...(values.detail && { detail: values.detail }) })}`
        : path;
    const entries = rallyPlaces({ ...now, link }, "plus");
    const path = entries.find(({ name }) => name === "Overview")?.to ?? "";
    const at = (section: string) =>
      placeOf(path, entries, `section=${section}`)?.name;
    for (const section of ["focus", "watch", "scrimmages", "replays", "video"])
      expect(at(section), section).toBe("Reviews");
    for (const section of ["scouting", "prep", "matchups"])
      expect(at(section), section).toBe("Scouting");
    expect(at("goalies")).toBe("OnIce Training");
    expect(at("goalies&detail=findings")).toBe("Reviews");
  });

  it("opens Subs beside the page", () => {
    const link = (path: string) => `${path}?guild=1`;
    const subs = rallyPlaces({ ...now, link }, "basic").find(
      ({ name }) => name === "Subs",
    );
    expect(subs?.to).toBe("?side=subs");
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
    const game = {
      id: "g1",
      name: "Northshore",
      when: "Tonight 9:30",
      opponent: true,
      practice: false,
      lineup: true,
      openGoal: true,
      roll: { here: 6, total: 11 },
    };
    const entries = rallyPlaces({ ...now, game }, "basic");
    expect(names(entries).slice(0, 5)).toEqual([
      "Northshore",
      "Lineup",
      "Roll call",
      "Wrap-up",
      "Calendar",
    ]);
    const bar = rallyBar("/", entries);
    expect(bar.main?.name).toBe("Lineup");
    expect(bar.training?.name).toBe("Overview");
    expect(rallyBar("/", rallyPlaces(now, "basic")).main?.name).toBe(
      "Calendar",
    );
    // Until the day is read the room stays empty: Calendar would turn into
    // Lineup under a thumb.
    expect(rallyBar("/", rallyPlaces(now, "basic"), true).main).toBeUndefined();
  });
  it("keeps the training place while the team's level is on its way", () => {
    const entries = rallyPlaces(now, undefined);
    expect(rallyBar("/", entries).training).toBeUndefined();
    expect(rallyBar("/", entries, false, "/team/hone").training?.to).toBe(
      "/team/hone",
    );
  });
});
