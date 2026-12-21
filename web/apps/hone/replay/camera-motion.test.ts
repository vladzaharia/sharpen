import { describe, expect, it } from "vitest";
import type {
  ReplaySpot,
  ReplayTick,
} from "../../../../src/team/coaching/replay-format";
import { glide } from "./camera-motion";
import { continueSkater, followCamera, startTrack } from "./follow";
import { camera } from "./lens";

describe("critically damped motion", () => {
  it("settles from rest without overshooting or reversing", () => {
    let x = 0;
    let v: number | undefined;
    const response = 0.25;
    for (let i = 0; i < 80; i++) {
      const previous = x;
      [x, v] = glide(x, 1, v, response / 4, response);
      expect(x).toBeGreaterThanOrEqual(previous);
      expect(x).toBeLessThanOrEqual(1);
      expect(v).toBeGreaterThanOrEqual(0);
    }
    expect(x).toBeCloseTo(1, 6);
    expect(v).toBeCloseTo(0, 6);
  });

  it("preserves the exact position and derivative across uneven steps", () => {
    // Unit displacement to zero at t = response gives x = 2/e, v = -1/(e·response).
    const response = 0.3;
    const [x, v] = glide(1, 0, undefined, response, response);
    expect(x).toBeCloseTo(2 / Math.E, 12);
    expect(v).toBeCloseTo(-1 / (Math.E * response), 12);
    const [mid, speed] = glide(1, 0, undefined, 0.07, response);
    const [end, derivative] = glide(mid, 0, speed, response - 0.07, response);
    expect(end).toBeCloseTo(x, 12);
    expect(derivative).toBeCloseTo(v, 12);
  });

  it.each([-20, 20])(
    "bounds angular travel and velocity toward %i°",
    (goal) => {
      const limit = 6;
      let x = 0,
        v = 0;
      for (const dt of [0.025, 0.1, 1 / 60]) {
        const [next, speed] = glide(x, goal, v, dt, 0.25, limit);
        expect((next - x) * Math.sign(goal)).toBeGreaterThan(0);
        expect(Math.abs(next - x)).toBeLessThanOrEqual(dt * limit + 1e-12);
        expect(Math.abs(speed)).toBeLessThanOrEqual(limit);
        x = next;
        v = speed;
      }
    },
  );
});

function box(x: number, y: number, height: number): ReplaySpot {
  return [1, x, y, 76, height, null, null, 2, 0, 1, 0, 0, 1, 1, null];
}

function select(spot: ReplaySpot) {
  const view = camera([0, 18, 0], [0, 18, 56]);
  const follow = view && followCamera(view, startTrack(spot), 0, 0);
  if (!follow) throw Error("Missing initial view");
  return follow;
}

