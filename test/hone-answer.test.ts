import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { goalieCounters } from "../src/team/coaching/reads";
import { type Metric, topics } from "../src/team/coaching/topics";
import { PlayClock } from "../web/apps/hone/replay/answer-clock";
import {
  boardOf,
  glide,
  onIce,
  playOf,
  stepAt,
  stepTimes,
  takeOver,
  toBoards,
} from "../web/apps/hone/replay/answer-ice";
import { alike } from "../web/apps/hone/replay/answer-paint";
import { answerWords } from "../web/apps/hone/replay/answer-words";

const every = [
  ...(Object.keys(topics) as Metric[]).map((key) => [key, false] as const),
  ...(Object.keys(goalieCounters) as Metric[]).map(
    (key) => [key, true] as const,
  ),
];
const told = (key: Metric, goalie = false) =>
  answerWords(
    { key, matched: topics[key].kind === "scout", print: { number: 14 } },
    goalie,
  );
const moments = Array.from({ length: 101 }, (_, i) => i);

describe("what a moment says", () => {
  it("has a play of three steps for every topic, also in net", () => {
    for (const [key, goalie] of every) {
      const { play, good } = told(key, goalie);
      expect(good, key).toBe(false);
      expect(play?.steps, key).toHaveLength(3);
      expect(play?.title, key).toBeTruthy();
    }
  });
  it("has only the film when it was done right", () => {
    const words = answerWords(
      { key: "onTime", matched: true, print: undefined },
      false,
    );
    expect(words).toMatchObject({ good: true, film: topics.onTime.right });
    expect(words.play).toBeUndefined();
  });
  it("draws nothing for a read that nobody confirmed", () => {
    const words = answerWords(
      { key: "scout2", matched: false, print: undefined },
      false,
    );
    expect(words.play).toBeUndefined();
    expect(words.good).toBe(false);
  });
  it("gives no number to anybody when none was seen", () => {
    const words = answerWords(
      { key: "onTime", matched: false, print: undefined },
      false,
    );
    expect(words.play?.numbers).toEqual({});
  });
});

describe("the drawn play", () => {
  it("never swings past a place", () => {
    const at = glide([
      [0, 10, 10],
      [40, 60, 20],
      [60, 60, 20],
      [100, 30, 80],
    ]);
    for (const time of moments) {
      const [x, y] = at(time);
      expect(x).toBeGreaterThanOrEqual(10);
      expect(x).toBeLessThanOrEqual(60);
      expect(y).toBeGreaterThanOrEqual(10);
      expect(y).toBeLessThanOrEqual(80);
    }
    expect(at(40)).toEqual([60, 20]);
    expect(at(100)).toEqual([30, 80]);
  });
  it("keeps ours behind the puck at the blue line", () => {
    const scene = told("onTime").play?.scene;
    if (!scene) throw new Error("Nothing drawn.");
    const play = playOf(scene);
    const line = 125;
    for (const time of moments) {
      const puck = play.way.p?.(time)[0] ?? 0;
      for (const { id, ours } of play.roles)
        if (ours && puck < line)
          expect(play.way[id]?.(time)[0], `${id} at ${time}`).toBeLessThan(
            line,
          );
    }
  });
  it.each([
    ["phone", { width: 390, height: 223, tan: 0.0875, leans: true }],
    ["desktop", { width: 890, height: 420, tan: 0.0875 }],
  ])("shows everybody apart and in the picture on a %s", (_, frame) => {
    for (const [key, goalie] of every) {
      const scene = told(key, goalie).play?.scene;
      if (!scene) throw new Error(key);
      const board = boardOf(playOf(scene), frame);
      for (const seconds of stepTimes(scene)) {
        const { men, puck } = board.at((seconds / scene.duration) * 100);
        for (const [x, y] of puck ? [...men, puck] : men) {
          expect(x, key).toBeGreaterThan(0);
          expect(x, key).toBeLessThan(frame.width);
          expect(y, key).toBeGreaterThan(0);
          expect(y, key).toBeLessThan(frame.height);
        }
        men.forEach((one, i) => {
          for (const two of men.slice(i + 1))
            expect(
              Math.hypot(one[0] - two[0], one[1] - two[1]),
              `${key} at ${seconds}`,
            ).toBeGreaterThan(board.size * 0.5);
        });
      }
    }
  });
  it("brings a place behind the boards back to the ice", () => {
    const rink: [number, number] = [200, 85];
    for (const place of [
      [-5, 40],
      [2, 2],
      [199, 84],
      [100, 90],
    ] as [number, number][])
      expect(toBoards(onIce(place, rink, 3), rink)).toBeGreaterThanOrEqual(
        2.999,
      );
    expect(onIce([100, 40], rink, 3)).toEqual([100, 40]);
  });
});

describe("the time of the play", () => {
  const steps = stepTimes({ decision: 50, duration: 6 });
  it("stands at three steps", () => {
    expect(steps).toEqual([1.5, 3, 6]);
    expect([0, 1.5, 3, 5, 6].map((at) => stepAt(steps, at))).toEqual([
      0, 0, 1, 1, 2,
    ]);
  });
  it("takes over at the same second, and before the read when it plays", () => {
    expect(takeOver(0.5, steps, false)).toBe(3.5);
    expect(takeOver(-20, steps, false)).toBe(3);
    expect(takeOver(0.5, steps, true)).toBeCloseTo(2.2);
    expect(takeOver(-2, steps, true)).toBe(1);
  });

  let next: FrameRequestCallback | undefined;
  let now = 0;
  const frame = () => {
    const run = next;
    next = undefined;
    now += 100;
    run?.(now);
  };
  beforeEach(() => {
    now = performance.now();
    vi.stubGlobal("document", new EventTarget());
    vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
      next = run;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {
      next = undefined;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const frames = (clock: PlayClock) => {
    let count = 0;
    while (clock.state.playing && count < 1000) {
      frame();
      count += 1;
    }
    return count;
  };
  it("plays to the end, at half speed twice as long, and again", () => {
    const clock = new PlayClock(steps);
    clock.play();
    const whole = frames(clock);
    expect(clock.state).toMatchObject({ seconds: 6, playing: false });
    clock.slow(true);
    clock.play();
    expect(clock.state.seconds).toBe(0);
    const half = frames(clock);
    expect(clock.state.playing).toBe(false);
    expect(Math.abs(half - whole * 2)).toBeLessThanOrEqual(2);
  });
  it("goes from step to step and stops the play", () => {
    const clock = new PlayClock(steps);
    clock.play();
    clock.move(1);
    expect(clock.state).toMatchObject({ seconds: 1.5, playing: false });
    clock.move(1);
    clock.move(1);
    clock.move(1);
    expect(clock.state.seconds).toBe(6);
    clock.move(-1);
    expect(clock.state.seconds).toBe(3);
    clock.toStep(0);
    clock.move(-1);
    expect(clock.state.seconds).toBe(0);
  });
  it("shows one still picture for each step without motion", () => {
    vi.useFakeTimers();
    const clock = new PlayClock(steps);
    const seen: number[] = [];
    clock.subscribe(() => {
      if (seen.at(-1) !== clock.state.seconds) seen.push(clock.state.seconds);
    });
    clock.play(true);
    vi.runAllTimers();
    expect(seen).toEqual([0, 1.5, 3, 6]);
    expect(clock.state.playing).toBe(false);
  });
});

it("tells clubs apart that look alike", () => {
  expect(alike("#7fd4f7", "#8ccbe8")).toBe(true);
  expect(alike("#7fd4f7", "#1fa776")).toBe(false);
  expect(alike("#ffffff", "#000000")).toBe(false);
});
