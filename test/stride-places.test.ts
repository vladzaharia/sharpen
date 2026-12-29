import { describe, expect, it } from "vitest";
import type { Level } from "../src/shell/level";
import { placeOf } from "../src/shell/places";
import { strideBar, stridePlaces } from "../web/apps/player/places";
import { allGroups } from "../web/shell/groups";

const link = (path: string, values: Record<string, string | undefined> = {}) =>
  `${path}?${new URLSearchParams({
    guild: "1",
    ...Object.fromEntries(
      Object.entries(values).filter(([, value]) => value !== undefined),
    ),
  } as Record<string, string>)}`;
const everybody = {
  team: true,
  sharpening: true,
  ice: true,
  phone: true,
  registered: true,
  rostered: true,
  messages: true,
  number: "8",
  trainingTeam: "t1",
  games: [],
  when: () => "Today",
  link,
};
const groups = (level: Level | undefined, now = everybody) =>
  allGroups("player", level, stridePlaces(now, level)).map(
    ({ name, entries }) => [name, entries.map((entry) => entry.name)] as const,
  );

describe("Stride's places", () => {
  it("lists Hone+ in place of Training, never beside it", () => {
    const plus = groups("plus");
    const basic = groups("basic");
    expect(plus.map(([name]) => name)).toEqual([
      "Games",
      "Team",
      "Ice Times",
      "Hone+",
      "Settings",
    ]);
    expect(basic.map(([name]) => name)).toEqual([
      "Games",
      "Team",
      "Ice Times",
      "Training",
      "Settings",
    ]);
    expect(JSON.stringify(basic)).not.toMatch(/hone/i);
  });

  it("marks Reviews for a goalie's reviews, the ice time for goalie drills", () => {
    const entries = stridePlaces(everybody, "plus");
    const path =
      entries.find(({ name }) => name === "Overview")?.to.split("?")[0] ?? "";
    const at = (search: string) => placeOf(path, entries, search)?.name;
    expect(at("guild=1&team=t1&section=goalies&detail=findings")).toBe(
      "Reviews",
    );
    expect(at("guild=1&team=t1&section=goalies")).toBe("OnIce Training");
  });

  it("ends Hone+ with Credits, in place of the settings' entry", () => {
    const plus = Object.fromEntries(groups("plus"));
    expect(plus["Hone+"]?.at(-1)).toBe("Credits");
    expect(plus.Settings).not.toContain("Credits");
    const credits = stridePlaces(everybody, "plus").find(
      ({ name }) => name === "Credits",
    );
    expect(credits?.to).toBe("?side=credits/t1");
    const basic = Object.fromEntries(groups("basic"));
    expect(basic.Training).not.toContain("Credits");
    expect(basic.Settings).toContain("Credits");
  });

  it("offers TrainAway only where its page opens", () => {
    const plus = Object.fromEntries(groups("plus"));
    expect(plus["Hone+"]).toContain("TrainAway Training");
    const basic = Object.fromEntries(groups("basic"));
    expect(basic.Training).toEqual([
      "Overview",
      "OnIce Training",
      "Goalie training",
    ]);
  });

  it("marks Reviews on every page of film", () => {
    const entries = stridePlaces(everybody, "plus");
    const at = (section: string) =>
      placeOf(
        "/apps/player/hone",
        entries,
        `guild=1&team=t1&section=${section}`,
      )?.name;
    for (const section of ["focus", "watch", "scrimmages", "replays", "review"])
      expect(at(section), section).toBe("Reviews");
    expect(at("plan")).toBe("OnIce Training");
  });

  it("names neither before the team is known, and keeps the room in the bar", () => {
    const entries = stridePlaces(everybody, undefined);
    expect(entries.some(({ group }) => group === "training")).toBe(false);
    expect(strideBar(everybody, entries).training?.to).toContain("/hone");
  });

  it("leaves out what is off on this server", () => {
    const now = {
      ...everybody,
      team: false,
      sharpening: false,
      ice: false,
      phone: false,
      registered: false,
      rostered: false,
      messages: false,
      trainingTeam: undefined as never,
    };
    expect(groups(undefined, now)).toEqual([
      ["Games", ["Calendar"]],
      ["Team", ["My profile"]],
    ]);
    expect(strideBar(now, stridePlaces(now, undefined)).training).toBe(
      undefined,
    );
  });

  it("gives every place one address of its own", () => {
    for (const level of ["plus", "basic", "off"] as const) {
      const entries = stridePlaces(everybody, level);
      expect(new Set(entries.map(({ id }) => id)).size).toBe(entries.length);
      expect(new Set(entries.map(({ to }) => to)).size).toBe(entries.length);
      // My profile and My season are each their own page.
      const at = (name: string) =>
        entries.find((entry) => entry.name === name)?.to;
      expect(at("My profile")).toBe("/apps/player/me?guild=1");
    }
  });
});
