import { describe, expect, it } from "vitest";
import {
  lookPeople,
  type ReplayIndex,
  type ReplaySpan,
  type ReplaySpot,
  type ReplayTick,
  validReplayMap,
} from "../src/team/coaching/replay-format";
import {
  addMotion,
  finishMotion,
  type MotionAccumulator,
  newMotion,
  type StudyMotion,
} from "../src/team/coaching/study-motion";
import { shiftCoverage } from "../src/team/coaching/study-shifts";
import { shiftWindow } from "../src/team/coaching/study-skating";

type Mark = Extract<ReplaySpot, { length: 15 }>;
function mark(
  number: number | null = 0,
  color = 14,
  id = 1,
  prev = 1,
  next = 1,
): Mark {
  return [
    id,
    1440,
    970,
    45,
    110,
    0,
    0,
    2,
    color,
    prev === 1 ? 1 : 0,
    0,
    0,
    prev,
    next,
    number,
  ];
}
const pair = () => [mark(), mark(99, 14, 2)];
const empty = { jerseys: [], pairs: [] };
function together(seconds: number, at: number) {
  return {
    jerseys: [0, 99].map((number) => ({ number, color: 14, seconds, at })),
    pairs: [{ a: 0, b: 99, color: 14, seconds, at }],
  };
}
function series(
  n: number,
  draw: (i: number) => ReplaySpot[] | null = pair,
): ReplayTick[] {
  return Array.from({ length: n }, (_, i) => [0, 18, 56, 0, draw(i)]);
}
function timed(offsets: number[]): ReplayTick[] {
  return offsets.map((at) => [0, 18, 56, 0, pair(), at]);
}
function replay(spans: ReplaySpan[]): ReplayIndex {
  const parts = spans.map((span, index) => ({ ...span, index }));
  const last = parts.at(-1);
  if (!last) throw new Error("Empty test index");
  return {
    version: 1,
    seconds: last.start + last.seconds,
    lens: [0, 18, 0],
    parts,
  };
}
function restore(state: MotionAccumulator): MotionAccumulator {
  return JSON.parse(JSON.stringify(state));
}
function study(index: ReplayIndex, maps: ReplayTick[][]) {
  let state = newMotion();
  for (const p of index.parts) {
    const map = maps[p.index] ?? [];
    if (!p.plain) expect(validReplayMap(map, p)).toBe(true);
    addMotion(state, index, p, map);
    state = restore(state);
  }
  return finishMotion(state);
}
describe("Filmed skating routes", () => {
  const index = replay([
    { start: 0, seconds: 1 },
    { start: 1, seconds: 1 },
  ]);
  const chart = { number: 0, shiftStarts: [0], shiftSeconds: [2] };
  const inside = [320, 310, 300, 260, 220, 180, 140, 100, 90, 80];
  function run(
    draw: (i: number, p: Mark) => ReplaySpot[] = (_, p) => [p],
    rows = [chart],
  ) {
    let state = newMotion();
    const window = shiftWindow(rows);
    for (const part of index.parts) {
      const map = series(5, (j) => {
        const i = part.index * 5 + j;
        const p = mark();
        p[6] = inside[i] ?? 0;
        return draw(i, p);
      });
      expect(validReplayMap(map, part)).toBe(true);
      addMotion(state, index, part, map, undefined, window);
      state = restore(state);
    }
    return finishMotion(state);
  }

  it("keeps the exact consecutive positions of #0 across a part and a restart without affecting pair totals", () => {
    expect(run()).toMatchObject({
      routes: [
        {
          number: 0,
          color: 14,
          at: 0,
          end: 1.8,
          shift: 1,
          move: "inside",
          line: inside.map((y) => [0, y]),
        },
      ],
      pairs: [],
      jerseys: [{ seconds: 1.8 }],
    });
    expect(
      run((i, p) => {
        p[6] = -(inside[9 - i] ?? 0);
        return [p];
      }).routes?.[0]?.move,
    ).toBe("wide");
    expect(
      run((i, p) => {
        p[6] = 0;
        p[5] = Math.max(-299, Math.min(299, (i - 4.5) * 83));
        return [p];
      }).routes,
    ).toBeUndefined();
    // A complete crossing of the neutral zone requires sustained endpoints.
    const [part] = replay([{ start: 0, seconds: 3 }]).parts;
    expect.assert(part);
    const state = newMotion();
    addMotion(
      state,
      replay([part]),
      part,
      series(15, (i) => {
        const p = mark();
        p[5] = Math.max(-315, Math.min(315, (i - 7) * 68));
        return [p];
      }),
      undefined,
      shiftWindow([{ ...chart, shiftSeconds: [3] }]),
    );
    expect(finishMotion(state).routes).toMatchObject([
      { move: "through", color: 14, number: 0 },
    ]);
  });

  it("rejects a gap, a changed tracking id, one-way link, ambiguous digits, an uncertain color, an unlocated skate or a teleport", () => {
    const failures: ((p: Mark) => ReplaySpot[])[] = [
      (p) => {
        p[14] = null;
        return [p];
      },
      (p) => {
        p[9] = 0;
        p[12] = 0;
        return [p];
      },
      (p) => [p, mark(0, 14, 2, 0, 0)],
      (p) => [p, mark(0, 0, 2, 0, 0)],
      (p) => {
        p[7] = 1;
        return [p];
      },
      (p) => {
        p[6] = null;
        p[5] = null;
        return [p];
      },
      (p) => {
        p[5] = 900;
        return [p];
      },
    ];
    for (const change of failures)
      expect(run((i, p) => (i === 5 ? change(p) : [p])).routes).toBeUndefined();
    expect(
      run((i, p) => {
        if (i >= 5) p[0] = 3;
        return [p];
      }).routes,
    ).toBeUndefined();
    expect(
      run((i, p) => {
        if (i === 4) p[13] = 0;
        return [p];
      }).routes,
    ).toBeUndefined();
    expect(run((_, p) => [p, mark(0, 4, 2)]).routes?.length).toBe(1);
    expect(
      run((i, p) => {
        if (i === 2) p[6] = 265;
        return [p];
      }).routes,
    ).toBeUndefined();
  });

  it("never combines intervals or attributes an endpoint at a shift change", () => {
    for (const rows of [
      [],
      [chart, chart],
      [{ ...chart, shiftSeconds: [1.8] }],
      [{ ...chart, shiftStarts: [0.1] }],
      [{ number: 0, shiftStarts: [0, 1], shiftSeconds: [1, 1] }],
      [{ number: 0, shiftStarts: [0, 1], shiftSeconds: [2, 1] }],
      [{ number: 0, shiftStarts: [0, 1], shiftSeconds: [2] }],
    ])
      expect(run(undefined, rows).routes).toBeUndefined();
  });
});
describe("Shift boundaries on simultaneous sightings", () => {
  const index = replay([
    { start: 0, seconds: 10 },
    { start: 10, seconds: 10 },
    { start: 20, seconds: 10 },
  ]);
  function covered(second: number[], durations: number[]) {
    const coverage = shiftCoverage([
      { number: 0, shiftStarts: [0, 18], shiftSeconds: [16, 12] },
      { number: 99, shiftStarts: second, shiftSeconds: durations },
    ]);
    let state = newMotion();
    for (const p of index.parts) {
      addMotion(state, index, p, series(50), coverage);
      state = restore(state);
    }
    return finishMotion(state, coverage);
  }

  it("clips both clocks before aggregation and keeps the longest supported example through checkpoints", () => {
    const study = covered([5, 19.25], [13, 12]);
    expect(study.jerseys).toEqual(together(29.8, 14.9).jerseys);
    expect(study.pairs).toEqual(together(21.55, 10.5).pairs);
    expect(covered([16], [2]).pairs).toEqual([]);
  });
  it("never double counts overlapping shift rows or joins subsecond intersections", () => {
    expect(covered([5, 8], [8, 7]).pairs).toEqual(together(10, 9).pairs);
    expect(covered([15.1, 19], [2.9, 0.999999]).pairs).toEqual([]);
    expect(covered([5], [1]).pairs).toEqual(together(1, 5.5).pairs);
    expect(covered([0, 12], [8]).pairs).toEqual([]);
  });
});
function one(map: ReplayTick[]) {
  return study(replay([{ start: 0, seconds: map.length / 5 }]), [map]);
}

