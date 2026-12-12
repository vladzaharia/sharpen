import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
} from "@tanstack/react-router";
import { embedded } from "./client";
import { hostRewrite, installedWindow } from "./hosts";
import { queryClient } from "./query-client";
import { labelScanCaseSensitive, playerPaths, routePaths } from "./routes";
import { SetupEntry } from "./setup/entry";
import { gated } from "./sharpening-gate";
import { Crashed } from "./ui";
import { NotFound, teamOverviewQuery, Workspace } from "./workspace";

export type Search = Record<string, string | undefined>;
const root = createRootRoute({
  validateSearch: (search: Search): Search => search,
  component: Workspace,
  notFoundComponent: NotFound,
});
const OverviewPage = lazyRouteComponent(
  () => import("./operations"),
  "Overview",
);
const overview = createRoute({
  getParentRoute: () => root,
  path: "/",
  component: function Landing() {
    return (
      <SetupEntry>
        <OverviewPage />
      </SetupEntry>
    );
  },
});

const dashboard = createRoute({
  getParentRoute: () => root,
  path: "/dashboard",
  component: () => (
    <SetupEntry>
      <OverviewPage />
    </SetupEntry>
  ),
});
const historyPage = createRoute({
  getParentRoute: () => root,
  path: "/sync-history",
  component: lazyRouteComponent(() => import("./sync-history"), "SyncHistory"),
});
const sessions = createRoute({
  getParentRoute: () => root,
  path: "/sessions",
  component: gated(
    lazyRouteComponent(() => import("./operations"), "Sessions"),
  ),
});
const hollows = createRoute({
  getParentRoute: () => root,
  path: "/hollows",
  component: gated(lazyRouteComponent(() => import("./equipment"), "Hollows")),
});
const requests = createRoute({
  getParentRoute: () => root,
  path: "/requests",
  component: gated(lazyRouteComponent(() => import("./equipment"), "Requests")),
});
const settings = createRoute({
  getParentRoute: () => root,
  path: "/settings",
  component: lazyRouteComponent(
    () => import("./settings/page"),
    "SettingsOverview",
  ),
});
const settingsSection = createRoute({
  getParentRoute: () => root,
  path: "/settings/$section",
  component: lazyRouteComponent(
    () => import("./settings/page"),
    "SettingsSection",
  ),
});
const setup = createRoute({
  getParentRoute: () => root,
  path: "/setup",
  component: lazyRouteComponent(() => import("./setup/page"), "SetupPage"),
});
const people = createRoute({
  getParentRoute: () => root,
  path: "/profiles",
  component: lazyRouteComponent(() => import("./people"), "People"),
});
const profile = createRoute({
  getParentRoute: () => root,
  path: "/profile",
  component: lazyRouteComponent(() => import("./people"), "PlayerProfile"),
});
const teams = createRoute({
  getParentRoute: () => root,
  path: "/teams",
  component: lazyRouteComponent(() => import("./teams"), "TeamsPage"),
});
const games = createRoute({
  getParentRoute: () => root,
  path: "/games",
  component: lazyRouteComponent(() => import("./team/games"), "GamesPage"),
});
const players = createRoute({
  getParentRoute: () => root,
  path: "/players",
  component: lazyRouteComponent(() => import("./team/players"), "PlayersPage"),
});
const league = createRoute({
  getParentRoute: () => root,
  path: "/league",
  // No team's league source has a League page: Teams opens before this page loads.
  beforeLoad: async ({ search }) => {
    const guild = search.guild;
    if (!guild) return;
    const overview = await queryClient
      .ensureQueryData(teamOverviewQuery(guild))
      .catch(() => null);
    if (overview?.league === false)
      throw redirect({ to: "/teams", search, replace: true });
  },
  component: lazyRouteComponent(() => import("./team/league"), "LeaguePage"),
});
const rules = createRoute({
  getParentRoute: () => root,
  path: "/rules",
  component: lazyRouteComponent(() => import("./team/rules"), "RulesPage"),
});
const season = createRoute({
  getParentRoute: () => root,
  path: "/league/seasons/$seasonId",
  component: lazyRouteComponent(() => import("./team/season"), "SeasonPage"),
});
const game = createRoute({
  getParentRoute: () => root,
  path: "/games/$gameId",
  component: lazyRouteComponent(() => import("./team/game"), "GamePage"),
});
const team = createRoute({
  getParentRoute: () => root,
  path: "/teams/$teamId",
  component: lazyRouteComponent(() => import("./team/team"), "TeamPage"),
});
const labels = createRoute({
  getParentRoute: () => root,
  path: "/labels",
  component: gated(lazyRouteComponent(() => import("./labels"), "Labels")),
});
const scan = createRoute({
  getParentRoute: () => root,
  path: routePaths.scan,
  component: gated(
    lazyRouteComponent(() => import("./apps/sharpening/scan-setup"), "Scanner"),
  ),
});
const eventView = createRoute({
  getParentRoute: () => root,
  path: "/events/$eventId",
  component: lazyRouteComponent(() => import("./event-view"), "EventView"),
});
const labelScan = createRoute({
  getParentRoute: () => root,
  path: routePaths.labelScan,
  caseSensitive: labelScanCaseSensitive,
  component: gated(
    lazyRouteComponent(() => import("./apps/sharpening/scan-setup"), "Scanner"),
  ),
});
const apps = createRoute({
  getParentRoute: () => root,
  path: "/apps",
  component: lazyRouteComponent(() => import("./apps/launcher"), "Launcher"),
});
const gameday = createRoute({
  getParentRoute: () => root,
  path: "/apps/gameday",
  component: lazyRouteComponent(
    () => import("./apps/gameday/gameday"),
    "GameDay",
  ),
});
/** A team view is the file `apps/gameday/views/<view>.tsx`; the entry resolves it by name. */
const gamedayView = createRoute({
  getParentRoute: () => root,
  path: "/apps/gameday/team/$view",
  component: lazyRouteComponent(
    () => import("./apps/gameday/gameday"),
    "GameDay",
  ),
});
const gamedayGame = createRoute({
  getParentRoute: () => root,
  path: "/apps/gameday/$gameId",
  component: lazyRouteComponent(
    () => import("./apps/gameday/gameday"),
    "GameDay",
  ),
});

