import { describe, expect, it } from "vitest";
import {
  type ReplaySpot,
  type ReplayTick,
  validReplayMap,
} from "../../../../src/team/coaching/replay-format";
import {
  continueSkater,
  followCamera,
  jerseyTargets,
  panoTargets,
  pickSkater,
  startTrack,
  type Track,
} from "./follow";
import { camera, replayTickAt } from "./lens";

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Expected a measured track or view");
  return value;
}

const view = required(camera([-1.1, 19.89, 0.73], [-1.1, 19.89, 56]));
const legacy: ReplaySpot = [7, 1920, 960, 50, 100, null, null, 2, 0, 1, 0, 0];

function mark({
  id = 7,
  x = 1920,
  y = 960,
  quality = 2,
  side = 0,
  previous = 1,
  next = 1,
  jersey = null,
}: {
  id?: number;
  x?: number;
  y?: number;
  quality?: number;
  side?: number;
  previous?: number;
  next?: number;
  jersey?: number | null;
} = {}): Extract<ReplaySpot, { length: 15 }> {
  return [
    id,
    x,
    y,
    50,
    100,
    null,
    null,
    quality,
    side,
    previous === 1 ? 1 : 0,
    0,
    0,
    previous,
    next,
    jersey,
  ];
}

function advance(
  track: Track,
  before: ReplaySpot[],
  spots: ReplaySpot[],
  elapsed = 1 / 30,
) {
  return continueSkater(track, before, spots, view, 820, elapsed);
}

