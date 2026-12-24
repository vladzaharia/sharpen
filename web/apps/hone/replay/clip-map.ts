import type {
  ReplaySpot,
  ReplayTick,
} from "../../../../src/team/coaching/replay-format";
import {
  type ViewerPrint,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import type { Team } from "../lesson/jersey";

/** Seconds of the game's clock, then feet on a sheet of 200 by 85. */
export type Spot = readonly [seconds: number, x: number, y: number];
export type OnIce = {
  id: number;
  /** Read off the sweater. Without one the sweater stays blank. */
  number?: number;
  team: Team;
  /** Where he was seen, broken where he was out of sight. */
  runs: Spot[][];
};
export type ClipMap = { skaters: OnIce[]; focus?: OnIce };

/** How much of the sheet stands in the picture, boards included. */
export const view = { width: 118, height: 92, edge: 3.5 };
/** A skater stays where he was last seen this long. */
const HOLD = 0.25;

/** A place read off the film, in feet on the drawn sheet of 200 by 85. */
function onRink(spot: ReplaySpot): [x: number, y: number] | undefined {
  const [, , , , , x, y] = spot;
  if (x === null || y === null) return;
  return [
    Math.max(0, Math.min(200, (1000 + x) / 10)),
    Math.max(0, Math.min(85, (425 - y) / 10)),
  ];
}

function most(values: readonly number[]) {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** Everybody on the ice between two seconds. Nothing without positions. */
export function clipMap(
  parts: readonly { start: number; ticks: readonly ReplayTick[] }[],
  { start, end }: { start: number; end: number },
  own?: ViewerPrint,
): ClipMap | undefined {
  const seen = new Map<
    number,
    { runs: Spot[][]; numbers: number[]; colors: number[] }
  >();
  for (const part of parts)
    for (const [i, tick] of part.ticks.entries()) {
      const seconds = part.start + (tick[5] ?? i * 200_000) / 1e6;
      if (seconds < start - HOLD || seconds > end + HOLD) continue;
      for (const spot of tick[4] ?? []) {
        const place = onRink(spot);
        if (!place) continue;
        let one = seen.get(spot[0]);
        if (!one) {
          one = { runs: [], numbers: [], colors: [] };
          seen.set(spot[0], one);
        }
        const last = one.runs.at(-1);
        const linked = spot.length === 15 ? spot[12] : spot[9];
        const at: Spot = [seconds, ...place];
        if (last && linked) last.push(at);
        else one.runs.push([at]);
        // An uncertain reading never names a player.
        if (spot.length === 15 && spot[7] === 2 && spot[14] !== null)
          one.numbers.push(spot[14]);
        if (spot.length === 15 && validColor(spot[8])) one.colors.push(spot[8]);
      }
    }
  if (!seen.size) return;
  const read = [...seen].map(([id, { runs, numbers, colors }]) => ({
    id,
    runs,
    number: most(numbers),
    color: most(colors),
  }));
  const isOwn = ({ number, color }: (typeof read)[number]) =>
    own !== undefined &&
    number === own.number &&
    (own.color === undefined || color === undefined || color === own.color);
  const ours =
    own?.color ??
    read.find(isOwn)?.color ??
    most(read.flatMap(({ color }) => color ?? []));
  // Lost and found again he has another track. Two on the ice at one time are two
  // people, so the one read in our color comes first and keeps the name.
  const same: typeof read = [];
  for (const one of read
    .filter(isOwn)
    .sort((a, b) => Number(b.color === ours) - Number(a.color === ours)))
    if (!same.some((other) => overlaps(one.runs, other.runs))) same.push(one);
  const skaters = read
    // Without a number and a color it may be a referee.
    .filter(({ number, color }) => number !== undefined || color !== undefined)
    .map((one): OnIce => {
      const { color, ...skater } = one;
      return {
        ...skater,
        team: same.includes(one)
          ? "focus"
          : color === ours
            ? "teammate"
            : "opponent",
      };
    });
  if (!skaters.length) return;
  const tracks = skaters.filter(({ team }) => team === "focus");
  const focus = tracks[0] && {
    ...tracks[0],
    runs: tracks
      .flatMap(({ runs }) => runs)
      .sort((a, b) => (a[0]?.[0] ?? 0) - (b[0]?.[0] ?? 0)),
  };
  // The one the clip is about lies on top.
  return {
    skaters: [
      ...skaters.filter(({ team }) => team !== "focus"),
      ...(focus ? [focus] : []),
    ],
    ...(focus && { focus }),
  };
}

/** Whether two tracks were seen at the same time. */
const overlaps = (a: Spot[][], b: Spot[][]) =>
  a.some((x) =>
    b.some(
      (y) =>
        (x[0]?.[0] ?? 0) <= (y.at(-1)?.[0] ?? 0) &&
        (y[0]?.[0] ?? 0) <= (x.at(-1)?.[0] ?? 0),
    ),
  );

/** Where a skater is at a second, and which way he goes. */
export function placeAt({ runs }: OnIce, seconds: number) {
  const run = runs.find(
    (spots) =>
      seconds >= (spots[0]?.[0] ?? 0) - HOLD &&
      seconds <= (spots.at(-1)?.[0] ?? 0) + HOLD,
  );
  if (!run) return;
  const next = run.findIndex(([at]) => at > seconds);
  const b = run[next < 0 ? run.length - 1 : next] as Spot;
  const a = run[Math.max(0, (next < 0 ? run.length : next) - 1)] as Spot;
  const u = b[0] > a[0] ? Math.max(0, (seconds - a[0]) / (b[0] - a[0])) : 0;
  const [x, y] = [a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
  // Over most of a second, so that a noisy step does not turn him around.
  const i = run.indexOf(a);
  const from = run[Math.max(0, i - 2)] as Spot;
  const to = run[Math.min(run.length - 1, i + 2)] as Spot;
  const [dx, dy] = [to[1] - from[1], to[2] - from[2]];
  return {
    x,
    y,
    ...(Math.hypot(dx, dy) > 2.5 && {
      facing:
        (Math.round((Math.atan2(dy, dx) * 180) / Math.PI / 10) * 10) % 360,
    }),
  };
}

const least = -view.edge;
const highest = 200 + view.edge - view.width;
const inside = (left: number) => Math.max(least, Math.min(highest, left));

/** The left edge of the picture at a second: it stands still when the whole
 * play fits, else it goes along with it. */
export function windowOf({ skaters, focus }: ClipMap) {
  const about = (focus ? [focus] : skaters).flatMap(({ runs }) => runs.flat());
  const xs = about.map(([, x]) => x);
  const [low, high] = [Math.min(...xs), Math.max(...xs)];
  if (high - low <= view.width - 24)
    // An end of the rink is shown whole.
    return () => {
      const left = (low + high - view.width) / 2;
      return left < 18 ? least : left > highest - 21.5 ? highest : left;
    };
  const mean = (seconds: number) => {
    let [sum, weight] = [0, 0];
    for (const [at, x] of about) {
      const near = 2 - Math.abs(at - seconds);
      if (near <= 0) continue;
      sum += x * near;
      weight += near;
    }
    return weight ? sum / weight : undefined;
  };
  let last = (low + high) / 2;
  return (seconds: number) => {
    last = mean(seconds) ?? last;
    return inside(last - view.width / 2);
  };
}
