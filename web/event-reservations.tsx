import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { HOLLOW_CHANGE_BADGE, passes, WALK_IN } from "../src/copy";
import { HOLLOW_CATALOG, hollowLabel } from "../src/hollows";
import type { Reservation } from "../src/model";
import { JerseyDisc } from "./brand";
import { type EventRoster, get, workspaceKey } from "./client";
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
    staleTime: 0,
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
  number?: string | null;
};

function Name({ person }: { person: Person }) {
  return (
    <span className="person-name">
      {person.avatar !== undefined && (
        <Avatar
          name={person.name}
          size={28}
          src={
            person.avatar
              ? `/avatars/${person.user_id}/${person.avatar}.png`
              : undefined
          }
        />
      )}
      {person.number && <JerseyDisc number={person.number} size={24} />}
      <span className="person-name__text">{person.name}</span>
    </span>
  );
}

type RowAction = Pick<
  ComponentProps<typeof ReservationRow>,
  "onClick" | "render"
>;

export function BookingRow({
  booking,
  time,
  ...action
}: RowAction & { booking: Reservation & Person; time?: string }) {
  const done = Boolean(booking.completed_at);
  const sharpened = done && booking.outcome !== "not-sharpened";
  const hollow = sharpened
    ? (booking.actual_hollow_id ?? booking.hollow_id)
    : booking.hollow_id;
  const prior =
    booking.hollow_id && booking.hollow_id !== hollow
      ? `Was ${hollowLabel(booking.hollow_id)}`
      : undefined;
  const count =
    sharpened && booking.actual_cycles_per_blade
      ? passes(booking.actual_cycles_per_blade)
      : undefined;
  return (
    <ReservationRow
      {...action}
      slot={booking.slot + 1}
      name={<Name person={booking} />}
      meta={[count, prior, time].filter(Boolean).join(" · ")}
      hollow={<HollowValue id={hollow} catalog={HOLLOW_CATALOG} />}
      status={
        done ? (
          <StatusBadge status={sharpened ? "sharpened" : "not-sharpened"} />
        ) : booking.hollow_change ? (
          <StatusBadge status="in-progress">{HOLLOW_CHANGE_BADGE}</StatusBadge>
        ) : undefined
      }
    />
  );
}

export function WalkInRow({
  work,
  ...action
}: RowAction & { work: EventRoster["walkups"][number] }) {
  return (
    <ReservationRow
      {...action}
      name={<Name person={work} />}
      meta={
        work.passes_per_blade
          ? `${WALK_IN} · ${passes(work.passes_per_blade)}`
          : WALK_IN
      }
      hollow={<HollowValue id={work.hollow_id} catalog={HOLLOW_CATALOG} />}
      status={<StatusBadge status="sharpened" />}
    />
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
          <BookingRow
            booking={r}
            time={
              expanded
                ? when(
                    event.startsAt + r.slot * (event.slotMinutes ?? 5) * 60,
                    event.timeZone,
                  )
                : undefined
            }
            onClick={() => onSelect(r.user_id)}
          />
        </li>
      ))}
      {event.walkups.map((w) => (
        <li key={`walkup:${w.user_id}`}>
          <WalkInRow work={w} onClick={() => onSelect(w.user_id)} />
        </li>
      ))}
    </ul>
  );
}
