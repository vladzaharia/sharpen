import type { RiverStep, Stream } from "../../../../src/team/coaching/rivers";

/** A step in its row: how far to the side its line runs, and what it follows. */
export type Bend = RiverStep & {
  lane: number;
  /** The row of the step it branches from. The first of a stream has none. */
  up?: number;
  /** Rows whose line comes in besides. */
  joins: number[];
  /** Steps of other streams it builds on. */
  from: string[];
};
export type Course = { rows: Bend[]; lanes: number; joined: boolean };

/** One step to a row, from the top down. The longest branch stays on the
 * line, every shorter one leaves it to the side and ends before it goes on. */
export function course({ steps }: Pick<Stream, "steps">): Course {
  const own = new Map(steps.map((s) => [s.step.id, s]));
  const parents = new Map<string, string[]>();
  const kids = new Map<string | undefined, string[]>();
  for (const { step } of steps) {
    // The deepest one before it is what it hangs on.
    const before = (step.after ?? [])
      .filter((id) => own.has(id))
      .sort((a, b) => (own.get(b)?.depth ?? 0) - (own.get(a)?.depth ?? 0));
    parents.set(step.id, before);
    kids.set(before[0], [...(kids.get(before[0]) ?? []), step.id]);
  }
  const gives = new Set([...parents.values()].flatMap((ids) => ids.slice(1)));
  const tall = (id: string): number =>
    1 + Math.max(0, ...(kids.get(id) ?? []).map(tall));
  const line: { id: string; lane: number }[] = [];
  const walk = (id: string, lane: number) => {
    line.push({ id, lane });
    const next = [...(kids.get(id) ?? [])].sort((a, b) => tall(b) - tall(a));
    const main = next.shift();
    // A branch that comes back stands next to where it is going.
    next.sort(
      (a, b) =>
        Number(gives.has(a)) - Number(gives.has(b)) || tall(a) - tall(b),
    );
    for (const branch of next) walk(branch, lane + 1);
    if (main) walk(main, lane);
  };
  for (const root of kids.get(undefined) ?? []) walk(root, 0);
  const at = new Map(line.map(({ id }, row) => [id, row]));
  const rows = line.flatMap(({ id, lane }): Bend[] => {
    const it = own.get(id);
    if (!it) return [];
    const [up, ...more] = (parents.get(id) ?? []).map((p) => at.get(p) ?? 0);
    return [
      {
        ...it,
        lane,
        ...(up !== undefined && { up }),
        joins: more,
        from: (it.step.after ?? []).filter((p) => !own.has(p)),
      },
    ];
  });
  const joined = rows.some((row) => row.joins.length);
  return {
    rows,
    joined,
    // What comes back runs outside of everything else.
    lanes: Math.max(0, ...rows.map((r) => r.lane)) + (joined ? 2 : 1),
  };
}

/** Where a step stands in the drawing, and what flows into it. */
export type Spot = { y: number; tall: number; inlet?: number };
export type Way = {
  /** Names the same way before and after a change. */
  key: string;
  d: string;
  /** The step it comes from: the way is behind the player once that is done.
   * Without one it is the way in. */
  after?: string;
};
export type Drawing = {
  height: number;
  points: { x: number; y: number }[];
  ways: Way[];
};

/** Where the lines run and the names begin: closer together where the page is
 * narrow. */
export function lanes({ lanes }: Course, wide: boolean) {
  const lane = wide ? 60 : lanes > 2 ? 30 : 38;
  const left = wide ? 56 : 34;
  return { left, lane, names: left + (lanes - 1) * lane + (wide ? 46 : 32) };
}

/** The course as it is drawn when it is open, straight down past its names. */
export function drawn(
  course: Course,
  spots: readonly Spot[],
  height: number,
  wide: boolean,
): Drawing {
  const { rows } = course;
  const { left, lane, names } = lanes(course, wide);
  const x = (n: number) => left + n * lane;
  const points = rows.map((r, i) => ({ x: x(r.lane), y: spots[i]?.y ?? 0 }));
  const ways: Way[] = [];
  rows.forEach((r, i) => {
    const to = points[i];
    if (!to) return;
    const id = r.step.id;
    const up = r.up === undefined ? undefined : points[r.up];
    const parent = r.up === undefined ? undefined : rows[r.up]?.step.id;
    if (!up) ways.push({ key: `>${id}`, d: `M${to.x} 0V${to.y}` });
    else
      ways.push({
        key: `${parent}>${id}`,
        after: parent,
        d:
          up.x === to.x
            ? `M${to.x} ${up.y}V${to.y}`
            : `M${up.x} ${up.y}V${to.y - 52}C${up.x} ${to.y - 18} ${to.x} ${to.y - 34} ${to.x} ${to.y}`,
      });
    for (const n of r.joins) {
      const from = points[n];
      const giver = rows[n]?.step.id;
      if (!from) continue;
      const out = x(course.lanes - 1);
      ways.push({
        key: `${giver}>${id}`,
        after: giver,
        d: `M${from.x} ${from.y}C${from.x} ${from.y + 30} ${out} ${from.y + 18} ${out} ${from.y + 52}V${to.y - 52}C${out} ${to.y - 14} ${to.x} ${to.y - 34} ${to.x} ${to.y}`,
      });
    }
    const above = spots[i]?.inlet;
    if (above !== undefined)
      for (const giver of r.from)
        ways.push({
          key: `${giver}>${id}`,
          after: giver,
          d: `M${names - 10} ${above}H${to.x + 22}C${to.x + 4} ${above} ${to.x} ${above + 8} ${to.x} ${above + 26}V${to.y}`,
        });
  });
  return { height, points, ways };
}

const DEEP = 44;
const SIDE = 7;

/** The same course small, from left to right: the branches lie above and
 * below the line in turn. */
export function small({ rows }: Course): Drawing & { width: number } {
  const kids = rows.map((_, i) =>
    rows.flatMap((r, n) => (r.up === i ? [n] : [])),
  );
  const side: number[] = [];
  let above = 0;
  let below = 0;
  const put = (i: number, lies: number) => {
    side[i] = lies;
    const main = kids[i]?.find((n) => rows[n]?.lane === rows[i]?.lane);
    for (const n of kids[i] ?? [])
      if (n !== main) put(n, above <= below ? -++above : ++below);
    if (main !== undefined) put(main, lies);
  };
  rows.forEach((r, i) => {
    if (r.up === undefined) put(i, i ? ++below : 0);
  });
  const middle = above * SIDE + 7;
  const points = rows.map((r, i) => ({
    x: 26 + r.depth * DEEP,
    y: middle + (side[i] ?? 0) * SIDE,
  }));
  const ways = rows.flatMap((r, i): Way[] => {
    const to = points[i];
    if (!to) return [];
    const id = r.step.id;
    if (r.up === undefined) return [{ key: `>${id}`, d: `M0 ${to.y}H${to.x}` }];
    return [r.up, ...r.joins].flatMap((n) => {
      const from = points[n];
      const after = rows[n]?.step.id;
      if (!from) return [];
      return [
        {
          key: `${after}>${id}`,
          after,
          d: `M${from.x} ${from.y}C${from.x + 24} ${from.y} ${to.x - 26} ${to.y} ${to.x} ${to.y}`,
        },
      ];
    });
  });
  return {
    height: (above + below) * SIDE + 14,
    points,
    ways,
    width: Math.max(0, ...points.map((p) => p.x)) + 12,
  };
}
