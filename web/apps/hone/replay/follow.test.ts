import { describe, expect, it } from "vitest";
import type { ReplaySpot } from "../../../../src/team/coaching/replay-format";
import {
  aboveSkates,
  continueSkater,
  followCamera,
  panoTargets,
  pickSkater,
  startTrack,
  targetSize,
} from "./follow";
import { type Camera, camera, type Point, type Pose } from "./lens";

function shot(): Camera {
  const view = camera([0, 18, 0], [0, 18, 56]);
  if (!view) throw new Error("Missing test camera");
  return view;
}
const view = shot();
const center: Point = [0.5, 0.5];
const base: ReplaySpot = [0, 1919.5, 959.5, 50, 100, 15, 20, 2, 0, 1, 0, 0];
const raw: ReplaySpot = [...base];
raw[5] = raw[6] = null;
const historical: ReplaySpot = [
  1, 1844, 1105, 103, 208, -33, -182, 2, 0, 0, 0, 0,
];

function offset(dx: number, id = 0, source = base) {
  const spot: ReplaySpot = [...source];
  spot[0] = id;
  spot[1] += dx;
  return spot;
}

describe("selecting from the full recording", () => {
  it("opens either end even outside Auto and keeps the selected skater and game time", () => {
    const lens: Camera["lens"] = [-1.1, 19.88, 0.72];
    const left = offset(-1240, 13);
    const right = offset(1320, 5, raw);
    const auto = camera(lens, [60, 17, 48]);
    expect(auto?.project(left[1], left[2])).toBeNull();
    for (const width of [276, 352, 620, 1260]) {
      const list = panoTargets(lens, [right, left, base], width, 152.25);
      expect(list.map((t) => t.follow.spot)).toEqual([left, base, right]);
      for (const { x, y, follow } of list) {
        const [, u, v, , h] = follow.spot;
        expect(follow.since).toBe(152.25);
        expect(x).toBeCloseTo((width * (u - 1919.5)) / 3840);
        expect(y).toBeCloseTo((width * (v - 959.5)) / 3840);
        for (const p of [v - h, v - 0.46 * h, v])
          expect(
            follow.view.project(u, p)?.every((n) => n >= 0.02 && n <= 0.98),
          ).toBe(true);
      }
    }
  });

  it("excludes unstable sightings, hidden collisions and clipped hit areas", () => {
    const hidden = offset(44, 3);
    hidden[7] = 0;
    const seen = (spots: ReplaySpot[]) => panoTargets(view.lens, spots, 320, 1);
    expect(seen([base, hidden])).toEqual([]);
    expect(seen([historical])).toEqual([]);
    expect(seen([offset(-1800, 1), offset(1850, 2)])).toEqual([]);
    expect(seen([base, offset(400, 0)])).toEqual([]);
    expect(panoTargets(view.lens, [base], 0, 1)).toEqual([]);
    // A lower body occupies the control area, though their skate marks
    // alone are well separated in the corrected view.
    const below = offset(0, 42);
    below[2] += 240;
    expect(seen([base, below]).map((t) => t.follow.spot)).toEqual([below]);
  });

  it("keeps full touch targets disjoint, on the picture and independent of scan order", () => {
    const row = Array.from({ length: 10 }, (_, i) =>
      offset(i * 360 - 1630, i + 1),
    );
    for (const width of [280, 350, 718, 1150]) {
      const picks = (spots: ReplaySpot[]) =>
        panoTargets(view.lens, spots, width, 5);
      const choices = picks(row);
      expect(choices.length).toBeGreaterThan(1);
      expect(choices.map((c) => c.follow.spot)).toEqual(
        picks([...row].reverse()).map((c) => c.follow.spot),
      );
      for (const target of choices) {
        expect(Math.abs(target.x) + targetSize / 2).toBeLessThanOrEqual(
          width / 2,
        );
        expect(target.y - aboveSkates).toBeGreaterThanOrEqual(
          (-width * 9) / 32,
        );
        expect(target.y - aboveSkates + targetSize).toBeLessThanOrEqual(
          (width * 9) / 32,
        );
        for (const other of choices)
          if (other !== target)
            expect(
              Math.max(
                Math.abs(target.x - other.x),
                Math.abs(target.y - other.y),
              ),
            ).toBeGreaterThanOrEqual(targetSize);
      }
    }
  });
});

