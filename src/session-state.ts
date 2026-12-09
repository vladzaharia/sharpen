export function sessionStatus(
  session: { startsAt: number; cancelled?: boolean },
  now = Date.now() / 1000,
): "scheduled" | "complete" | "cancelled" {
  if (session.cancelled) return "cancelled";
  return now >= session.startsAt ? "complete" : "scheduled";
}
export const WORK_GRACE_SECONDS = 30 * 60;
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
