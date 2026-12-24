import { Slab } from "../../../packages/ui/src/slab";
import { filterCount } from "./kinds";
import type { CalendarFilters } from "./model";

type View = "all" | "asks" | "events";

const view = ({ mode, types, include }: CalendarFilters): View =>
  types.length === 1 && include?.length && !include.includes("game")
    ? "events"
    : mode === "asks"
      ? "asks"
      : "all";

/** What the filter button counts: not what the switch already shows. */
export const staffCount = (filters: CalendarFilters) =>
  filterCount(filters) - (view(filters) === "all" ? 0 : 1);

/** The filters of a view: the chosen types that it can show are kept. */
export function viewFilters(
  filters: CalendarFilters,
  next: View,
): CalendarFilters {
  // What the events view set itself goes when it is left.
  const left = view(filters) === "events";
  const types = left ? [] : filters.types;
  const include = left ? undefined : filters.include;
  if (next === "events") {
    const kinds = filters.include?.filter((kind) => kind !== "game") ?? [];
    return {
      ...filters,
      mode: "mine",
      types: ["team"],
      include: kinds.length ? kinds : ["practice", "event"],
    };
  }
  return {
    ...filters,
    mode: next === "asks" ? "asks" : "mine",
    // Nothing but a team's plans waits for a reply.
    types: next === "asks" ? types.filter((type) => type === "team") : types,
    include,
  };
}

/** A team's staff choose among all of it, what waits for players, and events. */
export function StaffSwitch({
  filters,
  apply,
}: {
  filters: CalendarFilters;
  apply(next: CalendarFilters): void;
}) {
  return (
    <Slab
      views
      label="Show"
      options={[
        { value: "all", label: "All" },
        { value: "asks", label: "No reply" },
        { value: "events", label: "Events" },
      ]}
      value={view(filters)}
      onChange={(next) => apply(viewFilters(filters, next as View))}
    />
  );
}
