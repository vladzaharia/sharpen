import { Temporal } from "@js-temporal/polyfill";
import type { Search } from "../../router";
import type { CalendarFilters, Category, TeamKind } from "./model";

type Query = Record<string, unknown>;
export const teamKinds: TeamKind[] = ["game", "practice", "event"];
const categories: Category[] = ["team", "stick-puck", "drop-in", "sharpening"];

export function calendarDate(day: unknown) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  try {
    const date = Temporal.PlainDate.from(day);
    if (date.year > 0) return date.toString();
  } catch {
    // An expired date must never carry arbitrary text into a return link.
  }
}

function id(value: unknown) {
  return typeof value === "string" && /^[\w-][.\w-]{0,127}$/.test(value)
    ? value
    : undefined;
}

function ids(value: unknown) {
  if (typeof value !== "string" || value.length > 4096) return [];
  const list = value.split(",");
  return list.length <= 100 && list.every(id) ? [...new Set(list)] : [];
}

/** Only calendar choices travel through a game. A Rally team is a separate,
 * authorized context. Neither an untrusted URL nor a CSS selector is carried. */
export function calendarSelection(search: Query): Search {
  const selection: Search = {};
  const day = calendarDate(search.day);
  if (day) selection.day = day;
  if (search.view === "month" || search.view === "agenda")
    selection.view = search.view;
  if (search.mode === "mine" || search.mode === "all" || search.mode === "asks")
    selection.mode = search.mode;
  const types = ids(search.types);
  if (
    types.length &&
    types.every((type) => categories.includes(type as Category))
  ) {
    selection.types = types.join(",");
    const include = ids(search.include);
    if (
      types.includes("team") &&
      include.length &&
      include.every((kind) => teamKinds.includes(kind as TeamKind))
    )
      selection.include = include.join(",");
  }
  const rinks = ids(search.rinks);
  const teams = ids(search.teams);
  const region = id(search.region);
  if (rinks.length) selection.rinks = rinks.join(",");
  if (teams.length) selection.teams = teams.join(",");
  if (region) selection.region = region;
  return selection;
}

export function calendarSearch(
  date: { day: string; view: string },
  filters: CalendarFilters,
): Search {
  return calendarSelection({
    day: date.day,
    view: date.view,
    mode: filters.mode,
    types: filters.types.join(","),
    include: filters.include?.join(","),
    rinks: filters.rinks.join(","),
    region: filters.region,
    teams: filters.teams.join(","),
  });
}
