import type { Search } from "../../router";
import { calendarDay, calendarWindow } from "./dates";
import type {
  CalendarFilters,
  CalendarIce,
  CalendarIceFilter,
  CalendarItem,
  CalendarRange,
  CalendarTeam,
  Category,
  IceKind,
  TeamKind,
} from "./model";
import { calendarSelection } from "./search";

export type Choices = {
  teams: CalendarTeam[];
  teamId?: string;
  items: CalendarItem[];
  ice: CalendarIce;
  sharpening?: boolean;
};

/** A team's plan and a sharpening are always the reader's; ice is once they go. */
export const isOwn = (item: CalendarItem) => !isIce(item.kind) || !!item.mine;
export const isIce = (type: string): type is IceKind =>
  type === "drop-in" || type === "stick-puck";
const isTeam = (kind: CalendarItem["kind"]) =>
  !isIce(kind) && kind !== "sharpening";

export function categoriesFor({ teams, items, ice, sharpening }: Choices) {
  const result: Category[] = [];
  // A sub gets a game without a roster or the right to see a team's events.
  if (teams.length || items.some((item) => isTeam(item.kind)))
    result.push("team");
  result.push(...ice.types);
  if (sharpening) result.push("sharpening");
  return result;
}

export function cleared(mode: CalendarFilters["mode"]): CalendarFilters {
  return { mode, types: [], rinks: [], teams: [] };
}

/** What still waits for an answer, the soonest first. */
export const waiting = (items: CalendarItem[], now: number) =>
  items
    .filter((item) => item.asks && item.startsAt > now)
    .sort((a, b) => a.startsAt - b.startsAt);

/** Clear what is set and stay in the same list. With nothing but "No reply" set, leave it. */
export const clearedFrom = (filters: CalendarFilters, narrowed: boolean) =>
  cleared(narrowed ? filters.mode : "mine");

/** Resolve filters against current grants before matching any rows. A stale
 * ice-only filter cannot blank out an otherwise usable team calendar. */
export function calendarFilters(
  search: Search,
  options: Choices,
): CalendarFilters {
  const selection = calendarSelection(search);
  const { teams, teamId, ice } = options;
  const available = categoriesFor(options);
  const types = available.filter((type) =>
    selection.types?.split(",").includes(type),
  );
  const selected = selection.teams?.split(",") ?? [];
  const include = selection.include
    ?.split(",")
    .filter(
      (kind): kind is TeamKind =>
        kind === "game" || kind === "practice" || kind === "event",
    );
  const seesIce = ice.types.length > 0 && (!types.length || types.some(isIce));
  const kinds = types.filter(isIce);
  const region = seesIce
    ? listedRegions(ice, kinds).find((area) => area.id === selection.region)?.id
    : undefined;
  const rinks = seesIce
    ? listedRinks(ice, kinds)
        .filter(
          (rink) =>
            (!region || rink.region === region) &&
            selection.rinks?.split(",").includes(rink.rinkId),
        )
        .map((rink) => rink.rinkId)
    : [];
  const discover = seesIce && (types.some(isIce) || region || rinks.length);
  return {
    mode:
      selection.mode === "asks"
        ? "asks"
        : selection.mode === "all" || (!selection.mode && discover)
          ? "all"
          : "mine",
    types,
    rinks,
    region,
    include: types.includes("team") && include?.length ? include : undefined,
    teams:
      teamId || teams.length < 2
        ? []
        : teams
            .filter((team) => selected.includes(team.id))
            .map((team) => team.id),
  };
}

export function iceFilter(
  range: CalendarRange,
  filters: CalendarFilters,
  ice: CalendarIce,
): CalendarIceFilter {
  const { mode, rinks, region, types } = filters;
  return {
    ...calendarWindow(range),
    mode,
    rinks,
    region,
    types: ice.types.filter((kind) => !types.length || types.includes(kind)),
  };
}

/** Use configured listings even on a day with no sessions. */
export function listedRinks(
  ice: Pick<CalendarIce, "arenas">,
  kinds: IceKind[],
) {
  return ice.arenas.filter(
    (arena) =>
      !kinds.length || arena.listings.some((l) => kinds.includes(l.kind)),
  );
}

export function listedRegions(ice: CalendarIce, kinds: IceKind[]) {
  const present = new Set(listedRinks(ice, kinds).map((rink) => rink.region));
  return ice.regions.filter((area) => present.has(area.id));
}

