import { describe, expect, it } from "vitest";
import {
  motion,
  type Pair,
  type Point,
  type Scene,
  type Track,
  variants,
} from "../src/training/motion";
import { drills, variantsFor } from "../src/training/practice";

function stationary(track: Track): track is Point {
  return typeof track[0] === "number";
}

function validTrack(track: Track) {
  if (stationary(track)) return track.every(Number.isFinite);
  return (
    track[0]?.[0] === 0 &&
    track.at(-1)?.[0] === 100 &&
    track.every(
      (frame, i) =>
        frame.every(Number.isFinite) && frame[0] > (track[i - 1]?.[0] ?? -1),
    )
  );
}

function checkScene(scene: Scene, key: string) {
  expect(scene.asset).toBe(key);
  expect(scene.title && scene.role && scene.beats.every(Boolean), key).toBe(
    true,
  );
  expect(scene.duration, key).toBeGreaterThan(0);
  expect(scene.view[2] > 0 && scene.view[3] > 0, key).toBe(true);
  expect(scene.tracks[scene.focus], key).toBeDefined();
  expect(Object.values(scene.tracks).every(validTrack), key).toBe(true);
  const [start, end] = scene.cueAt ?? [0, 100];
  expect(
    0 <= start &&
      start <= scene.decision &&
      scene.decision <= end &&
      end <= 100,
    key,
  ).toBe(true);
  for (const call of scene.calls ?? []) {
    expect(call.text, key).toBeTruthy();
    expect(0 <= call.from && call.from < call.to && call.to <= 100, key).toBe(
      true,
    );
  }
  if (scene.exit) expect(scene.tracks[scene.exit[0]], key).toBeDefined();
}

describe("illustrated training", () => {
  it("has one matched pair for every exercise, alternate setup and game situation", () => {
    const exercises = drills.map((_, i) => `d${i}`);
    const alternatives = drills.flatMap((_, i) => variantsFor(i));
    expect(alternatives).toHaveLength(30);
    expect(new Set(alternatives)).toEqual(new Set(Object.keys(variants)));
    const games = Object.keys(motion).filter((k) => !exercises.includes(k));
    expect(games).toHaveLength(27);
    const pairs: Record<string, Pair> = { ...motion, ...variants };
    expect(Object.keys(pairs)).toHaveLength(97);
    for (const [key, pair] of Object.entries(pairs)) {
      checkScene(pair.show, `${key}-show`);
      checkScene(pair.avoid, `${key}-avoid`);
    }
  });

  it("keeps the full weave and retreat in a side lane with the marked distances", () => {
    for (const key of ["d10", "d19"]) {
      const pair = motion[key];
      if (!pair) throw new Error(key);
      for (const { cones, tracks, asset } of [pair.show, pair.avoid]) {
        if (cones?.length !== 4) throw new Error(asset);
        const points = Object.values(tracks).flatMap((track) =>
          stationary(track) ? [track] : track.map(([, x, y]): Point => [x, y]),
        );
        for (const [x, y] of [...cones, ...points]) {
          expect(x >= 70 && x <= 130 && y >= 5 && y < 25, asset).toBe(true);
        }
        const xs = cones.map(([x]) => x);
        const ys = cones.map(([, y]) => y);
        const span = (a: number[]) => Math.max(...a) - Math.min(...a);
        expect(span(xs) * 0.3048, asset).toBeCloseTo(key === "d10" ? 9 : 10, 2);
        expect(span(ys) * 0.3048, asset).toBeCloseTo(key === "d10" ? 0 : 2, 2);
      }
    }
  });

  it("ties the transfer cue to the right practice for each game read", () => {
    for (const [key, index] of Object.entries({
      retrieval: 1,
      touch: 2,
      d6: 6,
      scout9: 32,
      scout14: 5,
      hold: 30,
      reset: 30,
      press1: 1,
      press2: 1,
    })) {
      expect(motion[key]?.drill, key).toBe(index);
      expect(motion[key]?.transfer, key).toBeTruthy();
    }
    expect(motion.d6?.transfer).toContain("Score shot placement only.");
    expect(motion.touch?.show.beats[0]).toContain(
      "Scan inside for the checker before the pass arrives.",
    );
    expect(motion.scout12?.show.beats[2]).toBe(
      "Close the shooting lane. Keep tracking the puck after any deflection.",
    );
  });

  it("links movement examples to practice and includes the response and fallback for each scouting read", () => {
    let reads = 0;
    for (const [key, pair] of Object.entries(motion)) {
      if (/^d\d+$/.test(key)) continue;
      expect(pair.drill !== undefined && !!drills[pair.drill], key).toBe(true);
      if (key.startsWith("scout")) {
        reads++;
        expect(
          pair.watch && pair.counter && pair.fallback && pair.opportunity,
          key,
        ).toBeTruthy();
      } else expect(pair.transfer, key).toBeTruthy();
    }
    expect(reads).toBe(16);
  });
});
