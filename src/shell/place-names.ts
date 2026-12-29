import {
  GAME_FILM,
  GAME_FOCUS,
  GAME_PREP,
  GOALIE_TRAINING,
  GROUP_PLAN,
  MANAGE_FILM,
  MY_FOCUS,
  MY_PLAN,
  OPEN_ICE,
  REVIEWED_CLIPS,
  REVIEWS,
  SCOUTING,
  SCRIMMAGES,
  SHARED_PLANS,
  SKILL_PLAN,
  TRAINING_TITLES,
} from "../copy.ts";
import { APP_NAMES, type Product } from "../core/app-names.ts";
import { playerPaths } from "../core/player-paths.ts";

/** The words of the menus for the places that an address alone can tell, for the time in which
 * nothing else is known. The service worker reads them too; `test/place-names.test.ts` holds them to
 * the menus. */
const PLAYER: Record<string, string> = {
  [playerPaths.home]: "Next",
  [playerPaths.settings]: "Next",
  [playerPaths.blocked]: "Next",
  [playerPaths.schedule]: "Calendar",
  [playerPaths.games]: "Upcoming",
  [playerPaths.hone]: "Training",
  [playerPaths.sharpening]: "My skates",
  [playerPaths.profile]: "My season",
  [playerPaths.me]: "My profile",
  [playerPaths.rinks]: "Rink guides",
  [playerPaths.rules]: "Rulebook",
};
const KITS: Record<string, string> = {
  bag: "Pack my bag",
  rink: "At the rink",
};
const SEGMENTS: Record<string, string> = {
  results: "Results",
  leaders: "Leaders",
};
const RALLY: Record<string, string> = {
  "": "Next",
  "/team/calendar": "Calendar",
  "/team/season": "Season",
  "/team/events": "Team events",
  "/team/duties": "Duties",
  "/team/rules": "Rulebook",
  "/team/players": "Players",
  "/team/add-player": "Players",
  "/team/games": "Calendar",
  "/team/discipline": "Suspensions",
  "/team/find-sub": "Find sub",
  "/team/subs": "Subs",
  "/team/blocked": "Blocked people",
  "/team/hone": "Training",
  "/team/settings": "Settings",
  "/rink-guides": "Rink guides",
};
const TABS: Record<string, string> = {
  lineup: "Lineup",
  roll: "Roll call",
  after: "Wrap-up",
};
const GRIND: Record<string, string> = {
  "": "Tonight’s session",
  "/walk-in": "Walk-in",
  "/requests": "Hollow requests",
  "/hollows": "Hollows",
  "/labels": "Labels",
  "/sessions": "Sessions",
  "/schedule": "Sessions",
  "/import": "Sessions",
  "/history": "Sessions",
  "/reports": "Reports",
};
const OFFICE: Record<string, string> = {
  "/": "This week",
  "/dashboard": "This week",
  "/setup": "Setup",
  "/platform": "Servers",
  "/platform/accounts": "Accounts",
  "/platform/apps": "App versions",
  "/platform/film": "Film",
  "/platform/audit": "Audit",
  "/platform/promotion": "Promotions",
  "/platform/reports": "Complaints",
  "/platform/deletions": "Deletion requests",
  "/games": "Games",
  "/league": "League",
  "/sync-history": "Sync history",
  "/rules": "Rulebook",
  "/people": "People",
  "/players": "People",
  "/suspensions": "Suspensions",
  "/profiles": "People",
  "/teams": "Teams",
  "/sessions": "Sessions",
  "/hollows": "Hollows",
  "/requests": "Hollow requests",
  "/labels": "Labels",
  "/settings": "Settings",
  "/settings/roles": "Roles",
  "/settings/channels": "Channels",
  "/settings/time": "Time zone and quiet hours",
  "/settings/teams": "League and messages",
  "/settings/teams/league": "League and rinks",
  "/settings/teams/rulebooks": "Rulebooks",
  "/settings/teams/defaults": "Team defaults",
  "/settings/teams/messages": "Messages",
  "/settings/sharpening": "Sharpening",
  "/settings/sharpening/booking": "Bookings",
  "/settings/sharpening/posts": "Session posts",
  "/settings/sharpening/equipment": "Equipment",
  "/settings/offers": "Offers",
  "/settings/ice-times": "Ice times",
  "/settings/ice-times/rinks": "Area and rinks",
  "/settings/ice-times/posts": "Weekly posts",
};
/** A page about one of its kind, which only its own heading can name. */
const ONE: [RegExp, string][] = [
  [/^\/games\/./, "Game"],
  [/^\/teams\/./, "Team"],
  [/^\/events\/./, "Session"],
  [/^\/league\/seasons\/./, "Season"],
  [/^\/platform\/servers\/[^/]+\/credits$/, "Credits"],
  [/^\/platform\/servers\/./, "Server"],
  [/^\/platform\/accounts\/./, "Account"],
];

