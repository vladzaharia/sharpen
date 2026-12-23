import { describe, expect, it } from "vitest";
import { recordStrength } from "../src/team/coaching/strength";
import { exercises } from "../src/training/away/catalog";
import {
  another,
  defaultRequest,
  focuses,
  plannedMinutes,
  suggest,
  timeOptions,
} from "../src/training/away/generate";
import { forPosition } from "../src/training/away/positions";
import {
  activeSheet,
  currentSet,
  defaultSheet,
  exerciseRating,
  loggedSheet,
  type StrengthState,
  trainingOptions,
} from "../src/training/away/session";
import {
  elapsedSeconds,
  grams,
  measure,
  milestones,
  movementFor,
  previousSet,
  secondsLeft,
  setCount,
  type Workout,
  type WorkoutChange,
  weightText,
  workoutTotals,
} from "../src/training/away/workout";

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing workout fixture");
  return value;
}
const start: StrengthState = { saved: [], log: [] };
const squat: Workout = {
  name: "Starts",
  lines: [{ id: "squat", sets: [{ value: 8 }, { value: 7 }], rest: 45 }],
};
const begin = (sheet = squat) =>
  recordStrength(start, { op: "workout", move: "start-sheet", sheet }, 100);
const exercise = "squat",
  key = "p-00";
const check = {
  op: "workout",
  move: "check",
  exercise,
  key,
  set: 0,
  dose: { value: 9, grams: 12000 },
} as const;
const finish = { op: "workout", move: "finish", key } as const;
const move = (state: StrengthState, change: WorkoutChange, at = 120) =>
  recordStrength(state, change, at);