describe("following a measured local ID", () => {
  it("keeps a measured print separate from tentative color and digit vetoes", () => {
    const start = mark({ side: 14, jersey: 0 });
    const neutral = mark({ jersey: 0 });
    const held = required(advance(startTrack(start), [start], [neutral]));
    expect(held.print).toBe(1400);
    expect(held.spot[8]).toBe(0);
    for (const prior of [
      mark({ side: 14 }),
      mark({ side: 14, jersey: 0, quality: 1 }),
    ]) {
      const seen = required(advance(startTrack(prior), [prior], [neutral]));
      expect(seen.print).toBeUndefined();
      expect(seen.side).toBe(14);
      expect(seen.jersey).toBe(0);
      expect(
        advance(seen, [neutral], [mark({ side: 4, jersey: 0 })]),
      ).toBeNull();
      expect(
        advance(seen, [neutral], [mark({ side: 14, jersey: 7 })]),
      ).toBeNull();
    }
  });

  it("keeps two distinct sweater colors for the same digits and refuses an unknown rival", () => {
    const sky = mark({ jersey: 82, side: 14 });
    const rival = mark({ id: 8, jersey: 82, side: 11, x: 2530 });
    const choices = jerseyTargets(view.lens, [sky, rival], 0);
    expect(choices.get(1482)?.spot).toBe(sky);
    expect(choices.get(1182)?.spot).toBe(rival);
    for (const color of [0, 14]) {
      rival[8] = color;
      expect(jerseyTargets(view.lens, [sky, rival], 0).size).toBe(0);
    }
    const weak = mark({ quality: 1 });
    const follow = required(advance(startTrack(sky), [sky], [weak]));
    expect(
      advance(follow, [weak], [mark({ jersey: 82, side: 11 })]),
    ).toBeNull();
    expect(
      advance(follow, [weak], [mark({ id: 8, jersey: 82, side: 14 })]),
    ).toBeNull();
  });

  it("starts only on an isolated, high-quality direct link in Auto and Pano", () => {
    const first = mark({ jersey: 0 });
    expect(pickSkater(view, [first], 820)).toBe(first);
    expect(panoTargets(view.lens, [first], 820, 1)[0]?.follow.jersey).toBe(0);
    const inconsistent = mark({ previous: 2 });
    inconsistent[9] = 1;
    for (const spots of [
      [mark({ quality: 1 })],
      [mark({ previous: 0 })],
      [mark({ previous: 2 })],
      [inconsistent],
      [first, mark({ id: 8, x: 1940 })],
      [first, first],
    ]) {
      expect(pickSkater(view, spots, 820)).toBeNull();
      expect(panoTargets(view.lens, spots, 820, 1)).toEqual([]);
    }
  });

  it("sticks with the selected measurement through a crossing, even with a closer rival", () => {
    const start = mark({ x: 1840 });
    const crossing = mark({ quality: 1, x: 1930 });
    const other = mark({ id: 8, x: 1900 });
    const before = [start, mark({ id: 8, x: 2010 })];
    const overlap = [other, crossing];
    const next = required(advance(startTrack(start), before, overlap));
    expect(next.spot).toBe(crossing);
    expect(advance(next, overlap, overlap)).toBe(next);
    expect(pickSkater(view, overlap, 820)).toBeNull();
    const last = mark({ x: 2020, next: 0 });
    const end = [last, mark({ id: 8, x: 1840 })];
    const arrived = required(advance(next, overlap, end));
    expect(arrived.spot).toBe(last);
    expect(advance(arrived, end, end)).toBe(arrived);
    expect(advance(arrived, end, [mark({ x: 2020 })])).toBeNull();
  });

  it("requires both links on the next sample even after twenty seconds of follow", () => {
    const first = mark({ jersey: 13 });
    let before = [first];
    let follow = required(followCamera(view, startTrack(first), 4, 4));
    for (let i = 1; i <= 105; i++) {
      const now = mark({ x: 1920 + i });
      const spots = [now];
      const step = required(advance(follow, before, spots, 0.2));
      follow = required(
        followCamera(follow.view, step, follow.since, 4 + i / 5, 0.2),
      );
      expect(follow.spot).toBe(now);
      expect(follow.jersey).toBe(13);
      before = spots;
    }
    expect(follow.since).toBe(4);
    for (const previous of [0, 2, 12])
      expect(advance(follow, before, [mark({ previous, x: 2026 })])).toBeNull();
  });

  it("never converts an existing follow between track formats", () => {
    const linked = mark();
    expect(advance(startTrack(linked), [linked], [legacy])).toBeNull();
    expect(advance(startTrack(legacy), [legacy], [linked])).toBeNull();
    expect(followCamera(view, startTrack(legacy), 2, 10, 0.1)).toBeUndefined();
  });

  it("rejects duplicate IDs in either sample and a stale or absent prior contact", () => {
    const first = mark();
    const rival = mark({ id: 8, x: 2290 });
    const track = startTrack(first);
    for (const spots of [
      [first, first],
      [first, mark({ x: 1500 })],
      [first, rival, rival],
    ]) {
      expect(advance(track, [first], spots)).toBeNull();
      expect(advance(track, spots, [mark()])).toBeNull();
    }
    for (const before of [[], [rival], [mark({ next: 0 })]])
      expect(advance(track, before, [mark()])).toBeNull();
  });
});

