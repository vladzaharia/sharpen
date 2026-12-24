// Route paths and matching options, kept free of component imports so tests can load them cheaply.
export const routePaths = {
  scan: "/apps/sharpening",
  labelScan: "/s/$code",
} as const;

export const labelScanCaseSensitive = false;

/** Grind destinations retain the sharpening host, manifest and sign-in return. */
export const grindPaths = {
  walkIn: "/apps/sharpening/walk-in",
  sessions: "/apps/sharpening/sessions",
  schedule: "/apps/sharpening/schedule",
  import: "/apps/sharpening/import",
  history: "/apps/sharpening/history",
  hollows: "/apps/sharpening/hollows",
  requests: "/apps/sharpening/requests",
  labels: "/apps/sharpening/labels",
  reports: "/apps/sharpening/reports",
} as const;

export type GrindPath =
  (typeof grindPaths)[keyof typeof grindPaths] | typeof routePaths.scan;

export function isGrindPath(path: string): path is GrindPath {
  return (
    path === routePaths.scan ||
    Object.values(grindPaths).some((to) => path === to)
  );
}

/** Every address of Grind, one that leads nowhere too. */
export const inGrind = (path: string) =>
  path === routePaths.scan || path.startsWith(`${routePaths.scan}/`);

export {
  HOME_ME,
  movedProfile,
  playerPaths,
} from "../src/core/player-paths.ts";

/** The rink guides inside Rally. Stride's are in `playerPaths`. */
export const rallyRinks = "/apps/gameday/rink-guides";
export const rallyRink = "/apps/gameday/rink-guides/$rink";
