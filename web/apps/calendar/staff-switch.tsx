import { createContext } from "react";
import { Slab, type SlabOption } from "../../../packages/ui/src/slab";
import { NO_REPLY } from "../../../src/copy";
import { filterCount } from "./kinds";
import type { CalendarFilters } from "./model";

type View = "mine" | "all" | "asks" | "events";

/** Whether the page has the staff's switch, so that its filter has the same choices. */
export const Staff = createContext(false);

const OPTIONS: Record<View, SlabOption<View>> = {
  mine: { value: "mine", label: "My plans" },
  all: { value: "all", label: "All events" },
  asks: { value: "asks", label: NO_REPLY },
  events: { value: "events", label: "Team events" },
};

const view = ({ mode, types, include }: CalendarFilters): View =>
  types.length === 1 && include?.length && !include.includes("game")
    ? "events"
    : mode;

/** What the filter button counts: not what the switch already shows. */
export const staffCount = (filters: CalendarFilters) =>
  filterCount(filters) - (["mine", "all"].includes(view(filters)) ? 0 : 1);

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
    mode: next,
    // Nothing but a team's plans waits for a reply.
    types: next === "asks" ? types.filter((type) => type === "team") : types,
    include,
  };
}

/** A team's staff choose among all plans, what waits for players, and events.
 * Public ice is chosen in the filter, and the first choice then says so. */
export function StaffSwitch({
  filters,
  inFilter,
  apply,
}: {
  /** Among the filter's choices, with public ice beside the plans when there is some. */
  inFilter?: { ice: boolean };
  filters: CalendarFilters;
  apply(next: CalendarFilters): void;
}) {
  const value = view(filters);
  const first: View[] = inFilter?.ice
    ? ["mine", "all"]
    : [value === "all" ? "all" : "mine"];
  return (
    <Slab
      views={!inFilter}
      label={inFilter ? "Whose" : "Show"}
      options={[...first, "asks" as const, "events" as const].map(
        (one) => OPTIONS[one],
      )}
      value={value}
      onChange={(next) => apply(viewFilters(filters, next))}
    />
  );
}
