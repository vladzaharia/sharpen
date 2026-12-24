import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
} from "@tanstack/react-router";
import { type ComponentType, lazy } from "react";
import { moduleOn } from "../src/core/module-registry";
import { hostMode } from "../src/hosts";
import { peopleAddress } from "../src/people/address";
import { SetupEntry } from "./apps/office/setup/entry";
import { embedded } from "./client";
import { hostRewrite, installedWindow, syncProductHead } from "./hosts";
import { fromVenue } from "./rinks/address";
import {
  grindPaths,
  HOME_ME,
  labelScanCaseSensitive,
  movedProfile,
  playerPaths,
  rallyRink,
  rallyRinks,
  routePaths,
} from "./routes";
import { gated } from "./sharpening-gate";
import { keepSide } from "./shell/area";
import { browserHistory } from "./shell/history";
import { connectLayers } from "./shell/layers";
import { MissingPage } from "./shell/missing";
import { pageMoves } from "./shell/moves";
import { staysOnPage } from "./shell/page-overlay";
import { sideNow } from "./shell/side-address";
import { followVolume } from "./theme";
import { Crashed } from "./ui";
import {
  NotFound,
  useWorkspace,
  Workspace,
  WorkspacePending,
  WorkspaceRedirect,
} from "./workspace";

export type Search = Record<string, string | undefined>;

/** An address from before, with a guide laid over its page: `?venue=…`. */
const oldGuide =
  (place: string) =>
  ({
    search,
    location,
  }: {
    search: Search;
    location: { pathname: string };
  }) => {
    if (!search.venue) return;
    const beside = fromVenue(search);
    const { guild, team } = search;
    throw redirect({
      to: beside ? location.pathname : place,
      search: beside
        ? { ...beside, pad: undefined }
        : { guild, team, side: undefined },
      replace: true,
    });
  };
const root = createRootRoute({
  // An old name of a side is read as today's before anything is drawn.
  validateSearch: (search: Search): Search =>
    typeof search.side === "string"
      ? { ...search, side: sideNow(search.side) }
      : search,
  // An address that opened My profile beside a page is now the page itself.
  beforeLoad: ({ location }) => {
    const query = new URLSearchParams(location.searchStr);
    const side = query.get("side");
    if (side) query.set("side", sideNow(side));
    const moved = movedProfile(`${location.pathname}?${query}`);
    if (!moved) return;
    throw redirect({
      to: moved.split("?")[0] as typeof HOME_ME,
      search: {
        ...(location.search as Search),
        side: undefined,
        view: undefined,
      },
      replace: true,
    });
  },
  search: { middlewares: [keepSide] },
  component: Workspace,
  notFoundComponent: NotFound,
});
// Only top-level route components participate in router preloading. Nested
// pages suspend through React after setup or their module gate admits them.
const nested = (load: () => Promise<ComponentType>) =>
  lazy(async () => ({ default: await load() }));
const OfficeWeekPage = nested(
  async () => (await import("./apps/office/week")).OfficeWeek,
);
const overview = createRoute({
  getParentRoute: () => root,
  path: "/",
  component: function Landing() {
    return (
      <SetupEntry>
        <OfficeWeekPage />
      </SetupEntry>
    );
  },
});