describe("declared gaps in the observations", () => {
  it("limits the total elapsed time of a declared return across a split", () => {
    const first = mark({ next: 9 });
    let before: ReplaySpot[] = [first];
    let track = startTrack(first);
    for (let i = 1; i <= 8; i++) {
      const row = [mark({ id: 8 })];
      track = required(advance(track, before, row, 0.3));
      expect(advance(track, row, row, 0.1)).toBe(track);
      before = row;
    }
    const returned = mark({ previous: 9 });
    expect(advance(track, before, [returned], 0.2)?.spot).toBe(returned);
    expect(advance(track, before, [returned], 0.200001)).toBeNull();
  });

  it("checks both directions across a part boundary when walking skipped samples", () => {
    const first = mark({ next: 3 });
    const tick = (s: ReplaySpot): ReplayTick => [0, 18, 56, 0, [s]];
    const left = [tick(first), tick(mark({ id: 8, previous: 0 }))];
    expect(validReplayMap(left, { seconds: 0.4 })).toBe(true);
    for (const previous of [2, 3, 4]) {
      const returned = mark({ previous, next: 0 });
      const right = [tick(mark({ id: 8, next: 0 })), tick(returned)];
      // The receiving file alone cannot check links reaching into the prior part.
      expect(validReplayMap(right, { seconds: 0.4 })).toBe(true);
      const a = required(replayTickAt(left, 0)?.[4]);
      const b = required(replayTickAt(left, 0.2)?.[4]);
      const c = required(replayTickAt(right, 0)?.[4]);
      const d = required(replayTickAt(right, 0.2)?.[4]);
      const pending = required(advance(startTrack(first), a, b, 0));
      const joined = required(advance(pending, b, c, 0));
      expect(joined.hidden).toBe(true);
      const end = advance(joined, c, d);
      if (previous === 3) expect(end?.spot).toBe(returned);
      else expect(end).toBeNull();
    }
  });

  it("counts each measured sample once, freezes without a visible mark, and returns only on the declared step", () => {
    for (let steps = 2; steps <= 12; steps++) {
      const first = mark({ next: steps, jersey: 0, side: 1 });
      const map: ReplayTick[] = [[0, 18, 56, 0, [first]]];
      for (let i = 1; i < steps; i++)
        map.push([0, 18, 56, 0, [mark({ id: 8, x: 1920 + i, jersey: 0 })]]);
      const last = mark({ previous: steps, quality: 1, x: 1920 + steps * 30 });
      map.push([0, 18, 56, 0, [last]]);
      let before = required(map[0]?.[4]);
      let follow = required(followCamera(view, startTrack(first), 0, 0));
      for (let i = 1; i < steps * 6; i++) {
        const spots = required(replayTickAt(map, i / 30)?.[4]);
        const step = required(advance(follow, before, spots));
        if (before === spots) expect(step).toBe(follow);
        const prior = follow.view;
        follow = required(followCamera(prior, step, 0, i / 30, 1 / 30));
        if (step.hidden) expect(follow.view).toBe(prior);
        expect(follow.spot).toBe(first);
        expect(!!follow.hidden).toBe(i >= 6);
        expect(follow.missed ?? 0).toBe(Math.floor(i / 6));
        before = spots;
      }
      const seen = required(advance(follow, before, [last]));
      expect(seen.spot).toBe(last);
      expect(seen.hidden).toBeUndefined();
      expect(seen.missed).toBeUndefined();
      expect(seen.side).toBe(1);
      expect(seen.jersey).toBe(0);
      expect(seen.spot[14]).toBeNull();
    }
  });

  it("keeps observed color and tentative jersey only as conflict guards through neutral and missing samples", () => {
    for (const jersey of [0, 99]) {
      const first = mark();
      const read = mark({ side: 11, jersey });
      const neutral = mark({ next: 2 });
      const pending = [mark({ id: 8, jersey })];
      const known = required(advance(startTrack(first), [first], [read]));
      const prior = required(advance(known, [read], [neutral]));
      const hidden = required(advance(prior, [neutral], pending));
      const returned = mark({ previous: 2 });
      const seen = required(advance(hidden, pending, [returned]));
      expect(seen.jersey).toBe(jersey);
      expect(seen.spot[14]).toBeNull();
      expect(seen.side).toBe(11);
      for (const conflict of [{ side: 1 }, { jersey: 99 - jersey }]) {
        expect(
          advance(hidden, pending, [mark({ previous: 2, ...conflict })]),
        ).toBeNull();
        expect(advance(seen, [returned], [mark(conflict)])).toBeNull();
      }
    }
  });

  it("stops on early, late, unannounced, duplicate or inconsistent returns, even with matching digits", () => {
    const first = mark({ next: 3, jersey: 17 });
    const track = startTrack(first);
    const other = [mark({ id: 8, jersey: 17 })];
    const late = [mark({ id: 9 })];
    const target = mark({ previous: 3, jersey: 17 });
    expect(advance(track, [first], [target])).toBeNull();
    const missing = required(advance(track, [first], other));
    expect(advance(missing, other, [target])).toBeNull();
    const waiting = required(advance(missing, other, late));
    for (const spots of [
      other,
      [target, target],
      [mark({ previous: 2 })],
      [mark({ previous: 4 })],
      [mark({ previous: 3, quality: 0 })],
    ]) {
      expect(advance(waiting, late, spots)).toBeNull();
    }
    for (const next of [0, 1, 13, 1.5]) {
      const unlinked = mark({ next });
      expect(advance(startTrack(unlinked), [unlinked], other)).toBeNull();
    }
  });

  it("never counts a blank sample, legacy contact or ambiguous ID as evidence of a measured interval", () => {
    const first = mark({ next: 3 });
    const track = startTrack(first);
    const other = mark({ id: 8 });
    const pending = [other];
    const missing = required(advance(track, [first], pending));
    const plain: ReplaySpot = [...legacy];
    plain[0] = 9;
    for (const gap of [[], [plain], [other, other], [legacy, other]]) {
      expect(advance(track, [first], gap)).toBeNull();
      expect(advance(missing, pending, gap)).toBeNull();
    }
    expect(advance(track, [first], [plain, other])?.hidden).toBe(true);
  });
});