describe("visible skater follow", () => {
  it("takes a lead from the selected track only and never changes its current reading", () => {
    const here: ReplaySpot = [
      1,
      1900,
      1040,
      72,
      180,
      null,
      null,
      2,
      14,
      1,
      0,
      0,
      1,
      1,
      0,
    ];
    const ahead: ReplaySpot = [...here];
    ahead[1] += 120;
    const current = select(here);
    const frame = (spot: ReplaySpot, us: number) => ({
      us,
      tick: [0, 18, 72, 80, [spot]] as ReplayTick,
    });
    const move = (to?: ReplaySpot) => {
      const shot = followCamera(
        current.view,
        current,
        0,
        0.1,
        0.1,
        undefined,
        to && [frame(here, 0), frame(to, 200_000)],
      );
      expect(shot?.spot).toBe(here);
      return shot?.view.pose;
    };
    const stationary = move();
    expect(move(ahead)).not.toEqual(stationary);
    for (const [index, value] of [
      [0, 2],
      [8, 11],
      [12, 2],
      [14, 9],
    ] as const) {
      const other: ReplaySpot = [...ahead];
      other[index] = value;
      expect(move(other)).toEqual(stationary);
    }
  });

  it("leads a fast near-board crossing without a catch-up cut", () => {
    // A constant speed past a fixed camera becomes a rapid angular sweep.
    const pass = Array.from({ length: 21 }, (_, i) => {
      const distance = (10 - i) / 5;
      const scale = 1 / Math.hypot(1, distance);
      const spot = box(
        1920 + Math.round(1220 * Math.atan(distance)),
        Math.round(1040 + 720 * scale),
        Math.round(68 + 224 * scale),
      );
      return { us: i * 200_000, tick: [0, 18, 72, 80, [spot]] as ReplayTick };
    });
    const first = pass[0]?.tick[4]?.[0];
    if (!first) throw Error("No first measurement");
    let current = select(first);
    for (let i = 1; i <= 120; i++) {
      const k = Math.floor(i / 6);
      const spot = pass[k]?.tick[4]?.[0];
      if (!spot) throw Error("No measurement");
      const next = followCamera(
        current.view,
        startTrack(spot),
        0,
        i / 30,
        1 / 30,
        current.velocity,
        pass.slice(k, k + 5),
      );
      if (!next) throw Error("Lost the crossing");
      for (const j of [0, 1, 2] as const)
        expect(Math.abs(next.view.pose[j] - current.view.pose[j])).toBeLessThan(
          1.61,
        );
      for (const y of [spot[2], spot[2] - spot[4]]) {
        const point = next.view.project(spot[1], y);
        expect(point?.every((v) => v >= 0.02 && v <= 0.98)).toBe(true);
      }
      current = next;
    }
    expect(current.view.pose[0]).toBeLessThan(-55);
  });

  it("damps alternating 5 Hz box noise at 15, 30, 60 and 120 fps", () => {
    const a = select(box(1912, 1060, 160));
    const b = select(box(1928, 1060, 200));
    function trace(fps: number) {
      let current = a;
      const angles: number[] = [];
      let ripple = 0;
      for (let i = 0; i < 6 * fps; i++) {
        const target = Math.floor((i * 5) / fps) % 2 ? a : b;
        const next = followCamera(
          current.view,
          target,
          0,
          (i + 1) / fps,
          1 / fps,
          current.velocity,
        );
        if (!next) throw Error("Lost visible skater");
        current = next;
        if ((i + 1) % (fps / 15) === 0) angles.push(...next.view.pose);
        if (i < 3 * fps) continue;
        // After settling, each angle should stay in the middle half of
        // the two instantaneous aims, even between detector updates.
        for (const k of [0, 1, 2] as const) {
          const lo = a.view.pose[k],
            hi = b.view.pose[k];
          const fraction = (next.view.pose[k] - lo) / (hi - lo);
          ripple = Math.max(ripple, Math.abs(fraction - 0.5));
        }
      }
      expect(ripple).toBeLessThan(0.25);
      return angles;
    }
    const reference = trace(15);
    for (const fps of [30, 60, 120]) {
      for (const [i, angle] of trace(fps).entries())
        expect(reference[i]).toBeCloseTo(angle, 6);
    }
  });

  it.each([-180, 180])(
    "keeps head and skates visible after a %i px step",
    (dy) => {
      const first = box(1920, 1060, 160);
      const spot = box(1920, 1060 + dy, 160);
      const prior = select(first);
      const track = continueSkater(
        prior,
        [first],
        [spot],
        prior.view,
        720,
        0.2,
      );
      if (!track) throw Error("Missing direct link");
      const [, x, y, , h] = spot;
      const edge = prior.view.project(x, dy < 0 ? y - h : y);
      expect(edge && (edge[1] < 0 || edge[1] > 1)).toBe(true);
      const next = followCamera(prior.view, track, 0, 0.2, 1 / 60);
      for (const row of [y - h, y])
        expect(
          next?.view.project(x, row)?.every((n) => n >= 0.02 && n <= 0.98),
        ).toBe(true);
    },
  );
});
