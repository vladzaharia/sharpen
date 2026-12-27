import { describe, expect, it } from "vitest";
import type { ReplaySpot } from "../../../../src/team/coaching/replay-format";
import { extendTrail, type SkateTrail } from "./trail";

type Spot = Extract<ReplaySpot, { length: 15 }>;
function mark(x = 1920, jersey: number | null = null, color = 0): Spot {
  return [7, x, 960, 52, 126, null, null, 2, color, 1, 0, 0, 1, 1, jersey];
}

describe("skate measurements", () => {
  it("keeps at most six measured seconds including a repeated frame", () => {
    let trail: SkateTrail = [];
    for (let i = 0; i <= 350; i++) {
      const spot = mark(1920 + i);
      const at = i * 100_000;
      trail = extendTrail(trail, spot, at, at / 1e6);
      expect(extendTrail(trail, spot, at, at / 1e6 + 0.03)).toBe(trail);
      expect(trail.length).toBeLessThanOrEqual(61);
    }
    expect(trail[0]?.at).toBe(29_000_000);
    expect(trail.at(-1)?.at).toBe(35_000_000);
    expect(extendTrail(trail, mark(), 35_300_000)[0]?.at).toBe(29_300_000);
  });

  it("requires a measured game clock and rejects stale or conflicting exposures", () => {
    const first = mark();
    const trail = extendTrail([], first, 1_000_000);
    for (const at of [
      undefined,
      NaN,
      Infinity,
      0,
      1_000_000,
      1_099_999,
      1_300_001,
      1_200_000.1,
    ])
      expect(extendTrail(trail, mark(), at)).toEqual([]);
    expect(extendTrail(trail, first, 1_200_000)).toEqual([]);
    for (const seconds of [1.199999, 1.500001, NaN])
      expect(extendTrail(trail, mark(), 1_200_000, seconds)).toEqual([]);
    expect(extendTrail(trail, mark(), 1_200_000, 1.5)).toHaveLength(2);
  });

  it("uses only a reciprocal direct link and refuses weak or absent marks", () => {
    const first = mark();
    const trail = extendTrail([], first, 0);
    const legacy: ReplaySpot = [
      7,
      1920,
      960,
      52,
      126,
      null,
      null,
      2,
      0,
      1,
      0,
      0,
    ];
    const back = mark();
    back[12] = 2;
    const weak = mark();
    weak[7] = 1;
    const stopped = mark();
    stopped[9] = 0;
    for (const invalid of [undefined, legacy, back, weak, stopped])
      expect(extendTrail(trail, invalid, 200_000)).toEqual([]);
    for (const next of [0, 2, 12]) {
      const outgoing = mark();
      outgoing[13] = next;
      expect(
        extendTrail(extendTrail([], outgoing, 0), mark(), 200_000),
      ).toHaveLength(1);
    }
  });

  it("never joins a different local track, sweater or print, including zero", () => {
    const other = mark(1940, 0, 14);
    other[0] = 8;
    const first = extendTrail([], mark(1910, 0, 14), 0);
    for (const changed of [
      other,
      mark(1940, null, 14),
      mark(1940, 9, 14),
      mark(1940, 0, 0),
      mark(1940, 0, 9),
    ]) {
      const restart = extendTrail(first, changed, 200_000);
      expect(restart).toEqual([{ spot: changed, at: 200_000 }]);
      expect(extendTrail(restart, [...changed], 400_000)).toHaveLength(2);
    }
    expect(extendTrail(first, mark(1940, 0, 14), 200_000)).toHaveLength(2);
  });
});
