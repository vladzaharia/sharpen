import { describe, expect, it } from "vitest";
import { TEAM_MANAGEMENT } from "../src/copy";
import { computeAccess, staffGrants } from "../src/core/access";
import { DEFAULT_SETTINGS } from "../src/settings";
import {
  dashboardOpens,
  dashboardTabs,
  hasDashboardShell,
  isCurrent,
  managerLands,
  managerOpens,
  operatorGroups,
  resolveTeamScope,
  teamScoped,
} from "../web/navigation";

const names = (groups: ReturnType<typeof operatorGroups>) =>
  groups.map((group) => [
    group.heading ?? null,
    group.items.map((item) => item.label),
  ]);
const on = { on: true, players: true, manager: true, league: true };

describe("operator menu groups", () => {
  it("lists Teams before Sharpening", () => {
    expect(names(operatorGroups({ scheduler: false, teams: on }))).toEqual([
      [null, ["Overview"]],
      ["Teams", ["Games", "Players", "People", "Teams", "League", "Rules"]],
      ["Sharpening", ["Scan", "Sessions", "Hollows", "Requests", "Labels"]],
      [null, ["Sync history", "Settings"]],
    ]);
  });

  it("leaves out what the person cannot reach", () => {
    const groups = operatorGroups({
      scheduler: false,
      teams: { on: true, players: false, manager: true, league: true },
    });
    expect(names(groups)[1]).toEqual([
      "Teams",
      ["Games", "People", "Teams", "League", "Rules"],
    ]);
  });

  it("leaves League out while no team's league source offers it", () => {
    const groups = operatorGroups({
      scheduler: false,
      teams: { on: true, players: true, manager: true, league: false },
    });
    expect(names(groups)[1]).toEqual([
      "Teams",
      ["Games", "Players", "People", "Teams", "Rules"],
    ]);
  });

  it("gives the Teams pages to managers only", () => {
    const groups = operatorGroups({
      scheduler: false,
      teams: { on: true, players: true, manager: false, league: true },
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
      teams: { on: false, players: false, manager: false, league: true },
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
      [null, ["Overview"]],
      [
        TEAM_MANAGEMENT,
        ["Games", "Players", "People", "Teams", "League", "Rules"],
      ],
      [null, ["Sync history", "Settings"]],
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
      teams: { on: false, players: false, manager: false, league: true },
    });
    expect(names(groups)).toEqual([[null, ["Settings"]]]);
  });

  it("gives an organizer Sessions alone", () => {
    expect(
      names(
        operatorGroups({
          scheduler: true,
          manager: false,
          operator: false,
          teams: on,
        }),
      ),
    ).toEqual([[null, ["Sessions"]]]);
  });

  it("keeps the manager's menu independent from scheduling and overview cache state", () => {
    for (const populated of [false, true]) {
      const teams = { ...on, manager: populated };
      const manager = {
        manager: true,
        operator: false,
        scheduler: true,
        teams,
      };
      expect(names(operatorGroups(manager))).toEqual([
        [null, ["Overview"]],
        ["Teams", ["Games", "Players", "People", "Teams", "League", "Rules"]],
        ["Sharpening", ["Sessions"]],
        [null, ["Sync history", "Settings"]],
      ]);
      expect(
        names(
          operatorGroups({ ...manager, sharpening: false, scheduler: false }),
        ),
      ).toEqual([
        [null, ["Overview"]],
        ["Teams", ["Games", "Players", "People", "Teams", "League", "Rules"]],
        [null, ["Sync history", "Settings"]],
      ]);
      expect(names(operatorGroups({ ...manager, operator: true }))[2]).toEqual([
        "Sharpening",
        ["Scan", "Sessions", "Hollows", "Requests", "Labels"],
      ]);
    }
  });

  it("keeps a role manager in Settings and Sync history when all modules are off", () => {
    const grants = staffGrants(
      computeAccess(
        { id: "1", name: "Manager", permissions: "0", roles: ["2"] },
        { ...DEFAULT_SETTINGS, managerRoleIds: ["2"] },
        false,
      ),
    );
    const who = { ...grants, enabledModules: [] };
    const groups = operatorGroups({
      ...grants,
      sharpening: false,
      ice: false,
      teams: { ...on, on: false },
    });
    expect(grants).toEqual({
      administrator: false,
      manager: true,
      operator: false,
      scheduler: false,
    });
    expect(names(groups)).toEqual([[null, ["Sync history", "Settings"]]]);
    for (const path of ["/dashboard", "/settings", "/sync-history"])
      expect(dashboardOpens(path, who)).toBe(true);
    for (const path of ["/apps/sharpening", "/games", "/profiles"])
      expect(dashboardOpens(path, who)).toBe(false);
  });

  it("gives no two items the same icon", () => {
    const items = operatorGroups({ scheduler: false, teams: on }).flatMap(
      (group) => group.items,
    );
    expect(new Set(items.map((item) => item.icon)).size).toBe(items.length);
  });
});

