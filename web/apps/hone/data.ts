import { queryOptions } from "@tanstack/react-query";
import type { RouteKind } from "../../../src/team/coaching/study-skating";
import type { HoneData, Recap } from "../../../src/team/coaching/view";
import { filmClock as clock } from "../../../src/team/film-facts";
import { get, workspaceKey } from "../../client";
import type { Filters } from "./learn/types";
import type { FilmExample, ReviewReturn } from "./review/model";

export { honeEntry } from "./links";

export type LearnPage =
  "development" | "goalies" | "path" | "findings" | "coaching" | "watch";
export type Screen =
  | LearnPage
  | "onice"
  | "away"
  | "hub"
  | "focus"
  | "example"
  | "prep"
  | "scrimmages"
  | "ice"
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
  | "privacy"
  | "video"
  | "camera"
  | "date"
  | "reviews"
  | number;

// Only the position and opaque selection go in navigation history. Resolve
// the teaching content again from the current authorized response on return.
export type ReplayReturn = {
  game: string;
  at: number;
  paused?: true;
  start?: number;
  playIndex?: number;
  shift?: number;
  eventFilter?: string;
  chart?: {
    /** Absent for the film alone. */
    mode?: "heat" | "line";
    selection?: number | null;
    followRoute?: true;
  } | null;
  step?: number;
  read?: string;
  study?: string;
  /** How the film was being watched. */
  way?: "film" | "question" | "line" | "heat" | "events";
  angle?: "pano" | "net" | "both";
  rate?: string;
  /** Where a zoomed picture was held: yaw, pitch and field of view. */
  zoom?: import("./replay/lens").Pose;
};
export type Visit = {
  page: Screen;
  game?: string;
  player?: string;
  detail?: string;
  at?: number;
  example?: FilmExample;
  film?: string;
  phase?: number;
  move?: RouteKind;
  role?: "goalie" | "skater";
  resume?: ReviewReturn;
  filters?: Filters;
  bookmark?: ReplayReturn;
  playerView?: boolean;
  /** Arrive in the drawing tool, for this player's clip. Never in an address. */
  draw?: { player: string; clip: string };
  /** A drill that starts as it opens. Never in an address. */
  run?: true;
  resource?: string;
  lesson?: string;
  followMine?: boolean;
  /** The other half of one date: what to do. */
  half?: "do";
  /** What the list of film starts with. Never in an address. */
  list?: "all" | "games" | "scrimmages" | "ice";
  /** A page of old, opened from Reviews. Never in an address. */
  inside?: true;
  /** The clip a date opens on. Never in an address. */
  watch?: string;
};
export type ScrimmageReturn = {
  game: string;
  detail: string;
  resource?: string;
  followMine?: boolean;
};

// A link's filters belong to that visit. A drill can return to its review,
// but a fresh choice from the hub starts with no game, player or setup.
export function honeHistory(
  stack: Visit[],
  next:
    | Screen
    | "back"
    | Visit
    | { fromScrimmage: ScrimmageReturn; destination: Visit }
    | (Visit & { fromReview: ReviewReturn })
    | { page: number | "focus"; detail: string; fromReplay: ReplayReturn }
    | { filter: Filters }
    | { choose: string; recording?: string },
): Visit[] {
  if (typeof next === "object" && "fromScrimmage" in next) {
    const current = stack.at(-1);
    if (current?.page !== "scrimmages" || current.at !== undefined)
      return stack;
    return [
      ...stack.slice(0, -1),
      { ...current, ...next.fromScrimmage },
      next.destination,
    ];
  }
  if (typeof next === "object" && "choose" in next) {
    const last = stack.at(-1);
    if (last?.page !== "focus") return stack;
    const page = { ...last, detail: next.choose };
    if (next.recording) page.game = next.recording;
    else delete page.game;
    return [...stack.slice(0, -1), page];
  }
  if (typeof next === "object" && "filter" in next) {
    const current = stack.at(-1);
    return current
      ? [
          ...stack.slice(0, -1),
          {
            ...current,
            filters: next.filter,
            ...(current.resume && { resume: undefined }),
          },
        ]
      : stack;
  }
  if (typeof next === "object" && "fromReplay" in next) {
    const { fromReplay: position, ...drill } = next;
    const last = stack.at(-1);
    if (!last || (last.page !== "replays" && last.page !== "scrimmages"))
      return [...stack, drill];
    // Keep the selected lesson perspective only while revisiting this recording.
    const study = last.bookmark?.game === position.game && last.bookmark.study;
    const bookmark = study ? { ...position, study } : position;
    return [
      ...stack.slice(0, -1),
      { ...last, game: bookmark.game, at: bookmark.at, bookmark },
      drill,
    ];
  }
  if (typeof next === "object" && "fromReview" in next) {
    const { fromReview, ...target } = next;
    const visit = stack.at(-1);
    if (!visit) return [target];
    return [...stack.slice(0, -1), { ...visit, resume: fromReview }, target];
  }
  if (typeof next === "object" && "at" in next && next.page === "scrimmages") {
    const { game, detail } = next;
    if (stack.at(-1)?.page !== "scrimmages") return [...stack, next];
    return [...stack.slice(0, -1), { page: "scrimmages", game, detail }, next];
  }
  if (typeof next === "object") return [...stack, next];
  if (next === "back") return stack.slice(0, -1);
  return next === "hub" ? [] : [...stack, { page: next }];
}

export type HubData = HoneData & { csrf: string; guildId: string };
export function honeQuery(
  guild: string,
  team: string,
  staff: boolean,
  game?: string,
) {
  return queryOptions({
    queryKey: [
      ...workspaceKey(guild),
      staff ? "gameday" : "player",
      "hone",
      team,
      ...(game ? ["game", game] : []),
    ],
    queryFn: ({ signal }) =>
      get<HubData>(staff ? "/api/gameday/hone" : "/api/player/hone", {
        guild,
        values: { team, ...(game && { game }) },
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
export { dayLabel as when } from "../../../src/core/game-clock";
/** A game in a head: "Wed Dec 9, Northshore", with the score when there is one. */
export const gameHead = (day: string, opponent: string, score?: string) =>
  [day, opponent, score].filter(Boolean).join(", ");
export function iceTime(review: Pick<Recap, "seconds" | "role">) {
  return `${clock(review.seconds)} ${review.role === "goalie" ? "in net" : "on ice"}`;
}
export { clock };
