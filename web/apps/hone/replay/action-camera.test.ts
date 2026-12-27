import { describe, expect, it } from "vitest";
import type {
  ReplaySpot,
  ReplayTick,
} from "../../../../src/team/coaching/replay-format";
import type { ReplayPuckPath } from "../../../../src/team/coaching/replay-puck";
import { type PlayCamera, playCamera } from "./action-camera";
import type { CameraSample, Preview } from "./deck";
import { type Camera, camera, focusCamera, type Lens } from "./lens";

function wide(field = 72, yaw = -48) {
  const shot = camera([0, 19, 0.5], [yaw, 12, field]);
  if (!shot) throw Error("Uncovered view");
  return shot;
}

// Place a synthetic group in screen coordinates, then feed the camera
// the corresponding measurements on a roll-corrected panorama.
function mark(view: Camera, u: number, v: number) {
  const [x, y] = view.uv(u, v);
  return { x: x * 3840 - 0.5, y: y * 1920 - 0.5 };
}
function sample(view: Camera, shift = 0): ReplayTick {
  const spots = [0.14, 0.28, 0.37, 0.42, 0.52, 0.64, 0.68].map(
    (x, i): ReplaySpot => {
      const p = mark(view, x + shift, 0.5 + 0.05 * (i % 4));
      return [i + 1, p.x, p.y, 45, 82, null, null, 2, 0, 0, 0, 0];
    },
  );
  return [...view.pose, 80, spots];
}

