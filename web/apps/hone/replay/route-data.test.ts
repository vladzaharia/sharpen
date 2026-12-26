import { describe, expect, it, vi } from "vitest";
import type {
  ReplayIndex,
  ReplaySpot,
  ReplayTick,
} from "../../../../src/team/coaching/replay-format";
import {
  type LocatedPoint,
  type MotionPoint,
  motionPageSize,
  movement,
} from "../../../../src/team/coaching/replay-motion";
import { printKey } from "../../../../src/team/coaching/replay-print";
import type { ReadReplay } from "./access";
import { gameLog } from "./game-log";
import type { Moment } from "./moments";
import {
  beforeAt,
  closestSample,
  density,
  nearest,
  observed,
  positionAt,
  rinkPosition,
  routeData,
  skatePath,
  visibleEntries,
  whileVisible,
} from "./route-data";
import { loadRoute } from "./route-load";
import type { Jump } from "./timeline";

const lightBlue = printKey(0, 14);

function dot(us: number, x = 0, y = 0): LocatedPoint {
  return [us, 7, x, y, 1, 1];
}

function cue(
  id: string,
  decision: number,
  changes: Partial<Moment> = {},
): Jump {
  const moment: Moment = {
    id,
    key: "touch",
    scope: "You",
    start: 0,
    end: 10,
    decision,
    print: { number: 0, color: 14 },
    matched: true,
    goalie: false,
    hits: 1,
    seen: 1,
    unclear: 0,
    ...changes,
  };
  return {
    at: moment.start,
    end: moment.end,
    stamp: decision,
    name: id,
    moment,
  };
}

function log(...items: Jump[]) {
  return gameLog(
    [{ id: "moments", name: "Key moments", items }],
    [{ start: 0, end: 10 }],
  );
}

describe("mapped time", () => {
  it("counts connected positions only and clips personal puck control to those observations", () => {
    const a = dot(1_000_000);
    const b = dot(1_200_000);
    const c = dot(1_600_000);
    const d = dot(1_800_000);
    const e = dot(2_000_000);
    const reads = log(
      cue("puck", 1, {
        control: [{ start: 1, end: 1.85, control: "player" }],
      }),
    );
    const rows = [a, b, c, d, e];
    const data = routeData(rows, undefined, reads, lightBlue);
    expect(data.mappedUs).toBe(600_000);
    expect(data.heldUs).toBe(450_000);
    expect(data.held).toEqual([a, b, c, d]);
    expect(data.touches).toEqual([a, c]);
    expect(routeData(rows, undefined, reads, printKey(0, 11)).heldUs).toBe(0);
    const scoped = routeData(rows, { start: 1.1, end: 1.99 }, reads, lightBlue);
    expect(scoped.mappedUs).toBe(200_000);
    expect(scoped.heldUs).toBe(200_000);
  });

  it("does not add a final sample, off-rink time or an impossible jump", () => {
    const rows: MotionPoint[] = [
      dot(0),
      dot(200_000, -500),
      [400_000, 7, null, null, 1, 1],
      dot(600_000),
      [800_000, 7, 0, 0, 0, 0],
      dot(1_000_000),
    ];
    const data = routeData(rows, undefined, log(), lightBlue);
    expect(data.mappedUs).toBe(0);
    expect(data.heldUs).toBe(0);
  });
});

