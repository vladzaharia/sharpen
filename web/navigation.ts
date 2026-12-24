import {
  FIELD_LABELS,
  HOLLOW_REQUESTS,
  MODULE_NAMES,
  RULEBOOK,
  SECTION_NAMES,
  SESSION_POSTS,
  SETTING_GROUP_NAMES,
  SETTINGS_SERVER,
  SUSPENSIONS,
  THIS_WEEK,
} from "../src/copy";
import type { StaffGrants } from "../src/core/access";
import {
  type EnabledModules,
  moduleOn,
  offersEnabled,
} from "../src/core/module-registry";
import { OFFERS_LIVE } from "../src/core/offers";
import { officeAccess } from "../src/core/office";
import { inGrind } from "./routes";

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
  to: Page | "/settings/$section";
  section?: Section;
  part?: string;
  view?: "reports";
  /** Found by its name, and listed under no group: it stands behind another entry. */
  under?: boolean;
};
export type NavGroup = {
  label: string;
  items: NavItem[];
  more?: { heading: string; items: NavItem[] };
};
type Navigation = { direct?: NavItem; groups: NavGroup[] };

const home = { to: "/dashboard", label: THIS_WEEK } as const;
const sessions = {
  to: "/sessions",
  label: "Sessions",
} as const;
const people = { to: "/profiles", label: "People" } as const;
const games = { to: "/games", label: "Games" } as const;
const players = { to: "/players", label: "Players" } as const;
const teams = { to: "/teams", label: "Teams" } as const;
const suspended = {
  to: "/suspensions",
  label: SUSPENSIONS,
} as const;
const league = { to: "/league", label: "League" } as const;
/** The parts of League that are found by their own names. */
const leagueParts = [
  { ...league, part: "review", label: "League changes", under: true },
  { ...league, part: "seasons", label: "Seasons", under: true },
  { ...league, part: "upload", label: "Add from a file", under: true },
] as const;
const rules = { to: "/rules", label: RULEBOOK } as const;
export const hollows = {
  to: "/hollows",
  label: "Hollows",
} as const;
export const requests = {
  to: "/requests",
  label: HOLLOW_REQUESTS,
} as const;
const labels = { to: "/labels", label: "Labels" } as const;
export const syncHistory = {
  to: "/sync-history",
  label: "Sync history",
} as const;
const settings = {
  to: "/settings",
  label: "Settings",
} as const;
const section = (section: Section, label: string, part?: string): NavItem => ({
  to: "/settings/$section",
  section,
  label,
  part,
});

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
  // With a league, the history is a tab of League.
  const inLeague = access.teams && !!capabilities?.league;
  if (access.server)
    groups.push({
      label: SETTINGS_SERVER,
      items: [
        settings,
        ...(access.people ? [people] : []),
        inLeague ? { ...syncHistory, under: true } : syncHistory,
      ],
      more: {
        heading: "Discord",
        items: [
          section("roles", SECTION_NAMES.roles),
          section("channels", SECTION_NAMES.channels),
          section("time", FIELD_LABELS.timeZone),
        ],
      },
    });
  // Off, the team list stays: its switch stands on it.
  if (access.server && !access.teams)
    groups.push({ label: MODULE_NAMES.team, items: [teams] });
  if (access.teams)
    groups.push({
      label: MODULE_NAMES.team,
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
          section("teams", "League and rinks", "league"),
          section("teams", "Rulebooks", "rulebooks"),
          section("teams", "Team defaults", "defaults"),
          section("teams", "Messages", "messages"),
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
      });
      if (!access.server) items.push(people);
    }
    const controls: NavItem[] = [];
    if (access.server)
      controls.push(
        section("sharpening", SETTING_GROUP_NAMES.booking, "booking"),
      );
    if (access.server || access.sharpening)
      controls.push(section("sharpening", SESSION_POSTS, "posts"));
    if (access.server) {
      controls.push(section("sharpening", "Equipment", "equipment"));
      if (OFFERS_LIVE && offersEnabled(who))
        controls.push(section("offers", SECTION_NAMES.offers));
    }
    groups.push({
      label: MODULE_NAMES.sharpening,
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
      items: [
        section("ice-times", "Area and rinks", "rinks"),
        section("ice-times", "Weekly posts", "posts"),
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
    return links.find((item) => item.part === part && !item.under) ?? links[0];
  }
  if (pathname === syncHistory.to) {
    const entry = items.find((item) => item.to === "/league" && !item.under);
    if (entry) return entry;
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
      inGrind(pathname) ||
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