describe("Connected sweater observations", () => {
  it("keeps #0 and #99, separates known colors, and emits only anonymous clock summaries", () => {
    const input = series(6, () => [
      ...pair(),
      mark(0, 1, 3),
      mark(99, 1, 4),
      mark(77, 0, 5),
      mark(null, 14, 6),
    ]);
    const copy = structuredClone(input);
    const expected = {
      jerseys: [1, 14].flatMap((color) =>
        [0, 99].map((number) => ({ number, color, seconds: 1, at: 0.5 })),
      ),
      pairs: [1, 14].map((color) => ({
        a: 0,
        b: 99,
        color,
        seconds: 1,
        at: 0.5,
      })),
    };
    expect(one(input)).toEqual(expected);
    expect(input).toEqual(copy);
    for (const t of copy) t[4]?.reverse();
    expect(one(copy)).toEqual(expected);
  });

  it("keeps every color of a game, and the rows of ours alone", () => {
    const index = replay([{ start: 0, seconds: 2 }]);
    const state = newMotion();
    const input = series(10, () => [
      ...pair(),
      mark(0, 1, 3),
      mark(99, 1, 4),
      mark(77, 0, 5),
    ]);
    for (const p of index.parts) addMotion(state, index, p, input);
    const both = finishMotion(state);
    expect(both.jerseys.map((j) => j.color)).toContain(1);
    expect(both).not.toHaveProperty("colors");
    const colors = [1, 14];
    expect(finishMotion(state, undefined, { own: 14 })).toEqual({
      colors,
      ...together(1.8, 0.9),
    });
    for (const own of [undefined, 5])
      expect(finishMotion(state, undefined, { own })).toEqual({
        colors,
        ...empty,
      });
  });

  it("intersects actual runs, including an earlier start on the jersey that ends first", () => {
    const input = series(18, (i) => [
      mark(i <= 12 ? 0 : null),
      mark(i >= 4 && i <= 14 ? 20 : null, 14, 2),
      mark(i >= 10 ? 70 : null, 14, 3),
      mark(i < 5 ? 99 : null, 14, 4),
    ]);
    expect(one(input)).toEqual({
      jerseys: [
        { number: 0, color: 14, seconds: 2.4, at: 1.2 },
        { number: 20, color: 14, seconds: 2, at: 1.8 },
        { number: 70, color: 14, seconds: 1.4, at: 2.7 },
      ],
      pairs: [{ a: 0, b: 20, color: 14, seconds: 1.6, at: 1.6 }],
    });
  });

  it("matches an independent intersection of staggered windows over nine restored parts", () => {
    // In exposure ordinals. Vary the arrival and departure orders each time.
    const windows = Array.from({ length: 24 }, (_, n) =>
      [0, 1, 2].map((r) => ({
        start: 30 * r + ((n * 7 + r * 5) % 17),
        end: 30 * r + 17 + ((n * 5 + r * 3) % 12),
      })),
    );
    const index = replay(
      Array.from({ length: 9 }, (_, i) => ({ start: 2 * i, seconds: 2 })),
    );
    const maps = index.parts.map((part) =>
      series(10, (i) => {
        const t = part.index * 10 + i;
        return windows.map((spans, n) =>
          mark(
            spans.some((s) => s.start <= t && t <= s.end) ? n : null,
            14,
            n + 1,
          ),
        );
      }),
    );
    const expected: StudyMotion = { jerseys: [], pairs: [] };
    for (const [a, left] of windows.entries()) {
      for (const [b, right] of windows.entries()) {
        if (b < a) continue;
        const overlaps = left
          .flatMap((x) =>
            right.map((y) => {
              const start = Math.max(x.start, y.start);
              const end = Math.min(x.end, y.end);
              return { length: end - start, at: (start + end) / 10 };
            }),
          )
          .filter((span) => span.length >= 5);
        const longest = overlaps.sort((x, y) => y.length - x.length)[0];
        if (!longest) continue;
        const seconds = overlaps.reduce((n, span) => n + span.length, 0) / 5;
        const row = { color: 14, seconds, at: longest.at };
        if (a === b) expected.jerseys.push({ number: a, ...row });
        else expected.pairs.push({ a, b, ...row });
      }
    }
    expect(study(index, maps)).toEqual(expected);
  });

  it("sums only qualifying runs and selects the midpoint of the first longest run", () => {
    const lengths = [6, 8, 8, 5, 1];
    const index = replay(
      lengths.map((n, i) => ({ start: i * 2, seconds: n / 5 })),
    );
    expect(
      study(
        index,
        lengths.map((n) => series(n)),
      ),
    ).toEqual(together(3.8, 2.7));
  });

  it("uses timed exposures and the exact one-second floor, even late in a long recording", () => {
    const index = replay([{ start: 14398.123456, seconds: 1.3 }]);
    const input = (last: number) =>
      timed([100001, 200001, 500001, 800001, 950001, last]);
    expect(study(index, [input(1100000)])).toEqual(empty);
    expect(study(index, [input(1100001)])).toEqual(together(1, 14398.723457));
    expect(study(index, [input(1100002)])).toEqual(
      together(1.000001, 14398.723457),
    );
  });

  it("vetoes an unknown-color competitor for all colors and a weak duplicate only for its own color", () => {
    const input = (color: number) =>
      series(10, (i) => {
        const spots = [mark(), mark(0, 11, 2), mark(99, 14, 3)];
        if (i === 5) {
          const weak = mark(0, color, 4, 0, 0);
          weak[5] = weak[6] = null;
          weak[7] = 0;
          spots.unshift(weak);
        }
        return spots;
      });
    const survivor = { number: 99, color: 14, seconds: 1.8, at: 0.9 };
    expect(one(input(0))).toEqual({ jerseys: [survivor], pairs: [] });
    expect(one(input(14))).toEqual({
      jerseys: [{ number: 0, color: 11, seconds: 1.8, at: 0.9 }, survivor],
      pairs: [],
    });
  });

  it("cuts both adjoining intervals on a weak, uncalibrated, off-sheet or illegible reading", () => {
    const changes: ((s: Mark) => void)[] = [
      (s) => {
        s[7] = 1;
      },
      (s) => {
        s[5] = s[6] = null;
      },
      (s) => {
        s[5] = 1000;
      },
      (s) => {
        s[6] = -425;
      },
      (s) => {
        s[8] = 0;
      },
      (s) => {
        s[8] = 11;
      },
      (s) => {
        s[14] = null;
      },
      (s) => {
        s[14] = 7;
      },
      (s) => {
        s[5] = 110.000001;
      },
    ];
    for (const change of changes) {
      const input = series(10, (i) => {
        const s = mark();
        if (i === 5) change(s);
        return [s, mark(99, 14, 2)];
      });
      expect(one(input)).toEqual({
        jerseys: [{ number: 99, color: 14, seconds: 1.8, at: 0.9 }],
        pairs: [],
      });
    }
    const edge = series(6, (i) => {
      const s = mark();
      if (i === 2) s[5] = 110;
      return [s, mark(99, 14, 2)];
    });
    expect(one(edge)).toEqual(together(1, 0.5));
  });

  it("never bridges a missing exposure, legacy observation, changed track or linked miss", () => {
    const legacy: ReplaySpot = [17, 1440, 970, 45, 110, 0, 0, 2, 1, 1, 0, 0];
    for (const gap of [null, [], [legacy]]) {
      expect(
        one(
          series(11, (i) => {
            if (i === 5) return gap;
            return [
              mark(0, 14, i < 5 ? 1 : 2, i === 6 ? 0 : 1, i === 4 ? 0 : 1),
            ];
          }),
        ),
      ).toEqual(empty);
    }
    expect(
      one(
        series(10, (i) => [
          mark(0, 14, i < 5 ? 1 : 2, i === 5 ? 0 : 1, i === 4 ? 0 : 1),
        ]),
      ),
    ).toEqual(empty);
    expect(
      one(
        series(11, (i) =>
          i === 5 ? [] : [mark(0, 14, 1, i === 6 ? 2 : 1, i === 4 ? 2 : 1)],
        ),
      ),
    ).toEqual(empty);
  });
});

