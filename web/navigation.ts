import {
  Ban,
  BookOpen,
  Building2,
  CalendarDays,
  CalendarRange,
  ChartColumn,
  CircleDot,
  Clock3,
  Hand,
  Hash,
  History,
  House,
  Inbox,
  Library,
  ListChecks,
  type LucideIcon,
  MapPin,
  Radius,
  Send,
  Settings,
  Shield,
  SlidersHorizontal,
  Snowflake,
  Tags,
  Trophy,
  Upload,
  UserCog,
  Users,
  Wrench,
} from "lucide-react";
import {
  FIELD_LABELS,
  MODULE_NAMES,
  SECTION_NAMES,
  SESSION_POSTS,
  SETTING_GROUP_NAMES,
  SETTINGS_SERVER,
} from "../src/copy";
import type { StaffGrants } from "../src/core/access";
import {
  type EnabledModules,
  moduleOn,
  offersEnabled,
} from "../src/core/module-registry";
import { OFFERS_LIVE } from "../src/core/offers";
import { officeAccess } from "../src/core/office";
import { isGrindPath } from "./routes";

type Viewer = StaffGrants & EnabledModules;
type Page =
  | "/dashboard"
  | "/sessions"
  | "/profiles"
  | "/games"
  | "/players"
  | "/suspensions"
  | "/teams"
  | "/league"
  | "/rules"
  | "/hollows"
  | "/requests"
  | "/labels"
  | "/sync-history"
  | "/settings";
type Section = Exclude<keyof typeof SECTION_NAMES, "switches">;
export type NavItem = {
  label: string;
  icon: LucideIcon;
  to: Page | "/settings/$section";
  section?: Section;
  part?: string;
  view?: "reports";
};
export type NavGroup = {
  label: string;
  icon: LucideIcon;
  items: NavItem[];
  more?: { heading: string; items: NavItem[] };
};
type Navigation = { direct?: NavItem; groups: NavGroup[] };

const home = { to: "/dashboard", label: "This week", icon: House } as const;
const sessions = {
  to: "/sessions",
  label: "Sessions",
  icon: CalendarDays,
} as const;
const people = { to: "/profiles", label: "People", icon: Users } as const;
const games = { to: "/games", label: "Games", icon: CalendarDays } as const;
const players = { to: "/players", label: "Players", icon: Users } as const;
const teams = { to: "/teams", label: "Team list", icon: Shield } as const;
const suspended = {
  to: "/suspensions",
  label: "Suspended",
  icon: Ban,
} as const;
const league = { to: "/league", label: "League sync", icon: Trophy } as const;
/** The parts of League sync that have their own place in the office menu. */
const leagueParts = [
  { ...league, part: "review", label: "League changes", icon: ListChecks },
  { ...league, part: "seasons", label: "Seasons", icon: CalendarRange },
  { ...league, part: "upload", label: "Add from a file", icon: Upload },
] as const;
const rules = { to: "/rules", label: "Rules", icon: BookOpen } as const;
export const hollows = {
  to: "/hollows",
  label: "Hollows",
  icon: CircleDot,
} as const;
export const requests = {
  to: "/requests",
  label: "Requests",
  icon: Inbox,
} as const;
const labels = { to: "/labels", label: "Labels", icon: Tags } as const;
export const syncHistory = {
  to: "/sync-history",
  label: "Sync history",
  icon: History,
} as const;
const settings = {
  to: "/settings",
  label: "Settings",
  icon: Settings,
} as const;
const section = (
  section: Section,
  label: string,
  icon: LucideIcon,
  part?: string,
): NavItem => ({ to: "/settings/$section", section, label, icon, part });

/** Every link needs the same current grants on desktop and phone. Only the open
 * Teams menu needs the additional capabilities from the team's overview. */
export function officeNavigation(
  who: Viewer,
  capabilities?: { players: boolean; league: boolean },
): Navigation {
  const access = officeAccess(who);
  const groups: NavGroup[] = [];
  if (!access.home)
    return { direct: access.sessions ? sessions : undefined, groups };
  if (access.server)
    groups.push({
      label: SETTINGS_SERVER,
      icon: Building2,
      items: [settings, ...(access.people ? [people] : []), syncHistory],
      more: {
        heading: "Discord",
        items: [
          section("roles", SECTION_NAMES.roles, UserCog),
          section("channels", SECTION_NAMES.channels, Hash),
          section("time", FIELD_LABELS.timeZone, Clock3),
        ],
      },
    });
  // Off, the team list stays: its switch stands on it.
  if (access.server && !access.teams)
    groups.push({ label: MODULE_NAMES.team, icon: Shield, items: [teams] });
  if (access.teams)
    groups.push({
      label: MODULE_NAMES.team,
      icon: Shield,
      items: [
        teams,
        ...(capabilities?.players === false ? [] : [players]),
        games,
        suspended,
        ...(capabilities?.league ? [league, ...leagueParts] : []),
        rules,
      ],
      more: {
        heading: settings.label,
        items: [
          section("teams", "League and rinks", MapPin, "league"),
          section("teams", "Rulebooks", Library, "rulebooks"),
          section("teams", "Team defaults", SlidersHorizontal, "defaults"),
          section("teams", "Messages", Send, "messages"),
        ],
      },
    });
  if (access.sessions || (access.server && moduleOn(who, "sharpening"))) {
    const items: NavItem[] = access.sessions ? [sessions] : [];
    if (access.sharpening) {
      items.push(hollows, requests, labels, {
        to: "/sessions",
        view: "reports",
        label: "Reports",
        icon: ChartColumn,
      });
      if (!access.server) items.push(people);
    }
    const controls: NavItem[] = [];
    if (access.server)
      controls.push(
        section("sharpening", SETTING_GROUP_NAMES.booking, Clock3, "booking"),
      );
    if (access.server || access.sharpening)
      controls.push(section("sharpening", SESSION_POSTS, Send, "posts"));
    if (access.server) {
      controls.push(section("sharpening", "Equipment", Wrench, "equipment"));
      if (OFFERS_LIVE && offersEnabled(who))
        controls.push(section("offers", SECTION_NAMES.offers, Hand));
    }
    groups.push({
      label: MODULE_NAMES.sharpening,
      icon: Radius,
      items: items.length ? items : controls,
      more:
        items.length && controls.length
          ? { heading: settings.label, items: controls }
          : undefined,
    });
  }
  if (access.ice)
    groups.push({
      label: MODULE_NAMES["stick-puck"],
      icon: Snowflake,
      items: [
        section("ice-times", "Area and rinks", MapPin, "rinks"),
        section("ice-times", "Weekly posts", Send, "posts"),
      ],
    });
  return { direct: home, groups };
}