const dashboard = createRoute({
  getParentRoute: () => root,
  path: "/dashboard",
  component: () => (
    <SetupEntry>
      <OfficeWeekPage />
    </SetupEntry>
  ),
});
const historyPage = createRoute({
  getParentRoute: () => root,
  path: "/sync-history",
  component: lazyRouteComponent(
    () => import("./apps/office/syncs"),
    "SyncHistory",
  ),
});
const sessions = createRoute({
  getParentRoute: () => root,
  path: "/sessions",
  component: gated(
    nested(async () => (await import("./apps/office/sessions/page")).Sessions),
  ),
});
const hollows = createRoute({
  getParentRoute: () => root,
  path: "/hollows",
  component: gated(
    nested(async () => (await import("./apps/sharpening/rings-page")).Rings),
  ),
});
const requests = createRoute({
  getParentRoute: () => root,
  path: "/requests",
  component: gated(
    nested(
      async () => (await import("./apps/sharpening/requests-page")).Requests,
    ),
  ),
});
const settings = createRoute({
  getParentRoute: () => root,
  path: "/settings",
  component: lazyRouteComponent(
    () => import("./apps/office/settings"),
    "SettingsOverview",
  ),
});
const settingsSection = createRoute({
  getParentRoute: () => root,
  path: "/settings/$section",
  component: lazyRouteComponent(
    () => import("./apps/office/settings"),
    "SettingsSection",
  ),
});
const setup = createRoute({
  getParentRoute: () => root,
  path: "/setup",
  component: lazyRouteComponent(
    () => import("./apps/office/setup/page"),
    "SetupPage",
  ),
});
/** An old address of the two pages People replaced goes on before anything is drawn. */
const moved = ({
  location,
}: {
  location: { pathname: string; search: object };
}) => {
  const to = peopleAddress(
    location.pathname,
    new URLSearchParams(
      Object.entries(location.search).map(([key, value]) => [
        key,
        String(value),
      ]),
    ),
  );
  if (!to) return;
  throw redirect({
    to: "/people",
    replace: true,
    search: Object.fromEntries(new URL(to, "http://x").searchParams) as Search,
  });
};
const profiles = createRoute({
  getParentRoute: () => root,
  path: "/profiles",
  beforeLoad: moved,
});
const people = createRoute({
  getParentRoute: () => root,
  path: "/people",
  component: lazyRouteComponent(
    () => import("./apps/office/people"),
    "PeoplePage",
  ),
});
const profile = createRoute({
  getParentRoute: () => root,
  path: "/profile",
  beforeLoad: moved,
  component: lazyRouteComponent(
    () => import("./staff-profile"),
    "PlayerProfile",
  ),
});
// The list stays in place while one team stands beside it.
const teamsFrame = createRoute({
  getParentRoute: () => root,
  id: "teams",
  component: lazyRouteComponent(
    () => import("./apps/office/teams"),
    "TeamsPage",
  ),
});
const teams = createRoute({
  getParentRoute: () => teamsFrame,
  path: "/teams",
});
const games = createRoute({
  getParentRoute: () => root,
  path: "/games",
  component: lazyRouteComponent(
    () => import("./apps/office/games"),
    "GamesPage",
  ),
});
const players = createRoute({
  getParentRoute: () => root,
  path: "/players",
  beforeLoad: moved,
});
const suspensions = createRoute({
  getParentRoute: () => root,
  path: "/suspensions",
  component: lazyRouteComponent(
    () => import("./apps/office/suspensions"),
    "SuspensionsPage",
  ),
});
const league = createRoute({
  getParentRoute: () => root,
  path: "/league",
  // LeaguePage checks availability after the workspace has verified the server and role.
  component: lazyRouteComponent(
    () => import("./apps/office/league"),
    "LeaguePage",
  ),
});
const rules = createRoute({
  getParentRoute: () => root,
  path: "/rules",
  component: lazyRouteComponent(
    () => import("./apps/office/rules-page"),
    "RulesPage",
  ),
});
const season = createRoute({
  getParentRoute: () => root,
  path: "/league/seasons/$seasonId",
  component: lazyRouteComponent(
    () => import("./apps/office/season"),
    "SeasonPage",
  ),
});
/** The list stays in place under an open game. */
const game = createRoute({
  getParentRoute: () => games,
  path: "$gameId",
});
const team = createRoute({
  getParentRoute: () => teamsFrame,
  path: "/teams/$teamId",
});
const labels = createRoute({
  getParentRoute: () => root,
  path: "/labels",
  component: gated(
    nested(async () => (await import("./apps/sharpening/labels-page")).Labels),
  ),
});
const ScannerPage = gated(
  nested(async () => (await import("./apps/sharpening/scan-setup")).Scanner),
);
const grind = createRoute({
  getParentRoute: () => root,
  id: "grind",
  component: lazyRouteComponent(
    () => import("./apps/sharpening/frame"),
    "GrindFrame",
  ),
});
const scan = createRoute({
  getParentRoute: () => grind,
  path: `${routePaths.scan}/`,
  component: ScannerPage,
});
const GrindToolsPage = gated(
  nested(async () => (await import("./apps/sharpening/tools")).GrindTools),
);
const grindPages = Object.values(grindPaths).map((path) =>
  createRoute({
    getParentRoute: () => grind,
    path,
    component: path === grindPaths.walkIn ? ScannerPage : GrindToolsPage,
  }),
);
const eventView = createRoute({
  getParentRoute: () => root,
  path: "/events/$eventId",
  component: gated(
    nested(async () => (await import("./event-view")).EventView),
  ),
});
const labelScan = createRoute({
  getParentRoute: () => grind,
  path: routePaths.labelScan,
  caseSensitive: labelScanCaseSensitive,
  component: ScannerPage,
});
// An address with nothing behind it keeps the frame of its app. The app's own address ends in a
// slash above: only an index is asked before a catch-all, which takes an empty rest too.
const grindMissing = createRoute({
  getParentRoute: () => grind,
  path: `${routePaths.scan}/$`,
  component: MissingPage,
});
const apps = createRoute({
  getParentRoute: () => root,
  path: "/apps",
  component: lazyRouteComponent(() => import("./apps/home/apps"), "MyApps"),
});
/** My profile outside Stride stands in Home's frame. */
const homeMe = createRoute({
  getParentRoute: () => root,
  path: HOME_ME,
  component: lazyRouteComponent(() => import("./apps/home/apps"), "MyApps"),
});
const gameday = createRoute({
  getParentRoute: () => root,
  id: "rally",
  beforeLoad: oldGuide(rallyRinks),
  component: lazyRouteComponent(
    () => import("./apps/gameday/app"),
    "RallyFrame",
  ),
});
const gamedayPage = lazyRouteComponent(
  () => import("./apps/gameday/gameday"),
  "GameDay",
);
const gamedayHome = createRoute({
  getParentRoute: () => gameday,
  path: "/apps/gameday/",
  component: gamedayPage,
});
const gamedayMissing = createRoute({
  getParentRoute: () => gameday,
  path: "/apps/gameday/$",
  component: MissingPage,
});
/** A team view is the file `apps/gameday/views/<view>.tsx`; the entry resolves it by name. */
const gamedayView = createRoute({
  getParentRoute: () => gameday,
  path: "/apps/gameday/team/$view",
  component: gamedayPage,
});
const rallyGuides = lazyRouteComponent(
  () => import("./apps/gameday/rinks"),
  "RinksPage",
);
const gamedayRinks = createRoute({
  getParentRoute: () => gameday,
  path: rallyRinks,
  component: rallyGuides,
});
const gamedayRink = createRoute({
  getParentRoute: () => gameday,
  path: rallyRink,
  component: rallyGuides,
});
const gamedayGame = createRoute({
  getParentRoute: () => gameday,
  path: "/apps/gameday/$gameId",
  component: gamedayPage,
});