/** A table's own word: a key from the address may be the name of something every object inherits. */
const at = (words: Record<string, string>, key: string) =>
  Object.hasOwn(words, key) ? words[key] : undefined;

function known(app: Product, path: string, search: URLSearchParams) {
  const of = (key: string) => search.get(key) ?? "";
  if (app === "launcher")
    return path === "/apps"
      ? "My apps"
      : path === "/apps/me"
        ? "My profile"
        : undefined;
  if (app === "player") {
    if (path.startsWith(`${playerPaths.games}/`)) return "Game";
    if (path.startsWith(`${playerPaths.rinks}/`)) return "Rink guides";
    if (path.startsWith("/apps/player/players/")) return "Player";
    if (path === playerPaths.schedule)
      return (
        at(KITS, of("kit")) ??
        (of("preference") === "ice" ? "Find ice" : at(PLAYER, path))
      );
    if (path === playerPaths.games)
      return at(SEGMENTS, of("segment")) ?? at(PLAYER, path);
    if (path === playerPaths.profile && of("view") === "team") return "Team";
    return at(PLAYER, path);
  }
  if (app === "gameday") {
    const page = path.replace(/^\/apps\/gameday/, "");
    if (/^\/rink-guides\//.test(page)) return "Rink guides";
    // The team's credits stand at an address of Settings.
    if (page === "/team/settings" && of("tab") === "extra-usage")
      return "Team credits";
    return (
      at(RALLY, page) ??
      (/^\/[^/]+$/.test(page) ? (at(TABS, of("tab")) ?? "Game") : undefined)
    );
  }
  if (app === "sharpening") {
    // A label's own address, which its code opens.
    if (/^\/s\/./i.test(path)) return "Label";
    const page = path.replace(/^\/apps\/sharpening/, "");
    return page === "" && (of("side") === "find" || of("scan") === "find")
      ? "Find player"
      : at(GRIND, page);
  }
  if (app === "dashboard") {
    if (path === "/profile") return of("id") ? "Profile" : "My profile";
    if (path === "/sessions" && of("view") === "reports") return "Reports";
    return (
      at(OFFICE, `${path}/${of("part")}`) ??
      at(OFFICE, path) ??
      ONE.find(([pattern]) => pattern.test(path))?.[1]
    );
  }
}

/** The color of the head that comes. */
export type WaitPaint = "accent" | "teal" | "steel" | "black";
type Head = [name: string, paint: WaitPaint];

const onice: Head = [TRAINING_TITLES.onice, "accent"];
const goalie: Head = [GOALIE_TRAINING, "accent"];

/** The head of a section of the training page, from its address alone. `staff` is Rally, where the
 * captains are, `plain` a team without Hone+, whose goalies have a page of their own. A section
 * that is not here opens the overview. */
function headOf(
  search: URLSearchParams,
  staff: boolean,
  plain: boolean,
): Head | undefined {
  const of = (key: string) => search.get(key) ?? "";
  const net = of("role") === "goalie" || of("detail") === "goalie";
  const ice = plain && (net || of("section") === "goalies") ? goalie : onice;
  const reviews: Head = [REVIEWS, of("half") === "do" ? "teal" : "steel"];
  const heads: Record<string, Head> = {
    onice: ice,
    sessions: onice,
    library: ice,
    basics: onice,
    log: onice,
    goalies: of("detail") === "findings" ? reviews : ice,
    plan: [staff ? GROUP_PLAN : MY_PLAN, "accent"],
    skate: [staff ? GROUP_PLAN : MY_PLAN, "accent"],
    shared: [SHARED_PLANS, "accent"],
    away: [TRAINING_TITLES.away, "teal"],
    development: [SKILL_PLAN, plain ? "black" : "teal"],
    path: plain ? [SKILL_PLAN, "black"] : onice,
    reviews,
    coaching: [REVIEWS, "teal"],
    focus: [staff ? GAME_FOCUS : MY_FOCUS, "teal"],
    ice: [OPEN_ICE, "teal"],
    // With a time in its address the film itself opens, else the list of it under Reviews.
    scrimmages: of("replay")
      ? [GAME_FILM, "black"]
      : of("detail")
        ? [SCRIMMAGES, "teal"]
        : reviews,
    replays: of("replay") ? [GAME_FILM, "black"] : reviews,
    // Only an opponent's clips have a page of their own.
    watch: /^(scout|club)-/.test(of("subject"))
      ? [REVIEWED_CLIPS, "teal"]
      : reviews,
    prep: [staff ? SCOUTING : GAME_PREP, "teal"],
    findings: reviews,
    review: reviews,
    example: reviews,
    film: reviews,
    team: reviews,
    players: reviews,
    scouting: [SCOUTING, "teal"],
    matchups: [SCOUTING, "teal"],
    video: [MANAGE_FILM, "black"],
    camera: ["Behind the net", "teal"],
    // Goes without a name, as the overview does.
    privacy: ["", "teal"],
  };
  // Captains have no log, workouts or skill plan of their own.
  if (staff && ["log", "away", "development"].includes(of("section"))) return;
  return Object.hasOwn(heads, of("section")) ? heads[of("section")] : undefined;
}

/** The training page's section at this address, where the address names one. */
function section(app: Product, path: string, plain = false): Head | undefined {
  const [page = "", query] = path.split("?", 2);
  const clean = page.replace(/(.)\/+$/, "$1");
  const staff = app === "gameday";
  if (
    staff
      ? clean.replace(/^\/apps\/gameday/, "") !== "/team/hone"
      : app !== "player" || clean !== playerPaths.hone
  )
    return;
  return headOf(new URLSearchParams(query), staff, plain);
}

/** What the place at this address is called, or the app where the address does not tell. `path` is
 * the internal path with its query. */
export function placeName(app: Product, path: string, plain = false): string {
  const head = section(app, path, plain);
  if (head?.[0]) return head[0];
  const [page = "", query] = path.split("?", 2);
  return (
    known(app, page.replace(/(.)\/+$/, "$1"), new URLSearchParams(query)) ??
    (app === "launcher" || app === "auth" ? "Sharpen" : APP_NAMES[app])
  );
}

/** What a wait calls the place and its color. The overview goes without a name: a team with Hone+
 * has another word for Training, and the address does not tell. Where it is known that the team has
 * no Hone+, its pages open the overview and wait as it does. */
export function waitHead(app: Product, path: string, plain = false): Head {
  const head = section(app, path, plain);
  if (head && !(plain && head[1] !== "accent" && head[0] !== MANAGE_FILM))
    return head;
  const name = head ? "" : placeName(app, path);
  return [name === "Training" ? "" : name, "accent"];
}

/** The sides of Home, which take a part of a wide page. The first frame leaves them their room, so
 * that the banner does not become narrower once the scripts are in. */
const HOME_SIDES = ["account"];
export function placeBeside(app: Product, path: string): boolean {
  const side = new URLSearchParams(path.split("?", 2)[1]).get("side");
  return app === "launcher" && !!side && HOME_SIDES.includes(side);
}

/** Writes the place into the frame of `index.html` where no server can: a saved page is the same
 * file for every address. */
export const namedFrame = (
  html: string,
  name: string,
  step: number,
  beside = false,
  paint: WaitPaint = "accent",
) =>
  html
    .replace(/(<span class="pending__slab" data-paint=")[^"]*/, `$1${paint}`)
    .replace(
      /<span class="pending__name"[^>]*>[^<]*/,
      `<span class="pending__name" data-run="${step}"${beside ? " data-beside" : ""}>${name}`,
    );
