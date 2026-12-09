import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { HOLLOW_CATALOG } from "../src/hollows";
import { type EventRoster, get, workspaceKey } from "./client";
import { JerseyNumber } from "./player";
import { Avatar, Badge, Empty, HollowValue, when } from "./ui";

export function useEventRoster(guild: string, eventId: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: [...workspaceKey(guild), "event-roster", eventId],
    queryFn: ({ signal }) =>
      get<EventRoster>("/api/event-roster", {
        guild,
        values: { event: eventId },
        signal,
      }),
  });
}

export function serviceOrder(reservation: EventRoster["reservations"][number]) {
  if (reservation.completed_at) return 2;
  return reservation.hollow_change ? 1 : 0;
}

export function ReservationRows({
  event,
  expanded = false,
  onSelect,
}: {
  event: EventRoster;
  expanded?: boolean;
  onSelect: (id: string) => void;
}) {
  if (!event.reservations.length && !event.walkups.length)
    return <Empty>No reservations.</Empty>;
  const reservations = [...event.reservations].sort(
    (a, b) => serviceOrder(a) - serviceOrder(b) || a.slot - b.slot,
  );
  return (
    <ul className="record-list reservation-rows" aria-label="Reservations">
      {reservations.map((r) => (
        <li key={r.user_id}>
          <button
            type="button"
            className="record record--link"
            aria-haspopup="dialog"
            onClick={() => onSelect(r.user_id)}
          >
            <Avatar
              name={r.name}
              size={40}
              src={
                r.avatar ? `/avatars/${r.user_id}/${r.avatar}.png` : undefined
              }
            />
            <span className="record-label">
              <strong>
                {r.number && <JerseyNumber number={r.number} />} {r.name}
              </strong>
              <HollowValue id={r.hollow_id} catalog={HOLLOW_CATALOG} />
              {expanded && (
                <span>
                  Slot {r.slot + 1} ·{" "}
                  {when(
                    event.startsAt + r.slot * (event.slotMinutes ?? 5) * 60,
                    event.timeZone,
                  )}{" "}
                  · 2 skates
                </span>
              )}
            </span>
            <Badge
              tone={
                r.completed_at
                  ? "success"
                  : r.hollow_change
                    ? "warning"
                    : "neutral"
              }
            >
              {r.completed_at
                ? r.outcome === "not-sharpened"
                  ? "Not sharpened"
                  : "Complete"
                : r.hollow_change
                  ? "10 passes"
                  : "Reserved"}
            </Badge>
            <ChevronRight size={17} aria-hidden />
          </button>
        </li>
      ))}
      {event.walkups.map((w) => (
        <li key={`walkup:${w.user_id}`}>
          <button
            type="button"
            className="record record--link"
            aria-haspopup="dialog"
            onClick={() => onSelect(w.user_id)}
          >
            <Avatar
              name={w.name}
              size={40}
              src={
                w.avatar ? `/avatars/${w.user_id}/${w.avatar}.png` : undefined
              }
            />
            <span className="record-label">
              <strong>
                {w.number && <JerseyNumber number={w.number} />} {w.name}
              </strong>
              <HollowValue id={w.hollow_id} catalog={HOLLOW_CATALOG} />
            </span>
            <Badge tone="success">Walk-up</Badge>
            <ChevronRight size={17} aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}