const playerRoute = <P extends (typeof playerPaths)[keyof typeof playerPaths]>(
  path: P,
  load: () => Promise<Record<string, unknown>>,
  name: string,
) =>
  createRoute({
    getParentRoute: () => root,
    path,
    component: lazyRouteComponent(load as never, name as never),
  });
const playerHome = playerRoute(
  playerPaths.home,
  () => import("./apps/player/home"),
  "HomePage",
);
const playerSchedule = playerRoute(
  playerPaths.schedule,
  () => import("./apps/player/schedule"),
  "SchedulePage",
);
const playerGames = playerRoute(
  playerPaths.games,
  () => import("./apps/player/games"),
  "GamesPage",
);
const playerGame = playerRoute(
  playerPaths.game,
  () => import("./apps/player/game"),
  "GamePage",
);
const playerSharpening = playerRoute(
  playerPaths.sharpening,
  () => import("./apps/player/sharpening"),
  "SharpeningPage",
);
const playerProfile = playerRoute(
  playerPaths.profile,
  () => import("./apps/player/profile"),
  "ProfilePage",
);
const playerPerson = playerRoute(
  playerPaths.person,
  () => import("./apps/player/profile"),
  "ProfilePage",
);
const playerRules = playerRoute(
  playerPaths.rules,
  () => import("./apps/player/rules"),
  "RulesPage",
);
const playerSettings = playerRoute(
  playerPaths.settings,
  () => import("./apps/player/settings"),
  "SettingsPage",
);

export const router = createRouter({
  routeTree: root.addChildren([
    overview,
    dashboard,
    historyPage,
    sessions,
    hollows,
    requests,
    settings,
    settingsSection,
    setup,
    people,
    profile,
    teams,
    team,
    games,
    players,
    game,
    league,
    season,
    rules,
    labels,
    scan,
    eventView,
    labelScan,
    apps,
    gameday,
    gamedayView,
    gamedayGame,
    playerHome,
    playerSchedule,
    playerGames,
    playerGame,
    playerSharpening,
    playerProfile,
    playerPerson,
    playerSettings,
    playerRules,
  ]),
  // Discord snowflakes must remain strings, including when passed in a URL.
  parseSearch: (value) => Object.fromEntries(new URLSearchParams(value)),
  stringifySearch: (values: Search) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(values))
      if (value !== undefined) query.set(key, value);
    return query.size ? `?${query}` : "";
  },
  defaultErrorComponent: Crashed,
  defaultPreload: "intent",
  scrollRestoration: true,
  rewrite: hostRewrite(new URL(location.href), embedded, installedWindow()),
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
