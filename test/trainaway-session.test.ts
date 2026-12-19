import { describe, expect, it } from "vitest";
import { recordStrength } from "../src/team/coaching/strength";
import { exercises } from "../src/training/away/catalog";
import { workouts } from "../src/training/away/presets";
import {
  currentSet,
  routine,
  type StrengthChange,
  type StrengthState,
  selectExercises,
} from "../src/training/away/session";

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
    expect(selectExercises({ role: "goalie", saved: saved.saved })).toEqual([]);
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
