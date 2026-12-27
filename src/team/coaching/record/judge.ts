// What may I judge, and what may I show? The only way to ask a record.
// judge.py gives the same answers. `how` and `off` are read in this folder and
// in its twin, nowhere else: scripts/check-record-readers.mjs.
import {
  checkParts,
  type Head,
  isPart,
  type Kind,
  type Loaded,
  MINUTE,
  type MoveMinute,
  PARTS,
  type PathMinute,
  type PuckMinute,
  RATE,
  type SentHead,
  validHead,
  validSentHead,
} from "./form";

// From how sure on somebody is one while distances and lanes are worked out. A player
// taken for an official would vanish from the ice and open a lane that was closed.
const counts: Record<Kind, number> = {
  skater: 50,
  goalie: 50,
  official: 90,
  other: 90,
  unknown: 0,
};

/** What somebody is when others are measured against them. Drawing may show `kind`. */
export const countsAs = (kind: Kind, sure: number): Kind =>
  sure >= counts[kind] ? kind : "unknown";

/** Feet. The true place lies within `off` two times out of three. */
export type Spot = { x: number; y: number; off: number };
/** "seen": it is there. Looked at, or worked out and sure enough to draw the same. */
export type Known = "seen" | "worked" | "hollow";
/** From how sure on a player's place is there. Bodies and the puck give their own. */
export const PLAYER = 0.85;
/** And the puck's. */
export const PUCK = 0.75;
/** Once there, it stays until it falls this far under the limit. */
const UNDER = 0.1;

/** Turns stretches of `value` shorter than `least`, with a neighbor on both sides. */
function drop(list: (boolean | null)[], value: boolean, least: number) {
  for (let i = 0, j = 0; i < list.length; i = j) {
    while (j < list.length && list[j] === list[i]) j++;
    const both = (list[i - 1] ?? null) !== null && (list[j] ?? null) !== null;
    if (list[i] === value && j - i < least && both) list.fill(!value, i, j);
  }
  return list;
}

/**
 * Whether it is there, moment by moment, null where there is no place. It does
 * not change back soon: nothing unsure under a second, nothing there under half.
 * how: "s" seen, "w" worked out, "f" filled in, "-" nothing. Without a sureness
 * of its own, a place worked out is sure and one filled in is not.
 */
export function calm(
  how: string,
  sure?: readonly (number | undefined)[],
  high = PLAYER,
) {
  let on: boolean | null = null;
  const out = Array.from(how, (letter, i) => {
    if (letter === "-") {
      on = null;
      return on;
    }
    const s = letter === "s" ? 1 : (sure?.[i] ?? (letter === "f" ? 0 : 1));
    on = s >= high || (on !== false && s >= high - UNDER);
    return on;
  });
  return drop(drop(out, false, RATE), true, RATE / 2);
}
/** Feet a second, and feet a second each second. Judge only what was seen. */
export type Movement = {
  speed: number;
  speedOff: number;
  accel: number;
  accelOff: number;
  as: "seen" | "worked";
};
/** Times are film time in seconds. The answer is that of the nearest moment. */
export interface GameRecord {
  /** Him: only where they were seen. Other: also over a missed look or two. */
  judge(id: number, at: number, as: "him" | "other"): Spot | null;
  movement(id: number, at: number): Movement | null;
  /** Everybody we have a place for. Past their end: hollow, for a second. */
  show(id: number, at: number): (Spot & { as: Known }) | null;
  /** The puck where it has a place: there, or worked out and unsure. */
  puck(at: number): { x: number; y: number; as: "seen" | "worked" } | null;
  /** Whom to show, and how many of them were seen at this moment. */
  present(at: number): { ids: number[]; seen: number };
}

type Way = {
  from: number;
  x: number[];
  y: number[];
  how: string;
  off: number[];
  /** Moment by moment, once the record is open. */
  there: (boolean | null)[];
};
// Moments a skater is still shown after their path ends.
const hollow = RATE;

function sum(steps: number[]) {
  let at = 0;
  return steps.map((step) => {
    at += step;
    return at;
  });
}

/** A path's minutes that follow each other are calmed as one. */
function settle(ways: Map<number, Map<number, Way>>) {
  const runs = new Map<number, { end: number; ways: Way[] }>();
  const done = (run?: { ways: Way[] }) => {
    if (!run) return;
    const there = calm(run.ways.map((way) => way.how).join(""));
    let i = 0;
    for (const way of run.ways) {
      way.there = there.slice(i, i + way.x.length);
      i += way.x.length;
    }
  };
  for (const n of [...ways.keys()].sort((a, b) => a - b))
    for (const [id, way] of ways.get(n) ?? []) {
      const first = n * MINUTE + way.from;
      const end = first + way.x.length;
      const run = runs.get(id);
      if (run?.end === first) {
        run.ways.push(way);
        run.end = end;
      } else {
        done(run);
        runs.set(id, { end, ways: [way] });
      }
    }
  for (const run of runs.values()) done(run);
}