describe("motion and camera limits", () => {
  it("checks motion against the last actual position and the number of measured intervals", () => {
    const first = mark();
    const track = startTrack(first);
    for (const [key, value] of [
      [1, 2300],
      [2, 1100],
      [3, 120],
      [4, 180],
      [5, 0],
      [7, 0],
      [9, 0],
    ] as const) {
      const bad = mark();
      bad[key] = value;
      expect(advance(track, [first], [bad])).toBeNull();
    }
    const rink = mark({ next: 2 });
    rink[5] = rink[6] = 0;
    const gap = [mark({ id: 8 })];
    const hidden = required(advance(startTrack(rink), [rink], gap));
    const returned = mark({ previous: 2, x: 2120 });
    returned[5] = 120;
    returned[6] = 0;
    expect(advance(hidden, gap, [returned])?.spot).toBe(returned);
    for (const [key, value] of [
      [1, 2300],
      [4, 250],
      [5, 150],
    ] as const) {
      const changed = [...returned] as typeof returned;
      changed[key] = value;
      expect(advance(hidden, gap, [changed])).toBeNull();
    }
    returned[6] = null;
    expect(advance(hidden, gap, [returned])).toBeNull();
  });

  it("keeps an adjacent torso when a far-side skate is hidden, with strict limits on jumps", () => {
    const first = mark({ jersey: 85 });
    first[5] = 0;
    first[6] = 110;
    const partial = mark({ jersey: 85, x: 1940, y: 924 });
    partial[4] = 62;
    partial[5] = 18;
    partial[6] = 200;
    const selected = startTrack(first);
    const step = advance(selected, [first], [partial]);
    expect(step?.spot).toBe(partial);
    expect(advance(required(step), [partial], [first])?.spot).toBe(first);
    for (const [key, value] of [
      [1, 1978],
      [2, 960],
      [4, 100],
      [5, 190],
      [14, 86],
    ] as const) {
      const invalid = [...partial] as typeof partial;
      invalid[key] = value;
      expect(advance(selected, [first], [invalid])).toBeNull();
    }
    const coming = mark({ next: 2 });
    coming[5] = 0;
    coming[6] = 10;
    const gap = [mark({ id: 8 })];
    const seen = required(advance(startTrack(coming), [coming], gap));
    partial[12] = 2;
    partial[9] = 0;
    expect(advance(seen, gap, [partial])).toBeNull();
  });

  it("keeps an active skater by the boards but refuses a start there or a step off the ice", () => {
    const first = mark();
    first[5] = 0;
    first[6] = 390;
    const wall = mark();
    wall[5] = 0;
    wall[6] = 417;
    expect(pickSkater(view, [wall], 820)).toBeNull();
    const there = required(advance(startTrack(first), [first], [wall]));
    expect(advance(there, [wall], [first])?.spot).toBe(first);
    const off = mark();
    off[5] = 0;
    off[6] = 426;
    expect(advance(there, [wall], [off])).toBeNull();
  });

  it("rejects invalid clocks before reframing or retaining a hidden track", () => {
    const first = mark({ next: 2 });
    const track = startTrack(first);
    const gap = [mark({ id: 8 })];
    const hidden = required(advance(track, [first], gap));
    expect(followCamera(view, hidden, 1, 1)).toBeUndefined();
    expect(
      followCamera(view, startTrack(mark({ quality: 1 })), 1, 1),
    ).toBeUndefined();
    expect(advance(track, [first], gap, 0.3)).toEqual({
      ...hidden,
      missedSeconds: 0.3,
    });
    for (const elapsed of [
      -0.01,
      7200.300001 - 7200,
      1,
      Infinity,
      Number.NaN,
    ]) {
      expect(advance(track, [first], gap, elapsed)).toBeNull();
      expect(advance(hidden, gap, gap, elapsed)).toBeNull();
      expect(followCamera(view, track, 1, 1.1, elapsed)).toBeUndefined();
      expect(followCamera(view, hidden, 1, 1.1, elapsed)).toBeUndefined();
    }
    for (const [since, seconds] of [
      [-2, 0],
      [2, 1],
      [NaN, 1],
      [2, Infinity],
      [2, NaN],
    ] as const)
      expect(followCamera(view, track, since, seconds)).toBeUndefined();
  });

  it.each([-1, 1])(
    "keeps a fast near-edge measurement visible toward direction %i",
    (direction) => {
      let first = mark();
      let follow = required(followCamera(view, startTrack(first), 0, 0));
      for (let i = 1; i <= 17; i++) {
        const next = mark({ x: 1920 + direction * 108 * i });
        const step = required(advance(follow, [first], [next]));
        follow = required(followCamera(follow.view, step, 0, i / 5, 1 / 30));
        const p = required(follow.view.project(next[1], next[2]));
        expect(p.every((n) => n >= 0.02 && n <= 0.98)).toBe(true);
        first = next;
      }
    },
  );

  it("widens at the tilt limit to keep the skates and upper body visible", () => {
    const first = mark({ x: 3514, y: 786 });
    const next = mark({ x: 3647, y: 653 });
    for (const spot of [first, next]) {
      spot[3] = 110;
      spot[4] = 220;
    }
    const start = required(followCamera(view, startTrack(first), 0, 0));
    const step = required(advance(start, [first], [next]));
    const pan = required(followCamera(start.view, step, 0, 0.2, 1 / 30));
    for (const y of [next[2], next[2] - next[4]]) {
      const p = required(pan.view.project(next[1], y));
      expect(p.every((n) => n >= 0.02 && n <= 0.98)).toBe(true);
    }
  });

  it("can reframe a measured return outside the previous crop without inventing intermediate positions", () => {
    const first = mark({ x: 760, next: 12 });
    first[3] = 100;
    first[4] = 220;
    let follow = required(followCamera(view, startTrack(first), 30, 30));
    const held = follow.view;
    let before = [first];
    for (let i = 1; i < 12; i++) {
      const other = [mark({ id: 8, x: 740 + i * 10 })];
      const missing = required(advance(follow, before, other, 0.2));
      follow = required(
        followCamera(follow.view, missing, 30, 30 + i / 5, 0.2),
      );
      expect(follow.view).toBe(held);
      expect(follow.hidden).toBe(true);
      before = other;
    }
    const next = mark({ x: 2900, previous: 12, quality: 1 });
    next[3] = 100;
    next[4] = 220;
    expect(held.project(next[1], next[2])).toBeNull();
    const back = required(advance(follow, before, [next]));
    const resumed = required(followCamera(held, back, 30, 32.4, 1 / 30));
    expect(resumed.spot).toBe(next);
    expect(resumed.hidden).toBeUndefined();
    expect(
      required(resumed.view.project(next[1], next[2])).every(
        (n) => n >= 0.02 && n <= 0.98,
      ),
    ).toBe(true);
  });
});
