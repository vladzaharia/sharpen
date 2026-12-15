import { deviceKey, type Plan, type Snapshot } from "../../../src/mobile/model";
import {
  type CheckRange,
  clashes,
  type Trip,
  tripTimes,
} from "../../../src/mobile/planner";
import type { IceSession } from "../player/api";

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
) {
  const trips = options.filter(({ range }) => !busy?.has(range.id));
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
