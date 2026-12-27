// Where somebody is, for whatever draws them: the ring and the body stand on the
// same spot at every picture.
import type { XY } from "../../../../../src/team/coaching/record/form";
import type { ViewProps } from "./view";

/** Where somebody is at any time, between the record's ten moments a second. */
export function placeAt(
  record: ViewProps["record"],
  id: number,
  at: number,
): { at: XY; as: "seen" | "worked" | "hollow" } | null {
  const first = Math.floor(at * 10 + 1e-6);
  const part = Math.max(0, Math.min(1, at * 10 - first));
  const a = record.show(id, first / 10);
  const b = part > 0.01 ? record.show(id, (first + 1) / 10) : null;
  const near = part < 0.5 ? a : (b ?? a);
  if (!near) return null;
  const [from, to] = [a ?? near, b ?? a ?? near];
  return {
    at: [from.x + (to.x - from.x) * part, from.y + (to.y - from.y) * part],
    as: near.as,
  };
}
