import { describe, expect, it } from "vitest";
import {
  elapsedSeconds,
  healthWorkout,
  type Measured,
  maxWorkoutSeconds,
} from "../src/training/timing";

const id = "8960cfb1-abcd-48c9-a123-0123456789ab";
const entry = { id, at: 900, started: 100 };

describe("Private workout export", () => {
  it("only projects the log key, sport and measured intervals", () => {
    const record = {
      ...entry,
      name: "Personal plan",
      jersey: "0",
      drills: [14, 16],
      people: 3,
      goalie: true,
      notes: "Not health data",
      exercise: "squat",
      sheet: { lines: [] },
    };
    expect(healthWorkout("hockey", record)).toEqual({
      kind: "hockey",
      id,
      start: 100_000,
      end: 900_000,
      pauses: [],
    });
    expect(healthWorkout("strength", record)).toEqual({
      kind: "strength",
      id,
      start: 100_000,
      end: 900_000,
      pauses: [],
    });
  });

  it("merges adjacent pauses, trims the ends and keeps active duration", () => {
    const workout = {
      ...entry,
      pauses: [
        [100, 110],
        [110, 120],
        [240, 250],
        [250, 260],
        [840, 900],
      ] as [number, number][],
    };
    const result = healthWorkout("strength", workout);
    expect(result).toEqual({
      kind: "strength",
      id,
      start: 120_000,
      end: 840_000,
      pauses: [[240_000, 260_000]],
    });
    expect(elapsedSeconds(workout, workout.at)).toBe(700);
    expect(workout.pauses[2]).toEqual([240, 250]);
  });

  it("keeps legacy, unmeasured and malformed records out of Health", () => {
    expect(elapsedSeconds({}, 900)).toBeUndefined();
    const invalid: (Measured & { id?: string; at?: number })[] = [
      { id: "athlete" },
      { started: undefined },
      { started: 0 },
      { started: 900 },
      { started: 101.5 },
      { at: Infinity },
      { at: 100 + maxWorkoutSeconds + 1 },
      { pauses: [[100, 900]] },
      {
        pauses: [
          [100, 200],
          [200, 900],
        ],
      },
      { pauses: [[99, 102]] },
      { pauses: [[800, 901]] },
      {
        pauses: [
          [300, 450],
          [440, 480],
        ],
      },
      { pauses: [[300, 300]] },
      { pauses: [[305, 299]] },
      { pauses: [[145.5, 260]] },
      {
        pauses: Array.from({ length: 201 }, (_, i) => [
          110 + i * 2,
          111 + i * 2,
        ]),
      },
    ];
    for (const bad of invalid)
      expect(healthWorkout("hockey", { ...entry, ...bad })).toBeUndefined();
    expect(
      healthWorkout("strength", { ...entry, at: 100 + maxWorkoutSeconds }),
    ).toBeDefined();
  });
});