describe("events while a sweater is visible", () => {
  const rows = [dot(1_000_000), dot(1_200_000), dot(1_600_000)];
  const context = (at: number) => ({ at, name: "Shot" });
  const possession = (start: number, end: number): Jump => ({
    at: start,
    end,
    name: "Puck",
    control: "player",
    shirt: lightBlue,
  });

  it("uses the action clock and requires the personal number and color together", () => {
    expect(whileVisible(rows, lightBlue, cue("a", 1.12))).toBe(true);
    expect(whileVisible(rows, printKey(0, 11), cue("a", 1.12))).toBe(false);
    expect(
      whileVisible(
        rows,
        lightBlue,
        cue("b", 1, { print: { number: 1, color: 14 } }),
      ),
    ).toBe(false);
    expect(
      whileVisible(rows, lightBlue, cue("b", 1, { print: undefined })),
    ).toBe(false);
    expect(
      whileVisible(
        rows,
        lightBlue,
        cue("c", 1, { print: { number: 100, color: 13 } }),
      ),
    ).toBe(false);
    expect(
      whileVisible(
        rows,
        lightBlue,
        cue("d", 1, { scope: "Team", print: undefined }),
      ),
    ).toBe(true);
  });
  it("does not carry a measurement across a break, the edge of a shift or a selector jump", () => {
    expect(whileVisible(rows, lightBlue, context(0.999999))).toBe(false);
    expect(whileVisible(rows, lightBlue, context(1.299999))).toBe(true);
    expect(whileVisible(rows, lightBlue, context(1.3))).toBe(false);
    expect(whileVisible(rows, lightBlue, context(1.4))).toBe(false);
    expect(whileVisible(rows, lightBlue, { ...context(1.2), shift: 0 })).toBe(
      false,
    );
    expect(
      whileVisible(rows, lightBlue, context(1.15), { start: 1.1, end: 1.6 }),
    ).toBe(false);
    expect(
      whileVisible(rows, lightBlue, context(1.6), { start: 1.1, end: 1.6 }),
    ).toBe(false);
    expect(whileVisible(rows, printKey(0), context(1.2))).toBe(false);
    expect(
      whileVisible(rows, lightBlue, {
        ...context(0.7),
        goal: true,
        stamp: 1.2,
      }),
    ).toBe(true);
  });
  it("jumps to the first recorded overlap without rewriting the reviewed interval", () => {
    const overall = possession(0.8, 2);
    const goal = { ...context(0.7), stamp: 1.2, goal: true as const };
    const events = [overall, goal, { ...context(0.6), stamp: 1.5 }];
    const blues = visibleEntries(events, rows, lightBlue, {
      start: 1.11,
      end: 1.53,
    });
    expect(blues).toEqual([
      { ...overall, seekAt: 1.2 },
      { ...goal, seekAt: 1.2 },
    ]);
    expect(visibleEntries(events, rows, printKey(0, 11))).toEqual([
      { ...goal, seekAt: 1.2 },
    ]);
    expect(
      visibleEntries(events, rows, lightBlue, { start: 1.41, end: 1.6 }),
    ).toEqual([]);
    expect(events.some((item) => "seekAt" in item)).toBe(false);
  });
  it("only includes control with a measurement inside the half-open interval", () => {
    expect(whileVisible(rows, lightBlue, possession(1.1, 1.2))).toBe(false);
    expect(whileVisible(rows, lightBlue, possession(1.2, 1.3))).toBe(true);
    expect(whileVisible(rows, printKey(0, 11), possession(1.1, 1.3))).toBe(
      false,
    );
    expect(
      whileVisible(rows, lightBlue, {
        ...possession(1, 1.3),
        shirt: undefined,
      }),
    ).toBe(false);
    expect(
      whileVisible(rows, lightBlue, {
        ...possession(1, 1.3),
        control: "theirs",
        shirt: undefined,
      }),
    ).toBe(true);
    expect(
      whileVisible(rows, lightBlue, possession(0.5, 2), {
        start: 1.2,
        end: 1.45,
      }),
    ).toBe(true);
    expect(
      whileVisible(rows, lightBlue, possession(1.25, 1.8), {
        start: 1.2,
        end: 1.45,
      }),
    ).toBe(false);
  });
});