describe("dashboard navigation", () => {
  const labels = (items: readonly { label: string }[]) =>
    items.map((item) => item.label);

  it("keeps both games and sessions in reach and groups the rest under More", () => {
    const { tabs, rest } = dashboardTabs(
      operatorGroups({ scheduler: false, teams: on }),
    );
    expect(labels(tabs)).toEqual(["Overview", "Games", "Sessions", "Scan"]);
    expect(names(rest)).toEqual([
      ["Teams", ["Players", "People", "Teams", "League", "Rules"]],
      ["Sharpening", ["Hollows", "Requests", "Labels"]],
      [null, ["Sync history", "Settings"]],
    ]);
  });

  it("falls back to Sharpening when Teams is off", () => {
    const { tabs } = dashboardTabs(
      operatorGroups({
        scheduler: false,
        teams: { on: false, players: false, manager: false, league: true },
      }),
    );
    expect(labels(tabs)).toEqual(["Overview", "Sessions", "Scan", "Hollows"]);
  });

  it("gives administrators direct management links in the header and never duplicates them in More", () => {
    const groups = operatorGroups({ scheduler: true, teams: on });
    const { tabs, rest } = dashboardTabs(groups, true);
    expect(labels(tabs)).toEqual([
      "Overview",
      "Games",
      "Sessions",
      "Teams",
      "People",
      "Settings",
      "Scan",
    ]);
    expect(names(rest)).toEqual([
      ["Teams", ["Players", "League", "Rules"]],
      ["Sharpening", ["Hollows", "Requests", "Labels"]],
      [null, ["Sync history"]],
    ]);
    const organizer = operatorGroups({
      scheduler: true,
      operator: false,
      manager: false,
      teams: on,
    });
    expect(labels(dashboardTabs(organizer, true).tabs)).toEqual(["Sessions"]);
  });

  it("never lists a destination twice", () => {
    const groups = operatorGroups({ scheduler: false, teams: on });
    const { tabs, rest } = dashboardTabs(groups);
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
    const { tabs, rest } = dashboardTabs(
      operatorGroups({ scheduler: false, teams: on }),
    );
    const inMore = (pathname: string) =>
      !tabs.some((item) => isCurrent(item.to, pathname)) &&
      rest.some((group) =>
        group.items.some((item) => isCurrent(item.to, pathname)),
      );
    expect(inMore("/teams/t1")).toBe(true);
    expect(inMore("/events/e1")).toBe(false);
    expect(inMore("/games/g1")).toBe(false);
  });
});

