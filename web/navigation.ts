import {
  BookOpen,
  CalendarDays,
  Globe,
  History,
  IdCard,
  LayoutDashboard,
  MessageSquare,
  Radius,
  ScanLine,
  Settings,
  Shield,
  Tags,
  Trophy,
  Users,
} from "lucide-react";
import { SHARPENING_MODULE, TEAM_MANAGEMENT } from "../src/copy";
import type { StaffGrants } from "../src/core/access";
import { type ModuleId, moduleOn } from "../src/core/module-registry";
import { isGrindPath } from "./routes";

export const overview = {
  to: "/dashboard",
  label: "Overview",
  icon: LayoutDashboard,
} as const;
export const scan = {
  to: "/apps/sharpening",
  label: "Scan",
  icon: ScanLine,
} as const;
export const sessions = {
  to: "/sessions",
  label: "Sessions",
  icon: CalendarDays,
} as const;
export const people = {
  to: "/profiles",
  label: "People",
  icon: Users,
} as const;
export const games = { to: "/games", label: "Games", icon: Trophy } as const;
export const players = {
  to: "/players",
  label: "Players",
  icon: IdCard,
} as const;
export const teams = { to: "/teams", label: "Teams", icon: Shield } as const;
export const league = { to: "/league", label: "League", icon: Globe } as const;
export const rules = {
  to: "/rules",
  label: "Rules",
  icon: BookOpen,
} as const;
export const hollows = {
  to: "/hollows",
  label: "Hollows",
  icon: Radius,
} as const;
export const requests = {
  to: "/requests",
  label: "Requests",
  icon: MessageSquare,
} as const;
export const labels = { to: "/labels", label: "Labels", icon: Tags } as const;
export const syncHistory = {
  to: "/sync-history",
  label: "Sync history",
  icon: History,
} as const;
export const settings = {
  to: "/settings",
  label: "Settings",
  icon: Settings,
} as const;

export type NavItem =
  | typeof overview
  | typeof scan
  | typeof sessions
  | typeof people
  | typeof games
  | typeof players
  | typeof teams
  | typeof league
  | typeof rules
  | typeof hollows
  | typeof requests
  | typeof labels
  | typeof syncHistory
  | typeof settings;

export type NavGroup = {
  module: ModuleId | "server";
  /** Names the module; the server's own groups have none. */
  heading?: string;
  items: readonly NavItem[];
};

/** What the Teams module is doing for this person, as the menu needs it. */
export type TeamsState = {
  /** Teams is on for this server. */
  on: boolean;
  players: boolean;
  manager: boolean;
  /** Some team's league source offers a schedule to read; the server derives it (`leagueFeatures`). */
  league: boolean;
};

/** A scheduler's dashboard contains just Sessions unless they hold other grants. */
export const hasDashboardShell = (who: {
  operator: boolean;
  manager: boolean;
  scheduler?: boolean;
}) => who.operator || who.manager || !!who.scheduler;

/** The pages a manager opens on the dashboard, with or without a Sharpener role: the Teams group. The menu and the route guard both read this list. */
const MANAGER_PAGES: readonly NavItem[] = [
  overview,
  games,
  players,
  people,
  teams,
  league,
  rules,
];

/** A disabled team destination can explain why it is unavailable without fetching its data. */
export const teamPage = (pathname: string) =>
  MANAGER_PAGES.find(
    (item) =>
      item !== overview &&
      item !== people &&
      pathname !== teams.to &&
      isCurrent(item.to, pathname),
  );

/** Whether the path is one of the manager's pages (or under one), or a person's own profile, which a manager opens to fill in a phone number. */
export const managerOpens = (pathname: string) =>
  pathname === syncHistory.to ||
  pathname === "/profile" ||
  MANAGER_PAGES.some(
    (item) => pathname === item.to || pathname.startsWith(`${item.to}/`),
  );

/** Whether a manager with no Sharpener role starts at Overview on `/`: in the browser, with Teams or Ice times on. In the Discord Activity, `/` keeps its old landing. */
export const managerLands = (who: {
  pathname: string;
  operator: boolean;
  manager: boolean;
  embedded: boolean;
  teamOn: boolean;
  iceOn?: boolean;
}) =>
  who.pathname === "/" &&
  who.manager &&
  !who.operator &&
  !who.embedded &&
  (who.teamOn || !!who.iceOn);

/** Check a direct link before mounting the page or starting any of its reads.
 * Sharpening pages also use SharpeningGate to explain a disabled module. */
export function dashboardOpens(
  pathname: string,
  who: StaffGrants & { enabledModules: ModuleId[] },
) {
  const { operator, manager, scheduler } = who;
  if (pathname === overview.to || isCurrent(settings.to, pathname))
    return operator || manager;
  // Linking and setting up teams remains available to managers even if the module is off.
  if (
    pathname === "/setup" ||
    pathname === syncHistory.to ||
    pathname === teams.to
  )
    return manager;
  if (pathname === sessions.to)
    return operator || scheduler || (manager && !moduleOn(who, "sharpening"));
  if (pathname === "/profile" || pathname === people.to)
    return (
      (manager && moduleOn(who, "team")) ||
      (operator && moduleOn(who, "sharpening"))
    );
  if (managerOpens(pathname)) return manager && moduleOn(who, "team");
  return (
    operator &&
    (pathname === "/" ||
      pathname.startsWith("/events/") ||
      /^\/s\//i.test(pathname) ||
      isGrindPath(pathname) ||
      [labels, hollows, requests].some((item) => pathname === item.to))
  );
}

