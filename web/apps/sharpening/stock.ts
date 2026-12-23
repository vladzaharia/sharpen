import { bookable, RING_CYCLE_CAPACITY } from "../../../src/hollows";
import { ringStatus } from "../../../src/ring-status";
import { ringCycles } from "../../../src/sharpening/work";
import type { Dashboard } from "../../client";

export type Ring = Dashboard["hollows"][number];
export type HollowRequest = Dashboard["requests"][number];
type Settings = Pick<
  Dashboard["settings"],
  "cyclesPerBlade" | "lowRingPercent"
>;

export const capacity = (ring: Ring) =>
  ring.cycle_capacity ?? RING_CYCLE_CAPACITY;
export const remaining = (ring: Ring) =>
  Math.max(0, capacity(ring) - (ring.cycles_used ?? 0));

/** The booking gate uses the same stock fields as the player and Discord. */
export function available(ring?: Ring) {
  if (!ring?.enabled || ring.cycle_capacity == null || ring.cycles_used == null)
    return false;
  return bookable({
    enabled: ring.enabled,
    cycle_capacity: ring.cycle_capacity,
    cycles_used: ring.cycles_used,
  });
}

/** What a ring still cuts. Set aside is what the reserved pairs will take, never usage. */
export function life(ring: Ring, settings: Settings) {
  const left = remaining(ring);
  const full = capacity(ring);
  const pair = ringCycles(settings.cyclesPerBlade);
  return {
    left,
    full,
    pairs: Math.floor(left / pair),
    held: Math.min(left, (ring.reserved ?? 0) * pair),
    status: ringStatus(left, full, settings.lowRingPercent),
  };
}

const fire = (ring: Ring) => Number(ring.kind === "FIRE");

/** From bite to glide, FIRE behind the round ones. */
export const byCut = (a: Ring, b: Ring) =>
  fire(a) - fire(b) || a.guide.position - b.guide.position;

const RANK = { empty: 0, low: 1 };
const rank = (ring: Ring, settings: Settings) => {
  const { status } = life(ring, settings);
  return status ? RANK[status] : 2;
};

/** The rings on offer: what needs a person first. */
export const onOffer = (rings: Ring[], settings: Settings) =>
  rings
    .filter((ring) => ring.enabled)
    .sort((a, b) => rank(a, settings) - rank(b, settings) || byCut(a, b));

export type Wish = { ring: Ring; requests: HollowRequest[]; open: boolean };

/** Requests by hollow: what cannot be booked first, then the most asked for. */
export function wishes(rings: Ring[], requests: HollowRequest[]): Wish[] {
  return rings
    .map((ring) => ({
      ring,
      requests: requests
        .filter((request) => request.hollow_id === ring.id)
        .sort((a, b) => a.created_at - b.created_at),
      open: available(ring),
    }))
    .filter((wish) => wish.requests.length > 0)
    .sort(
      (a, b) =>
        Number(a.open) - Number(b.open) ||
        b.requests.length - a.requests.length ||
        byCut(a.ring, b.ring),
    );
}

/** The inch mark goes first: NFKC would split it into two primes. */
const plain = (text: string) =>
  text.replaceAll("″", '"').normalize("NFKC").toLocaleLowerCase().trim();

export function searched(
  request: HollowRequest,
  ring: Ring | undefined,
  query: string,
) {
  const term = plain(query);
  if (!term) return true;
  return plain(
    [
      request.name,
      ring?.label,
      request.note,
      available(ring) ? "On offer now" : "",
    ].join(" "),
  ).includes(term);
}

/**
 * The catalog split for the ring picker: what this server owns, the rings with
 * life left first, and the rest. With no stock to go by, all of it is offered.
 */
export function shelf<T extends { id: string }>(
  catalog: T[],
  rings: { id: string; enabled: boolean; remaining: number }[] = [],
) {
  const left = new Map(
    rings.filter((r) => r.enabled).map((r) => [r.id, r.remaining]),
  );
  if (!left.size) return { owned: catalog, rest: [] as T[] };
  const spent = ({ id }: T) => Number(!left.get(id));
  return {
    owned: catalog
      .filter(({ id }) => left.has(id))
      .sort((a, b) => spent(a) - spent(b)),
    rest: catalog.filter(({ id }) => !left.has(id)),
  };
}
