/** The Player app's pages, all under one path. */
export const playerPaths = {
  home: "/apps/player",
  schedule: "/apps/player/schedule",
  games: "/apps/player/games",
  game: "/apps/player/games/$gameId",
  hone: "/apps/player/hone",
  sharpening: "/apps/player/sharpening",
  profile: "/apps/player/profile",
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
  "credits",
  "account",
  "blocked",
  "messages",
  "profile",
  "rink",
];