describe("measured positions on a 200 × 85 foot rink", () => {
  it("puts positive y on the far side and projects tenths of a foot without rounding to feet", () => {
    const center = dot(0);
    const far = dot(200_000, -890, 185);
    const near = dot(400_000, 891, -186);
    const dots = [center, far, near];
    expect(rinkPosition(center)).toEqual({ x: 100, y: 42.5 });
    expect(rinkPosition(far)).toEqual({ x: 11, y: 24 });
    expect(rinkPosition(near)).toEqual({ x: 189.1, y: 61.1 });
    expect(nearest(dots, 11.1, 24, 0)).toBe(far);
    expect(nearest(dots, 189, 61.2, 0)).toBe(near);
    expect(nearest([], 100, 42.5, 0)).toBeUndefined();
  });

  it("lands on the nearest actual sample of the chosen shirt inside the active half-open scope", () => {
    const dots = [dot(0), dot(1_000_000), dot(1_200_000), dot(3_000_000)];
    expect(closestSample(dots, 0, 1, 1.2)).toBe(dots[1]);
    expect(closestSample(dots, 5, 1, 1.2)).toBe(dots[1]);
    expect(closestSample(dots, 1.11, 1, 1.3)).toBe(dots[2]);
    expect(closestSample(dots, 1.1, 1, 1.3)).toBe(dots[1]);
    expect(closestSample(dots, 1.1, 1.01, 1.2)).toBeUndefined();
    expect(closestSample([], 0, 0, 1)).toBeUndefined();
  });
  it("prefers the closest clock on repeat visits and equidistant hits", () => {
    const first = dot(100_000);
    const second = dot(7_300_000, 2);
    const last = dot(9_500_000);
    expect(nearest([first, second, last], 100, 42.5, 7.3)).toBe(last);
    expect(nearest([first, second], 100.1, 42.5, 7.3)).toBe(second);
    expect(nearest([second, last], 100.1, 42.5, 7.3)).toBe(second);
    expect(nearest([first, second], 100.099, 42.5, 7.3)).toBe(first);
  });

  it("counts samples on either side of the blue lines without weighting gaps", () => {
    const left = dot(0, -256),
      right = dot(8_000_000, 256);
    const a = dot(200_000, -255),
      b = dot(400_000, 255);
    const unseen: MotionPoint = [600_000, 7, null, null, 1, 0];
    const rows = [left, a, b, unseen, right];
    const route = routeData(rows, undefined, log(), lightBlue);
    expect(route.rows).toEqual(rows);
    expect(route.dots).toEqual([left, a, b, right]);
    expect(route.zones).toEqual([[left], [a, b], [right]]);
    expect(route.runs).toEqual([
      { start: 0, end: 0.6, num: 4 },
      { start: 8, end: 8, num: 1 },
    ]);
  });

  it("groups stops by position, preserving one-off samples in the lowest heat band", () => {
    const heat = density([
      dot(0),
      dot(200_000),
      dot(10_000_000),
      dot(10_200_000),
      dot(11_000_000, -600),
      dot(11_200_000, -600),
      dot(11_400_000, 600),
    ]);
    expect(heat.peak).toBe(4);
    expect(heat.bands.map((d) => d.match(/M/g)?.length ?? 0)).toEqual([
      1, 0, 0, 1, 0, 0, 1,
    ]);
    expect(density([]).bands.join("")).toBe("");
  });
});

describe("the skate line at the replay clock", () => {
  it("uses the last actual exposure, never a future or stale sample or a previous location after losing calibration", () => {
    const p = dot(1_123_456);
    const rows: MotionPoint[] = [
      p,
      [1_523_456, 7, null, null, 1, 1],
      dot(1_623_456),
    ];
    expect(beforeAt([], 0)).toBe(-1);
    expect(beforeAt(rows, 1_123_455)).toBe(-1);
    expect(beforeAt(rows, 1_123_456)).toBe(0);
    expect(beforeAt(rows, 1_623_457)).toBe(2);
    expect(positionAt(rows, 1.123456)).toBe(p);
    expect(positionAt(rows, 1.423455)).toBe(p);
    for (const t of [1.123455, 1.423456, 1.523456, 1.623455]) {
      expect(positionAt(rows, t)).toBeUndefined();
      expect(skatePath(rows, t)).toEqual([]);
    }
    expect(skatePath(rows, 1.623456)).toEqual([rows[2]]);
  });

  it("stands until the next look at 3.75 looks a second", () => {
    const rows = [dot(0), dot(266_933, 5)];
    for (const t of [0.26, 0.266932]) {
      expect(positionAt(rows, t)).toBe(rows[0]);
      expect(observed(rows, t)).toBe(rows[0]);
      expect(skatePath(rows, t)).toEqual([rows[0]]);
    }
  });

  it("keeps at most the last six seconds based on elapsed time, including the exact boundary", () => {
    const rows = Array.from({ length: 63 }, (_, i) => dot(i * 100_000, i));
    expect(skatePath(rows, 6.1)).toEqual(rows.slice(1, 62));
    expect(skatePath(rows, 6.100001)).toEqual(rows.slice(2, 62));
  });

  it("needs reciprocal links on the same local ID between samples 100–300 ms apart", () => {
    const a = dot(0);
    for (const us of [100_000, 300_000]) {
      const rows = [a, dot(us)];
      expect(skatePath(rows, us / 1e6)).toEqual(rows);
    }
    const breaks: [MotionPoint, MotionPoint][] = [
      [a, dot(99_999)],
      [a, dot(300_001)],
      [a, [200_000, 8, 0, 0, 1, 1]],
      [a, [200_000, 7, 0, 0, 0, 1]],
      [[0, 7, 0, 0, 1, 0], dot(200_000)],
    ];
    for (const [from, to] of breaks) {
      const rows = [from, to];
      expect(skatePath(rows, to[0] / 1e6)).toEqual([to]);
      expect(routeData(rows, undefined, log(), lightBlue).runs).toHaveLength(2);
    }
  });

  it("checks the diagonal distance of a projection jump and can start drawing again after it", () => {
    const atLimit = [dot(0), dot(200_000, 66, 88)];
    expect(skatePath(atLimit, 0.2)).toEqual(atLimit);
    const beyond = [dot(0), dot(200_000, 66, 89), dot(400_000, 67, 90)];
    expect(skatePath(beyond, 0.4)).toEqual(beyond.slice(1));
  });
});

