import { describe, expect, it } from "vitest";
import { TEAM_MANAGEMENT } from "../src/copy";
import {
  isCurrent,
  operatorGroups,
  phoneTabs,
  resolveTeamScope,
} from "../web/navigation";

const names = (groups: ReturnType<typeof operatorGroups>) =>
  groups.map((group) => [
    group.heading ?? null,
    group.items.map((item) => item.label),
  ]);
const on = { on: true, players: true, manager: true };

describe("operator menu groups", () => {
  it("lists Teams before Sharpening", () => {
    expect(names(operatorGroups({ scheduler: false, teams: on }))).toEqual([
      [null, ["Overview"]],
      ["Teams", ["Games", "Players", "People", "Teams", "League"]],
      ["Sharpening", ["Scan", "Sessions", "Hollows", "Requests", "Labels"]],
      [null, ["Settings"]],
    ]);
  });

  it("leaves out what the person cannot reach", () => {
    const groups = operatorGroups({
      scheduler: false,
      teams: { on: true, players: false, manager: true },
    });
    expect(names(groups)[1]).toEqual([
      "Teams",
      ["Games", "People", "Teams", "League"],
    ]);
  });

  it("gives the Teams pages to managers only", () => {
    const groups = operatorGroups({
      scheduler: false,
      teams: { on: true, players: true, manager: false },
    });
    expect(groups.map((group) => group.module)).toEqual([
      "server",
      "sharpening",
      "server",
    ]);
    expect(names(groups)[1]?.[1]).toContain("People");
  });

  it("drops the whole Teams group while Teams is off", () => {
    const groups = operatorGroups({
      scheduler: false,
      teams: { on: false, players: false, manager: false },
    });
    expect(groups.map((group) => group.module)).toEqual([
      "server",
      "sharpening",
      "server",
    ]);
    expect(names(groups)[1]).toEqual([
      "Sharpening",
      ["Scan", "Sessions", "Hollows", "Requests", "Labels", "People"],
    ]);
  });

  it("drops Sharpening and keeps Teams while Sharpening is off", () => {
    const groups = operatorGroups({
      scheduler: false,
      sharpening: false,
      teams: on,
    });
    expect(names(groups)).toEqual([
      [TEAM_MANAGEMENT, ["Games", "Players", "People", "Teams", "League"]],
      [null, ["Settings"]],
    ]);
    expect(
      groups.flatMap((group) => group.items).find((i) => i.label === "Teams")
        ?.to,
    ).toBe("/teams");
  });

  it("keeps Settings alone with both modules off", () => {
    const groups = operatorGroups({
      scheduler: false,
      sharpening: false,
      teams: { on: false, players: false, manager: false },
    });
    expect(names(groups)).toEqual([[null, ["Settings"]]]);
  });

  it("gives an organizer Sessions alone", () => {
    expect(names(operatorGroups({ scheduler: true, teams: on }))).toEqual([
      [null, ["Sessions"]],
    ]);
  });

  it("gives no two items the same icon", () => {
    const items = operatorGroups({ scheduler: false, teams: on }).flatMap(
      (group) => group.items,
    );
    expect(new Set(items.map((item) => item.icon)).size).toBe(items.length);
  });
});

describe("phone tab bar", () => {
  const labels = (items: readonly { label: string }[]) =>
    items.map((item) => item.label);

  it("puts Team management destinations first and the rest under More", () => {
    const { tabs, rest } = phoneTabs(
      operatorGroups({ scheduler: false, teams: on }),
    );
    expect(labels(tabs)).toEqual(["Games", "Players", "Overview", "Scan"]);
    expect(names(rest)).toEqual([
      ["Teams", ["People", "Teams", "League"]],
      ["Sharpening", ["Sessions", "Hollows", "Requests", "Labels"]],
      [null, ["Settings"]],
    ]);
  });

  it("falls back to Sharpening when Teams is off", () => {
    const { tabs } = phoneTabs(
      operatorGroups({
        scheduler: false,
        teams: { on: false, players: false, manager: false },
      }),
    );
    expect(labels(tabs)).toEqual(["Overview", "Scan", "Sessions", "Hollows"]);
  });

  it("never lists a destination twice", () => {
    const groups = operatorGroups({ scheduler: false, teams: on });
    const { tabs, rest } = phoneTabs(groups);
    const all = [...tabs, ...rest.flatMap((group) => group.items)];
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBe(groups.flatMap((group) => group.items).length);
  });
});

describe("team scope", () => {
  const teams = [{ id: "a" }, { id: "b" }];

  it("is all teams without a team parameter", () => {
    expect(resolveTeamScope(undefined, teams)).toBe("all");
  });

  it("is the team the parameter names", () => {
    expect(resolveTeamScope("b", teams)).toBe("b");
  });

  it("is all teams for a team the server does not have, or before teams load", () => {
    expect(resolveTeamScope("z", teams)).toBe("all");
    expect(resolveTeamScope("a", undefined)).toBe("all");
  });
});

describe("current destination", () => {
  it("marks a page and every page under it", () => {
    expect(isCurrent("/games", "/games")).toBe(true);
    expect(isCurrent("/games", "/games/g1")).toBe(true);
    expect(isCurrent("/teams", "/teams/t1")).toBe(true);
    expect(isCurrent("/league", "/league/seasons/s1")).toBe(true);
    expect(isCurrent("/sessions", "/events/e1")).toBe(true);
    expect(isCurrent("/settings", "/settings/teams")).toBe(true);
  });

  it("marks Overview on the home path", () => {
    expect(isCurrent("/dashboard", "/")).toBe(true);
    expect(isCurrent("/dashboard", "/dashboard")).toBe(true);
    expect(isCurrent("/games", "/")).toBe(false);
  });

  it("does not mark a neighbour that shares a prefix", () => {
    expect(isCurrent("/profile", "/profiles")).toBe(false);
    expect(isCurrent("/games", "/gamesx")).toBe(false);
    expect(isCurrent("/apps", "/apps/sharpening")).toBe(false);
    expect(isCurrent("/apps/sharpening", "/apps/sharpening")).toBe(true);
  });

  it("puts a page reached from More under More on a phone", () => {
    const { tabs, rest } = phoneTabs(
      operatorGroups({ scheduler: false, teams: on }),
    );
    const inMore = (pathname: string) =>
      !tabs.some((item) => isCurrent(item.to, pathname)) &&
      rest.some((group) =>
        group.items.some((item) => isCurrent(item.to, pathname)),
      );
    expect(inMore("/teams/t1")).toBe(true);
    expect(inMore("/events/e1")).toBe(true);
    expect(inMore("/games/g1")).toBe(false);
  });
});