describe("Private set log", () => {
  it("restores older clients without making up times, weight or sets", () => {
    const old = {
      ...start,
      active: { key: "squat", done: 1, at: 42, rest: 45 },
    };
    expect(currentSet(old)?.n).toBe(2);
    const done = recordStrength(
      old,
      { op: "strength", key: "squat", move: "set" },
      85,
    );
    expect(done.log[0]?.started).toBeUndefined();
    expect(done.log[0]?.sheet?.lines[0]?.sets.map((s) => s.order)).toEqual([
      1, 2,
    ]);
    expect(loggedSheet({ key: "squat", id: "old", at: 50 })).toEqual(
      defaultSheet("squat"),
    );
    expect(
      previousSet([{ key: "squat", id: "old", at: 50 }], exercise, 0),
    ).toBeUndefined();
  });
  it("measures actual elapsed time and rest across pauses and saves only the work done", () => {
    const state = begin();
    const completed = move(state, check);
    const paused = move(completed, { op: "workout", key, move: "pause" }, 125);
    expect(secondsLeft(required(paused.active), 1000)).toBe(40);
    expect(() => move(paused, { ...check, set: 1 })).toThrow(/Resume/);
    const resumed = move(paused, { op: "workout", key, move: "resume" }, 145);
    expect(secondsLeft(required(resumed.active), 150)).toBe(35);
    const extend = move(
      resumed,
      { op: "workout", key, move: "extend-rest" },
      151,
    );
    expect(secondsLeft(required(extend.active), 152)).toBe(48);
    const skip = move(extend, { op: "workout", key, move: "skip-rest" }, 153);
    expect(secondsLeft(required(skip.active), 154)).toBe(0);
    const end = move(skip, finish, 190);
    const logged = required(end.log[0]);
    expect(elapsedSeconds(logged, logged.at)).toBe(70);
    expect(workoutTotals(required(logged.sheet))).toEqual({
      sets: 1,
      reps: 9,
      volume: 108000,
      seconds: 0,
    });
    expect(previousSet(end.log, exercise, 1)).toMatchObject(check.dose);
    expect(end.active).toBeUndefined();
    expect(state.active?.sheet).toEqual(squat);
    const repeat = move(
      end,
      { op: "workout", move: "repeat", id: logged.id },
      300,
    );
    expect(currentSet(repeat)?.set).toEqual(check.dose);
    expect(currentSet(repeat)?.last).toBe(true);
    const better = move(
      move(repeat, { ...check, dose: { value: 10, grams: 12000 } }, 380),
      finish,
      390,
    );
    expect(milestones(required(better.log[0]), end.log)).toEqual([
      { kind: "Reps", id: "squat", value: 10 },
    ]);
    expect(end.log[0]?.sheet?.lines[0]?.sets[0]?.value).toBe(9);
  });
  it("saves named routines with clean targets and keeps an independent snapshot when editing or deleting", () => {
    const sheet = {
      ...squat,
      lines: [
        {
          ...required(squat.lines[0]),
          note: "Slow",
          sets: [{ value: 3, order: 7, kind: "Warm-up" as const }],
        },
      ],
    };
    const save = { op: "workout", move: "save-routine", sheet } as const;
    const saved = move(start, save);
    const id = required(saved.routines?.[0]).id;
    expect(saved.routines?.[0]?.lines[0]?.sets[0]).toEqual({
      value: 3,
      kind: "Warm-up",
    });
    expect(() => move(saved, save)).toThrow(/name/);
    expect(() => move(start, { ...save, id })).toThrow(/unavailable/);
    const using = move(saved, { op: "workout", move: "use-routine", id });
    const edited = move(using, {
      ...save,
      id,
      sheet: { ...squat, name: "New" },
    });
    expect(edited.routines?.[0]?.name).toBe("New");
    const deleted = move(edited, { op: "workout", move: "delete-routine", id });
    expect(deleted.routines).toEqual([]);
    expect(currentSet(deleted)?.line.note).toBe("Slow");
    expect(currentSet(deleted)?.plan.title).toBe("Starts");
    expect(() =>
      move(deleted, { op: "workout", move: "use-routine", id }),
    ).toThrow();
  });
  it("supports empty starts, replacing exercises, extra sets and changing order", () => {
    const empty = move(start, { op: "workout", move: "empty" });
    expect(() => move(empty, { ...finish, key: "empty" })).toThrow(/Complete/);
    const add = {
      op: "workout",
      move: "insert",
      exercise,
      key: "empty",
    } as const;
    const first = move(empty, add);
    const second = move(first, { ...add, key, exercise: "split-squat" });
    const base = {
      op: "workout",
      key: "p-0001",
      exercise: "split-squat",
    } as const;
    const added = move(second, { ...base, move: "add-set" });
    expect(added.active?.sheet?.lines[1]?.sets).toHaveLength(3);
    const removed = move(added, { ...base, move: "remove-set", set: 2 });
    const earlier = move(removed, { ...base, move: "earlier" });
    expect(currentSet(earlier)?.x.id).toBe("split-squat");
    const later = move(earlier, { ...base, key: "p-0100", move: "later" });
    const swap = move(later, {
      ...base,
      move: "swap",
      replacement: "reverse-lunge",
    });
    const final = move(swap, {
      ...base,
      key: "p-0002",
      exercise: "reverse-lunge",
      move: "remove",
    });
    expect(final.active?.key).toBe(key);
    expect(setCount(required(activeSheet(required(final.active))))).toBe(2);
  });
  it("advances in superset order and undoes the last check, even out of order", () => {
    const sheet: Workout = {
      ...squat,
      lines: [
        { ...required(squat.lines[0]), pair: true },
        { ...required(squat.lines[0]), id: "split-squat" },
      ],
    };
    const key = "p-0001";
    const first = move(begin(sheet), { ...check, key });
    expect(first.active?.rest).toBe(0);
    expect(currentSet(first)?.x.id).toBe("split-squat");
    const other = move(first, { ...check, key, exercise: "split-squat" });
    expect(currentSet(other)?.x.id).toBe("squat");
    const last = move(other, { ...check, key, set: 1 });
    const undo = recordStrength(
      last,
      { op: "strength", move: "undo", key },
      200,
    );
    expect(undo.active?.done).toBe(2);
    expect(undo.active?.sheet?.lines[1]?.sets[0]?.order).toBe(2);
    const partial = move(first, { ...finish, key });
    expect(partial.log[0]?.sheet?.lines[0]?.pair).toBeUndefined();
  });
  it("rejects invalid or stale changes without mutating the original", () => {
    for (const change of [
      { ...check, key: "wrong" },
      { ...check, set: -1 },
      { ...check, set: 2 },
      { ...check, dose: null },
      { ...check, dose: { value: 1.5 } },
      { ...check, dose: { value: 1, grams: -1 } },
      { ...check, dose: { value: 0 } },
      { ...check, dose: { value: 9, kind: "best" } },
      { move: "configure", exercise, key, rest: 601 },
      { move: "configure", exercise, key, rest: 0, pair: true },
      { move: "name", key, name: "   " },
      { move: "name", key, name: "X", note: "x".repeat(201) },
      { move: "resume", key },
      { move: "empty" },
      { move: "uncheck", exercise, key, set: 0 },
      { move: "unit", unit: "st" },
    ]) {
      const state = begin();
      expect(() =>
        move(state, { ...change, op: "workout" } as WorkoutChange),
      ).toThrow();
      expect(state.active?.sheet).toEqual(squat);
    }
    expect(() =>
      begin({ ...squat, lines: [...squat.lines, ...squat.lines] }),
    ).toThrow();
    expect(() => move(move(begin(), check), check)).toThrow();
  });
  it("converts units without changing prior loads and counts bilateral work exactly once per side", () => {
    for (const x of exercises) {
      const { value, timed, sides } = measure(x);
      expect(value).toBeGreaterThan(0);
      const sheet = required(defaultSheet(x.id));
      const totals = workoutTotals(sheet);
      expect(totals[timed ? "seconds" : "reps"]).toBe(
        value * (sides ? 2 : 1) * x.sets,
      );
    }
    expect(weightText(grams(35, "lb"), "lb")).toBe("35");
    expect(weightText(grams(20, "kg"), "lb")).toBe("44.09");
  });
});
describe("On-demand workouts", () => {
  it("honors time, location, role, equipment and ceilings without changing the dose", () => {
    for (const role of ["skater", "goalie"] as const)
      for (const minutes of timeOptions)
        for (const place of ["Home", "Gym"] as const)
          for (const equipment of ["None", "Dumbbells", "Any"]) {
            const request = {
              ...defaultRequest,
              role,
              place,
              equipment,
              minutes,
            };
            for (const focus of [undefined, ...focuses(request)]) {
              const sheet = required(suggest({ ...request, focus }, 2));
              expect(plannedMinutes(sheet)).toBeLessThanOrEqual(minutes);
              expect(sheet.lines.length).toBeGreaterThan(0);
              expect(new Set(sheet.lines.map((x) => x.id)).size).toBe(
                sheet.lines.length,
              );
              if (focus)
                expect(
                  sheet.lines.some(
                    (l) =>
                      forPosition(movementFor(l.id), role)?.focus === focus,
                  ),
                ).toBe(true);
              for (const line of sheet.lines) {
                const x = movementFor(line.id);
                expect(forPosition(x, role)?.role).toBe(role);
                expect(x.intensity).toBeLessThanOrEqual(request.intensity);
                expect(exerciseRating(x).difficulty).toBeLessThanOrEqual(
                  request.level,
                );
                expect(["Both", place]).toContain(x.place);
                if (equipment !== "Any")
                  expect([
                    "None",
                    equipment,
                    ...(equipment === "Dumbbells" ? ["Dumbbell"] : []),
                  ]).toContain(x.equipment);
                expect(line.sets.length).toBe(x.sets);
              }
            }
          }
    expect(suggest(defaultRequest)).not.toEqual(
      suggest(defaultRequest, required(another(defaultRequest, 0))),
    );
    expect(suggest({ ...defaultRequest, focus: "missing" })).toBeUndefined();
  });

  it("fills a workout for every choice the build page offers", () => {
    const empty: unknown[] = [];
    // The shortest time and the easiest ceilings leave the least to pick from.
    for (const role of ["skater", "goalie"] as const)
      for (const place of ["Home", "Gym"] as const)
        for (const equipment of trainingOptions(role).equipment)
          for (const level of [1, 2, 3] as const)
            for (const intensity of [1, 2, 3] as const) {
              const request = {
                ...{ role, place, equipment, level, intensity },
                minutes: timeOptions[0],
              };
              for (const focus of [undefined, ...focuses(request)])
                if (!suggest({ ...request, focus }))
                  empty.push({ ...request, focus });
            }
    expect(empty).toEqual([]);
  });
});
