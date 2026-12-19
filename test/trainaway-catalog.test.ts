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

  it("gives every exercise a dose, three cues, a form check, progressions and a source", () => {
    for (const x of exercises) {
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
    it(`covers every ${role} exercise, with a beginner workout needing no gear and a gym option`, () => {
      const moves = exercises.filter((x) => x.role === role);
      expect(moves.length).toBeGreaterThanOrEqual(26);
      expect(new Set(moves.map((x) => x.level))).toEqual(
        new Set(["Beginner", "Intermediate", "Advanced"]),
      );
      const plans = workouts.filter((w) => w.role === role);
      expect(plans.length).toBeGreaterThanOrEqual(4);
      const byId = new Map(moves.map((x) => [x.id, x]));
      expect(new Set(plans.flatMap((w) => w.exercises))).toEqual(
        new Set(byId.keys()),
      );
      expect(
        plans.some((w) =>
          w.exercises.every((id) => {
            const move = byId.get(id);
            return (
              move?.equipment === "None" &&
              move.level === "Beginner" &&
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
