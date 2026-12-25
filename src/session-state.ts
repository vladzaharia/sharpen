export function sessionStatus(
  session: { startsAt: number; cancelled?: boolean },
  now = Date.now() / 1000,
): "scheduled" | "complete" | "cancelled" {
  if (session.cancelled) return "cancelled";
  return now >= session.startsAt ? "complete" : "scheduled";
}
/** Players changing hollow arrive at session start. Profiles also retain the
 * nominal slot for the sharpener's work order and the closing deadline. */
export function reservationArrival(
  startsAt: number,
  booking: { hollow_change?: number } & (
    | { starts_at: number }
    | { slot: number }
  ),
  slotMinutes = 5,
): number {
  if (booking.hollow_change) return startsAt;
  return "starts_at" in booking
    ? booking.starts_at
    : startsAt + booking.slot * slotMinutes * 60;
}

export const WORK_GRACE_SECONDS = 30 * 60;
/** How long a settled pair can be put back to waiting. */
export const UNDO_MS = 10 * 60_000;
// Slots run after startsAt, so sharpening stays open until the last slot ends plus a grace period.
export function workEndsAt(session: {
  startsAt: number;
  capacity?: number;
  slotMinutes?: number;
}): number {
  return (
    session.startsAt +
    (session.capacity ?? 1) * (session.slotMinutes ?? 5) * 60 +
    WORK_GRACE_SECONDS
  );
}
export function workOpen(
  session: {
    startsAt: number;
    cancelled?: boolean;
    capacity?: number;
    slotMinutes?: number;
  },
  now = Date.now() / 1000,
): boolean {
  return !session.cancelled && now < workEndsAt(session);
}
/** How many sessions are still to come or running. The page, its chip and the menu say this one. */
export const sessionsAhead = (
  sessions: readonly Parameters<typeof workOpen>[0][],
  now: number,
) => sessions.filter((session) => workOpen(session, now)).length;
type Settled = { completed_at?: number | null };
/** A session can be cancelled while it takes work, unless every pair on it is settled: that one is over. */
export function cancellable(
  session: Parameters<typeof workOpen>[0] & {
    reservations: readonly Settled[];
    walkInPairs?: readonly Settled[];
  },
  now = Date.now() / 1000,
): boolean {
  const pairs = [...session.reservations, ...(session.walkInPairs ?? [])];
  return (
    workOpen(session, now) &&
    !(pairs.length && pairs.every((pair) => pair.completed_at))
  );
}
// One lifecycle for every surface: a started session stays "working" until its work window closes.
export function sessionLifecycle(
  session: Parameters<typeof workOpen>[0],
  now = Date.now() / 1000,
): "scheduled" | "working" | "complete" | "cancelled" {
  const status = sessionStatus(session, now);
  return status === "complete" && workOpen(session, now) ? "working" : status;
}

type EditableSession = {
  description: string;
  startsAt: number;
  capacity: number;
  channelId: string;
  messageId?: string | null;
};

/** Only fields an edit can overwrite, its clock and the publication lock. */
export function sessionEditBase(session: EditableSession, timeZone: string) {
  const { description, startsAt, capacity, channelId, messageId } = session;
  return {
    description,
    startsAt,
    capacity,
    channelId,
    messageId: messageId ?? null,
    timeZone,
  };
}

export function matchesSessionEdit(
  expected: unknown,
  session: EditableSession,
  timeZone: string,
) {
  if (!expected || typeof expected !== "object") return false;
  return Object.entries(sessionEditBase(session, timeZone)).every(
    ([field, value]) => (expected as Record<string, unknown>)[field] === value,
  );
}
