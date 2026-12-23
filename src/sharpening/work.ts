import type { Reservation } from "../model";

/** One pass on each blade of a pair consumes two ring cycles. */
export const ringCycles = (passes: number, pairs = 1) => passes * pairs * 2;

type Person = { user_id: string; name: string; number: string };
type SharpenedWalkIn = Person & {
  hollow_id: string;
  passes_per_blade: number | null;
  cycles: number;
};
type Work = Person & {
  hollow: string;
  passes: number | null;
  pairs: number | null;
  cycles: number | null;
};

export function bookingOutcome(
  booking: Pick<Reservation, "completed_at" | "outcome">,
) {
  if (!booking.completed_at) return undefined;
  return booking.outcome === "not-sharpened" ? "not-sharpened" : "sharpened";
}

export function bookedWork(
  booking: Pick<Reservation, "actual_pairs" | "actual_cycles_per_blade">,
) {
  const pairs = booking.actual_pairs ?? null;
  const passes = booking.actual_cycles_per_blade ?? null;
  return {
    pairs,
    passes,
    cycles:
      pairs === null || passes === null ? null : ringCycles(passes, pairs),
  };
}

/**
 * Who is next: reservations in their order, each Walk-in after the last pair on its hollow (at the end when
 * there is none), and hollow changes of both after that.
 * Takes the reservations as the server keeps them, hollow changes by the time they were reserved.
 */
type Waiting = Pick<
  Reservation,
  "completed_at" | "hollow_change" | "hollow_id"
>;
export function waitingOrder<R extends Waiting, W extends Waiting>(
  reservations: R[],
  walkIns: W[],
): (R | W)[] {
  const open = <T extends Waiting>(pairs: T[]) =>
    pairs.filter((r) => !r.completed_at);
  const booked = open(reservations);
  const walking = open(walkIns);
  const same: (R | W)[] = booked.filter((r) => !r.hollow_change);
  for (const walkIn of walking.filter((w) => !w.hollow_change)) {
    const at = same.findLastIndex((r) => r.hollow_id === walkIn.hollow_id);
    same.splice(at < 0 ? same.length : at + 1, 0, walkIn);
  }
  return [
    ...same,
    ...booked.filter((r) => r.hollow_change),
    ...walking.filter((w) => w.hollow_change),
  ];
}

/** A missing historical measurement must not quietly turn into a zero or a default. */
function sum(entries: Work[], key: "cycles" | "pairs") {
  let total = 0;
  for (const entry of entries) {
    const value = entry[key];
    if (value == null) return null;
    total += value;
  }
  return total;
}

/** Count every outcome in progress, only sharpened skates in the ring ledger.
 * This always describes the complete session, independent of UI filters. */
export function sessionReview(event: {
  reservations: (Reservation & Person)[];
  walkups: SharpenedWalkIn[];
  /** Walk-ins still waiting, or not sharpened. */
  walkIns: Pick<Reservation, "completed_at">[];
}) {
  let reviewed =
    event.walkups.length +
    event.walkIns.filter((item) => item.completed_at).length;
  const work: Work[] = [];
  for (const booking of event.reservations) {
    const outcome = bookingOutcome(booking);
    if (outcome) reviewed++;
    if (outcome === "sharpened")
      work.push({
        user_id: booking.user_id,
        name: booking.name,
        number: booking.number,
        hollow: booking.actual_hollow_id ?? booking.hollow_id ?? "",
        ...bookedWork(booking),
      });
  }
  for (const item of event.walkups)
    work.push({
      user_id: item.user_id,
      name: item.name,
      number: item.number,
      hollow: item.hollow_id,
      passes: item.passes_per_blade,
      pairs: 1,
      cycles: item.cycles,
    });
  const rings = new Map<string, Work[]>();
  for (const entry of work) {
    const group = rings.get(entry.hollow);
    if (group) group.push(entry);
    else rings.set(entry.hollow, [entry]);
  }
  return {
    reviewed,
    total:
      event.reservations.length + event.walkups.length + event.walkIns.length,
    cycles: sum(work, "cycles"),
    pairs: sum(work, "pairs"),
    rings: Array.from(rings, ([hollow, entries]) => ({
      hollow,
      entries,
      cycles: sum(entries, "cycles"),
    })),
  };
}