export const groupItems = (group: NavGroup) =>
  group.items.concat(group.more?.items ?? []);

// The posts-only settings reader also shows its channel and time zone.
// Managers reach these fields in Server. Operators have no Server group.
const postingContext = (path: string) =>
  path === "/settings/channels" || path === "/settings/time";

/** One match per location, including settings subsections and nested detail pages.
 * A person's own profile is independent of the staff directory. */
export function currentDestination(
  navigation: Navigation,
  pathname: string,
  search: { id?: string; part?: string; view?: string },
) {
  if (navigation.direct && isCurrent(navigation.direct.to, pathname))
    return navigation.direct;
  const items = navigation.groups.flatMap(groupItems);
  if (pathname === "/profile")
    return search.id ? items.find((item) => item === people) : undefined;
  if (pathname.startsWith("/settings/")) {
    const links = items.filter(
      (item) => item.section && pathname === `/settings/${item.section}`,
    );
    if (!links.length && postingContext(pathname))
      return items.find(
        (item) => item.section === "sharpening" && item.part === "posts",
      );
    return links.find((item) => item.part === search.part) ?? links[0];
  }
  if (pathname === "/league" || pathname.startsWith("/league/seasons/")) {
    const part = pathname === "/league" ? search.part : "seasons";
    const links = items.filter((item) => item.to === "/league");
    return links.find((item) => item.part === part) ?? links[0];
  }
  if (pathname === "/sessions" && search.view === "reports") {
    const reports = items.find((item) => item.view === "reports");
    if (reports) return reports;
  }
  return items.find((item) => isCurrent(item.to, pathname));
}

/** A scheduler's dashboard contains just Sessions unless they hold other grants. */
export const hasDashboardShell = (who: {
  operator: boolean;
  manager: boolean;
  scheduler?: boolean;
}) => who.operator || who.manager || !!who.scheduler;

const teamPages = [games, players, teams, suspended, league, rules];

/** Managers may set up teams while the module is off. Other disabled links
 * explain why they are unavailable without fetching the page's data. */
export const teamPage = (pathname: string) =>
  pathname !== teams.to &&
  teamPages.find((item) => isCurrent(item.to, pathname));

/** A browser opens Home for every manager, even before any module is enabled.
 * Inside the Activity the root stays on the viewer's own profile. */
export const managerLands = (who: {
  pathname: string;
  operator: boolean;
  manager: boolean;
  embedded: boolean;
}) => who.pathname === "/" && who.manager && !who.operator && !who.embedded;

/** Check the direct link before mounting the page or starting any of its reads.
 * SharpeningGate explains disabled links to an administrator. */
export function dashboardOpens(pathname: string, who: Viewer) {
  const { operator, manager } = who;
  const access = officeAccess(who);
  if (pathname === home.to) return access.home;
  if (
    pathname === settings.to ||
    pathname === "/settings/sharpening" ||
    postingContext(pathname)
  )
    return manager || access.sharpening;
  if (pathname === "/settings/ice-times") return who.administrator;
  if (isCurrent(settings.to, pathname)) return manager;
  if (
    pathname === "/setup" ||
    pathname === syncHistory.to ||
    pathname === teams.to
  )
    return manager;
  if (pathname === sessions.to)
    return access.sessions || (manager && !moduleOn(who, "sharpening"));
  if (pathname === "/profile" || pathname === people.to) return access.people;
  if (teamPage(pathname)) return access.teams;
  return (
    operator &&
    (pathname === "/" ||
      pathname.startsWith("/events/") ||
      /^\/s\//i.test(pathname) ||
      isGrindPath(pathname) ||
      [labels, hollows, requests].some((item) => pathname === item.to))
  );
}

export function isCurrent(to: string, pathname: string): boolean {
  const owns = (path: string) =>
    pathname === path || (path !== "/apps" && pathname.startsWith(`${path}/`));
  return (
    owns(to) ||
    (to === "/dashboard" && pathname === "/") ||
    (to === "/sessions" && owns("/events"))
  );
}

/** A chosen team belongs to the work list, never to server-wide Home or settings. */
export const teamScoped = (pathname: string) =>
  pathname === games.to || pathname === players.to;

export type ScopeTeam = { id: string };

export function resolveTeamScope(
  param: string | undefined,
  teams: readonly ScopeTeam[] | undefined,
): "all" | string {
  return param && teams?.some((team) => team.id === param) ? param : "all";
}
