import { hostMode, internalPath, ownerOf, publicUrl } from "../hosts.ts";
import {
  grindSides,
  movedProfile,
  officeSides,
  playerPaths,
  playerSides,
  rallySides,
} from "./player-paths.ts";

// Only navigation belongs in a copied link. In particular, never carry session
// handoffs, Discord context, widget identifiers or an action into another app.
const selectors = new Set([
  "guild",
  "team",
  "teams",
  "day",
  "view",
  "mode",
  "types",
  "include",
  "rinks",
  "region",
  "game",
  "origin",
  "tab",
  "season",
  "segment",
  "line",
  "detail",
  "show",
  "place",
  "attendance",
  "replies",
  "event",
  "order",
  "player",
  "position",
  "kind",
  "person",
  "suspension",
  "section",
  "subject",
  "topic",
  "phase",
  "move",
  "role",
  "lesson",
  "replay",
  "perspective",
  "rule",
  "q",
  "set",
  "preference",
  "kit",
  "trip",
]);

const playerPages = new Set<string>(Object.values(playerPaths));
const rallyTeam =
  /^\/apps\/gameday\/team\/(?:calendar|players|subs|rules|blocked|settings|add-player|find-sub|discipline|hone)$/;

const staffSelectors = new Set([
  "id",
  "part",
  "step",
  "session",
  "reservation",
  "source",
  "by",
  "status",
  "change",
  "range",
  "batch",
  "registered",
  "offset",
  "page",
]);

function sharingApp(path: string, search: string) {
  if (
    playerPages.has(path) ||
    /^\/apps\/player\/(?:games|players|rink-guides)\/[\w-]{1,100}$/.test(path)
  )
    return "player";
  if (
    rallyTeam.test(path) ||
    /^\/apps\/gameday(?:(?:\/rink-guides)?\/[\w-]{1,100})?$/.test(path)
  )
    return "gameday";
  const owner = ownerOf(path + search);
  // Exclude printed scan URLs and the platform operator console.
  if (owner === "admin" && !path.startsWith("/platform")) return "dashboard";
  if (owner === "sharpening" && path.startsWith("/apps/")) return owner;
}

const SIDES: { [app: string]: string[] } = {
  player: playerSides,
  gameday: rallySides,
  sharpening: grindSides,
  dashboard: officeSides,
};
/** What stood open beside: only a side there is, written as one. */
const isSide = (app: string, value: string) =>
  /^[a-z]+(?:-[a-z]+)*(?:\/[\w-]{1,100}){0,4}$/.test(value) &&
  !!SIDES[app]?.includes(value.split("/")[0] ?? "");

/** The public Rally game URL is a bare UUID, while sign-in and the router
 * use the full path. Installed web apps may also be on a legacy origin. */
export function devicePage(here: URL) {
  let current = internalPath(here);
  // Old addresses of one's own profile: its page in Stride.
  const own = current === "/profile" && !here.searchParams.has("id");
  const moved = movedProfile(current + here.search);
  if (moved) {
    here = new URL(moved, here);
    current = here.pathname;
  }
  const path = own ? playerPaths.me : current;
  const app = sharingApp(path, here.search);
  if (!app) return;
  const staff = app === "dashboard" || app === "sharpening";
  const query = new URLSearchParams();
  for (const [key, value] of here.searchParams) {
    const labelFilter =
      key === "state" &&
      path.endsWith("/labels") &&
      ["assigned", "unassigned", "revoked"].includes(value);
    if (
      !labelFilter &&
      !selectors.has(key) &&
      !(staff && staffSelectors.has(key)) &&
      !(key === "side" && isSide(app, value)) &&
      !(key === "skates" && value === "history")
    )
      continue;
    if (query.has(key)) return;
    query.set(key, value);
  }
  const next = query.size ? `${path}?${query}` : path;
  const href = new URL(publicUrl(next, here.origin), here.origin).href;
  return { app, next, href } as const;
}

export const mobileBrowser = (userAgent: string) =>
  /Android|iPhone|iPad|iPod|Macintosh.*Mobile\//i.test(userAgent);

/** Safari supplies its own Open banner. Android needs an explicit tap
 * when a browser already on the same site keeps a link in the tab. */
export function openInApp(here: URL, userAgent: string) {
  if (!/Android/i.test(userAgent) || hostMode(here.hostname) !== "production")
    return;
  const page = devicePage(here);
  if (
    !page ||
    (page.app !== "player" && page.app !== "gameday") ||
    page.next.length > 300
  )
    return;
  const app = page.app === "player" ? "stride" : "rally";
  const target = new URL(page.href);
  return {
    app: page.app,
    href: `intent://${target.host}${target.pathname}${target.search}#Intent;scheme=https;package=here.sharpen.${app};S.browser_fallback_url=${encodeURIComponent(page.href)};end`,
  };
}