describe("Replay boundaries and checkpoints", () => {
  it("restores open runs, ignores redelivery and lets snapshots leave the next part connected", () => {
    const index = replay([
      { start: 0.1, seconds: 1.2 },
      { start: 1.3, seconds: 1.2 },
    ]);
    const [a, b] = index.parts;
    if (!a || !b) throw new Error("Missing parts");
    const state = newMotion();
    addMotion(state, index, a, series(6));
    const copy = restore(state);
    expect(finishMotion(state)).toEqual(together(1, 0.6));
    expect(state).toEqual(copy);
    addMotion(copy, index, a, []);
    addMotion(copy, index, b, series(6));
    addMotion(copy, index, b, series(6));
    addMotion(copy, index, a, series(6));
    expect(finishMotion(restore(copy))).toEqual(together(2.2, 1.2));
    expect(copy.live).toEqual([]);
  });

  it("counts a part boundary only for the same direct reciprocal local track", () => {
    const index = replay([
      { start: 0, seconds: 0.6 },
      { start: 0.6, seconds: 0.6 },
    ]);
    expect(study(index, [series(3), series(3)])).toEqual(together(1, 0.5));
    for (const [outgoing, incoming, id] of [
      [0, 1, 1],
      [1, 0, 1],
      [2, 1, 1],
      [1, 2, 1],
      [1, 1, 3],
    ] as const) {
      const a = series(3, (i) => [mark(0, 14, 1, 1, i === 2 ? outgoing : 1)]);
      const b = series(3, (i) => [mark(0, 14, id, i === 0 ? incoming : 1, 1)]);
      expect(study(index, [a, b])).toEqual(empty);
    }
  });

  it("requires 100–300 ms between adjacent mapped exposures inclusive", () => {
    const index = replay([
      { start: 0, seconds: 0.45 },
      { start: 0.45, seconds: 0.9 },
    ]);
    for (const gap of [99_999, 100_000, 300_000, 300_001]) {
      const b = timed(
        [0, 200_000, 400_000, 600_000].map((us) => us + gap - 50_000),
      );
      const length = 1 + gap / 1e6;
      expect(study(index, [series(3), b])).toEqual(
        gap === 100_000 || gap === 300_000
          ? together(length, length / 2)
          : empty,
      );
    }
  });

  it("cuts tiny gaps, plain parts, blank maps and missed part indices even when clocks look adjacent", () => {
    for (const start of [0.600001, 0.599999]) {
      expect(
        study(
          replay([
            { start: 0, seconds: 0.6 },
            { start, seconds: 0.6 },
          ]),
          [series(3), series(3)],
        ),
      ).toEqual(empty);
    }
    for (const flat of [false, true]) {
      const index = replay([
        { start: 0, seconds: 0.6 },
        { start: 0.6, seconds: 0.001, ...(flat && { plain: true as const }) },
        { start: 0.601, seconds: 0.6 },
      ]);
      expect(
        study(index, [series(3), flat ? [] : series(1, () => null), series(3)]),
      ).toEqual(empty);
      const state = newMotion();
      for (const part of index.parts) {
        if (part.index !== 1) addMotion(state, index, part, series(3));
      }
      expect(finishMotion(state)).toEqual(empty);
    }
  });

  it("uses the incoming part at a tolerated overlap and never counts a plain part with stray ticks", () => {
    const index = replay([
      { start: 0, seconds: 1.000001 },
      { start: 1, seconds: 1.2, plain: true },
    ]);
    expect(study(index, [series(6), series(6)])).toEqual(empty);
  });

  it("ignores uncalibrated, filtered, oversized or mismatched input and invalid maps", () => {
    const index = replay([{ start: 0, seconds: 1.2 }]);
    const part = index.parts[0];
    if (!part) throw new Error("Missing part");
    const state = newMotion();
    addMotion(state, { ...index, lens: undefined }, part, series(6));
    addMotion(
      state,
      { ...index, parts: [{ ...part, index: 1 }] },
      { ...part, index: 1 },
      series(6),
    );
    addMotion(state, { ...index, parts: new Array(100_000) }, part, series(6));
    addMotion(state, { ...index, seconds: 14401 }, part, series(6));
    addMotion(state, index, { ...part, start: 2 }, series(6));
    expect(state).toEqual(newMotion());
    for (const map of [
      [],
      new Array<ReplayTick>(100_000),
      series(6, () =>
        Array.from({ length: lookPeople + 1 }, (_, i) => mark(i, 14, i + 1)),
      ),
      series(6, () => [mark(100, 13), mark(1, 14, 2)]),
      series(6, () => [mark(), mark(99)]),
      series(6, (i) => [mark(0, 14, 1, 1, i === 2 ? 0 : 1)]),
    ]) {
      const blank = newMotion();
      addMotion(blank, index, part, map);
      expect(finishMotion(blank)).toEqual(empty);
    }
  });
});

