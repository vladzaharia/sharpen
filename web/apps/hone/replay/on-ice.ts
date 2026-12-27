// Who sits where in the row under the film, and who the picture stays on. Worked
// from what the record says of a moment alone: nobody is left out here.
import type { layers, OnIce } from "./world/layers";

export type Place = Pick<OnIce, "key" | "kind" | "number" | "mine"> & {
  /** Nobody on the bench has one yet: their number says enough. */
  side?: OnIce["side"];
  /** Off the ice, and nobody has taken the place yet. */
  gone?: boolean;
};
export type Six = readonly (Place | null)[];
export const nobody: Six = [null, null, null, null, null, null];

type Who = Pick<Place, "side" | "number">;
const sameSweater = (a: Who, b: Who) =>
  a.number !== null &&
  a.number === b.number &&
  (!a.side || !b.side || a.side === b.side);

/** A key holds for one shift. On the next one the same sweater goes on under a new
 * key, unless two wear it at once: then nobody can tell. */
function again(who: Place, on: readonly OnIce[]): OnIce | undefined {
  const here = on.find((one) => one.key === who.key);
  if (here) return here;
  const same = on.filter((one) => sameSweater(one, who));
  return same.length === 1 ? same[0] : undefined;
}

const placeOf = ({ key, kind, side, number, mine }: OnIce): Place => ({
  key,
  kind,
  side,
  number,
  mine,
});
const equal = (a: Place | null, b: Place | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.key === b.key &&
    a.number === b.number &&
    a.mine === b.mine &&
    !a.gone === !b.gone);

/** The row after this moment. Who stays on keeps the place; who left stands grey in
 * it until somebody comes; whoever finds no place waits. */
export function seat(six: Six, on: readonly OnIce[]): Six {
  const taken = new Set<string>();
  const next = six.map((place) => {
    const one = place && again(place, on);
    if (!one || taken.has(one.key)) return place && { ...place, gone: true };
    taken.add(one.key);
    return placeOf(one);
  });
  // Another part of the game: nobody has a place to keep.
  if (!taken.size) next.fill(null);
  const waiting = on.filter((one) => !taken.has(one.key));
  const sit = (
    fits: (place: Place | null, i: number, one: OnIce) => boolean,
  ) => {
    for (const one of waiting.slice()) {
      const i = next.findIndex((place, i) => fits(place, i, one));
      if (i < 0) continue;
      next[i] = placeOf(one);
      waiting.splice(waiting.indexOf(one), 1);
    }
  };
  // A number read only now, or lost: most likely the skater who was just there.
  sit(
    (place, i, one) =>
      !!place?.gone &&
      !six[i]?.gone &&
      place.side === one.side &&
      (place.number === null) !== (one.number === null),
  );
  sit((place) => !place);
  sit((place) => !!place?.gone);
  return next.every((place, i) => equal(place, six[i] ?? null)) ? six : next;
}

/** Whom the picture stays on. Nobody chosen: nobody. */
export type Chosen = Place;

/** The choice after this moment: the same person, or nobody. Never somebody else. */
export function goOn(
  who: Chosen | undefined,
  on: readonly OnIce[],
): Chosen | undefined {
  // My own line goes on through every shift.
  if (!who || who.mine) return who;
  const one = again(who, on);
  if (one) return one.key === who.key ? who : placeOf(one);
  // On the bench the choice waits. Two of that number, or none to know them by: it ends.
  if (who.number === null || on.some((o) => sameSweater(o, who))) return;
  return who;
}

/** Whether they are on the ice at this moment. */
export const isOn = (who: Chosen, on: readonly OnIce[]) =>
  on.some((one) => (who.mine ? one.mine : one.key === who.key));

/** The number I wear in the film, in a borrowed sweater too: the one of my last shift
 * begun, else of the next one that is held and says one. Nobody can read it: null. */
export function wornByMe(
  { held, on, myShifts }: Pick<ReturnType<typeof layers>, Reads>,
  begun: number,
): number | null {
  const shifts = myShifts();
  for (const { from, to } of [
    ...shifts.slice(0, begun).reverse(),
    ...shifts.slice(begun),
  ])
    for (const at of [(from + to) / 2, from, to]) {
      if (!held(at, at)) continue;
      const me = on(at).find((one) => one.mine && one.number !== null);
      if (me) return me.number;
    }
  return null;
}
type Reads = "held" | "on" | "myShifts";