export function visibleRinks(
  ice: CalendarIce,
  region?: string,
  query = "",
  kinds: IceKind[] = [],
) {
  const regions = new Map(
    ice.regions.map((region) => [region.id, region.name]),
  );
  const normalize = (text: string) =>
    text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const words = normalize(query.trim()).split(/\s+/);
  return listedRinks(ice, kinds).filter((arena) => {
    if (region && arena.region !== region) return false;
    const label = normalize(
      `${arena.name} ${regions.get(arena.region ?? "") ?? ""}`,
    );
    return words.every((word) => label.includes(word));
  });
}

export function calendarRows(
  options: Choices,
  range: CalendarRange,
  filters: CalendarFilters,
  timeZone: string,
  now: number,
  /** The plan that is open. It stays until it is closed, answered or not. */
  keep?: string | null,
) {
  const window = iceFilter(range, filters, options.ice);
  const arenas = new Set(
    visibleRinks(options.ice, filters.region).map((rink) => rink.rinkId),
  );
  const items = [...options.items, ...options.ice.items]
    .filter((item) => {
      if (filters.mode === "asks" && !item.asks && item.key !== keep)
        return false;
      if (isIce(item.kind)) {
        if (filters.mode === "mine" && !item.mine && item.key !== keep)
          return false;
        if (!window.types.includes(item.kind)) return false;
        if (filters.region && (!item.rinkId || !arenas.has(item.rinkId)))
          return false;
        return (
          !filters.rinks.length ||
          (!!item.rinkId && filters.rinks.includes(item.rinkId))
        );
      }
      if (item.kind === "sharpening")
        return (
          options.sharpening &&
          (!filters.types.length || filters.types.includes("sharpening"))
        );
      if (filters.types.length && !filters.types.includes("team")) return false;
      if (filters.include && !filters.include.includes(item.kind as TeamKind))
        return false;
      if (options.teamId && item.teamId !== options.teamId) return false;
      return (
        !filters.teams.length ||
        (!!item.teamId && filters.teams.includes(item.teamId))
      );
    })
    .map((item) => ({
      item,
      day: calendarDay(item.startsAt, item.timeZone ?? timeZone),
    }))
    // By the day each is on where it is, then by the hour.
    .sort(
      (a, b) => a.day.localeCompare(b.day) || a.item.startsAt - b.item.startsAt,
    );
  const byDay = new Map<string, CalendarItem[]>();
  const visible: { item: CalendarItem; day: string }[] = [];
  const seen = new Set<string>();
  for (const { item, day } of items) {
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    const rows = byDay.get(day) ?? [];
    rows.push(item);
    byDay.set(day, rows);
    // Today still owns a link to last night's in-progress game. Never clone a
    // row, move its printed date or carry it into tomorrow before it starts.
    const ongoing =
      day < window.from &&
      range.today === window.from &&
      item.startsAt <= now &&
      item.endsAt != null &&
      item.endsAt > now;
    if (ongoing || (day >= window.from && day <= window.to))
      visible.push({ item, day });
  }
  return { byDay, visible, window };
}

/** Only the visible dates decide the opening mode. The month grid also
 * contains plans outside the agenda, and a failed read is not an empty one. */
export function calendarListing(
  options: Choices,
  range: CalendarRange,
  requested: Search,
  timeZone: string,
  now: number,
  busy = false,
  unavailable = false,
  keep?: string | null,
) {
  const { ice } = options;
  const pending = busy || !!ice.busy;
  function list(filters: CalendarFilters) {
    const rows = calendarRows(options, range, filters, timeZone, now, keep);
    const incomplete =
      unavailable ||
      (typeof ice.unavailable === "function"
        ? ice.unavailable(rows.window)
        : ice.unavailable);
    return { ...rows, filters, pending, incomplete };
  }
  const plans = list(calendarFilters(requested, options));
  if (
    !requested.mode &&
    plans.filters.mode === "mine" &&
    plans.window.types.length &&
    !pending &&
    !plans.incomplete &&
    // The one that a link names does not count as mine.
    !plans.visible.some(({ item }) => !isIce(item.kind) || item.mine)
  )
    return list({ ...plans.filters, mode: "all" });
  return plans;
}
