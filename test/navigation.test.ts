import { describe, expect, it } from "vitest";
import { computeAccess, staffGrants } from "../src/core/access";
import { DEFAULT_SETTINGS } from "../src/settings";
import { signOf } from "../web/apps/office/places";
import {
  currentDestination,
  dashboardOpens,
  groupItems,
  hasDashboardShell,
  isCurrent,
  managerLands,
  type NavItem,
  officeNavigation,
  resolveTeamScope,
  teamScoped,
} from "../web/navigation";

const member: Parameters<typeof officeNavigation>[0] = {
  administrator: false,
  operator: false,
  manager: false,
  scheduler: false,
  enabledModules: ["team", "sharpening", "stick-puck"],
};
const manager = { ...member, manager: true };
const operator = { ...member, operator: true };
const organizer = { ...member, scheduler: true };
const admin = {
  ...manager,
  administrator: true,
  operator: true,
  scheduler: true,
};
const capabilities = { players: true, league: true };
const names = (who: typeof member, available = capabilities) => {
  const nav = officeNavigation(who, available);
  return Object.fromEntries(
    nav.groups.map((group) => [
      group.label,
      groupItems(group).map((item) => item.label),
    ]),
  );
};
const path = (item: NavItem) =>
  item.section ? `/settings/${item.section}` : item.to;
const server = [
  "Settings",
  "Sync history",
  "Roles",
  "Channels",
  "Time zone and quiet hours",
];
const teams = [
  "People",
  "Teams",
  "Games",
  "Suspensions",
  "League",
  "League changes",
  "Seasons",
  "Add from a file",
  "Rulebook",
  "League and rinks",
  "Rulebooks",
  "Team defaults",
  "Messages",
];
const work = ["Sessions", "Hollows", "Hollow requests", "Labels", "Reports"];
const controls = ["Bookings", "Session posts", "Equipment", "Offers"];

