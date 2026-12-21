import { describe, expect, it } from "vitest";
import { recordStrength } from "../src/team/coaching/strength";
import { exerciseIds, exercises } from "../src/training/away/catalog";
import {
  exerciseLabel,
  forPosition,
  movementsFor,
} from "../src/training/away/positions";
import { workouts } from "../src/training/away/presets";
import {
  currentSet,
  exerciseRating,
  matchesWorkout,
  planKey,
  planLimit,
  routine,
  type StrengthChange,
  type StrengthState,
  selectExercises,
} from "../src/training/away/session";
import { awaySkill, awaySkills } from "../src/training/away/skills";
import {
  compareTraining,
  effortLabels,
  levels,
  peakRating,
} from "../src/training/platform";
import { previewDrill, ratingFor } from "../src/training/practice";
import { quickSessions } from "../src/training/sessions";
import { skills } from "../src/training/skills";

describe("Training libraries", () => {
  it("scores each session for its actual group and takes difficulty and intensity separately", () => {
    expect(
      peakRating([
        { difficulty: 3, intensity: 1 },
        { difficulty: 1, intensity: 2 },
      ]),
    ).toEqual({ difficulty: 3, intensity: 2 });
    for (const { setup, drills, rating } of quickSessions) {
      expect(rating).toEqual(
        peakRating(
          drills.map((i) => {
            const x = previewDrill(i, {
              count: setup.people,
              net: setup.goalie,
            });
            if (!x) throw Error(String(i));
            return ratingFor(x);
          }),
        ),
      );
    }
    for (const { id } of workouts) {
      const plan = routine(id);
      if (!plan) throw Error(id);
      expect(plan.rating).toEqual(peakRating(plan.moves.map(exerciseRating)));
      expect(
        matchesWorkout(plan, {
          level: levels[plan.rating.difficulty],
          intensity: effortLabels[plan.rating.intensity],
        }),
      ).toBe(true);
      const noGear = plan.moves.every((x) => x.equipment === "None");
      expect(matchesWorkout(plan, { query: "No equipment" })).toBe(noGear);
      expect(matchesWorkout(plan, { equipment: "None" })).toBe(noGear);
      expect(matchesWorkout(plan, { place: "Home" })).toBe(
        plan.moves.every((x) => x.place !== "Gym"),
      );
      expect(
        matchesWorkout(plan, {
          role: plan.role === "skater" ? "goalie" : "skater",
        }),
      ).toBe(false);
    }
  });

  it("gives each supported position one skill per exercise, a workout and an on-ice progression", () => {
    for (const role of ["goalie", "skater"] as const) {
      expect(
        awaySkills
          .filter((s) => s.role === role)
          .flatMap((s) => s.moves.map((x) => x.id))
          .sort(),
      ).toEqual(
        movementsFor(role)
          .map((m) => m.id)
          .sort(),
      );
    }
    expect(movementsFor().map((m) => m.id)).toEqual([...exerciseIds]);
    expect(movementsFor("goalie").length).toBe(70);
    expect(movementsFor("skater").length).toBe(58);
    expect(selectExercises({ query: "Skaters and goalies" })).toHaveLength(44);
    for (const move of movementsFor("goalie")) {
      const skater = forPosition(move, "skater");
      if (skater) {
        expect(exerciseLabel(skater)).toBe("Skaters and goalies");
        expect(skater.focus).not.toBe(move.focus);
        expect(forPosition(skater, "goalie")).toEqual(move);
      }
    }
    for (const s of awaySkills) {
      expect(awaySkill(s.id)).toBe(s);
      expect(s.moves.length).toBeGreaterThan(0);
      expect(s.moves.every((x) => x.role === s.role)).toBe(true);
      expect(skills.find((path) => path.id === s.onIce)?.goalie).toBe(
        s.role === "goalie",
      );
      expect(routine(s.workout)?.role).toBe(s.role);
      expect(routine(s.workout)?.moves.some((x) => x.focus === s.title)).toBe(
        true,
      );
    }
  });

  it("prefers title matches on search and respects explicit sorting", () => {
    const first = routine("steady-start");
    const other = routine("lateral-drive");
    if (!first || !other) throw Error("Workouts");
    expect(compareTraining(first, other, undefined, " STRIDES ")).toBeLessThan(
      0,
    );
    expect(
      compareTraining(first, other, "Best match", "lateral"),
    ).toBeGreaterThan(0);
    expect(
      compareTraining(first, other, "Most intense", "strides"),
    ).toBeGreaterThan(0);
    expect(compareTraining(first, other, "Easiest")).toBeLessThan(0);
  });
});

