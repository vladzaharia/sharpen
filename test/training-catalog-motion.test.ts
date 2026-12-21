import { describe, expect, it } from "vitest";
import { topics } from "../src/team/coaching/topics";
import { goalieMotion } from "../src/training/goalie-motion";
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

function pathOf(scene: Scene, id: string) {
  const track = scene.tracks[id];
  if (!track || stationary(track)) throw new Error(`${scene.asset} · ${id}`);
  return track;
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
  it("keeps the goalie comparisons inside the rink and out of the net", () => {
    for (const { show, avoid } of Object.values(goalieMotion)) {
      expect(show.focus).toBe("G");
      expect(avoid.focus).toBe(show.focus);
      expect(avoid.decision).toBe(show.decision);
      expect(avoid.view).toEqual(show.view);
      expect(avoid.tracks).not.toEqual(show.tracks);
      for (const { asset, tracks } of [show, avoid]) {
        const marks = Object.values(tracks).flatMap((track) =>
          stationary(track) ? [track] : track.map(([, x, y]): Point => [x, y]),
        );
        for (const [x, y] of marks) {
          // End boards on the left curve around two 28-foot corners.
          const inside =
            Math.hypot(Math.max(0, 28 - x), Math.max(0, 28 - y, y - 57)) <= 28;
          expect(inside, asset).toBe(true);
          expect(x >= 7.5 && x <= 11 && y > 39.5 && y < 45.5, asset).toBe(
            false,
          );
        }
      }
    }
  });

  it("lines up with the blade and distinguishes a stop from a moving screen", () => {
    for (const pair of [goalieMotion.d45, goalieMotion.d48]) {
      const { show, avoid } = pair;
      expect(show.tracks.p).toEqual(avoid.tracks.p);
      const error = (scene: Scene) => {
        const puck = pathOf(scene, "p").at(-1);
        const goalie = pathOf(scene, "G").at(-1);
        if (!goalie || !puck) throw new Error(scene.asset);
        const line =
          42.5 + ((puck[2] - 42.5) * (goalie[1] - 11)) / (puck[1] - 11);
        return Math.abs(goalie[2] - line);
      };
      expect(error(show)).toBeLessThan(0.02);
      expect(error(avoid)).toBeGreaterThan(1);
    }
  });

  it("holds a second shot for a fresh goalie call and stops on a late recovery", () => {
    const { show, avoid } = goalieMotion.d51;
    const calls = (scene: Scene) =>
      scene.calls?.filter(({ text }) => text === "G · Ready") ?? [];
    const second = calls(show)[1];
    expect(calls(avoid)).toHaveLength(1);
    const shot = pathOf(show, "p");
    const held = pathOf(avoid, "p");
    const release = shot.at(-3);
    if (!release || !second) throw new Error("Missing second shot");
    const settled = pathOf(show, "G").at(-2);
    if (!settled) throw new Error("Missing recovery");
    expect(settled[0]).toBeLessThan(second.from);
    expect(release[0]).toBeGreaterThan(second.from);
    expect(release[0]).toBeLessThanOrEqual(second.to);
    expect(release.slice(1)).toEqual(held.at(-1)?.slice(1));
    expect(shot.slice(0, held.length - 1)).toEqual(held.slice(0, -1));
    expect(held.at(-1)?.slice(1)).toEqual(held.at(-2)?.slice(1));
    expect(shot.at(-1)?.slice(1)).not.toEqual(held.at(-1)?.slice(1));
  });

  it("has one matched pair for every exercise, alternate setup and game situation", () => {
    const exercises = drills.map((_, i) => `d${i}`);
    const alternatives = drills.flatMap((_, i) => variantsFor(i));
    expect(alternatives).toHaveLength(30);
    expect(new Set(alternatives)).toEqual(new Set(Object.keys(variants)));
    const games = Object.keys(motion).filter((k) => !exercises.includes(k));
    expect(games).toHaveLength(32);
    const pairs: Record<string, Pair> = { ...motion, ...variants };
    expect(Object.keys(pairs)).toHaveLength(132);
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
      hold: 44,
      reset: 51,
      press1: 1,
      press2: 1,
    })) {
      expect(motion[key]?.drill, key).toBe(index);
      expect(motion[key]?.transfer, key).toBeTruthy();
    }
    for (const key of [
      "goalieSet",
      "hold",
      "reset",
      "postSeal",
      "steer",
      "goaliePass",
    ] as const) {
      const topic = topics[key];
      expect(topic.scheme).toBe(key);
      expect(motion[topic.scheme]?.drill).toBe(topic.drill);
    }
    expect(motion.hold?.transfer).toContain("slow pass");
    expect(motion.reset?.transfer).toContain("new “ready”");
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
    expect(reads).toBe(18);
  });
});
