import { queryOptions } from "@tanstack/react-query";
import type { HoneData, Recap } from "../../../src/team/coaching/view";
import { catalogEntry, summaries } from "../../../src/training/summary";
import { get, workspaceKey } from "../../client";
import type { Search } from "../../router";
import type { FilmExample } from "./review/model";

export type Screen =
  | "hub"
  | "prep"
  | "review"
  | "players"
  | "scouting"
  | "team"
  | "matchups"
  | "skate"
  | "sessions"
  | "plan"
  | "basics"
  | "log"
  | "library"
  | "shared"
  | "video"
  | number;

type Visit = {
  page: Screen;
  game?: string;
  player?: string;
  detail?: string;
  example?: FilmExample;
};

export function honeEntry(
  { section, game, player, detail }: Search,
  hash = "",
): Visit {
  switch (section) {
    case "review":
    case "players":
      return { page: section, game, player };
    case "team":
    case "scouting":
    case "matchups":
      return { page: section, game };
    case "sessions":
      return { page: section, detail };
    case "library": {
      // Bookmarks shared before the library moved to Stride carry a setup.
      const route = /^#?([a-z0-9-]+)(?:\/([1-3][sg]))?$/.exec(hash);
      if (!route) return { page: section };
      const page = summaries.findIndex(
        (_, i) => catalogEntry(i).id === route[1],
      );
      return page < 0 ? { page: section } : { page, detail: route[2] };
    }
    case "prep":
    case "plan":
    case "basics":
    case "log":
    case "shared":
    case "video":
      return { page: section };
    default:
      return section && /^\d{1,3}$/.test(section)
        ? { page: Number(section), detail }
        : { page: "hub" };
  }
}

// A link's filters belong to that visit. A drill can return to its review,
// but a fresh choice from the hub starts with no game, player or setup.
export function honeHistory(
  stack: Visit[],
  next:
    | Screen
    | "back"
    | { page: number | "sessions"; detail: string }
    | { page: "review"; game: string }
    | { page: "review"; example: FilmExample },
): Visit[] {
  if (typeof next === "object") return [...stack, next];
  if (next === "back") return stack.slice(0, -1);
  return next === "hub" ? [] : [...stack, { page: next }];
}

export type HubData = HoneData & { csrf: string; guildId: string };
export function honeQuery(guild: string, team: string, staff: boolean) {
  return queryOptions({
    queryKey: [
      ...workspaceKey(guild),
      staff ? "gameday" : "player",
      "hone",
      team,
    ],
    queryFn: ({ signal }) =>
      get<HubData>(staff ? "/api/gameday/hone" : "/api/player/hone", {
        guild,
        values: { team },
        signal,
      }),
    enabled: !!team,
    staleTime: 0,
    gcTime: 0,
    retry: false as const,
    refetchOnWindowFocus: "always" as const,
    refetchOnMount: "always" as const,
  });
}
export const when = (at: number) =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "America/Los_Angeles",
  }).format(at * 1000);
export function iceTime(review: Pick<Recap, "seconds" | "role">) {
  return `${clock(review.seconds)} ${review.role === "goalie" ? "in net" : "on ice"}`;
}
export function clock(seconds: number) {
  const duration = Math.max(0, Math.round(seconds));
  return `${Math.floor(duration / 60)}:${String(duration % 60).padStart(2, "0")}`;
}
