import { queryOptions } from "@tanstack/react-query";
import type { HoneData, Recap } from "../../../src/team/coaching/view";
import { filmClock as clock } from "../../../src/team/film-facts";
import { get, workspaceKey } from "../../client";
import type { Search } from "../../router";
import { drillBookmark } from "./bookmark";
import type { Filters } from "./learn/types";
import type { FilmExample, ReviewReturn } from "./review/model";

export type LearnPage =
  | "onice"
  | "goalies"
  | "path"
  | "findings"
  | "coaching"
  | "watch";
export type Screen =
  | LearnPage
  | "away"
  | "hub"
  | "prep"
  | "scrimmages"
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

export type Visit = {
  page: Screen;
  game?: string;
  player?: string;
  detail?: string;
  example?: FilmExample;
  resume?: ReviewReturn;
  filters?: Filters;
};

export function honeEntry(
  { section, game, player, detail }: Search,
  hash = "",
): Visit {
  switch (section) {
    case "scrimmages":
      return { page: section, game, detail };
    case "review":
    case "players":
      return { page: section, game, player };
    case "team":
    case "scouting":
    case "matchups":
      return { page: section, game };
    case "onice":
    case "goalies":
    case "path":
    case "findings":
    case "coaching":
    case "watch":
    case "away":
    case "sessions":
      return { page: section, detail };
    case "library":
      return (
        drillBookmark(hash) ??
        (detail === "goalie" ? { page: section, detail } : { page: section })
      );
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
    | Visit
    | { page: number; detail?: string; fromReview: ReviewReturn }
    | { filter: Filters },
): Visit[] {
  if (typeof next === "object" && "filter" in next) {
    const current = stack.at(-1);
    return current
      ? [...stack.slice(0, -1), { ...current, filters: next.filter }]
      : stack;
  }
  if (typeof next === "object" && "fromReview" in next) {
    const { fromReview, ...drill } = next;
    const visit = stack.at(-1);
    if (!visit) return [drill];
    return [...stack.slice(0, -1), { ...visit, resume: fromReview }, drill];
  }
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
export { clock };
