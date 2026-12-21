import { deviceKey, type Plan, type Snapshot } from "../../../src/mobile/model";
import {
  type CheckRange,
  clashes,
  type Trip,
  tripTimes,
} from "../../../src/mobile/planner";
import type { CalendarFilters, CalendarIce, IceKind } from "../calendar/model";
import { listedRinks } from "../calendar/selection";
import type { IceSession } from "../player/api";

export type IceChoice = "all" | IceKind | "goalie" | "skater";
export type IceSearch = { day?: string; choice: IceChoice; rinks: string[] };
export const anyIce: IceSearch = { choice: "all", rinks: [] };

export function searchRinks(
  ice: Pick<CalendarIce, "arenas">,
  choice: IceChoice,
) {
  return listedRinks(
    ice,
    choice === "all" ? [] : [choice === "stick-puck" ? choice : "drop-in"],
  );
}

export function changeIceChoice(
  filter: IceSearch,
  ice: Pick<CalendarIce, "arenas">,
  choice: IceChoice,
): IceSearch {
  const allowed = searchRinks(ice, choice);
  return {
    ...filter,
    choice,
    rinks: filter.rinks.filter((id) => allowed.some((r) => r.rinkId === id)),
  };
}

/** Copy just the public ice selections. Searching never changes the calendar. */
export function calendarIce(
  day: string,
  filters: CalendarFilters,
  ice: CalendarIce,
): IceSearch {
  const kinds = ice.types.filter((k) => filters.types.includes(k));
  const rinks =
    filters.region && !filters.rinks.length
      ? listedRinks(ice, kinds)
          .filter((a) => a.region === filters.region)
          .map((a) => a.rinkId)
      : filters.rinks;
  return {
    day,
    rinks,
    choice: kinds.length === 1 ? (kinds[0] ?? "all") : "all",
  };
}

type Role = IceSession["defaultAs"];
type Candidate = Pick<IceSession, "goingAs" | "as" | "defaultAs" | "kind">;
type Option = { role: Role; range: CheckRange };

/** A single drop-in may work as a skater, a goalie, both, or neither. Only
 * opaque identifiers and trip times may be sent to the phone for a check. */
export function iceTrips(
  session: Candidate,
  plan: Omit<Plan, "include" | "path">,
  trip: Trip,
  window: { start: number; end: number },
  snapshot: Pick<Snapshot, "at" | "plans">,
): Option[] {
  const roles =
    session.kind === "drop-in"
      ? session.goingAs
      : [session.as ?? session.defaultAs];
  return roles.flatMap((role) => {
    const { leave, back } = tripTimes({ role, plan }, trip);
    const range = { id: deviceKey(plan.id, role), start: leave, end: back };
    if (
      leave < Math.max(window.start, snapshot.at) ||
      back > window.end ||
      clashes(range, snapshot.plans)
    )
      return [];
    return [{ role, range }];
  });
}

export function fittingRoles<T extends Candidate>(
  session: T,
  options: Option[],
  busy?: ReadonlySet<string>,
  choice: IceChoice = "all",
) {
  const role = choice === "skater" || choice === "goalie" ? choice : undefined;
  if (choice !== "all" && session.kind !== (role ? "drop-in" : choice)) return;
  const trips = options.filter(
    (option) => (!role || option.role === role) && !busy?.has(option.range.id),
  );
  const roles = trips.map((t) => t.role);
  if (!roles.length) return;
  return {
    trips,
    session:
      session.kind === "drop-in"
        ? {
            ...session,
            goingAs: roles,
            defaultAs: roles.includes(session.defaultAs)
              ? session.defaultAs
              : roles[0],
          }
        : session,
  };
}
