import type { Plan } from "../../../src/mobile/model";

const MINUTE = 60_000;
/** The road begins this long before the first thing of the trip, and ends as long after the last. */
const EDGE = 30;

/** The times of a trip as minutes along its road. */
export type Night = {
  /** The moment at minute 0. */
  zero: number;
  length: number;
  leave?: number;
  park?: number;
  arrive?: number;
  start: number;
  end: number;
  out?: number;
  back?: number;
};

export function nightOf(plan: Plan, parking: number): Night {
  const first = plan.leave ?? plan.arrive ?? plan.start;
  // Whole minutes, so that the ruler counts the minutes of the clock.
  const zero = Math.floor(first / MINUTE - EDGE) * MINUTE;
  const at = (time: number) => (time - zero) / MINUTE;
  const maybe = (time?: number) => (time === undefined ? undefined : at(time));
  const arrive = maybe(plan.arrive);
  return {
    zero,
    length: at(plan.back ?? plan.headHome ?? plan.end) + EDGE,
    leave: maybe(plan.leave),
    park:
      arrive === undefined || plan.leave === undefined
        ? undefined
        : Math.max(arrive - parking, at(plan.leave)),
    arrive,
    start: at(plan.start),
    end: at(plan.end),
    out: maybe(plan.headHome),
    back: maybe(plan.back),
  };
}
export const minuteAt = (night: Night, time: number) =>
  Math.max(6, Math.min(night.length - 12, (time - night.zero) / MINUTE));
export const timeAt = (night: Night, minute: number) =>
  night.zero + Math.round(minute) * MINUTE;

/** Where the car stands or drives. A trip without a time to leave has none. */
export function carAt({ leave, park, out, back }: Night, minute: number) {
  if (leave === undefined || park === undefined) return null;
  if (minute <= leave - 1) return { at: leave - 5, drives: false };
  if (minute < park + 1) return { at: minute, drives: true };
  if (out === undefined || back === undefined || minute <= out + 3)
    return { at: park - 0.6, drives: false };
  if (minute < back - 4) return { at: minute, drives: true };
  return { at: back - 4, drives: false };
}

type Span = [from: number, to: number];
export type Scenery = {
  trees: [at: number, height: number][];
  lamps: number[];
  houses: number[];
  sign?: number;
  rink: Span;
  room?: Span;
  ice: Span;
};
const HEIGHTS = [50, 72, 40, 58, 38, 66, 46, 60, 54, 44, 70, 48, 62];
const HOUSE = 11.3;

/** What stands along the road: home, the way, the lot, the rink with its room and its ice. */
export function sceneryOf(night: Night): Scenery {
  const { leave, park, arrive, start, end, out, back, length } = night;
  const rink: Span = [(arrive ?? start - 3) - 1, (out ?? end + 5) + 1.5];
  const houses = [
    ...(leave === undefined ? [] : [leave - 22]),
    ...(back === undefined ? [] : [back]),
  ];
  const sign = park === undefined ? undefined : park - 2.4;
  const lamps: number[] = [];
  if (leave !== undefined)
    for (let at = leave + 5; at < rink[0] - 3; at += 5) lamps.push(at);
  if (out !== undefined && back !== undefined)
    for (let at = out + 5; at < back - 4; at += 5) lamps.push(at);
  const free = (at: number) =>
    (at < rink[0] - 3 || at > rink[1] + 4) &&
    houses.every((house) => at < house - 2 || at > house + HOUSE + 2.5) &&
    (sign === undefined || Math.abs(at - sign) > 1.6);
  const trees = Array.from(
    { length: Math.ceil(length / 3.7) },
    (_, index): [number, number] => [
      1 + index * 3.7 + ((index * 7) % 5) * 0.3,
      HEIGHTS[index % HEIGHTS.length] ?? 50,
    ],
  ).filter(([at]) => free(at));
  return {
    trees,
    lamps,
    houses,
    sign,
    rink,
    room:
      arrive !== undefined && start - arrive >= 12
        ? [arrive + 2.6, start - 2]
        : undefined,
    ice: [start, end + 1],
  };
}
