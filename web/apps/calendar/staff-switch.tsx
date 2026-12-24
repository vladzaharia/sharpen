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
      onChange={(next) =>
        apply({
          ...filters,
          mode: next === "asks" ? "asks" : "mine",
          types: next === "events" ? ["team"] : [],
          include: next === "events" ? ["practice", "event"] : undefined,
        })
      }
    />
  );
}
