import type { Reservation } from "../../../src/model";
import { bookingOutcome } from "../../../src/sharpening/work";

type Skater = { name: string; number?: string | null };

function serviceOrder(booking: Reservation) {
  if (bookingOutcome(booking)) return 2;
  return booking.hollow_change ? 1 : 0;
}

export function orderedReservations<R extends Reservation>({
  reservations,
}: {
  reservations: R[];
}) {
  return [...reservations].sort(
    (a, b) => serviceOrder(a) - serviceOrder(b) || a.slot - b.slot,
  );
}

/** Searches hide rows. They cannot change which reservation is next on the bench. */
export function matchingSkates<
  R extends Reservation & Skater,
  W extends Skater,
  U extends Pick<Reservation, "completed_at"> & Skater,
>(
  event: { reservations: R[]; walkups: W[]; walkIns: U[] },
  term: string,
  review: string,
) {
  const query = term.trim().toLocaleLowerCase();
  const jersey = /^#?(\d+)$/.exec(query)?.[1];
  const matches = (player: Skater) =>
    !query ||
    (jersey !== undefined
      ? player.number === jersey
      : player.name.toLocaleLowerCase().includes(query));
  const reviewed = (r: Pick<Reservation, "completed_at" | "outcome">) =>
    review === "all" || Boolean(bookingOutcome(r)) === (review === "reviewed");
  const ordered = orderedReservations(event);
  return {
    firstPending: ordered.find((r) => !bookingOutcome(r)),
    reservations: ordered.filter((r) => matches(r) && reviewed(r)),
    walkIns: review === "pending" ? [] : event.walkups.filter(matches),
    /** Walk-ins still waiting, or not sharpened. */
    unsharpened: event.walkIns.filter((r) => matches(r) && reviewed(r)),
  };
}
