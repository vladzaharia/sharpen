import { useQuery, useQueryClient } from "@tanstack/react-query";
import { HOLLOW_CHANGE_BADGE } from "../src/copy";
import { HOLLOW_CATALOG } from "../src/hollows";
import { type EventRoster, get, workspaceKey } from "./client";
import { JerseyNumber } from "./player";
import {
  Avatar,
  Empty,
  HollowValue,
  ReservationRow,
  StatusBadge,
  when,
} from "./ui";

const ROSTER_POLL_MS = 5_000;

/**
 * The roster refreshes on an interval while the tab is visible. After the
 * first load, polls ask for the live read, which the server answers from the
 * Workshop without a Discord call.
 */
export function useEventRoster(guild: string, eventId: string, enabled = true) {
  const client = useQueryClient();
  const queryKey = [...workspaceKey(guild), "event-roster", eventId];
  return useQuery<EventRoster>({
    enabled,
    queryKey,
    refetchInterval: (query) =>
      query.state.data && document.visibilityState === "visible"
        ? ROSTER_POLL_MS
        : false,
    refetchIntervalInBackground: false,
    queryFn: ({ signal }) =>
      get<EventRoster>("/api/event-roster", {
        guild,
        values: client.getQueryData(queryKey)
          ? { event: eventId, live: "1" }
          : { event: eventId },
        signal,
      }),
  });
}

export function serviceOrder(reservation: EventRoster["reservations"][number]) {
  if (reservation.completed_at) return 2;
  return reservation.hollow_change ? 1 : 0;
}

type Person = {
  user_id: string;
  name: string;
  avatar?: string | null;
  number?: string | number | null;
  hollow_id?: string | null;
};

function Name({ person }: { person: Person }) {
  return (
    <span className="person-name">
      <Avatar
        name={person.name}
        size={28}
        src={
          person.avatar
            ? `/avatars/${person.user_id}/${person.avatar}.png`
            : undefined
        }
      />
      {person.number && <JerseyNumber number={String(person.number)} />}
      <span>{person.name}</span>
    </span>
  );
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
          <ReservationRow
            slot={r.slot + 1}
            name={<Name person={r} />}
            meta={
              expanded
                ? `${when(
                    event.startsAt + r.slot * (event.slotMinutes ?? 5) * 60,
                    event.timeZone,
                  )} · 2 skates`
                : undefined
            }
            hollow={<HollowValue id={r.hollow_id} catalog={HOLLOW_CATALOG} />}
            status={
              r.completed_at ? (
                r.outcome === "not-sharpened" ? (
                  <StatusBadge status="not-sharpened" />
                ) : (
                  <StatusBadge status="sharpened">Complete</StatusBadge>
                )
              ) : r.hollow_change ? (
                <StatusBadge status="in-progress">
                  {HOLLOW_CHANGE_BADGE}
                </StatusBadge>
              ) : (
                <StatusBadge status="reserved" />
              )
            }
            onClick={() => onSelect(r.user_id)}
          />
        </li>
      ))}
      {event.walkups.map((w) => (
        <li key={`walkup:${w.user_id}`}>
          <ReservationRow
            slot="+"
            name={<Name person={w} />}
            meta="Walk-up · 2 skates"
            hollow={<HollowValue id={w.hollow_id} catalog={HOLLOW_CATALOG} />}
            status={<StatusBadge status="sharpened">Complete</StatusBadge>}
            onClick={() => onSelect(w.user_id)}
          />
        </li>
      ))}
    </ul>
  );
}
