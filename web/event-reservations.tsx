import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ComponentProps, type ReactNode, useState } from "react";
import { HOLLOW_CHANGE_BADGE, passes, WALK_IN } from "../src/copy";
import { clock } from "../src/core/game-clock";
import { hollowLabel } from "../src/hollows";
import type { Reservation } from "../src/model";
import { reservationArrival } from "../src/session-state";
import { bookingOutcome } from "../src/sharpening/work";
import { matchingSkates } from "./apps/sharpening/roster";
import { JerseyDisc, SegmentTime, useChangeMotion } from "./brand";
import { ApiError, type EventRoster, get, workspaceKey } from "./client";
import { FilterBar, ListRow, RowList } from "./list";
import { ROSTER_POLL_MS } from "./poll";
import { Button, Empty, STATUS, StatusBadge, when } from "./ui";

/** A failed refresh can leave a draft visible, never a revoked read. */
export function canRetainWork(error: unknown) {
  return (
    !(error instanceof ApiError) ||
    error.status >= 500 ||
    error.status === 408 ||
    error.status === 429
  );
}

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

type Person = {
  user_id: string;
  name: string;
  avatar?: string | null;
  number?: string | null;
};

/** Keep a duplicate distinguishable even when a filter hides its namesake. */
export function skateQualifier(event: EventRoster, person: Person) {
  const same = (other: Person) =>
    other.user_id !== person.user_id &&
    other.name.trim().toLocaleLowerCase() ===
      person.name.trim().toLocaleLowerCase() &&
    (other.number ?? "") === (person.number ?? "");
  const reservation = event.reservations.find(
    (r) => r.user_id === person.user_id,
  );
  const walkIns = [...event.walkups, ...event.walkIns];
  if (reservation)
    return event.reservations.some(same) || walkIns.some(same)
      ? `Slot ${reservation.slot + 1}`
      : undefined;
  const index = walkIns.findIndex((w) => w.user_id === person.user_id);
  if (index >= 0)
    return walkIns.some(same) ? `${WALK_IN} ${index + 1}` : WALK_IN;
}

type OpenRow = Pick<ComponentProps<typeof ListRow>, "open" | "action"> & {
  roster?: boolean;
  upNext?: { at: number; time: string };
};

