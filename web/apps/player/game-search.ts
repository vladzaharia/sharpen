import { ALL_SEASONS, LEADERS, MY_SEASON, UPCOMING } from "../../../src/copy";
import type { Search } from "../../router";
import { playerPaths } from "../../routes";
import { calendarSelection } from "../calendar/search";
import type { GamesParams } from "./api";

type Query = Record<string, unknown>;
export type GameOrigin =
  "home" | "games" | "schedule" | "profile" | "sharpening";

// Bound opaque IDs before a read. The server checks the actual team and season.
function id(value: unknown) {
  return typeof value === "string" && /^[\w-][.\w-]{0,127}$/.test(value)
    ? value
    : undefined;
}

export function gamesParams(search: Query): GamesParams {
  const segment =
    search.segment === "leaders" || search.segment === "results"
      ? search.segment
      : "upcoming";
  const team = id(search.team);
  const season =
    segment !== "upcoming" &&
    typeof search.season === "string" &&
    // Only the results stand together.
    (segment === "results" || search.season !== ALL_SEASONS) &&
    /^[\w-][.:\w-]{0,383}$/.test(search.season)
      ? search.season
      : undefined;
  return { segment, ...(team && { team }), ...(season && { season }) };
}

export function gamesSearch(params: GamesParams): Search {
  return {
    ...(params.segment !== "upcoming" && { segment: params.segment }),
    ...(params.team && { team: params.team }),
    ...(params.segment !== "upcoming" &&
      params.season && { season: params.season }),
  };
}

/** The results that stand while the picked list loads; never once it has failed. */
export function keptResults<T extends { segment: string }>(
  data: T | undefined,
  known: T | undefined,
  pending: boolean,
): T | null {
  return data ?? (pending && known?.segment === "results" ? known : null);
}

/** A way back is named after the tab it opens. */
const GAME_LISTS = {
  upcoming: UPCOMING,
  results: "Results",
  leaders: LEADERS,
};

/** Only local, known destinations. A fresh Discord link has no origin. */
export function gameDestination(search: Query) {
  const { origin } = search;
  if (origin === "schedule") {
    return {
      to: playerPaths.schedule,
      label: "Calendar",
      search: calendarSelection(search),
    };
  }
  if (origin === "profile") {
    const personId = id(search.person);
    return personId
      ? {
          to: playerPaths.person,
          params: { personId },
          label: "Profile",
          search: {},
        }
      : { to: playerPaths.profile, label: MY_SEASON, search: {} };
  }
  if (origin === "home")
    return { to: playerPaths.home, label: "Next", search: {} };
  if (origin === "sharpening")
    return { to: playerPaths.sharpening, label: "My skates", search: {} };
  const list = gamesParams(origin === "games" ? search : {});
  return {
    to: playerPaths.games,
    label: GAME_LISTS[list.segment ?? "upcoming"],
    search: origin === "games" ? gamesSearch(list) : {},
  };
}