describe("measured follow targets", () => {
  it("selects the clearly closest visible mark, independent of order, ID, side and motion", () => {
    for (const mark of [base, raw]) {
      const other = offset(230, 2);
      for (const list of [
        [mark, other],
        [other, mark],
      ]) {
        for (const width of [320, 820, 1280]) {
          expect(pickSkater(view, list, width, center)).toBe(mark);
          expect(pickSkater(view, list, width)).toBe(mark);
          expect(pickSkater(view, list, width, [0.93, 0.1])).toBeUndefined();
        }
      }
    }
    const outside = offset(-1240, 7);
    expect(pickSkater(view, [outside], 320)).toBeUndefined();
  });

  it("requires a direct link even on a high quality historical mark", () => {
    const point = view.project(historical[1], historical[2]);
    if (!point) throw new Error("Missing test contact");
    expect(pickSkater(view, [historical], 820, point)).toBeNull();
    const linked: ReplaySpot = [...historical];
    linked[9] = 1;
    expect(pickSkater(view, [linked], 820, point)).toBe(linked);
  });

  it("rejects short, clipped and out-of-rink marks without blocking wholly uncalibrated boxes", () => {
    for (const [i, value] of [
      [7, 1],
      [9, 0],
      [3, 3840],
      [4, 960],
      [5, 995],
      [6, -412],
    ] as const) {
      const mark: ReplaySpot = [...base];
      mark[i] = value;
      expect(pickSkater(view, [mark], 720, center)).toBeNull();
    }
    const outside: ReplaySpot = [...base];
    outside[5] = null;
    expect(pickSkater(view, [outside], 720, center)).toBeNull();
    outside[5] = 965;
    outside[6] = 380;
    expect(pickSkater(view, [outside], 720, center)).toBeNull();
    expect(pickSkater(view, [raw], 720, center)).toBe(raw);
  });

  it("refuses ties, small separations, overlapping bodies and a hidden conflicting contact", () => {
    const left = offset(-45, 3),
      right = offset(45, 4);
    for (const pair of [
      [left, right],
      [right, left],
    ]) {
      expect(pickSkater(view, pair, 320, center)).toBeNull();
      expect(pickSkater(view, pair, 1280)).toBeNull();
    }
    const close = offset(55, 2);
    expect(pickSkater(view, [base, close], 320, center)).toBeNull();
    const body = offset(40, 2);
    for (const quality of [0, 1, 2]) {
      body[7] = quality;
      expect(pickSkater(view, [base, body], 1280, center)).toBeNull();
    }
    const weak = offset(0, 2);
    weak[7] = 1;
    expect(pickSkater(view, [weak, offset(85)], 1280)).toBeNull();
  });

  it("uses a larger center zone for keyboard selection without reaching distant marks", () => {
    const nearby = offset(100);
    expect(pickSkater(view, [nearby], 1280)).toBe(nearby);
    expect(pickSkater(view, [nearby], 1280, center)).toBeUndefined();
    expect(pickSkater(view, [offset(180)], 1280)).toBeUndefined();
  });
});

