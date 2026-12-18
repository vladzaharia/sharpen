import { describe, expect, it } from "vitest";
import { admittedSamples, combine, share } from "../src/team/coaching/control";
import { sampleTime } from "../src/team/coaching/time";
import type {
  ControlSample,
  ReviewedClip,
} from "../src/team/coaching/video-api";

const known = new Set([55, 91]);
const numbers = new Map([
  [55, "a"],
  [91, "b"],
]);
const sample = (
  start: number,
  end: number,
  control: ControlSample["control"] = "home",
  number?: number,
): ControlSample => ({ start, end, control, number, visible: [55, 91] });
const clip = (samples: ControlSample[]): ReviewedClip => ({
  id: "a",
  start: 0,
  end: 9,
  at: 4,
  score: 86,
  angle: "rink",
  reads: [],
  samples,
});

describe("Observed puck control", () => {
  it("accepts only ordered adjacent frame pairs and corroborated own skaters", () => {
    const take = (...s: ControlSample[]) =>
      admittedSamples(clip(s), "home", known);
    expect(take(sample(0, 1.201))).toEqual([]);
    expect(take(sample(-1, 0))).toEqual([]);
    expect(take(sample(1, 2), sample(1.5, 2.5))).toEqual([]);
    expect(take(sample(1, 2), sample(9, 10))).toEqual([]);
    expect(take(sample(2, 2))).toEqual([]);
    expect(take(sample(1, 2, "home", 52))[0]?.number).toBeUndefined();
    expect(take(sample(1, 2, "away", 55))[0]?.number).toBeUndefined();
    const good = sample(1, 2.2, "home", 55);
    expect(take(good)).toEqual([good]);
    expect(admittedSamples(clip([good]), null, known)).toEqual([
      { start: 1, end: 2.2, control: "home" },
    ]);
    expect(
      admittedSamples({ ...clip([good]), angle: "goalie" }, "home", known),
    ).toEqual([]);
  });
  it("takes the temporal union, preserving missing decisions without crediting a contest to a player", () => {
    const { clock, players } = combine(
      [
        sample(0, 1, "home", 55),
        sample(0.5, 1.5, "home", 55),
        sample(1, 2, "away"),
        sample(2, 2.5, "contested"),
        sample(4, 4.5, "loose"),
      ],
      numbers,
      false,
    );
    expect(clock).toEqual({
      home: 1000,
      away: 500,
      unknown: 500,
      contested: 500,
      loose: 500,
      elapsed: 3000,
    });
    expect(players).toEqual([
      { id: "a", control: 1000, clock },
      { id: "b", control: 0, clock },
    ]);
    expect(share(clock, "home")).toBeUndefined();
    const mixed = combine(
      [sample(0, 1, "home", 55), sample(0, 1, "home", 91)],
      numbers,
      false,
    );
    expect(mixed.clock.home).toBe(1000);
    expect(mixed.players.map((p) => p.control)).toEqual([0, 0]);
  });
  it("never labels control by team for an unopposed session or reveals unlinked jerseys", () => {
    const s = sample(0, 0.6, "home", 55);
    const practice = combine([s], new Map([[55, "a"]]), true);
    expect(practice.players).toMatchObject([
      { id: "a", control: 600, clock: { elapsed: 600 } },
    ]);
    expect(practice.clock.elapsed).toBe(0);
    expect(combine([s], new Map(), false).players).toEqual([]);
    expect(sampleTime(40)).toBe("<0.1 s");
    expect(sampleTime(59994)).toBe("1:00");
    expect(sampleTime(3890)).toBe("3.9 s");
  });
  it("requires a minute of control and 80 percent classification and exposes missing time sensitivity", () => {
    const c = {
      home: 46000,
      away: 34000,
      loose: 16000,
      contested: 8000,
      unknown: 16000,
      elapsed: 120000,
    };
    expect(share(c, "home")?.percent).toBeCloseTo(57.5);
    expect(share(c, "away")?.percent).toBeCloseTo(42.5);
    expect(share(c, "home")?.min).toBeCloseTo(47.9167, 3);
    expect(share(c, "home")?.max).toBeCloseTo(64.5833, 3);
    expect(
      share({ ...c, unknown: 28000, elapsed: 132000 }, "home"),
    ).toBeUndefined();
    expect(
      share({ ...c, away: 10000, elapsed: 96000 }, "home"),
    ).toBeUndefined();
  });
});