describe("coaching on a selected jersey", () => {
  it("pins the decision to a recent measured position of the exact personal print only", () => {
    const p = dot(1_000_000);
    const rows: MotionPoint[] = [p, [1_350_000, 7, null, null, 1, 0]];
    const personal = cue("decision", 1.05);
    const events = log(
      personal,
      cue("different number", 1, { print: { number: 1, color: 14 } }),
      cue("different color", 1, { print: { number: 0, color: 9 } }),
      cue("unknown color", 1, { print: { number: 0, color: 0 } }),
      cue("old report", 1, { print: { number: 0 } }),
      cue("no print", 1, { print: undefined }),
      cue("team", 1, { scope: "Team" }),
      cue("early", 0.999999),
      cue("stale", 1.3),
      cue("unlocated", 1.35),
    );
    const data = routeData(rows, undefined, events, lightBlue);
    expect(data.decisions).toEqual([{ dot: p, j: personal }]);
    expect(data.held).toEqual([]);
  });

  it("marks only direct control, excluding disputes, missing positions and the interval end", () => {
    const rows: MotionPoint[] = [
      dot(800_000),
      dot(1_000_000),
      dot(1_200_000),
      dot(1_400_000),
      dot(1_600_000),
      [1_800_000, 7, null, null, 1, 1],
      dot(2_000_000),
      dot(2_200_000),
    ];
    const events = log(
      cue("team", 0.8, {
        scope: "Team",
        control: [{ start: 0.8, end: 2.4, control: "ours" }],
      }),
      cue("carry", 1, { control: [{ start: 1, end: 2.2, control: "player" }] }),
      cue("other shirt", 1.2, {
        print: { number: 0, color: 9 },
        control: [{ start: 1.2, end: 1.4, control: "player" }],
      }),
      cue("disputed", 1.6, {
        control: [{ start: 1.6, end: 1.8, control: "loose" }],
      }),
    );
    const data = routeData(rows, undefined, events, lightBlue);
    expect(data.held).toEqual([rows[1], rows[3], rows[6]]);
    expect(
      routeData(rows, { start: 1.4, end: 2 }, events, lightBlue).held,
    ).toEqual([rows[3]]);
  });

  it("does not transfer control from a different number, color, or team cue", () => {
    const control: Moment["control"] = [
      { start: 2, end: 3, control: "player" },
    ];
    for (const changes of [
      { scope: "Team" },
      { print: undefined },
      { print: { number: 0 } },
      { print: { number: 0, color: 9 } },
      { print: { number: 1, color: 14 } },
    ]) {
      const events = log(cue("another", 2, { ...changes, control }));
      expect(
        routeData([dot(2_000_000)], undefined, events, lightBlue).held,
      ).toEqual([]);
    }
  });

  it("keeps a decision at the shift end off the previous shift's last point", () => {
    const rows: MotionPoint[] = [dot(2_800_000), dot(3_000_000)];
    const inside = cue("inside", 2.8);
    const outside = cue("outside", 3);
    const data = routeData(
      rows,
      { start: 2.8, end: 3 },
      log(inside, outside),
      lightBlue,
    );
    expect(data.dots).toEqual([rows[0]]);
    expect(data.decisions.map(({ j }) => j.name)).toEqual(["inside"]);
    const clipped = routeData(
      rows,
      { start: 2.8, end: 2.81 },
      log(inside, cue("next", 2.810001)),
      lightBlue,
    );
    expect(clipped.decisions.map(({ j }) => j.name)).toEqual(["inside"]);
  });
});