/** An operator's menu: Teams before Sharpening; a module that is off drops its whole group. */
export function operatorGroups({
  scheduler,
  sharpening = true,
  ice = false,
  operator = true,
  teams: state,
  manager = state.manager,
}: {
  scheduler: boolean;
  manager?: boolean;
  /** May read sharpening work and reservations, independently of scheduling. */
  operator?: boolean;
  /** Whether Sharpening is on; off, its group is gone and Teams stays. */
  sharpening?: boolean;
  ice?: boolean;
  teams: TeamsState;
}): NavGroup[] {
  if (!operator && !manager)
    return scheduler && sharpening
      ? [{ module: "server", items: [sessions] }]
      : [];
  // Games, players and teams are the dashboard's pages for managers: everyone else works in Discord and Game Day.
  const teamGroup = state.on && manager;
  const teamItems = MANAGER_PAGES.filter(
    (item) =>
      item !== overview &&
      (item !== players || state.players) &&
      (item !== league || state.league),
  );
  // With Teams off, People still serves Sharpening and keeps its place there.
  const sharpeningItems: NavItem[] = [
    scan,
    sessions,
    hollows,
    requests,
    labels,
    ...(teamGroup ? [] : [people]),
  ];
  const groups: NavGroup[] = [];
  // Overview leads the menu on its own, above the modules.
  if ((sharpening && operator) || teamGroup || (manager && ice))
    groups.push({ module: "server", items: [overview] });
  if (teamGroup)
    groups.push({
      module: "team",
      heading: TEAM_MANAGEMENT,
      items: teamItems,
    });
  if (sharpening && (operator || scheduler))
    groups.push({
      module: "sharpening",
      heading: SHARPENING_MODULE,
      items: operator ? sharpeningItems : [sessions],
    });
  groups.push({
    module: "server",
    items: manager ? [syncHistory, settings] : [settings],
  });
  return groups;
}

/** Keep the next game and session one tap away. Fill open spaces from the viewer's other grants. */
const TAB_ORDER: readonly NavItem[] = [
  overview,
  games,
  sessions,
  scan,
  players,
  hollows,
  teams,
  settings,
  syncHistory,
];

/** The full header makes the club directory and settings directly available. */
const HEADER_ORDER: readonly NavItem[] = [
  overview,
  games,
  sessions,
  teams,
  people,
  settings,
  scan,
  players,
  hollows,
  requests,
  syncHistory,
];

export function dashboardTabs(
  groups: readonly NavGroup[],
  wide = false,
): {
  tabs: NavItem[];
  rest: NavGroup[];
} {
  const present = new Set(groups.flatMap((group) => group.items));
  const tabs = (wide ? HEADER_ORDER : TAB_ORDER)
    .filter((item) => present.has(item))
    .slice(0, wide ? 7 : 4);
  const rest = groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !tabs.includes(item)),
    }))
    .filter((group) => group.items.length > 0);
  return { tabs, rest };
}

/** Paths that belong to a destination without sitting under its own: the home path is Overview, a session's event page is Sessions. */
const ALSO_UNDER: Record<string, readonly string[]> = {
  "/dashboard": ["/"],
  "/sessions": ["/events"],
};

/** Destinations whose path also holds other destinations: My apps at /apps holds Scan at /apps/sharpening. */
const EXACT_ONLY = new Set(["/apps"]);

/** Whether a destination is the current page, on its own path or any page under it. The tab bar and More all use this one answer. */
export function isCurrent(to: string, pathname: string): boolean {
  const owns = (path: string) =>
    path === "/"
      ? pathname === "/"
      : EXACT_ONLY.has(path)
        ? pathname === path
        : pathname === path || pathname.startsWith(`${path}/`);
  return owns(to) || (ALSO_UNDER[to] ?? []).some(owns);
}

/** The pages that read the team in view; the team control and the `team` parameter appear only on them. A page adopts the scope by being listed here and reading `useTeamScope()`. */
const TEAM_SCOPED: readonly NavItem[] = [overview];

/** Whether the page at this path uses the team in view. */
export const teamScoped = (pathname: string) =>
  TEAM_SCOPED.some((item) => isCurrent(item.to, pathname));

/** A team in the control: only what the scope needs. */
export type ScopeTeam = { id: string };

/** The `team` search parameter as a scope: a team of this server, else every team. */
export function resolveTeamScope(
  param: string | undefined,
  teams: readonly ScopeTeam[] | undefined,
): "all" | string {
  return param && teams?.some((team) => team.id === param) ? param : "all";
}
