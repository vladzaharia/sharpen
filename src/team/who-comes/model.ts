/** The worth of an answer: who of those who answered so came, from counts. Nothing is worked out about a person. */
import type { Tally } from "./pool";

/** Hours before the start at which a game is looked at. */
export const LOOKS = [120, 48, 24] as const;
export type Look = (typeof LOOKS)[number];

export const KINDS = ["in", "sub", "maybe", "none", "out"] as const;
export type Kind = (typeof KINDS)[number];
export type Counts = Partial<Record<Kind, Tally>>;

/** The start before anything is counted. */
export const HAND: Record<Kind, number> = {
  in: 0.93,
  sub: 0.95,
  maybe: 0.5,
  none: 0.35,
  out: 0.03,
};

/** How many answers the start weighs as. */
const WEIGHT = 20;
/** The most answers of a kind one server brings into the pool, so none outweighs the rest. */
export const MOST_PER_SERVER = 400;

/** The look that speaks this long before the start; none earlier than six days, none once it has started. */
export function lookAt(secondsBefore: number): Look | null {
  const hours = secondsBefore / 3600;
  if (hours <= 0 || hours > 144) return null;
  return hours >= 84 ? 120 : hours >= 36 ? 48 : 24;
}

export function addCounts(a: Counts, b: Counts): Counts {
  const out: Counts = { ...a };
  for (const kind of KINDS) {
    const more = b[kind];
    if (!more) continue;
    const [n, came] = out[kind] ?? [0, 0];
    out[kind] = [n + more[0], came + more[1]];
  }
  return out;
}

export function capped(counts: Counts): Counts {
  const out: Counts = {};
  for (const kind of KINDS) {
    const found = counts[kind];
    if (!found) continue;
    const [n, came] = found;
    out[kind] =
      n > MOST_PER_SERVER
        ? [MOST_PER_SERVER, (came * MOST_PER_SERVER) / n]
        : found;
  }
  return out;
}

/** The share of each kind: the team's own counts on top of the pool's, which stands on the hand start. */
export function shares(own: Counts, others: Counts): Record<Kind, number> {
  const out = {} as Record<Kind, number>;
  for (const kind of KINDS) {
    const [n, came] = others[kind] ?? [0, 0];
    const pool = (came + WEIGHT * HAND[kind]) / (n + WEIGHT);
    const [ownN, ownCame] = own[kind] ?? [0, 0];
    out[kind] = (ownCame + WEIGHT * pool) / (ownN + WEIGHT);
  }
  return out;
}

/** How many will come: the sum of the shares, whole, and never more than the team takes. */
export function willOf(
  kinds: Iterable<Kind>,
  share: Record<Kind, number>,
  max: number | null,
): number {
  let sum = 0;
  for (const kind of kinds) sum += share[kind];
  const will = Math.round(sum);
  return max === null ? will : Math.min(will, max);
}