const game = "game-test";
const legacy: ReplaySpot = [7, 1920, 960, 52, 126, 0, 0, 2, 1, 1, 0, 0];

// One exposure per part makes page boundaries and skipped parts visible.
function reel(count: number, plain: number[] = []): ReplayIndex {
  return {
    version: 1,
    lens: [0, 20, 0],
    seconds: count / 5,
    parts: Array.from({ length: count }, (_, index) => ({
      index,
      start: index / 5,
      seconds: 0.2,
      ...(plain.includes(index) && { plain: true }),
    })),
  };
}

function request(
  index: ReplayIndex,
  read: ReadReplay,
  key = lightBlue,
  signal = new AbortController().signal,
) {
  return loadRoute(game, read, index, key, signal);
}

function page(part: number, rows: MotionPoint[] = []) {
  return { part, jersey: 0, color: 14, rows };
}

// Track 7 repeats. Other detections have no links to neighboring samples.
function mark(
  local = 7,
  color = 14,
  number = 0,
): Extract<ReplaySpot, { length: 15 }> {
  const link = local === 7 ? 1 : 0;
  return [
    local,
    1920,
    960,
    52,
    126,
    -123,
    246,
    2,
    color,
    link,
    0,
    0,
    link,
    link,
    number,
  ];
}

function source(index: ReplayIndex, ticks: (part: number) => ReplayTick[]) {
  return vi.fn<ReadReplay>(async (_id, { part, jersey, color }) => {
    if (part === undefined || jersey === undefined || color === undefined)
      throw Error("Missing selection");
    const result = await movement(index, part, jersey, color, async (i) =>
      ticks(i),
    );
    return result ? Response.json(result) : new Response(null, { status: 404 });
  });
}

