import { describe, expect, it, vi } from "vitest";
import {
  lookPeople,
  type ReplaySpot,
  type ReplayTick,
  validReplayMap,
} from "../src/team/coaching/replay-format";
import { findSightings } from "../src/team/coaching/replay-sightings";

// Exercise the browser's real sample selection without importing its DOM
// renderer types into the Worker project.
const playback = () =>
  vi.importActual<{
    replayTickAt(
      ticks: ReplayTick[],
      seconds: number,
      edge?: undefined,
      options?: { holdMissing: boolean },
    ): ReplayTick | null;
  }>("../web/apps/hone/replay/lens");

const legacy = [
  7,
  500,
  700,
  40,
  60,
  null,
  null,
  2,
  0,
  0,
  0,
  0,
] satisfies ReplaySpot;
function mark(previous = 0, next = 0, jersey: number | null = null) {
  const spot: ReplaySpot = [...legacy, previous, next, jersey];
  spot[9] = previous === 1 ? 1 : 0;
  return spot;
}
const valid = (...rows: unknown[]) =>
  validReplayMap(
    rows.map((spots) => [0, 18, 56, 89, spots]),
    {
      seconds: rows.length / 5,
    },
  );
const timed = (us: number, spots: ReplaySpot[] | null): ReplayTick => [
  0,
  18,
  56,
  89,
  spots,
  us,
];

