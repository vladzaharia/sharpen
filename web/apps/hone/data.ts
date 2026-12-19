import { queryOptions } from "@tanstack/react-query";
import type { HoneData, Recap } from "../../../src/team/coaching/view";
import { filmClock as clock } from "../../../src/team/film-facts";
import { get, workspaceKey } from "../../client";
import type { Search } from "../../router";
import { drillBookmark } from "./bookmark";
import type { FilmExample, ReviewReturn } from "./review/model";

export type Screen =
  | "hub"
  | "prep"
  | "scrimmages"
  | "replays"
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

// Only the position and opaque selection go in navigation history. Resolve
// the teaching content again from the current authorized response on return.
export type ReplayReturn = {
  game: string;
  at: number;
  start?: number;
  step?: number;
  read?: string;
};
type Visit = {
  page: Screen;
  game?: string;
  player?: string;
  detail?: string;
  at?: number;
  example?: FilmExample;
  resume?: ReviewReturn;
  bookmark?: ReplayReturn;
};

export function honeEntry(
  { section, game, player, detail, replay }: Search,
  hash = "",
): Visit {
  switch (section) {
    case "scrimmages":
    case "replays":
      return {
        page: section,
        game,
        detail,
        ...(game &&
        replay &&
        /^\d{1,5}(?:\.\d{1,9})?$/.test(replay) &&
        Number(replay) <= 14400
          ? { at: Number(replay) }
          : {}),
      };
    case "review":
    case "players":
      return { page: section, game, player };
    case "team":
    case "scouting":
    case "matchups":
      return { page: section, game };
    case "sessions":
      return { page: section, detail };
    case "library":
      return drillBookmark(hash) ?? { page: section };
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
    | { page: number; detail?: string; fromReview: ReviewReturn }
    | { page: number; detail: string; fromReplay: ReplayReturn }
    | { page: "review" | "scrimmages"; game: string }
    | { page: "scrimmages"; game: string; detail: string; at: number }
    | { page: "review"; example: FilmExample },
): Visit[] {
  if (typeof next === "object" && "fromReplay" in next) {
    const { fromReplay: bookmark, ...drill } = next;
    const last = stack.at(-1);
    if (!last || (last.page !== "replays" && last.page !== "scrimmages"))
      return [...stack, drill];
    return [
      ...stack.slice(0, -1),
      { ...last, game: bookmark.game, at: bookmark.at, bookmark },
      drill,
    ];
  }
  if (typeof next === "object" && "fromReview" in next) {
    const { fromReview, ...drill } = next;
    const visit = stack.at(-1);
    if (!visit) return [drill];
    return [...stack.slice(0, -1), { ...visit, resume: fromReview }, drill];
  }
  if (typeof next === "object" && "at" in next && next.page === "scrimmages") {
    const { game, detail } = next;
    return [...stack.slice(0, -1), { page: "scrimmages", game, detail }, next];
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