function SkateRow({
  person,
  slot,
  meta,
  outcome,
  change,
  hollow,
  roster,
  qualifier,
  upNext,
  ...row
}: OpenRow & {
  person: Person;
  slot?: number;
  hollow?: string;
  qualifier?: string;
  meta: string;
  outcome?: ReturnType<typeof bookingOutcome>;
  change?: boolean;
}) {
  const ref = useChangeMotion<HTMLSpanElement>(outcome, "receipt");
  const size = useChangeMotion<HTMLSpanElement>(hollow, "receipt");
  const label = hollow && hollowLabel(hollow).replace('"', "″");
  return (
    <ListRow
      {...row}
      className={upNext ? "grind-next-row" : undefined}
      tour={upNext ? "grind-next" : undefined}
      action={roster ? <span ref={size}>{label}</span> : row.action}
      lead={<JerseyDisc number={person.number} />}
      name={
        <>
          {person.name}
          <span className="sr-only">
            {upNext && `, arrives at ${upNext.time}`}
            {person.number && `, jersey ${person.number}`}
            {slot ? `, slot ${slot}` : `, ${qualifier ?? WALK_IN}`}
            {roster &&
              label &&
              `, ${outcome === "sharpened" ? "actual " : slot ? "booked " : ""}${label}`}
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
        upNext || outcome || change ? (
          <>
            {upNext && (
              <SegmentTime
                time={upNext.time}
                size="compact"
                dateTime={new Date(upNext.at * 1000).toISOString()}
              />
            )}
            {outcome ? (
              <span ref={ref}>
                <StatusBadge status={outcome} />
              </span>
            ) : change ? (
              <StatusBadge status="in-progress">
                {HOLLOW_CHANGE_BADGE}
              </StatusBadge>
            ) : null}
          </>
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
    !row.roster &&
      hollow &&
      `${hollowLabel(hollow)}${sharpened ? "" : " booked"}`,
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
      hollow={hollow}
      slot={booking.slot + 1}
      meta={meta}
      outcome={outcome}
      change={Boolean(booking.hollow_change)}
    />
  );
}

export function WalkInRow({
  work,
  qualifier = WALK_IN,
  ...row
}: OpenRow & { work: EventRoster["walkups"][number]; qualifier?: string }) {
  return (
    <SkateRow
      {...row}
      person={work}
      hollow={work.hollow_id}
      qualifier={qualifier}
      meta={[
        !row.roster && hollowLabel(work.hollow_id),
        work.passes_per_blade && passes(work.passes_per_blade),
        qualifier,
      ]
        .filter(Boolean)
        .join(" · ")}
      outcome="sharpened"
    />
  );
}

/** A Walk-in still waiting, or not sharpened. */
function UnsharpenedRow({
  work,
  qualifier = WALK_IN,
  ...row
}: OpenRow & { work: EventRoster["walkIns"][number]; qualifier?: string }) {
  return (
    <SkateRow
      {...row}
      person={work}
      hollow={work.hollow_id}
      qualifier={qualifier}
      meta={qualifier}
      outcome={bookingOutcome(work)}
      change={Boolean(work.hollow_change)}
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
        cells={{ lead: true, badge: true, action: true, last: actions }}
      >
        {children}
      </RowList>
    </div>
  );
}

export function useReservationFilter(event: EventRoster) {
  const [term, setTerm] = useState("");
  const [review, setReview] = useState("all");
  const rows = matchingSkates(event, term, review);
  const reviewed = [
    ...rows.reservations.filter((booking) => booking.completed_at),
    ...rows.walkIns,
  ];
  const at = (row: (typeof reviewed)[number]) =>
    "slot" in row ? (row.completed_at ?? 0) : row.created_at;
  return {
    term,
    setTerm,
    review,
    setReview,
    ...rows,
    latestReview: reviewed.sort((a, b) => at(b) - at(a))[0],
  };
}

export function ReservationRows({
  event,
  expanded,
  bench,
  reviewTour,
  filter,
  selected,
  inline,
  busy,
  onSelect,
  onFind,
  emptyAction,
}: {
  event: EventRoster;
  expanded: boolean;
  bench?: boolean;
  reviewTour?: boolean;
  filter: ReturnType<typeof useReservationFilter>;
  selected?: string;
  inline: boolean;
  busy: boolean;
  onSelect: (id: string) => void;
  onFind?: () => void;
  emptyAction?: ReactNode;
}) {
  const {
    term,
    setTerm,
    review,
    setReview,
    reservations,
    walkIns,
    unsharpened,
  } = filter;
  const find = onFind && (
    <Button onClick={onFind} disabled={busy}>
      Find player
    </Button>
  );
  if (
    !event.reservations.length &&
    !event.walkups.length &&
    !event.walkIns.length &&
    !term &&
    review === "all"
  )
    return <Empty action={emptyAction ?? find}>No reservations.</Empty>;
  const open = (id: string) => (
    <button
      type="button"
      aria-haspopup={inline ? undefined : "dialog"}
      aria-current={selected === id || undefined}
      data-player={id}
      data-tour={
        bench && filter.firstPending?.user_id === id
          ? "grind-open-pair"
          : reviewTour && filter.latestReview?.user_id === id
            ? "grind-open-receipt"
            : undefined
      }
      disabled={busy}
      onClick={() => onSelect(id)}
    />
  );
  return (
    <>
      <search
        aria-label="Reservations"
        data-tour={bench ? "grind-roster-search" : undefined}
        data-tour-control="input[type=search]"
      >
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
      </search>
      {!reservations.length && !walkIns.length && !unsharpened.length ? (
        <Empty
          action={
            (!bench && find) || (
              <Button
                onClick={() => {
                  setTerm("");
                  setReview("all");
                }}
              >
                Clear filters
              </Button>
            )
          }
        >
          No matches.
        </Empty>
      ) : (
        <SkateList>
          {reservations.map((r) => {
            const at = reservationArrival(
              event.startsAt,
              { slot: r.slot, hollow_change: r.hollow_change },
              event.slotMinutes,
            );
            const time = clock(at, event.timeZone);
            const outcome = bookingOutcome(r);
            const next = bench && r === filter.firstPending;
            const slot = `Slot ${r.slot + 1}`;
            const qualifier = skateQualifier(event, r);
            return (
              <BookingRow
                key={r.user_id}
                roster
                booking={r}
                upNext={next ? { at, time } : undefined}
                time={
                  bench
                    ? next
                      ? `Up next · ${slot}`
                      : outcome === "sharpened"
                        ? qualifier
                        : `${slot} · ${time}`
                    : [qualifier, expanded && when(at, event.timeZone)]
                        .filter(Boolean)
                        .join(" · ")
                }
                open={open(r.user_id)}
              />
            );
          })}
          {unsharpened.map((w) => (
            <UnsharpenedRow
              key={`walk-in:${w.user_id}`}
              roster
              qualifier={skateQualifier(event, w)}
              work={w}
              open={open(w.user_id)}
            />
          ))}
          {walkIns.map((w) => (
            <WalkInRow
              key={`walkup:${w.user_id}`}
              roster
              qualifier={skateQualifier(event, w)}
              work={w}
              open={open(w.user_id)}
            />
          ))}
        </SkateList>
      )}
    </>
  );
}