describe("who has the dashboard shell", () => {
  const member: Parameters<typeof dashboardOpens>[1] = {
    administrator: false,
    operator: false,
    manager: false,
    scheduler: false,
    enabledModules: ["team", "sharpening"],
  };
  const who = {
    manager: { operator: false, manager: true },
    sharpener: { operator: true, manager: false },
    administrator: { operator: true, manager: true },
    captain: { operator: false, manager: false },
    player: { operator: false, manager: false },
  };

  it("is the Sharpener's, the administrator's and the manager's, not a Captain's or a player's", () => {
    expect(
      Object.entries(who).map(([rank, access]) => [
        rank,
        hasDashboardShell(access),
      ]),
    ).toEqual([
      ["manager", true],
      ["sharpener", true],
      ["administrator", true],
      ["captain", false],
      ["player", false],
    ]);
  });

  it("gives a manager without a Sharpener role the Teams pages the API allows, and Settings", () => {
    const groups = operatorGroups({
      scheduler: false,
      operator: false,
      teams: on,
    });
    expect(names(groups)).toEqual([
      [null, ["Overview"]],
      [
        TEAM_MANAGEMENT,
        ["Games", "Players", "People", "Teams", "League", "Rules"],
      ],
      [null, ["Sync history", "Settings"]],
    ]);
  });

  it("lets a manager stay on Overview at its own path only", () => {
    expect(managerOpens("/dashboard")).toBe(true);
    expect(dashboardOpens("/dashboard", { ...member, manager: true })).toBe(
      true,
    );
    expect(dashboardOpens("/dashboard", member)).toBe(false);
    // `/` keeps its old landing for everyone: in the Activity it is My profile.
    expect(managerOpens("/")).toBe(false);
    expect(dashboardOpens("/", { ...member, manager: true })).toBe(false);
  });

  it("starts a manager at Overview on `/` in the browser with Teams on, and nobody else", () => {
    const base = {
      pathname: "/",
      operator: false,
      manager: true,
      embedded: false,
      teamOn: true,
    };
    expect(managerLands(base)).toBe(true);
    expect(managerLands({ ...base, teamOn: false, iceOn: true })).toBe(true);
    for (const change of [
      { embedded: true },
      { teamOn: false },
      { operator: true },
      { manager: false },
      { pathname: "/games" },
    ])
      expect(managerLands({ ...base, ...change }), JSON.stringify(change)).toBe(
        false,
      );
  });

  it("opens every page a manager's menu lists, Teams and League included, in the route guard", () => {
    const groups = operatorGroups({
      scheduler: false,
      operator: false,
      teams: on,
    });
    for (const item of groups.flatMap((group) => group.items))
      if (item.to !== "/settings")
        expect(managerOpens(item.to), item.to).toBe(true);
    expect(managerOpens("/teams/abc")).toBe(true);
    expect(managerOpens("/hollows")).toBe(false);
  });

  it("opens direct links only within the current grants and active modules", () => {
    const manager = { ...member, manager: true, scheduler: true };
    const organizer = { ...member, scheduler: true };
    const sharpener = { ...member, operator: true };
    for (const path of [
      "/teams",
      "/teams/abc",
      "/games/g1",
      "/league",
      "/rules",
      "/setup",
      "/sync-history",
    ]) {
      expect(dashboardOpens(path, member), path).toBe(false);
      expect(dashboardOpens(path, organizer), path).toBe(false);
      expect(dashboardOpens(path, sharpener), path).toBe(false);
      expect(dashboardOpens(path, manager), path).toBe(true);
    }
    for (const path of [
      "/profiles",
      "/profile",
      "/settings",
      "/settings/sharpening",
    ]) {
      expect(dashboardOpens(path, member), path).toBe(false);
      expect(dashboardOpens(path, organizer), path).toBe(false);
      expect(dashboardOpens(path, sharpener), path).toBe(true);
      expect(dashboardOpens(path, manager), path).toBe(true);
    }
    for (const path of [
      "/hollows",
      "/events/e1",
      "/requests",
      "/labels",
      "/apps/sharpening",
    ]) {
      expect(dashboardOpens(path, organizer), path).toBe(false);
      expect(dashboardOpens(path, manager), path).toBe(false);
      expect(dashboardOpens(path, sharpener), path).toBe(true);
    }
    for (const viewer of [manager, organizer, sharpener]) {
      expect(hasDashboardShell(viewer)).toBe(true);
      expect(dashboardOpens("/sessions", viewer)).toBe(true);
    }
    expect(
      dashboardOpens("/profiles", { ...manager, enabledModules: [] }),
    ).toBe(false);
    expect(dashboardOpens("/teams", { ...manager, enabledModules: [] })).toBe(
      true,
    );
    expect(
      dashboardOpens("/teams/t1", { ...manager, enabledModules: [] }),
    ).toBe(false);
    expect(dashboardOpens("/games", { ...manager, enabledModules: [] })).toBe(
      false,
    );
  });

  it("gives a Sharpener who is not a manager Sharpening and Settings, no Teams group", () => {
    const groups = operatorGroups({
      scheduler: false,
      teams: { on: true, players: false, manager: false, league: true },
    });
    expect(names(groups)).toEqual([
      [null, ["Overview"]],
      [
        "Sharpening",
        ["Scan", "Sessions", "Hollows", "Requests", "Labels", "People"],
      ],
      [null, ["Settings"]],
    ]);
  });

  it("gives an administrator every group", () => {
    expect(
      operatorGroups({ scheduler: false, teams: on }).map((g) => g.module),
    ).toEqual(["server", "team", "sharpening", "server"]);
  });
});

describe("team-scoped pages", () => {
  it("are the Overview, at its own path and at home", () => {
    expect(teamScoped("/dashboard")).toBe(true);
    expect(teamScoped("/")).toBe(true);
    for (const path of [
      "/settings",
      "/sessions",
      "/hollows",
      "/apps",
      "/games",
    ])
      expect(teamScoped(path)).toBe(false);
  });
});
