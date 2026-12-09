export function sessionStatus(
  session: { startsAt: number; cancelled?: boolean },
  now = Date.now() / 1000,
): "scheduled" | "complete" | "cancelled" {
  if (session.cancelled) return "cancelled";
  return now >= session.startsAt ? "complete" : "scheduled";
}