describe("Auto follows the play", () => {
  it.each([15, 30, 60, 120])(
    "makes room before the puck reaches the boards at %i fps",
    (fps) => {
      const base = wide(72, 0);
      const samples: CameraSample[] = Array.from({ length: 40 }, (_, i) => {
        const tick = sample(base);
        for (const spot of tick[4] ?? []) spot.push(1, 1, null);
        return { tick, us: i * 200_000 };
      });
      const edge = mark(base, 0.98, 0.65);
      const paths: ReplayPuckPath[] = [
        Array.from({ length: 5 }, (_, i) => [
          3_000_000 + i * 200_000,
          edge.x,
          edge.y,
          0,
          0,
        ]),
      ];
      const preview: Preview = (tick, range) => {
        const i = samples.findIndex((s) => s.tick === tick);
        return samples.slice(i, i + Math.round(range * 5));
      };
      const before = JSON.stringify(samples);
      let last: PlayCamera | undefined;
      let fastest = 0;
      for (let i = 0; i <= 7 * fps; i++) {
        const t = i / fps;
        const row = samples[Math.floor((i * 5) / fps)];
        if (!row) throw Error("Missing observation");
        const dot = t >= 3 && t < 4 ? edge : undefined;
        const shot: PlayCamera = playCamera(
          base,
          row.tick,
          t,
          dot,
          last,
          preview,
          paths,
        );
        if (last)
          for (const k of [0, 1, 2] as const)
            fastest = Math.max(
              fastest,
              Math.abs(shot.view.pose[k] - last.view.pose[k]) * fps,
            );
        if (i === 0 || t === 7) expect(shot.zoom).toBeGreaterThan(1.4);
        if (t === 2) expect(shot.zoom).toBeGreaterThan(1);
        if (dot)
          expect(
            shot.view.project(dot.x, dot.y)?.every((n) => n >= 0 && n <= 1),
          ).toBe(true);
        last = shot;
      }
      expect(fastest).toBeLessThan(40);
      expect(JSON.stringify(samples)).toBe(before);
    },
  );

  it("discards a withdrawn puck constraint and never frames a later reading as the current one", () => {
    const base = wide();
    const first = sample(base);
    const later = sample(base);
    later[4]?.[0]?.push(1, 1, null);
    const samples = [
      { us: 5_000_001, tick: first },
      { us: 5_200_001, tick: later },
    ];
    const preview = () => samples;
    const shot = (paths?: ReplayPuckPath[]) =>
      playCamera(base, first, 5.000001, undefined, undefined, preview, paths);
    const p = mark(base, 0.98, 0.5);
    const normal = shot();
    expect(normal.zoom).toBeGreaterThan(1.35);
    expect(shot([[[5_200_001, p.x, p.y, 0, 0]]]).view).toBe(base);
    expect(shot([]).view.pose).toEqual(normal.view.pose);
    expect(shot([[[5_200_000, p.x, p.y, 0, 0]]]).view.pose).toEqual(
      normal.view.pose,
    );
  });

  it("keeps a 300 ms display step continuous at every clock origin but cuts after it", () => {
    const view = wide();
    const from = sample(view),
      to = sample(view, 0.08);
    const step = (a: number, b: number) =>
      playCamera(view, to, b, undefined, playCamera(view, from, a)).view.pose;
    expect(step(0.7, 1)).toEqual(step(2.7, 3));
    expect(step(0.7, 1)).not.toEqual(step(0.7, 1.000001));
    expect(step(0.7, 1.000001)).toEqual(playCamera(view, to, 1).view.pose);
  });

  it.each([-50, 0, 48])(
    "moves in on a compact group at %i° with the passing lane and full bodies in frame",
    (yaw) => {
      const base = wide(72, yaw);
      const tick = sample(base);
      const frozen = JSON.stringify(tick);
      const shot = playCamera(base, tick, 10);
      expect(shot.zoom).toBeGreaterThan(1.35);
      expect(shot.view.pose[2]).toBeLessThan(57);
      expect(shot.view.pose[2]).toBeGreaterThanOrEqual(40);
      for (const [, x, y, , height] of tick[4] ?? []) {
        for (const v of [y, y - height]) {
          const p = shot.view.project(x, v);
          expect(p?.every((n) => n > 0.025 && n < 0.975)).toBe(true);
        }
      }
      for (const u of [0, 0.5, 1])
        for (const v of [0, 0.5, 1]) {
          expect(shot.view.uv(u, v).every((n) => n > 0 && n < 1)).toBe(true);
        }
      expect(JSON.stringify(tick)).toBe(frozen);
    },
  );
  it("lets a measured puck near the wall widen the shot without chasing unobserved pixels", () => {
    const base = wide();
    const tick = sample(base);
    const playing = playCamera(base, tick, 4);
    const edge = mark(base, 0.93, 0.68);
    expect(playing.view.project(edge.x, edge.y)?.[0]).toBeGreaterThan(1);
    for (const previous of [playing, undefined]) {
      const wider = playCamera(base, tick, 4.05, edge, previous);
      expect(wider.zoom).toBeLessThan(playing.zoom);
      expect(
        wider.view
          .project(edge.x, edge.y)
          ?.every((n) => n >= 0.04 && n <= 0.96),
      ).toBe(true);
    }
    for (const unknown of [
      { x: -1, y: 160 },
      { x: 3800, y: 700 },
    ])
      expect(playCamera(base, tick, 4, unknown).view.pose).toEqual(
        playing.view.pose,
      );
  });
  it("keeps the director's shot without a group, across a gap or with weak readings", () => {
    const base = wide();
    const tick = sample(base);
    const ball = mark(base, 0.51, 0.5);
    const initial = playCamera(base, tick, 1);
    for (const spots of [null, [], tick[4]?.slice(0, 2) ?? []]) {
      expect(playCamera(base, [...base.pose, 100, spots], 1.1, ball).view).toBe(
        base,
      );
    }
    expect(
      playCamera(base, [...base.pose, 100, null], 1.1, ball, initial).view,
    ).toBe(base);
    expect(playCamera(base, [...base.pose, 10, tick[4]], 1.1, ball).view).toBe(
      base,
    );
    for (const spot of tick[4] ?? []) spot[7] = 0;
    expect(playCamera(base, tick, 1, ball).view).toBe(base);
    const close = wide(36);
    expect(playCamera(close, sample(close), 1).view).toBe(close);
  });
  it("eases toward the next group, keeps a crossing wide and starts fresh after a seek", () => {
    const base = wide();
    const crossing = wide(94);
    expect(playCamera(crossing, sample(crossing), 1).zoom).toBeLessThan(1.1);
    const prior = playCamera(base, sample(base), 2);
    const next = sample(base, 0.2);
    const goal = playCamera(base, next, 2.05);
    const eased = playCamera(base, next, 2.05, undefined, prior);
    expect(eased.u).toBeGreaterThan(prior.u);
    expect(eased.u).toBeLessThan(goal.u);
    // A repaint stays still while the same group remains in the shot.
    expect(
      playCamera(base, sample(base, 0.01), 2, undefined, prior).view.pose,
    ).toEqual(prior.view.pose);
    // New edge measurements still take priority over a paused crop.
    const safer = playCamera(base, next, 2, undefined, prior);
    expect(safer.zoom).toBeLessThan(prior.zoom);
    for (const [, x, y] of next[4] ?? []) {
      expect(safer.view.project(x, y)?.every((n) => n >= 0 && n <= 1)).toBe(
        true,
      );
    }
    for (const second of [0, 4])
      expect(
        playCamera(base, next, second, undefined, prior).view.pose,
      ).toEqual(goal.view.pose);
  });
  it("keeps a turning corner group inside the projected shot", () => {
    const view = camera([0, 18, 0], [-62, 30, 78]);
    if (!view) throw Error("Uncovered corner");
    const corner = [
      [0.0322, 0.73],
      [0.1375, 0.76],
      [0.2266, 0.68],
      [0.3238, 0.79],
      [0.4129, 0.72],
      [0.5101, 0.82],
      [0.6154, 0.77],
    ] as const;
    const spots = corner.map(([u, v], i): ReplaySpot => {
      const { x, y } = mark(view, u, v);
      return [i + 1, x, y, 45, 96, null, null, 2, 0, 0, 0, 0];
    });
    const shot = playCamera(view, [...view.pose, 78, spots], 1);
    expect(shot.zoom).toBeGreaterThan(1);
    for (const [, x, y, , h] of spots) {
      for (const v of [y, y - h]) {
        const p = view.project(x, v);
        if (p?.every((n) => n >= 0.025 && n <= 0.975))
          expect(shot.view.project(x, v)?.every((n) => n >= 0 && n <= 1)).toBe(
            true,
          );
      }
    }
  });
  it("respects an already tight shot as the director moves in", () => {
    const view = wide();
    const previous = playCamera(view, sample(view), 0);
    expect(previous.zoom).toBeGreaterThan(1.4);
    for (const field of [52, 41, 40, 36]) {
      const base = wide(field);
      const cropped = playCamera(
        base,
        sample(base),
        1 / 30,
        undefined,
        previous,
      );
      expect(cropped.view.pose[2]).toBeGreaterThanOrEqual(
        Math.min(40, field) - 1e-6,
      );
    }
  });
  it("brings two teaching marks closer and widens until the last option fits", () => {
    const base = wide();
    const pins = [mark(base, 0.42, 0.4), mark(base, 0.55, 0.6)];
    const focused = focusCamera(base, pins, "play");
    expect(focused?.pose[2]).toBe(40);
    expect(focusCamera(base, pins.slice(0, 1), "play")).toBe(base);
    const spread = [...pins, mark(base, 0.13, 0.37), mark(base, 0.88, 0.66)];
    const whole = focusCamera(base, spread, "play");
    expect(whole?.pose[2]).toBeGreaterThan(40);
    for (const p of spread)
      expect(
        whole?.project(p.x, p.y)?.every((n) => n >= 0.075 && n <= 0.925),
      ).toBe(true);
  });
});

it("keeps the record's puck in the shot on a 4:1 film", () => {
  const film: Lens = [-1.099375, 19.887729, 0.726473, 180, 45];
  const lost: string[] = [];
  for (const yaw of [-30, -15, 0, 15, 30]) {
    const base = camera(film, [yaw, 16, 46]);
    if (!base) throw Error("Uncovered view");
    for (let lon = -60; lon <= 60; lon += 10)
      for (const y of [700, 959.5, 1200]) {
        const own = { x: (0.5 + lon / 180) * 3840 - 0.5, y };
        let shot: PlayCamera | undefined;
        for (let i = 0; i <= 40; i++)
          shot = playCamera(
            base,
            [...base.pose, 100, null],
            i / 5,
            undefined,
            shot,
            undefined,
            undefined,
            own,
          );
        const p = shot?.view.project(own.x, own.y);
        if (!p?.every((n) => n >= 0 && n <= 1)) lost.push(`${yaw} ${lon} ${y}`);
      }
  }
  expect(lost).toEqual([]);
});