describe("one continuous track", () => {
  it("accepts direct adjacent sightings on either kind of map, never an inferred position", () => {
    for (const mark of [raw, base]) {
      const track = startTrack(mark);
      const next = offset(30, mark[0], mark);
      next[10] = -990;
      next[11] = 910;
      expect(continueSkater(track, [mark], [next], view, 820, 0.2)?.spot).toBe(
        next,
      );
      expect(continueSkater(track, [mark], [mark], view, 820, 0)).toBe(track);
    }
    expect(
      continueSkater(startTrack(base), [base], [raw], view, 820, 0.1),
    ).toBeNull();
  });

  it.each([-1, 1])(
    "keeps side %i through repeated neutral ticks without changing the measured spot",
    (side) => {
      let track = startTrack(base);
      for (const value of [0, side, 0, 0, side, 0]) {
        const mark = offset(10, 0, track.spot);
        mark[8] = value;
        Object.freeze(mark);
        const next = continueSkater(
          track,
          [track.spot],
          [mark],
          view,
          820,
          0.2,
        );
        if (!next) throw new Error("Lost a consistent track");
        expect(next.spot).toBe(mark);
        expect(next.spot[8]).toBe(value);
        expect(continueSkater(next, [mark], [mark], view, 820, 0)).toBe(next);
        track = next;
      }
      const opposite = offset(10, 0, track.spot);
      opposite[8] = -side;
      expect(
        continueSkater(track, [track.spot], [opposite], view, 820, 0.2),
      ).toBeNull();
    },
  );

  it("drops missed sightings, identity changes, weak links, impossible jumps, gaps and reversed frames", () => {
    const track = startTrack(base);
    for (const seconds of [-0.01, 0.201, Number.NaN])
      expect(
        continueSkater(track, [base], [base], view, 720, seconds),
      ).toBeNull();
    for (const spots of [
      [],
      [offset(0, 7)],
      [offset(130)],
      [base, offset(24, 2)],
    ])
      expect(continueSkater(track, [base], spots, view, 720, 0.2)).toBeNull();
    const prior: ReplaySpot = [...base];
    prior[8] = 1;
    for (const [key, value] of [
      [3, 102],
      [4, 170],
      [7, 1],
      [8, -1],
      [9, 0],
      [5, 90],
    ] as const) {
      const next: ReplaySpot = [...prior];
      next[key] = value;
      expect(
        continueSkater(startTrack(prior), [prior], [next], view, 720, 0.2),
      ).toBeNull();
    }
  });

  it("rejects a possible crossing in either direction even when both end frames are isolated", () => {
    const next = offset(80);
    const rival = offset(0, 2);
    expect(pickSkater(view, [base], 1280)).toBe(base);
    expect(
      continueSkater(startTrack(base), [base], [next, rival], view, 1280, 0.2),
    ).toBeNull();
    expect(
      continueSkater(startTrack(next), [next, rival], [base], view, 1280, 0.2),
    ).toBeNull();
  });
});

describe("individual camera", () => {
  it("keeps an edge target in view throughout a combined tilt, pan and zoom", () => {
    const start = camera([-1.1, 19.89, 0.73], [-65, 10, 65]);
    if (!start) throw new Error("Missing side camera");
    const [u, v] = start.uv(0.08, 0.125);
    const mark: ReplaySpot = [
      7,
      u * 3840 - 0.5,
      v * 1920 - 0.5,
      108,
      216,
      null,
      null,
      2,
      0,
      1,
      0,
      0,
    ];
    let current = start;
    const track = startTrack(mark);
    for (let i = 0; i < 60; i++) {
      const step = followCamera(current, track, 0, i / 30, i ? 1 / 30 : 0);
      if (!step) throw new Error("Lost edge contact");
      expect(
        step.view
          .project(mark[1], mark[2])
          ?.every((n) => n >= 0.02 && n <= 0.98),
      ).toBe(true);
      current = step.view;
    }
  });

  it("aims at a paused measured box without changing the recorded contact or Auto", () => {
    const target = offset(260);
    const start = followCamera(view, startTrack(target), 11, 11);
    expect(start?.view.pose[2]).toBe(32);
    const point = start?.view.project(target[1], target[2] - target[4] * 0.46);
    expect(point?.[0]).toBeCloseTo(0.5, 6);
    expect(point?.[1]).toBeCloseTo(0.5, 6);
    expect(start?.spot).toBe(target);
    expect(view.pose).toEqual([0, 18, 56]);
  });

  it("limits pan, tilt and zoom by game time and ends without selecting a new subject", () => {
    const target = offset(350);
    const track = startTrack(target);
    let camera = view;
    let velocity: Pose | undefined;
    for (let i = 0; i < 80; i++) {
      const step = followCamera(
        camera,
        track,
        123,
        123 + i / 10,
        i ? 0.1 : 0,
        velocity,
      );
      if (!step) throw new Error("Lost visible target");
      expect(step.spot).toBe(target);
      expect(Math.abs(step.view.pose[0] - camera.pose[0])).toBeLessThanOrEqual(
        4.801,
      );
      expect(Math.abs(step.view.pose[1] - camera.pose[1])).toBeLessThanOrEqual(
        2.401,
      );
      expect(Math.abs(step.view.pose[2] - camera.pose[2])).toBeLessThanOrEqual(
        3.601,
      );
      camera = step.view;
      velocity = step.velocity;
    }
    expect(camera.pose[0]).toBeGreaterThan(10);
    expect(camera.pose[2]).toBeCloseTo(32, 4);
    expect(followCamera(camera, track, 123, 131, 0.1)).toBeUndefined();
  });
});
