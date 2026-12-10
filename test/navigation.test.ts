import { describe, expect, it } from "vitest";
import { TEAM_MANAGEMENT } from "../src/copy";
import { operatorGroups, phoneTabs, resolveTeamScope } from "../web/navigation";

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
