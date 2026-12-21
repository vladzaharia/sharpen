import { queryOptions } from "@tanstack/react-query";
import type { HoneData, Recap } from "../../../src/team/coaching/view";
import { filmClock as clock } from "../../../src/team/film-facts";
import { get, workspaceKey } from "../../client";
import type { Search } from "../../router";
import { drillBookmark } from "./bookmark";
import type { Filters } from "./learn/types";
import type { FilmExample, ReviewReturn } from "./review/model";

export type LearnPage = "goalies" | "path" | "findings" | "coaching" | "watch";
export type Screen =
  | LearnPage
  | "onice"
  | "away"
  | "hub"
  | "focus"
  | "example"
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
  paused?: true;
  start?: number;
  playIndex?: number;
  shift?: number;
  eventFilter?: string;
  chart?: {
    mode: "heat" | "line";
    selection?: number | null;
    marks: boolean;
    trail: boolean;
    followRoute?: true;
  } | null;
  step?: number;
  read?: string;
  study?: string;
};
export type Visit = {
  page: Screen;
  game?: string;
  player?: string;
  detail?: string;
  at?: number;
  example?: FilmExample;
  resume?: ReviewReturn;
  filters?: Filters;
  bookmark?: ReplayReturn;
  playerView?: boolean;
  resource?: string;
  followMine?: boolean;
};
export type ScrimmageReturn = {
  game: string;
  detail: string;
  resource?: string;
  followMine?: boolean;
};

export function honeEntry(
  { section, game, player, detail, replay }: Search,
  hash = "",
): Visit {
  switch (section) {
    case "example":
      return { page: section, game, detail };
    case "focus": {
      // Only a plain, dated example carries a recording. A team cue, recap,
      // player page or playback cursor has its own independent game context.
      const dated =
        detail && detail !== "team" && detail !== "recap" && !player && !replay;
      return { page: section, detail, ...(dated && game && { game }) };
    }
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
      return { page: section, game };
    case "scouting":
    case "matchups":
      // A saved report has its own club selector. Drop unrelated drill setups.
      return detail && /^[a-f0-9]{16}(?:\.|$)/.test(detail)
        ? { page: section, game, detail }
        : { page: section, game };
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
export { monthDay as when } from "../../../src/core/game-clock";
export function iceTime(review: Pick<Recap, "seconds" | "role">) {
  return `${clock(review.seconds)} ${review.role === "goalie" ? "in net" : "on ice"}`;
}
export { clock };
