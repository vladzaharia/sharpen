import { describe, expect, it } from "vitest";
import {
  type OfficeFacts,
  officePageName,
  officePlaces,
} from "../web/apps/office/places";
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
    expect(team()).toEqual(["Players", "People", "Teams", "Roles"]);
    expect(team(facts)).toEqual([
      "Players",
      "People",
      "Teams",
      "Riptide",
      "Tidal",
      "Roles",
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
    expect(games()).not.toContain("League sync");
    expect(games(facts)).toContain("League sync");
  });

  it("calls a page by the closest place", () => {
    const { entries } = officePlaces(administrator, link, facts);
    expect(officePageName("/teams/t2", entries)).toBe("Tidal");
    expect(officePageName("/games/9", entries)).toBe("Games");
    expect(officePageName("/profile", [])).toBe("Front Office");
  });
});