/** The puck's places by moment of the game, its short changes calmed as a player's. */
function puckWay(minutes: Record<number, unknown>, end: number) {
  const how = Array<string>(end).fill("-");
  const sure = Array<number | undefined>(end);
  const at: [x: number, y: number][] = [];
  for (const [n, minute] of Object.entries(minutes))
    for (const run of (minute as PuckMinute).runs) {
      const [x, y] = [sum(run.x), sum(run.y)];
      x.forEach((one, i) => {
        const m = Number(n) * MINUTE + run.from + i;
        how[m] = run.how[i] as string;
        sure[m] = (run.sure[i] as number) / 100;
        at[m] = [one / 10, (y[i] as number) / 10];
      });
    }
  return { at, there: calm(how.join(""), sure, PUCK) };
}

function spot(way: Way, i: number): Spot {
  const [x, y, off] = [way.x[i], way.y[i], way.off[i]] as [
    number,
    number,
    number,
  ];
  return { x: x / 10, y: y / 10, off: off / 10 };
}

/** Throws on anything out of form. */
export function openRecord(head: Head | SentHead, parts: Loaded): GameRecord {
  if (Object.keys(parts).some((name) => isPart(name) && PARTS[name].drawing))
    throw new Error("Only a drawing opens this part");
  if (!validHead(head) && !validSentHead(head))
    throw new Error("Not a game record");
  checkParts(parts, head);
  const end = head.parts.places.files * MINUTE;
  const ways = new Map<number, Map<number, Way>>();
  for (const [n, rows] of Object.entries(parts.places ?? {}))
    ways.set(
      Number(n),
      new Map(
        (rows as PathMinute[]).map((r) => [
          r.id,
          {
            from: r.from,
            x: sum(r.x),
            y: sum(r.y),
            how: r.how,
            off: r.off,
            there: [],
          },
        ]),
      ),
    );
  settle(ways);
  const puck = puckWay(parts.puck ?? {}, end);
  const moves = new Map<number, Map<number, MoveMinute>>();
  for (const [n, rows] of Object.entries(parts.movement ?? {}))
    moves.set(Number(n), new Map((rows as MoveMinute[]).map((r) => [r.id, r])));

  function moment(at: number) {
    if (!(at >= 0 && at < end)) return;
    const m = Math.floor(at * RATE + 0.5);
    return m < end ? m : undefined;
  }
  /** The path's minute, the place in it, and the minute. */
  function here(id: number, at: number) {
    const m = moment(at);
    if (m === undefined) return;
    const n = Math.floor(m / MINUTE);
    const way = ways.get(n)?.get(id);
    if (!way) return;
    const i = (m % MINUTE) - way.from;
    if (i >= 0 && i < way.x.length) return { way, i, n };
  }
  function show(id: number, at: number) {
    const m = moment(at);
    if (m === undefined) return null;
    let n = Math.floor(m / MINUTE);
    if (!ways.has(n)) return null;
    let way = ways.get(n)?.get(id);
    if (!way || way.from > m % MINUTE) way = ways.get(--n)?.get(id);
    if (!way) return null;
    const first = n * MINUTE + way.from;
    const last = first + way.x.length - 1;
    if (m <= last) {
      const how = way.how[m - first];
      if (how === "-") return null;
      const as: Known = way.there[m - first]
        ? "seen"
        : how === "w"
          ? "worked"
          : "hollow";
      return { ...spot(way, m - first), as };
    }
    if (m - last > hollow || way.how.endsWith("-")) return null;
    const { x, y, off } = spot(way, way.x.length - 1);
    const as: Known = "hollow";
    return { x, y, off: off + 1.5 + 6 * ((m - last) / RATE), as };
  }
  return {
    judge(id, at, as) {
      const found = here(id, at);
      if (!found) return null;
      const how = found.way.how[found.i];
      return how === "s" || (how === "w" && as === "other")
        ? spot(found.way, found.i)
        : null;
    },
    movement(id, at) {
      const found = here(id, at);
      const row = found && moves.get(found.n)?.get(id);
      const how = found?.way.how[found.i];
      if (!row || (how !== "s" && how !== "w")) return null;
      const [speed, speedOff, accel, accelOff] = [
        row.speed[found.i] ?? null,
        row.speedOff[found.i] ?? null,
        row.accel[found.i] ?? null,
        row.accelOff[found.i] ?? null,
      ];
      if (
        speed === null ||
        speedOff === null ||
        accel === null ||
        accelOff === null
      )
        return null;
      return {
        speed: speed / 10,
        speedOff: speedOff / 10,
        accel: accel / 10,
        accelOff: accelOff / 10,
        as: how === "s" ? "seen" : "worked",
      };
    },
    show,
    puck(at) {
      const m = moment(at);
      const found = m === undefined ? undefined : puck.at[m];
      if (m === undefined || !found) return null;
      const [x, y] = found;
      return { x, y, as: puck.there[m] ? "seen" : "worked" };
    },
    present(at) {
      const m = moment(at);
      if (m === undefined) return { ids: [], seen: 0 };
      const n = Math.floor(m / MINUTE);
      const near = new Set([
        ...(ways.get(n)?.keys() ?? []),
        ...(ways.get(n - 1)?.keys() ?? []),
      ]);
      const ids: number[] = [];
      let seen = 0;
      for (const id of [...near].sort((a, b) => a - b)) {
        const spot = show(id, at);
        if (!spot) continue;
        ids.push(id);
        const found = here(id, at);
        if (found?.way.how[found.i] === "s") seen++;
      }
      return { ids, seen };
    },
  };
}
