import { RATE, type XY } from "../../../../../src/team/coaching/record/form";
import type {
  GameRecord,
  Known,
} from "../../../../../src/team/coaching/record/judge";

export type Cuts = readonly [number, number][];
export type Location = { at: XY; as: Known; off: number };

/** Never borrow the next wearer's place, speed direction or trail. */
export function split(
  cuts: Cuts | undefined,
  id: number,
  a: number,
  b: number,
) {
  return (
    cuts?.some(([path, from]) => path === id && from > a && from <= b) ?? false
  );
}

// The ice, measurements and motion all use the same interpolated anchor.
// Whether it may be drawn or measured still belongs to the nearer sample.
export function placeAt(
  record: GameRecord,
  id: number,
  at: number,
  cuts?: Cuts,
): Location | null {
  const step = at * RATE;
  const moment = Math.round(step);
  const near = record.show(id, at);
  if (!near) return null;
  const result: Location = { at: [near.x, near.y], as: near.as, off: near.off };
  const part = Math.abs(step - moment);
  if (part < 1e-6) return result;
  const next = moment + (step > moment ? 1 : -1);
  if (split(cuts, id, Math.min(moment, next), Math.max(moment, next)))
    return result;
  const other = record.show(id, next / RATE);
  if (other) {
    // Query the exact key, independent of the picture's refresh rate.
    const base = record.show(id, moment / RATE) ?? near;
    result.at = [
      base.x + (other.x - base.x) * part,
      base.y + (other.y - base.y) * part,
    ];
    result.off = Math.max(base.off, other.off);
  }
  return result;
}