describe("motion pages for one recording and shirt", () => {
  it("counts plain parts in page offsets but never reads a map for them", async () => {
    const index = reel(33, [2, 31]);
    const signal = new AbortController().signal;
    const ticks = vi.fn((_part: number): ReplayTick[] => [
      [0, 15, 50, 90, [mark()]],
    ]);
    const read = source(index, ticks);
    const rows = await request(index, read, lightBlue, signal);
    expect(motionPageSize).toBe(16);
    expect(read.mock.calls).toEqual(
      [0, 16, 32].map((part) => [
        game,
        { motion: 1, part, jersey: 0, color: 14 },
        signal,
      ]),
    );
    const mapped = index.parts.filter((p) => !p.plain);
    expect(ticks.mock.calls.map(([i]) => i).sort((a, b) => a - b)).toEqual(
      mapped.map((p) => p.index),
    );
    expect(rows.map(([us]) => us)).toEqual(
      mapped.map((p) => p.index * 200_000),
    );
    expect(routeData(rows, undefined, log(), lightBlue).runs).toEqual([
      { start: 0, end: 0.2, num: 2 },
      { start: 0.6, end: 6, num: 28 },
      { start: 6.4, end: 6.4, num: 1 },
    ]);
    expect(rows.at(-1)?.slice(4)).toEqual([0, 0]);
  });

  it("selects only an unambiguous quality-two print at the actual game clock", async () => {
    const index: ReplayIndex = {
      ...reel(1),
      seconds: 11,
      parts: [{ index: 0, start: 9.123456, seconds: 1 }],
    };
    const weak = mark();
    weak[7] = 1;
    const boards = mark();
    boards[5] = 900;
    boards[6] = 400;
    const samples = [
      [mark(), mark(8, 9), mark(9, 14, 1)],
      [mark(), mark(10)],
      [mark(11, 0), mark()],
      [weak],
      [boards],
    ];
    const read = source(index, () =>
      samples.map((spots, i) => [0, 15, 50, 90, spots, 16_667 + i * 200_000]),
    );
    const rows = await request(index, read);
    expect(rows).toEqual([
      [9_140_123, 7, -123, 246, 0, 0],
      [9_940_123, 7, null, null, 0, 0],
    ]);
    const data = routeData(rows, undefined, log(), lightBlue);
    expect(data.dots).toEqual([rows[0]]);
    expect(skatePath(rows, 9.940123)).toEqual([]);
  });

  it("does not pin a decision at an ambiguous sample to the previous sighting", async () => {
    const index = reel(3);
    const read = source(index, (i) => [
      [0, 15, 50, 90, i === 1 ? [mark(), mark(8)] : [mark()]],
    ]);
    const rows = await request(index, read);
    expect(rows.map(([us]) => us)).toEqual([0, 400_000]);
    const events = log(
      cue("ambiguous", 0.2, {
        control: [{ start: 0.2, end: 0.4, control: "player" }],
      }),
    );
    const data = routeData(rows, undefined, events, lightBlue);
    expect(data.held).toEqual([]);
    expect(data.decisions.map(({ dot }) => dot[0])).toEqual([]);
  });

  it("does not connect through legacy contacts, a missing measurement or an uncalibrated position", async () => {
    const index = reel(7);
    const camera = mark();
    camera[5] = camera[6] = null;
    const frames = [
      [mark()],
      [legacy],
      [mark()],
      null,
      [mark()],
      [camera],
      [mark()],
    ];
    const rows = await request(
      index,
      source(index, (i) => [[0, 15, 50, 90, frames[i] ?? null]]),
    );
    expect(rows.map(([us]) => us)).toEqual([
      0, 400_000, 800_000, 1_000_000, 1_200_000,
    ]);
    expect(routeData(rows, undefined, log(), lightBlue).dots).toHaveLength(4);
    expect(skatePath(rows, 1.2)).toEqual([rows[4]]);
  });

  it("breaks at a one-microsecond film gap even across adjacent page numbers", async () => {
    const index = reel(17);
    index.parts[16] = { index: 16, start: 3.200001, seconds: 0.2 };
    index.seconds = 3.400001;
    const rows = await request(
      index,
      source(index, () => [[0, 15, 50, 90, [mark()]]]),
    );
    expect(rows[15]?.[5]).toBe(0);
    expect(rows[16]?.[4]).toBe(0);
    expect(skatePath(rows, 3.200001)).toEqual([rows[16]]);
  });

  it("takes the incoming exposure once when movie clocks overlap by a microsecond", async () => {
    const index = reel(2);
    index.parts[1] = { index: 1, start: 0.199999, seconds: 0.2 };
    const incoming = mark();
    incoming[5] = 411;
    const read = source(index, (i) =>
      i === 0
        ? [[0, 15, 50, 90, [mark()], 199_999]]
        : [[0, 15, 50, 90, [incoming]]],
    );
    expect(await request(index, read)).toEqual([[199_999, 7, 411, 246, 0, 0]]);
  });

  it("does not draw a direct link over a missed sample even with a 200 ms gap", async () => {
    const index: ReplayIndex = {
      ...reel(2),
      parts: [{ index: 0, start: 0, seconds: 0.4 }],
    };
    const a = mark(),
      b = mark();
    a[13] = 2;
    b[9] = 0;
    b[12] = 2;
    const read = source(index, () => [
      [0, 15, 50, 90, [a], 0],
      [0, 15, 50, 90, [], 100_000],
      [0, 15, 50, 90, [b], 200_000],
    ]);
    const rows = await request(index, read);
    expect(rows.map((p) => p.slice(4))).toEqual([
      [0, 0],
      [0, 0],
    ]);
    expect(skatePath(rows, 0.2)).toEqual([rows[1]]);
  });

  it("removes tentative outer links and incompatible links at a page boundary", async () => {
    const index = reel(17);
    const mismatches: MotionPoint[] = [
      [3_200_000, 9, 0, 0, 1, 1],
      [3_200_000, 7, 0, 0, 0, 1],
      dot(3_300_001),
    ];
    for (const b of mismatches) {
      const rows = await request(index, async (_, { part }) =>
        Response.json(part === 0 ? page(0, [dot(3_000_000)]) : page(16, [b])),
      );
      expect(rows.map((p) => p.slice(4))).toEqual([
        [0, 0],
        [0, 0],
      ]);
    }
  });
});