/** An app's own route draws its frame once, around all of its pages. */
const stride = createRoute({
  getParentRoute: () => root,
  path: playerPaths.home,
  beforeLoad: oldGuide(playerPaths.rinks),
  component: lazyRouteComponent(
    () => import("./apps/player/app"),
    "StrideFrame",
  ),
});
const playerMissing = createRoute({
  getParentRoute: () => stride,
  path: "$",
  component: MissingPage,
});
type InStride<P> = P extends `${typeof playerPaths.home}${infer Rest}`
  ? Rest extends ""
    ? "/"
    : Rest
  : never;
const playerRoute = <P extends (typeof playerPaths)[keyof typeof playerPaths]>(
  path: P,
  load: () => Promise<Record<string, unknown>>,
  name: string,
) => {
  const needsTeam = [
    playerPaths.games,
    playerPaths.game,
    playerPaths.rules,
    playerPaths.blocked,
    playerPaths.hone,
    playerPaths.person,
    playerPaths.settings,
  ].some((route) => route === path);
  return createRoute({
    getParentRoute: () => stride,
    path: (path.slice(playerPaths.home.length) || "/") as InStride<P>,
    component: lazyRouteComponent(async () => {
      const Page = (await load())[name] as ComponentType;
      return {
        default: function PlayerRoute() {
          const scope = useWorkspace();
          if (
            (needsTeam && !moduleOn(scope, "team")) ||
            (path === playerPaths.sharpening && !moduleOn(scope, "sharpening"))
          ) {
            return (
              <WorkspaceRedirect
                guild={scope.guild}
                to={
                  path === playerPaths.settings
                    ? playerPaths.me
                    : playerPaths.schedule
                }
              />
            );
          }
          return <Page />;
        },
      };
    }),
  });
};
const playerHome = playerRoute(
  playerPaths.home,
  () => import("./apps/player/next"),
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
const playerHone = playerRoute(
  playerPaths.hone,
  () => import("./apps/player/hone"),
  "HonePage",
);
const playerSharpening = playerRoute(
  playerPaths.sharpening,
  () => import("./apps/player/skates"),
  "SharpeningPage",
);
const playerProfile = playerRoute(
  playerPaths.profile,
  () => import("./apps/player/profile"),
  "ProfilePage",
);
const playerMe = playerRoute(
  playerPaths.me,
  () => import("./apps/player/me"),
  "MePage",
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
const playerBlocked = playerRoute(
  playerPaths.blocked,
  () => import("./apps/player/blocked"),
  "BlockedPage",
);
const playerRinks = playerRoute(
  playerPaths.rinks,
  () => import("./apps/player/rinks"),
  "RinksPage",
);
const playerRink = playerRoute(
  playerPaths.rink,
  () => import("./apps/player/rinks"),
  "RinksPage",
);
const playerSettings = playerRoute(
  playerPaths.settings,
  () => import("./apps/player/settings"),
  "SettingsPage",
);

const history = browserHistory();

/** Whether the step under way leaves the page as it is, with only a chooser or menu on or off. */
let overlayStep = false;

export const router = createRouter({
  history,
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
    profiles,
    suspensions,
    profile,
    teamsFrame.addChildren([teams, team]),
    games.addChildren([game]),
    players,
    league,
    season,
    rules,
    labels,
    grind.addChildren([scan, ...grindPages, labelScan, grindMissing]),
    eventView,
    apps,
    homeMe,
    gameday.addChildren([
      gamedayHome,
      gamedayView,
      gamedayRinks,
      gamedayRink,
      gamedayGame,
      gamedayMissing,
    ]),
    stride.addChildren([
      playerHome,
      playerSchedule,
      playerGames,
      playerGame,
      playerHone,
      playerSharpening,
      playerProfile,
      playerMe,
      playerPerson,
      playerSettings,
      playerRules,
      playerRinks,
      playerRink,
      playerBlocked,
      playerMissing,
    ]),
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
  defaultPendingComponent: WorkspacePending,
  defaultPreload: "intent",
  // Each setup step focuses its heading and brings the first choice into view.
  scrollRestoration: ({ location }) =>
    !overlayStep && location.pathname !== "/setup",
  // Chromium's headless shell crashes on a page's transition inside Discord's frame.
  defaultViewTransition: !embedded && pageMoves(history.lastMove),
  rewrite: hostRewrite(new URL(location.href), embedded, installedWindow()),
});

connectLayers(history, router);
router.subscribe("onBeforeLoad", ({ fromLocation, toLocation }) => {
  overlayStep = staysOnPage(fromLocation, toLocation);
});

router.subscribe("onBeforeRouteMount", ({ toLocation }) => {
  followVolume(toLocation.pathname + toLocation.searchStr);
});
if (!embedded && hostMode(location.hostname) === "single")
  router.subscribe("onResolved", ({ toLocation }) => {
    syncProductHead(toLocation.pathname + toLocation.searchStr);
  });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
