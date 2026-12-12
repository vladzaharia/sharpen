import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ComponentProps, type ReactNode, useState } from "react";
import { HOLLOW_CHANGE_BADGE, passes, WALK_IN } from "../src/copy";
import { hollowLabel } from "../src/hollows";
import type { Reservation } from "../src/model";
import { bookingOutcome } from "../src/sharpening/work";
import { JerseyDisc, useChangeMotion } from "./brand";
import { type EventRoster, get, workspaceKey } from "./client";
import { FilterBar, ListRow, RowList } from "./list";
import { Empty, STATUS, StatusBadge, when } from "./ui";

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

type OpenRow = Pick<ComponentProps<typeof ListRow>, "open" | "action">;

function SkateRow({
  person,
  slot,
  meta,
  outcome,
  change,
  ...row
}: OpenRow & {
  person: Person;
  slot?: number;
  meta: string;
  outcome?: ReturnType<typeof bookingOutcome>;
  change?: boolean;
}) {
  const ref = useChangeMotion<HTMLSpanElement>(outcome, "receipt");
  return (
    <ListRow
      {...row}
      lead={<JerseyDisc number={person.number} />}
      name={
        <>
          {person.name}
          <span className="sr-only">
            {person.number && `, jersey ${person.number}`}
            {slot ? `, slot ${slot}` : `, ${WALK_IN}`}
            {outcome
              ? `, ${STATUS[outcome].label}`
              : change
                ? `, ${HOLLOW_CHANGE_BADGE}`
                : ""}
          </span>
        </>
      }
      meta={meta}
      badge={
        outcome ? (
          <span ref={ref}>
            <StatusBadge status={outcome} />
          </span>
        ) : change ? (
          <StatusBadge status="in-progress">{HOLLOW_CHANGE_BADGE}</StatusBadge>
        ) : undefined
      }
    />
  );
}

export function BookingRow({
  booking,
  time,
  ...row
}: OpenRow & { booking: Reservation & Person; time?: string }) {
  const outcome = bookingOutcome(booking);
  const sharpened = outcome === "sharpened";
  const hollow = (sharpened && booking.actual_hollow_id) || booking.hollow_id;
  const meta = [
    hollow && `${hollowLabel(hollow)}${sharpened ? "" : " booked"}`,
    sharpened &&
      booking.actual_cycles_per_blade &&
      passes(booking.actual_cycles_per_blade),
    booking.hollow_id &&
      booking.hollow_id !== hollow &&
      `Was ${hollowLabel(booking.hollow_id)}`,
    time,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <SkateRow
      {...row}
      person={booking}
      slot={booking.slot + 1}
      meta={meta}
      outcome={outcome}
      change={Boolean(booking.hollow_change)}
    />
  );
}

export function WalkInRow({
  work,
  ...row
}: OpenRow & { work: EventRoster["walkups"][number] }) {
  return (
    <SkateRow
      {...row}
      person={work}
      meta={[
        hollowLabel(work.hollow_id),
        work.passes_per_blade && passes(work.passes_per_blade),
        WALK_IN,
      ]
        .filter(Boolean)
        .join(" · ")}
      outcome="sharpened"
    />
  );
}

export function SkateList({
  actions,
  children,
}: {
  actions?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={actions ? "session-skates" : "roster-skates"}>
      <RowList
        label="Reservations"
        cells={{ lead: true, badge: true, action: actions, last: true }}
      >
        {children}
      </RowList>
    </div>
  );
}

export function ReservationRows({
  event,
  expanded = false,
  filters,
  onSelect,
}: {
  event: EventRoster;
  expanded?: boolean;
  filters?: boolean;
  onSelect: (id: string) => void;
}) {
  const [term, setTerm] = useState("");
  const [review, setReview] = useState("all");
  if (!event.reservations.length && !event.walkups.length)
    return <Empty>No reservations.</Empty>;
  const query = term.trim().toLocaleLowerCase();
  const matches = (player: Person) =>
    !query ||
    player.name.toLocaleLowerCase().includes(query) ||
    (!!player.number && `#${player.number}`.includes(query));
  const reservations = event.reservations
    .filter(
      (r) =>
        matches(r) &&
        (review === "all" ||
          Boolean(bookingOutcome(r)) === (review === "reviewed")),
    )
    .sort((a, b) => serviceOrder(a) - serviceOrder(b) || a.slot - b.slot);
  const walkIns = review === "pending" ? [] : event.walkups.filter(matches);
  const open = (id: string) => (
    <button type="button" aria-haspopup="dialog" onClick={() => onSelect(id)} />
  );
  return (
    <>
      {filters && (
        <FilterBar
          search={{
            value: term,
            onChange: setTerm,
            placeholder: "Name or jersey",
          }}
          segment={{
            label: "Review status",
            value: review,
            onChange: setReview,
            options: [
              { value: "all", label: "All" },
              { value: "pending", label: "Pending" },
              { value: "reviewed", label: "Reviewed" },
            ],
          }}
        />
      )}
      {!reservations.length && !walkIns.length ? (
        <Empty>No matches.</Empty>
      ) : (
        <SkateList>
          {reservations.map((r) => {
            const ambiguous = event.reservations.some(
              (other) =>
                other.name === r.name &&
                other.number === r.number &&
                other.user_id !== r.user_id,
            );
            return (
              <BookingRow
                key={r.user_id}
                booking={r}
                time={
                  expanded
                    ? when(
                        event.startsAt + r.slot * event.slotMinutes * 60,
                        event.timeZone,
                      )
                    : ambiguous
                      ? `Slot ${r.slot + 1}`
                      : undefined
                }
                open={open(r.user_id)}
              />
            );
          })}
          {walkIns.map((w) => (
            <WalkInRow
              key={`walkup:${w.user_id}`}
              work={w}
              open={open(w.user_id)}
            />
          ))}
        </SkateList>
      )}
    </>
  );
}
