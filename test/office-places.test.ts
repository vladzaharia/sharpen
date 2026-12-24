import { describe, expect, it } from "vitest";
import {
  type OfficeFacts,
  officeHere,
  officePlaces,
} from "../web/apps/office/places";
import { failedSyncs } from "../web/apps/office/sync-words";
import { dashboardOpens } from "../web/navigation";
import { allGroups } from "../web/shell/groups";

const link = (path: string, values: Record<string, unknown> = {}) => {
  const set = Object.entries(values).filter(([, value]) => value);
  return `${path}?${new URLSearchParams([["guild", "1"], ...(set as [string, string][])])}`;
};
const modules = ["team", "sharpening", "stick-puck"] as const;
type Who = Parameters<typeof officePlaces>[0];
const person = (rights: Partial<Who>): Who => ({
  administrator: false,
  manager: false,
  operator: false,
  scheduler: false,
  enabledModules: [...modules],
  ...rights,
});
const administrator = person({
  administrator: true,
  manager: true,
  operator: true,
  scheduler: true,
});
const facts: OfficeFacts = {
  players: true,
  league: true,
  teams: [
    { id: "t1", name: "Riptide", logo: null, color: "#0f766e" },
    { id: "t2", name: "Tidal", logo: null, color: "#0f766e" },
  ],
};
const names = (who: Who, now?: OfficeFacts) =>
  allGroups("dashboard", undefined, officePlaces(who, link, now).entries).map(
    ({ name, entries }) => [name, entries.map((entry) => entry.name)] as const,
  );

describe("the places of Front Office", () => {
  it("puts team management before sharpening", () => {
    expect(names(administrator, facts).map(([name]) => name)).toEqual([
      "Games",
      "Team",
      "Sharpening",
      "Ice Times",
      "Settings",
    ]);
  });

  it("lists a server's teams once they are known", () => {
    const team = (now?: OfficeFacts) =>
      Object.fromEntries(names(administrator, now)).Team;
    expect(team()).toEqual([
      "Players",
      "People",
      "Teams",
      "Roles",
      "Suspensions",
    ]);
    expect(team(facts)).toEqual([
      "Players",
      "People",
      "Teams",
      "Riptide",
      "Tidal",
      "Roles",
      "Suspensions",
    ]);
  });

  it("names a place only for a person who may open it", () => {
    for (const who of [
      administrator,
      person({ manager: true }),
      person({ operator: true }),
      person({ scheduler: true }),
      person({}),
    ])
      for (const enabledModules of [
        [...modules],
        ["team"],
        ["sharpening"],
        [],
      ] as Who["enabledModules"][]) {
        const now = { ...who, enabledModules };
        for (const { to } of officePlaces(now, link).entries)
          expect(dashboardOpens(to.split("?")[0] as string, now), to).toBe(
            true,
          );
      }
  });

  it("gives a person without rights no place", () => {
    expect(names(person({}))).toEqual([]);
  });

  it("gives a scheduler the sessions alone", () => {
    expect(names(person({ scheduler: true }))).toEqual([
      ["Sharpening", ["Sessions"]],
    ]);
  });

  it("offers no league sync before the league is known", () => {
    const games = (now?: OfficeFacts) =>
      Object.fromEntries(names(administrator, now)).Games;
    expect(games()).not.toContain("League");
    expect(games(facts)).toContain("League");
  });

  it("marks and names a page by where it belongs", () => {
    const { entries } = officePlaces(administrator, link, facts);
    const here = (path: string, id?: string) =>
      officeHere(administrator, facts, entries, path, { id });
    expect(here("/teams/t2")).toEqual({
      mark: "office team t2",
      name: "Tidal",
      named: false,
    });
    expect(here("/games/9")).toMatchObject({ name: "Games", named: true });
    expect(here("/events/e1")).toEqual({
      mark: "office /sessions",
      name: "Sessions",
      named: true,
    });
    expect(here("/profile")).toEqual({
      mark: null,
      name: "My profile",
      named: false,
    });
    expect(here("/profile", "p1")).toEqual({
      mark: "office /profiles",
      name: "People",
      named: true,
    });
    expect(here("/settings/channels").mark).toBe("office channels/");
    expect(officeHere(administrator, facts, [], "/profiles").named).toBe(false);
  });
});

describe("the menu's To fix count and a module that is off", () => {
  const entries = (who: Who, toFix?: number) =>
    officePlaces(who, link, facts, toFix).entries;
  const home = (toFix?: number) =>
    entries(administrator, toFix).find((entry) => entry.name === "This week")
      ?.fact;

  it("says how many things This week lists", () => {
    expect(home(3)).toEqual({ text: "3 to fix", tone: "warn" });
    expect(home(0)).toBeFalsy();
    expect(home()).toBeFalsy();
  });

  it("keeps Teams in the menu while Teams is off", () => {
    const off = entries(
      person({ administrator: true, manager: true, enabledModules: [] }),
    );
    expect(off.find((entry) => entry.name === "Teams")?.to).toContain("/teams");
  });
});

describe("what failed, in the menu", () => {
  const attempt = (outcome: "Failed" | "Updated") => ({
    id: "1",
    at: 1,
    outcome,
  });
  const source = (id: string, outcome: "Failed" | "Updated" = "Failed") => ({
    id,
    name: "Source",
    task: "Work",
    attempts: [attempt(outcome)],
  });
  const fact = (history: Parameters<typeof failedSyncs>[0], path: string) =>
    officePlaces(administrator, link, {
      ...facts,
      ...failedSyncs(history),
    }).entries.find((entry) => entry.id === `office ${path}`)?.fact?.text;

  it("counts every failed source at League and beside Sync history", () => {
    const history = [
      source("members"),
      source(JSON.stringify(["socal", "kraken", "games"])),
      source(JSON.stringify(["t1", "roster"])),
      source(JSON.stringify(["t1", "results"]), "Updated"),
    ];
    expect(fact(history, "/sync-history")).toBe("3 failed");
    expect(fact(history, "/league")).toBe("3 failed");
  });

  it("says what is to decide at League before what failed", () => {
    const entry = officePlaces(administrator, link, {
      ...facts,
      toDecide: 2,
      failed: 1,
    }).entries.find((entry) => entry.id === "office /league");
    expect(entry?.fact?.text).toBe("2 to decide");
  });

  it("puts nothing beside League when nothing waits", () => {
    const history = [source("members", "Updated")];
    expect(fact(history, "/league")).toBeUndefined();
  });
});