describe("route selection and failed reads", () => {
  it("keeps the historical recording ID and continues past an entire legacy page", async () => {
    const index = reel(17);
    const id = "scrimmage-2031-02-03";
    const signal = new AbortController().signal;
    const read = source(index, (i) => [
      [0, 15, 50, 90, [i < 16 ? legacy : mark()]],
    ]);
    const rows = await loadRoute(id, read, index, lightBlue, signal);
    expect(rows).toEqual([[3_200_000, 7, -123, 246, 0, 0]]);
    expect(read.mock.calls.map(([recording]) => recording)).toEqual([id, id]);
    for (const [, , passed] of read.mock.calls) expect(passed).toBe(signal);
  });

  it("makes no request without a usable color and lens", async () => {
    const read = vi.fn<ReadReplay>();
    const index = reel(1);
    for (const key of [0, 99, -1, 1700]) {
      expect(await request(index, read, key)).toEqual([]);
    }
    expect(await request({ ...index, lens: undefined }, read)).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps other colors separate for a jersey numbered zero", async () => {
    const index = reel(1);
    const other = mark(8, 9);
    other[5] = 310;
    const read = source(index, () => [[0, 15, 50, 90, [mark(), other]]]);
    expect(await request(index, read, printKey(0, 9))).toEqual([
      [0, 8, 310, 246, 0, 0],
    ]);
    expect(await request(index, read, lightBlue)).toEqual([
      [0, 7, -123, 246, 0, 0],
    ]);
  });

  it("rejects a cancelled selection before any read", async () => {
    const controller = new AbortController();
    controller.abort();
    const read = vi.fn<ReadReplay>();
    await expect(
      request(reel(1), read, lightBlue, controller.signal),
    ).rejects.toBe(controller.signal.reason);
    expect(read).not.toHaveBeenCalled();
  });

  it("discards prior pages when the selection changes during the final read", async () => {
    const controller = new AbortController();
    const reason = new Error("Selection changed");
    const read = vi.fn<ReadReplay>(async (_, { part }) => {
      if (part === 0) return Response.json(page(0, [dot(0)]));
      controller.abort(reason);
      return Response.json(page(16, [dot(3_200_000)]));
    });
    await expect(
      request(reel(17), read, lightBlue, controller.signal),
    ).rejects.toBe(reason);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it.each([401, 403, 404, 410])(
    "stops on a denied second page (%i) without returning the first",
    async (status) => {
      const read = vi.fn<ReadReplay>(async (_, { part }) =>
        part === 0
          ? Response.json(page(0, [dot(0)]))
          : Response.json(page(16, [dot(3_200_000)]), { status }),
      );
      await expect(request(reel(33), read)).rejects.toThrow();
      expect(read.mock.calls.map(([, query]) => query.part)).toEqual([0, 16]);
    },
  );

  it("rejects a truncated response", async () => {
    await expect(
      request(reel(1), async () => new Response('{"rows":[')),
    ).rejects.toThrow();
  });

  it("treats a malformed mapped part as a failed read, not an empty page", async () => {
    const index = reel(33);
    const read = source(index, (i) =>
      i === 16 ? [] : [[0, 15, 50, 90, [mark()]]],
    );
    await expect(request(index, read)).rejects.toThrow();
    expect(read.mock.calls.map(([, query]) => query.part)).toEqual([0, 16]);
  });

  it.each([
    ["wrong page", page(16)],
    ["wrong number", { ...page(0), jersey: 1 }],
    ["wrong color", { ...page(0), color: 9 }],
    ["duplicate time", page(0, [dot(0), [0, 8, 1, 2, 0, 0]])],
    ["reversed clock", page(0, [dot(100_000), dot(0)])],
    ["video without a map", page(0, [dot(200_000)])],
    ["next page", page(0, [dot(3_200_000)])],
    ["incomplete position", page(0, [[0, 7, null, 100, 0, 0]])],
    ["outside rounded corner", page(0, [dot(0, 900, 400)])],
    ["unusable local ID", page(0, [[0, 0, 0, 0, 0, 0]])],
    ["extra field", { ...page(0), rows: [[...dot(0), "extra"]] }],
    ["non-direct link flag", { ...page(0), rows: [[0, 7, 0, 0, 2, 0]] }],
  ] as const)("rejects %s without fetching later pages", async (_, invalid) => {
    const read = vi.fn<ReadReplay>(async () => Response.json(invalid));
    await expect(request(reel(17, [1]), read)).rejects.toThrow();
    expect(read).toHaveBeenCalledTimes(1);
  });
});