describe("Front Office destinations", () => {
  it("puts This week first, followed by permitted groups in the same order on every screen", () => {
    const nav = officeNavigation(admin, capabilities);
    expect(nav.direct?.label).toBe("This week");
    expect(nav.groups.map((group) => group.label)).toEqual([
      "Server",
      "Teams",
      "Sharpening",
      "Ice Times",
    ]);
    expect(names(admin)).toEqual({
      Server: server,
      Teams: teams,
      Sharpening: [...work, ...controls],
      "Ice Times": ["Area and rinks", "Weekly posts"],
    });
    expect(nav.groups.map((group) => group.more?.heading)).toEqual([
      "Discord",
      "Settings",
      "Settings",
      undefined,
    ]);
  });
  it("keeps manager, operator and scheduler grants independent", () => {
    expect(names(manager)).toEqual({
      Server: server,
      Teams: teams,
      Sharpening: controls,
    });
    expect(names({ ...manager, scheduler: true }).Sharpening).toEqual([
      "Sessions",
      ...controls,
    ]);
    expect(names({ ...manager, operator: true }).Sharpening).toEqual([
      ...work,
      ...controls,
    ]);
    expect(names(operator)).toEqual({
      Sharpening: [...work, "People", "Session posts"],
    });
    expect(officeNavigation(organizer, capabilities)).toMatchObject({
      direct: { label: "Sessions" },
      groups: [],
    });
    expect(
      officeNavigation({ ...organizer, enabledModules: [] }).direct,
    ).toBeUndefined();
    expect(officeNavigation(member, capabilities)).toMatchObject({
      direct: undefined,
      groups: [],
    });
  });

  it("allows People for managers but waits for a schedule capability before showing League", () => {
    const items = officeNavigation(manager)
      .groups.flatMap(groupItems)
      .map((item) => item.label);
    expect(items).toContain("People");
    expect(items).not.toContain("League");
    expect(items).toContain("League and rinks");
    // Everybody stands on it, so it does not wait for a first player.
    expect(names(manager, { players: false, league: true }).Teams).toEqual(
      teams,
    );
    expect(names(manager, { players: true, league: false }).Teams).toEqual(
      teams.filter(
        (name) =>
          !["League", "League changes", "Seasons", "Add from a file"].includes(
            name,
          ),
      ),
    );
  });

  it("removes inactive modules and their dependent links", () => {
    expect(names({ ...admin, enabledModules: ["sharpening"] })).toEqual({
      // Without teams a sharpener's People stands with the server.
      Server: server.toSpliced(1, 0, "People"),
      Teams: ["Teams"],
      Sharpening: [...work, ...controls.slice(0, -1)],
    });
    expect(names({ ...admin, enabledModules: ["team"] })).toEqual({
      Server: server,
      Teams: teams,
    });
    expect(names({ ...manager, enabledModules: ["stick-puck"] })).toEqual({
      Server: server,
      Teams: ["Teams"],
    });
    expect(names({ ...manager, enabledModules: ["sharpening"] })).toEqual({
      Server: server,
      Teams: ["Teams"],
      Sharpening: controls.slice(0, -1),
    });
  });

  it("keeps a role manager at Home with all modules off", () => {
    const grants = staffGrants(
      computeAccess(
        { id: "1", name: "Manager", permissions: "0", roles: ["2"] },
        { ...DEFAULT_SETTINGS, managerRoleIds: ["2"] },
        false,
      ),
    );
    const who = { ...grants, enabledModules: [] };
    expect(grants).toEqual({
      administrator: false,
      manager: true,
      operator: false,
      scheduler: false,
    });
    expect(officeNavigation(who).direct?.label).toBe("This week");
    expect(names(who)).toEqual({
      Server: server,
      // Off, the team list stays: its switch stands on it.
      Teams: ["Teams"],
    });
    for (const path of ["/dashboard", "/settings", "/sync-history"])
      expect(dashboardOpens(path, who)).toBe(true);
    for (const path of ["/apps/sharpening", "/games", "/people"])
      expect(dashboardOpens(path, who)).toBe(false);
  });

  it("each item has one place, a distinct icon within its group, one route and one current marker", () => {
    for (const who of [
      member,
      manager,
      operator,
      organizer,
      admin,
      { ...manager, scheduler: true },
      { ...manager, operator: true },
    ]) {
      for (const enabledModules of [
        who.enabledModules,
        ["team"],
        ["sharpening"],
        ["stick-puck"],
        [],
      ] as const) {
        const viewer = { ...who, enabledModules };
        const nav = officeNavigation(viewer, capabilities);
        const items = [
          ...(nav.direct ? [nav.direct] : []),
          ...nav.groups.flatMap(groupItems),
        ];
        const labels = items.map((item) => item.label);
        expect(new Set(labels).size).toBe(items.length);
        expect(labels).not.toContain("Scan");
        for (const group of nav.groups) {
          expect(group.items.length).toBeGreaterThan(0);
          const icons = groupItems(group).map(signOf);
          expect(new Set(icons).size).toBe(icons.length);
        }
        for (const item of items) {
          expect(dashboardOpens(path(item), viewer), item.label).toBe(true);
          // One found by name only marks the entry it stands behind.
          expect(currentDestination(nav, path(item), item), item.label).toBe(
            item.under
              ? items.find((one) => one.to === "/league" && !one.under)
              : item,
          );
        }
      }
    }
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

  it("marks Home on the home path", () => {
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

  it("separates detail, self, reports and settings links", () => {
    const nav = officeNavigation(admin, capabilities);
    const current = (pathname: string, search: Record<string, string> = {}) =>
      currentDestination(nav, pathname, search)?.label;
    expect(current("/")).toBe("This week");
    expect(current("/teams/t1")).toBe("Teams");
    expect(current("/games/g1")).toBe("Games");
    expect(current("/league/seasons/s1")).toBe("League");
    expect(current("/league", { part: "review" })).toBe("League");
    expect(current("/league")).toBe("League");
    expect(current("/events/e1", { view: "reports" })).toBe("Sessions");
    expect(current("/sessions", { view: "reports", by: "people" })).toBe(
      "Reports",
    );
    expect(current("/settings/sharpening", { part: "posts" })).toBe(
      "Session posts",
    );
    expect(current("/settings/ice-times", { part: "posts" })).toBe(
      "Weekly posts",
    );
    expect(current("/settings/teams", { part: "missing" })).toBe(
      "League and rinks",
    );
    expect(current("/settings/channels")).toBe("Channels");
    expect(current("/settings/time")).toBe("Time zone and quiet hours");
    for (const path of ["/settings/channels", "/settings/time"]) {
      expect(
        currentDestination(officeNavigation(operator), path, {})?.label,
      ).toBe("Session posts");
      expect(dashboardOpens(path, { ...operator, enabledModules: [] })).toBe(
        false,
      );
    }
    expect(current("/profile")).toBeUndefined();
    expect(current("/profile", { id: "p1" })).toBe("People");
    expect(
      currentDestination(officeNavigation(organizer), "/sessions", {
        view: "reports",
      })?.label,
    ).toBe("Sessions");
    expect(
      currentDestination(officeNavigation(operator), "/settings/sharpening", {
        part: "equipment",
      })?.label,
    ).toBe("Session posts");
  });
});

describe("who has the dashboard shell", () => {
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

  it("opens Home directly for managers, preserving the Activity's own-profile redirect", () => {
    const base = {
      pathname: "/",
      operator: false,
      manager: true,
      embedded: false,
    };
    expect(managerLands(base)).toBe(true);
    for (const change of [
      { embedded: true },
      { operator: true },
      { manager: false },
      { pathname: "/games" },
    ])
      expect(managerLands({ ...base, ...change })).toBe(false);
    expect(dashboardOpens("/dashboard", manager)).toBe(true);
    expect(dashboardOpens("/dashboard", organizer)).toBe(false);
    expect(dashboardOpens("/dashboard", member)).toBe(false);
    expect(dashboardOpens("/", manager)).toBe(false);
  });

  it("reserves server and ice sections for their roles", () => {
    for (const path of [
      "/settings/roles",
      "/settings/teams",
      "/settings/offers",
    ]) {
      expect(dashboardOpens(path, operator)).toBe(false);
      expect(dashboardOpens(path, organizer)).toBe(false);
      expect(dashboardOpens(path, manager)).toBe(true);
    }
    expect(dashboardOpens("/settings/ice-times", manager)).toBe(false);
    expect(dashboardOpens("/settings/ice-times", admin)).toBe(true);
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
      "/people",
      "/profile",
      "/settings",
      "/settings/channels",
      "/settings/time",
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
    expect(dashboardOpens("/people", { ...manager, enabledModules: [] })).toBe(
      false,
    );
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
});

describe("team-scoped pages", () => {
  it("keeps team filters on work lists and never sends them to Home", () => {
    for (const path of [
      "/dashboard",
      "/",
      "/settings",
      "/sessions",
      "/hollows",
      "/apps",
      "/games/g1",
    ])
      expect(teamScoped(path)).toBe(false);
    for (const path of ["/games", "/people"])
      expect(teamScoped(path)).toBe(true);
  });
});
