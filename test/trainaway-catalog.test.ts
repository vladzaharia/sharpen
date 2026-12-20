import { describe, expect, it } from "vitest";
import { exerciseIds, exercises } from "../src/training/away/catalog";
import { workouts } from "../src/training/away/presets";

describe("TrainAway catalog", () => {
  it("keeps exercises and workouts distinct in saved links and Discord controls", () => {
    const entries = [...exercises, ...workouts];
    expect(exercises.map((move) => move.id)).toEqual(exerciseIds);
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length);
    expect(new Set(entries.map((entry) => entry.title)).size).toBe(
      entries.length,
    );
    for (const { id } of entries) expect(id).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
  });

  it("gives every exercise a dose, intensity, three cues, progressions and a source", () => {
    for (const x of exercises) {
      expect([1, 2, 3], x.id).toContain(x.intensity);
      expect(Number.isInteger(x.sets) && x.sets > 0, x.id).toBe(true);
      expect(x.reps, x.id).toMatch(
        /^[1-9]\d* (?:reps|sec(?: each side)?|each side)$/,
      );
      expect(Number.isInteger(x.rest) && x.rest > 0, x.id).toBe(true);
      const cues = [
        x.setup,
        ...x.steps,
        x.why,
        x.fix,
        x.easier,
        x.harder,
        x.target,
      ];
      expect(new Set(cues).size, x.id).toBe(9);
      for (const text of [x.title, x.focus, x.muscles, x.equipment, ...cues]) {
        expect(text.trim(), x.id).toBeTruthy();
        expect(text.trim(), x.id).toBe(text);
      }
      const source = new URL(x.source);
      expect(source.protocol, x.id).toBe("https:");
      expect(source.pathname, x.id).not.toBe("/");
    }
  });

  for (const role of ["skater", "goalie"] as const) {
    it(`covers every ${role} exercise, with a short, easy workout needing no gear and a gym option`, () => {
      const moves = exercises.filter((x) => x.role === role);
      expect(moves.length).toBeGreaterThanOrEqual(36);
      expect(new Set(moves.map((x) => x.level))).toEqual(
        new Set(["Beginner", "Intermediate", "Advanced"]),
      );
      expect(new Set(moves.map((x) => x.intensity))).toEqual(
        new Set([1, 2, 3]),
      );
      // Exercise complexity and effort are separate choices.
      const intermediate = moves.filter((x) => x.level === "Intermediate");
      expect(
        new Set(intermediate.map((x) => x.intensity)).size,
      ).toBeGreaterThan(1);
      const plans = workouts.filter((w) => w.role === role);
      expect(plans.length).toBeGreaterThanOrEqual(14);
      expect(new Set(plans.map((w) => w.exercises.join(","))).size).toBe(
        plans.length,
      );
      const byId = new Map(moves.map((x) => [x.id, x]));
      expect(new Set(plans.flatMap((w) => w.exercises))).toEqual(
        new Set(byId.keys()),
      );
      expect(
        plans.some(
          (w) =>
            w.minutes <= 10 &&
            w.exercises.every((id) => {
              const move = byId.get(id);
              return (
                move?.equipment === "None" &&
                move.level === "Beginner" &&
                move.intensity === 1 &&
                move.place !== "Gym"
              );
            }),
        ),
      ).toBe(true);
      expect(
        plans.some((w) =>
          w.exercises.some((id) => byId.get(id)?.place === "Gym"),
        ),
      ).toBe(true);
      for (const w of plans) {
        const ids = new Set(w.exercises);
        expect(ids.size, w.id).toBeGreaterThan(1);
        expect(ids.size, w.id).toBe(w.exercises.length);
        const places = new Set(w.exercises.map((id) => byId.get(id)?.place));
        expect(places.has("Home") && places.has("Gym"), w.id).toBe(false);
        expect(Number.isInteger(w.minutes) && w.minutes > 0, w.id).toBe(true);
      }
    });
  }
});
