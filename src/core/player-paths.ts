/** My profile outside Stride, beside My apps. */
export const HOME_ME = "/apps/me";

/** The Player app's pages, all under one path. */
export const playerPaths = {
  home: "/apps/player",
  schedule: "/apps/player/schedule",
  games: "/apps/player/games",
  game: "/apps/player/games/$gameId",
  hone: "/apps/player/hone",
  sharpening: "/apps/player/sharpening",
  profile: "/apps/player/profile",
  me: "/apps/player/me",
  person: "/apps/player/players/$personId",
  settings: "/apps/player/settings",
  rinks: "/apps/player/rink-guides",
  rink: "/apps/player/rink-guides/$rink",
  rules: "/apps/player/rules",
  blocked: "/apps/player/blocked",
} as const;

/** What opens beside a page of the Player app: the first part of the `side` field. */
export const playerSides = [
  "settings",
  "sub-requests",
  "reminders",
  "duties",
  "trips",
  "credits",
  "account",
  "blocked",
  "hone-privacy",
  "messages",
  "kit",
  "rink",
];

/** Where an address that opened My profile beside a page leads now, else undefined. */
export function movedProfile(full: string) {
  // Joined, not resolved: a path that begins with two slashes is a path, not a host.
  const url = new URL(`https://sharpen.invalid${full}`);
  const { pathname: path, searchParams: query } = url;
  const stride =
    path === playerPaths.home || path.startsWith(`${playerPaths.home}/`);
  const to =
    query.get("side") === "profile" && (stride || path === "/apps")
      ? stride
        ? playerPaths.me
        : HOME_ME
      : path === playerPaths.profile && query.get("view") === "profile"
        ? playerPaths.me
        : undefined;
  if (!to) return;
  query.delete("side");
  query.delete("view");
  if (to === HOME_ME) query.delete("from");
  return to + url.search;
}
/** The same beside a page of Rally. */
export const rallySides = [
  "settings",
  "sub-requests",
  "reminders",
  "trips",
  "credits",
  "blocked",
  "rink",
  "subs",
  "find-sub",
  "player",
  "notices",
];
/** The same beside a page of Front Office. */
export const officeSides = ["person", "record", "league", "ring"];
/** The same beside a page of Grind. */
export const grindSides = ["find", "ring"];
