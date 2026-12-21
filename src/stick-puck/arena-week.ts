import { addDays, dayStart } from "./time";
import type { Pack, Rink, RinkStatus, Session, SessionKind } from "./types";

export type ArenaWeek = {
  pack: Pack;
  rink: Rink;
  kind: SessionKind; // sessions are already this kind and its posted groups
  titled: boolean; // the heading carries the kind
  monday: string;
  today: string;
  now: number; // epoch ms; a session that has started shows no spots
  sessions: Session[];
  status: RinkStatus;
  going: Map<string, string[]>; // sessionKey → user ids in joined order
  goalies: Map<string, string[]>; // sessionKey → the subset of going who are in goal (drop-in)
};

/** Whether the arena's rink loaded and is current. */
export const loaded = (week: ArenaWeek) =>
  week.status.fetchedAt !== null && !week.status.stale;

/** The source lists all of the week, none of it yet, or the days through `through`. */
type Horizon =
  | { state: "listed" }
  | { state: "not-listed" }
  | { state: "partial"; through: string };

export function horizonOf(
  status: Pick<RinkStatus, "listedTo">,
  monday: string,
  today: string,
): Horizon {
  const { listedTo } = status;
  if (listedTo === undefined) return { state: "listed" };
  const sunday = addDays(monday, 6);
  if (listedTo >= sunday) return { state: "listed" };
  // A healthy source whose cutoff has passed during the current week still shows its stored sessions.
  if (today >= monday && today <= sunday && listedTo < today)
    return { state: "listed" };
  return listedTo < monday
    ? { state: "not-listed" }
    : { state: "partial", through: listedTo };
}

/** The feed retains cached rows past a shortened listing. Only offer sessions within the listing. */
export function listedSessions(
  week: ArenaWeek,
  horizon = horizonOf(week.status, week.monday, week.today),
): Session[] {
  if (horizon.state === "not-listed") return [];
  const end =
    horizon.state === "partial"
      ? dayStart(addDays(horizon.through, 1), week.pack.timeZone)
      : Infinity;
  return week.sessions.filter(
    (session) => session.rinkId === week.rink.id && session.startsAt < end,
  );
}

type SessionTime = Pick<Session, "startsAt" | "endsAt"> & {
  surface?: string | null;
};

export const compareSessions = (a: SessionTime, b: SessionTime) =>
  a.startsAt - b.startsAt ||
  a.endsAt - b.endsAt ||
  (a.surface ?? "").localeCompare(b.surface ?? "");

/** A missing count says nothing about availability. Only a published zero
 * closes a position. Stick and Puck has a single, unpositioned count. */
export function availableRoles(
  session: Pick<Session, "kind" | "spots" | "goalies">,
) {
  const roles: ("skater" | "goalie")[] = [];
  if (session.spots?.left !== 0) roles.push("skater");
  if (session.kind === "drop-in" && session.goalies?.left !== 0)
    roles.push("goalie");
  return roles;
}

/** The original rink feed state refers to the main (skater) count. */
export type IceTimeState = "open" | "started" | "full";

export function pickState(session: Session, now: number): IceTimeState {
  if (session.startsAt * 1000 <= now) return "started";
  return session.spots?.left === 0 ? "full" : "open";
}
