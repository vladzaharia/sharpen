// Route paths and matching options, kept free of component imports so tests can load them cheaply.
export const routePaths = {
  scan: "/apps/sharpening",
  labelScan: "/s/$code",
} as const;

export const labelScanCaseSensitive = false;

/** The Player app's pages, all under one path. */
export const playerPaths = {
  home: "/apps/player",
  schedule: "/apps/player/schedule",
  games: "/apps/player/games",
  game: "/apps/player/games/$gameId",
  sharpening: "/apps/player/sharpening",
  profile: "/apps/player/profile",
  person: "/apps/player/players/$personId",
  settings: "/apps/player/settings",
  rules: "/apps/player/rules",
} as const;