describe("Replay track maps", () => {
  it("holds as many people in a look as the film program writes", () => {
    const look = (people: number) =>
      Array.from({ length: people }, (_, id) => {
        const spot = mark();
        spot[0] = id + 1;
        return spot;
      });
    expect(lookPeople).toBe(32);
    expect(valid(look(lookPeople))).toBe(true);
    expect(valid(look(lookPeople + 1))).toBe(false);
  });

  it("preserves legacy fields, empty scans and unmeasured ticks", () => {
    const original: ReplaySpot = [0, 500, 700, 0, 0, 10, 20, 0, -1, 1, 1, -1];
    expect(valid([original], null, [original])).toBe(true);
    expect(valid([original, mark()])).toBe(true);
    expect(valid(null, [], null)).toBe(true);
    expect(validReplayMap([[0, 18, 56, 0, null, 0]], { seconds: 0.2 })).toBe(
      true,
    );
  });

  it("accepts tentative zero, unknown and 99, including links into adjacent parts", () => {
    for (let steps = 0; steps <= 12; steps++) {
      for (const jersey of [null, 0, 99])
        expect(valid([mark(steps, steps, jersey)])).toBe(true);
    }
    expect(valid([mark(0, 1)], [mark(1, 2)], [], [mark(2, 0)])).toBe(true);
  });

  it("rejects partial, oversized or nonnumeric track fields even if a legacy prefix is valid", () => {
    const raw: unknown[] = mark();
    for (const malformed of [
      [...legacy, 0],
      [...legacy, 0, 0],
      [...mark(), "Skater"],
      { ...mark(), role: "captain" },
      raw.with(0, "account"),
      raw.with(9, 1),
      mark(1).with(9, 0),
      mark(2).with(9, 1),
      raw.with(9, false),
    ])
      expect(valid([malformed])).toBe(false);
    for (const i of [12, 13, 14]) {
      for (const bad of [-1, 0.5, NaN, Infinity, false, "2", {}, [], undefined])
        expect(valid([raw.with(i, bad)])).toBe(false);
    }
    for (const i of [12, 13]) {
      expect(valid([mark().with(i, null)])).toBe(false);
      expect(valid([mark().with(i, 13)])).toBe(false);
    }
    expect(valid([mark(0, 0, 100)])).toBe(false);
  });

  it("requires positive local IDs and boxes and keeps the original per-sample limits", () => {
    for (const i of [0, 3, 4]) expect(valid([mark().with(i, 0)])).toBe(false);
    for (const [i, n] of [
      [0, 1.5],
      [0, 2147483648],
      [1, 3841],
      [2, 1921],
      [3, 3841],
      [4, 1921],
      [5, 1],
      [6, 1],
      [7, 3],
      [8, -2],
      [8, -1],
      [8, 1.5],
      [8, 17],
      [10, -1001],
      [11, 1001],
    ] as const)
      expect(valid([mark().with(i, n)])).toBe(false);
    expect(valid([legacy, mark()])).toBe(false);
    expect(valid([mark(), mark(0, 0, 9)])).toBe(false);
    const contacts = Array.from({ length: lookPeople }, (_, i) =>
      mark().with(0, i + 1),
    );
    expect(valid(contacts)).toBe(true);
    expect(valid([...contacts, mark().with(0, lookPeople + 1)])).toBe(false);
  });

  it("rejects a reused track after a cut or contradictory return", () => {
    expect(valid([mark()], [mark()])).toBe(false);
    expect(valid([mark(0, 2)], null, [mark(2)])).toBe(false);
    expect(valid([mark(0, 1)], [], [mark(2)])).toBe(false);
    expect(valid([mark(0, 2)], [], [mark(1)])).toBe(false);
    expect(valid([mark()], null, [mark().with(0, 8)])).toBe(true);
  });

  it("refuses sightings manufactured by nonexistent links at either end", () => {
    const span = { start: 3600, seconds: 1 };
    const shirt = (back: number, ahead: number): ReplayTick => {
      const s = mark(back, ahead, 82);
      s[8] = 14;
      return [0, 18, 56, 89, [s]];
    };
    const blank: ReplayTick = [0, 18, 56, 0, null];
    for (const [back, ahead] of [
      [1, 1],
      [1, 0],
      [0, 1],
      [0, 0],
    ] as const) {
      const ticks = [
        blank,
        shirt(back, 1),
        shirt(1, 1),
        shirt(1, ahead),
        blank,
      ];
      expect(validReplayMap(ticks, span)).toBe(!back && !ahead);
      expect(findSightings(ticks, span)).toEqual([]);
    }
  });

  it("checks all in-map destinations, including links over a missing contact", () => {
    // A local ID reused by a legacy observation is no longer absent.
    expect(valid([mark(0, 2)], [legacy], [mark(2)])).toBe(false);
    expect(valid([mark(0, 2)], [legacy])).toBe(false);
    expect(valid([legacy], [mark(2)])).toBe(false);
    expect(valid([legacy], [legacy])).toBe(true);
    for (let n = 1; n <= 12; n++) {
      const missed = Array.from({ length: n - 1 }, () => []);
      const a = [mark(0, n)];
      const b = [mark(n)];
      expect(valid(a, ...missed, b)).toBe(true);
      for (const absent of [[], null, [legacy], [mark().with(0, 18)]]) {
        expect(valid(absent, ...missed, b)).toBe(false);
        expect(valid(a, ...missed, absent)).toBe(false);
      }
      expect(valid(...missed, b)).toBe(true);
      expect(valid(a, ...missed)).toBe(true);
      if (n > 1) {
        expect(valid(null, ...missed.slice(1), b)).toBe(false);
        expect(valid(a, ...missed.slice(1), null)).toBe(false);
      }
    }
  });

  it("uses exposure offsets for measured link limits", () => {
    for (const us of [99_999, 100_000, 300_000, 300_001]) {
      const ticks = [timed(0, [mark(0, 1)]), timed(us, [mark(1)])];
      expect(validReplayMap(ticks, { seconds: (us + 100_000) / 1e6 })).toBe(
        us >= 100_000 && us <= 300_000,
      );
    }
    for (const total of [2_600_000, 2_600_001]) {
      const ticks = Array.from({ length: 13 }, (_, i) =>
        timed(
          Math.round((i * total) / 12),
          i === 0 ? [mark(0, 12)] : i === 12 ? [mark(12)] : [],
        ),
      );
      expect(validReplayMap(ticks, { seconds: 2.8 })).toBe(total === 2_600_000);
    }
  });

  it("holds the actual last exposure through the end and never shows a future one", async () => {
    const { replayTickAt } = await playback();
    for (const us of [200_001, 200_200, 300_000]) {
      for (const spot of [mark(1, 1), legacy]) {
        // Restricted viewers receive a 12-field projection of these same ticks.
        const left = [timed(0, [spot]), timed(200_000, [spot])];
        const end = 200_000 + us;
        expect(validReplayMap(left, { seconds: end / 1e6 })).toBe(true);
        expect(replayTickAt(left, (end - 1) / 1e6)?.[4]).toBe(left[1]?.[4]);
        const right = [timed(us - 1, [spot])];
        expect(validReplayMap(right, { seconds: (us + 99_999) / 1e6 })).toBe(
          true,
        );
        expect(replayTickAt(right, (us - 2) / 1e6)?.[4]).toBeNull();
        expect(replayTickAt(right, (us - 1) / 1e6)?.[4]).toBe(right[0]?.[4]);
      }
    }
    for (const edge of [[], null]) {
      expect(validReplayMap([timed(0, edge)], { seconds: 0.200001 })).toBe(
        false,
      );
      expect(validReplayMap([timed(200_000, edge)], { seconds: 0.3 })).toBe(
        false,
      );
    }
    expect(
      validReplayMap([timed(0, [mark(0, 1)])], { seconds: 0.300001 }),
    ).toBe(false);
    expect(validReplayMap([timed(300_000, [mark(1)])], { seconds: 0.4 })).toBe(
      false,
    );
  });

  it("seeks across a timed gap without displaying a preceding or future contact", async () => {
    const { replayTickAt } = await playback();
    const last = mark();
    last[0] = 8;
    const ticks = [
      timed(299_999, [mark(1)]),
      timed(499_999, null),
      timed(700_000, [last]),
      timed(900_000, null),
    ];
    expect(validReplayMap(ticks, { seconds: 1.1 })).toBe(true);
    const seek = (us: number) =>
      replayTickAt(ticks, us / 1e6, undefined, { holdMissing: true });
    for (const us of [0, 299_998]) {
      expect(seek(us)?.slice(3)).toEqual([0, null]);
    }
    expect(seek(299_999)?.[4]).toBe(ticks[0]?.[4]);
    expect(seek(499_998)?.[4]).toBe(ticks[0]?.[4]);
    for (const us of [499_999, 699_999, 900_000, 1_099_999])
      expect(seek(us)?.[4]).toBeNull();
    expect(seek(700_000)?.[4]).toBe(ticks[2]?.[4]);
    expect(seek(899_999)?.[4]).toBe(ticks[2]?.[4]);
  });
});
