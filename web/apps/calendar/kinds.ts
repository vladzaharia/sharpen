import type { CalendarFilters, Category, TeamKind } from "./model";
import { teamKinds } from "./search";

/** What a person picks: a team's plans by their kind, then the rest. */
export type What = TeamKind | Exclude<Category, "team">;
const isTeamKind = (what: What): what is TeamKind =>
  teamKinds.some((kind) => kind === what);

export function pickedKinds({ types, include }: CalendarFilters): What[] {
  return types.flatMap((type): What[] =>
    type === "team" ? (include ?? teamKinds) : [type],
  );
}

export function kindFilters(
  picked: What[],
): Pick<CalendarFilters, "types" | "include"> {
  const team = teamKinds.filter((kind) => picked.includes(kind));
  const rest = picked.filter(
    (what): what is Exclude<What, TeamKind> => !isTeamKind(what),
  );
  return {
    types: [...(team.length ? (["team"] as const) : []), ...rest],
    include: team.length && team.length < teamKinds.length ? team : undefined,
  };
}

/** How many choices are set, as the number on the filter button. */
export function filterCount(filters: CalendarFilters) {
  return (
    (filters.types.length ? 1 : 0) +
    (filters.rinks.length || filters.region ? 1 : 0) +
    (filters.teams.length ? 1 : 0) +
    (filters.mode === "asks" ? 1 : 0)
  );
}

/** What the reader's switch shows chosen. Over unanswered plans only it shows nothing, so that
 * "My plans" can be pressed; the filter button says what holds. */
export const ownView = (mode: CalendarFilters["mode"]) =>
  mode === "asks" ? null : mode;

/** Whether a pick lights a kind of ice that was not lit before. */
export const addsIce = (lit: What[], next: What[]) =>
  next.some(
    (what) =>
      (what === "drop-in" || what === "stick-puck") && !lit.includes(what),
  );
