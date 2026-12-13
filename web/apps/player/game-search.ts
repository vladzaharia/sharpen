import { Temporal } from "@js-temporal/polyfill";
import type { Search } from "../../router";
import { playerPaths } from "../../routes";
import type { GamesParams } from "./api";

type Query = Record<string, unknown>;
export type GameOrigin =
  | "home"
  | "games"
  | "schedule"
  | "profile"
  | "sharpening";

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

function dayOf(day: unknown) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  try {
    return Temporal.PlainDate.from(day).toString();
  } catch {
    return;
  }
}

/** Only local, known destinations. A fresh Discord link has no origin. */
export function gameDestination(search: Query) {
  const { origin } = search;
  if (origin === "schedule") {
    const day = dayOf(search.day);
    const view =
      search.view === "month" || search.view === "agenda"
        ? search.view
        : undefined;
    return {
      to: playerPaths.schedule,
      label: "Calendar",
      search: { ...(day && { day }), ...(view && { view }) },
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
      : { to: playerPaths.profile, label: "Profile", search: {} };
  }
  if (origin === "home")
    return { to: playerPaths.home, label: "Home", search: {} };
  if (origin === "sharpening")
    return { to: playerPaths.sharpening, label: "Sharpening", search: {} };
  return {
    to: playerPaths.games,
    label: "Games",
    search: origin === "games" ? gamesSearch(gamesParams(search)) : {},
  };
}