describe("TrainAway plans", () => {
  function editor() {
    let state: StrengthState | undefined;
    return (move: StrengthChange["move"], key: string): StrengthState => {
      state = recordStrength(state, { op: "strength", move, key }, 500);
      return state;
    };
  }
  it("edits a copy and keeps the started and logged order across further changes", () => {
    const apply = editor();
    const start = apply("copy", "steady-start");
    expect(start.plan).toEqual(["squat", "calf-raise", "bridge", "dead-bug"]);
    expect(apply("later", "squat").plan?.[1]).toBe("squat");
    expect(apply("earlier", "squat").plan).toEqual(start.plan);
    apply("remove", "bridge");
    const ids = apply("add", "wall-sit").plan;
    if (!ids) throw Error("No plan");
    const key = planKey(ids);
    if (!key) throw Error("No key");
    const session = routine(key);
    if (!session) throw Error(key);
    expect(session.position).toBe("Skater + goalie");
    apply("start", key);
    const changed = apply("copy", "set-position");
    expect(currentSet(changed)?.plan.moves.map((x) => x.id)).toEqual(ids);
    expect(changed.plan).not.toEqual(ids);
    for (const set of session.sets) {
      const next = apply("set", key);
      expect(next.plan).toEqual(changed.plan);
      if (set === session.sets.at(-1)) {
        expect(next.active).toBeUndefined();
        expect(next.log).toMatchObject([{ key, at: 500 }]);
        expect(apply("copy", key).plan).toEqual(ids);
      }
    }
    apply("start", key);
    expect(apply("stop", key).plan).toEqual(ids);
    expect(start.plan).toEqual(routine("steady-start")?.moves.map((x) => x.id));
  });
  it("keeps stable links and rejects empty, invalid, duplicate and oversized plans", () => {
    expect(planKey(["squat", "wall-sit", "band-squat"])).toBe("p-000q1z");
    expect(planKey([])).toBeUndefined();
    expect(planKey(["squat", "squat"])).toBeUndefined();
    expect(planKey(exerciseIds.slice(0, planLimit + 1))).toBeUndefined();
    const apply = editor();
    for (const bad of [
      "p-",
      "p-0",
      "p-zz",
      "p-0A",
      "p-0000",
      "p-00 ",
      "p-00\n",
      "p-0a".repeat(100),
    ]) {
      expect(routine(bad)).toBeUndefined();
      expect(() => apply("copy", bad)).toThrow();
      expect(() => apply("start", bad)).toThrow();
    }
    expect(() => apply("copy", "squat")).toThrow();
    expect(() => apply("earlier", "squat")).toThrow();
    expect(() => apply("add", "steady-start")).toThrow();
    const ids = exerciseIds.slice(0, planLimit);
    const key = planKey(ids);
    if (!key) throw Error("No key");
    expect(apply("copy", key).plan).toEqual(ids);
    expect(() => apply("earlier", "squat")).toThrow();
    expect(() => apply("later", ids.at(-1) ?? "")).toThrow();
    expect(() => apply("add", "squat")).toThrow();
    expect(() => apply("remove", "wall-sit")).toThrow();
    expect(() => apply("add", "wall-sit")).toThrow();
  });
});

describe("TrainAway", () => {
  it("requires one manual check-in per set and only logs finished work", () => {
    for (const { id: key } of [...workouts, ...exercises]) {
      let state: StrengthState | undefined;
      const apply = (move: StrengthChange["move"], id = key) => {
        state = recordStrength(state, { op: "strength", move, key: id }, 500);
        return state;
      };
      const session = routine(key);
      if (!session) throw Error(key);
      expect(apply("start").log).toEqual([]);
      expect(() => apply("undo")).toThrow();
      expect(currentSet(state)?.x).toBe(session.moves[0]);
      apply("set");
      if (session.sets.length > 1) {
        expect(apply("undo").active?.done).toBe(0);
        expect(apply("stop")).toEqual({ log: [], saved: [] });
        apply("start");
        for (const [i, set] of session.sets.entries()) {
          expect(currentSet(state)).toMatchObject({
            current: { done: i },
            x: { id: set.x.id },
            n: set.n,
          });
          expect(apply("set").log.length).toBe(
            Number(i === session.sets.length - 1),
          );
        }
      }
      expect(currentSet(state)).toBeUndefined();
      const item = (state as StrengthState | undefined)?.log[0];
      if (!item) throw Error(key);
      expect(item).toMatchObject({ key, at: 500 });
      expect(() => apply("set")).toThrow();
      expect(() => apply("forget", "missing")).toThrow();
      expect(apply("forget", item.id).log).toEqual([]);
    }
  });
  it("shows the hardest movement and any gear before the first set", () => {
    expect(routine("steady-start")?.requirements).toBe(
      "Beginner · No equipment",
    );
    expect(routine("lateral-drive")?.requirements).toBe(
      "Advanced · No equipment",
    );
    expect(routine("rebound-recovery")?.requirements).toBe(
      "Advanced · Low step",
    );
    expect(routine("pass-control")?.requirements).toBe(
      "Intermediate · Mini band · Band and anchor",
    );
  });
  it("limits favorites to actual moves and searches the selected role and equipment", () => {
    const saved = recordStrength(
      undefined,
      { op: "strength", move: "save", key: "squat" },
      500,
    );
    expect(
      recordStrength(
        saved,
        { op: "strength", move: "save", key: "squat" },
        501,
      ),
    ).toEqual(saved);
    expect(() =>
      recordStrength(
        saved,
        { op: "strength", move: "save", key: "steady-start" },
        502,
      ),
    ).toThrow();
    expect(
      recordStrength(
        saved,
        { op: "strength", move: "unsave", key: "squat" },
        503,
      ).saved,
    ).toEqual([]);
    expect(
      selectExercises({
        role: "skater",
        saved: saved.saved,
        query: "squat bodyweight",
      }).map((x) => x.id),
    ).toEqual(["squat"]);
    expect(
      selectExercises({ role: "goalie", saved: saved.saved }),
    ).toMatchObject([{ id: "squat", role: "goalie", focus: "Stance" }]);
    for (const x of exercises) {
      const group = selectExercises({
        role: x.role,
        level: x.level,
        equipment: x.equipment,
        place: x.place === "Both" ? "Home" : x.place,
        query: x.focus,
      });
      expect(group).toContain(x);
      expect(
        group.every(
          (other) =>
            other.role === x.role &&
            other.level === x.level &&
            other.equipment === x.equipment,
        ),
      ).toBe(true);
    }
  });
});