describe("Bounded replay study", () => {
  it("visits all 1,600 legal prints, caps the catalogs, and keeps adding to admitted entries", () => {
    // Five groups per color, fully packed until numbers run out. The final
    // group repeats an admitted set after both limits have been reached.
    const index = replay(
      Array.from({ length: 81 }, (_, i) => ({
        start: 14000.123456 + i * 1.25,
        seconds: 1.25,
      })),
    );
    let state = newMotion();
    const reversed = newMotion();
    let peak = 0;
    for (const part of index.parts) {
      const group = part.index % 80;
      const color = 16 - Math.floor(group / 5);
      const first = (group % 5) * 24;
      const shots = Array.from({ length: Math.min(24, 100 - first) }, (_, i) =>
        mark(first + i, color, 1 + group * 24 + i),
      );
      const map = timed([10001, 210001, 410001, 610001, 810001, 1010002]);
      for (const tick of map) tick[4] = shots;
      addMotion(state, index, part, map);
      shots.reverse();
      addMotion(reversed, index, part, map);
      peak = Math.max(peak, JSON.stringify(state).length);
      state = restore(state);
    }
    expect(peak).toBeLessThan(96 * 1024);
    expect(state).toEqual(reversed);
    const result = finishMotion(state);
    expect(result.jerseys).toHaveLength(160);
    expect(result.pairs).toHaveLength(1500);
    const seen = new Set(result.jerseys.map((j) => j.color * 100 + j.number));
    expect(seen.size).toBe(160);
    expect(
      result.pairs.every(
        (p) =>
          p.a < p.b &&
          seen.has(100 * p.color + p.a) &&
          seen.has(100 * p.color + p.b),
      ),
    ).toBe(true);
    expect(result.jerseys.filter((j) => j.seconds === 2.000002)).toHaveLength(
      24,
    );
    expect(result.pairs.filter((p) => p.seconds === 2.000002)).toHaveLength(
      276,
    );
    expect(JSON.stringify(result).length).toBeLessThan(128 * 1024);
  });

  it("keeps the first qualifying pair when later short runs fill both catalogs before it ends", () => {
    const index = replay(
      Array.from({ length: 10 }, (_, i) => ({ start: i * 1.2, seconds: 1.2 })),
    );
    const maps = index.parts.map(({ index: i }) =>
      series(6, () => [
        ...pair(),
        ...Array.from({ length: 22 }, (_, j) => mark(j, i + 1, 3 + j + i * 22)),
      ]),
    );
    const result = study(index, maps);
    expect(result.jerseys).toHaveLength(160);
    expect(result.pairs).toHaveLength(1500);
    expect(result.pairs.filter((p) => p.color === 14)).toEqual(
      together(11.8, 5.9).pairs,
    );
  });

  it("streams four hours of full exposures across all 1,024 parts with only the latest points open", () => {
    // 1,728,000 observations. Reuse two synthetic maps, as the caller can
    // release each completed part. The two lengths sum to 72,000 ticks.
    const shots = Array.from({ length: 24 }, (_, i) =>
      mark(i, 14, 2147483647 - i),
    );
    const short = series(70, () => shots);
    const long = series(71, () => shots);
    const index = replay(
      Array.from({ length: 1024 }, (_, i) => ({
        start: 14 * i + Math.min(i, 320) / 5,
        seconds: i < 320 ? 14.2 : 14,
      })),
    );
    expect(index.seconds).toBe(14400);
    let state = newMotion();
    let peak = 0;
    for (const part of index.parts) {
      addMotion(state, index, part, part.index < 320 ? long : short);
      peak = Math.max(peak, state.live.length);
      if (part.index % 64 === 0) state = restore(state);
    }
    expect(peak).toBe(24);
    expect(state.live).toHaveLength(0);
    const result = finishMotion(state);
    expect(result.jerseys).toHaveLength(24);
    expect(result.pairs).toHaveLength(276);
    expect(
      [...result.jerseys, ...result.pairs].every(
        (row) => row.seconds === 14399.8 && row.at === 7199.9,
      ),
    ).toBe(true);
  });
});
