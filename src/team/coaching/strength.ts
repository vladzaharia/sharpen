import { InputError } from "../../errors.ts";
import {
  beginWorkout,
  recordWorkout,
  undoLast,
} from "../../training/away/actions.ts";
import {
  currentSet,
  defaultSheet,
  exercise,
  planLimit,
  routine,
  type StrengthChange,
  type StrengthState,
} from "../../training/away/session.ts";
import type { WorkoutChange } from "../../training/away/workout.ts";

function valid(
  value: unknown,
  message = "Choose an exercise or workout.",
): asserts value {
  if (!value) throw new InputError(message);
}

// Old clients check off one prescribed set at a time. Both paths share the
// same owner, clocks and session snapshot.
export function recordStrength(
  prior: StrengthState | undefined,
  change: StrengthChange | WorkoutChange,
  now: number,
): StrengthState {
  const state = prior ?? { saved: [], log: [] };
  if (change.op === "workout") return recordWorkout(state, change, now);
  const { key, move } = change;
  switch (move) {
    case "copy": {
      const source = routine(key);
      valid(source && source.moves.length <= planLimit && !exercise(key));
      return { ...state, plan: source.moves.map((item) => item.id) };
    }
    case "add":
    case "remove":
    case "earlier":
    case "later": {
      const x = exercise(key);
      valid(x);
      const plan = [...(state.plan ?? [])];
      const index = plan.indexOf(x.id);
      if (move === "add") {
        valid(index < 0, "Already in your plan.");
        valid(plan.length < planLimit, `Choose up to ${planLimit} exercises.`);
        plan.push(x.id);
      } else {
        valid(index >= 0, "Open your current plan.");
        plan.splice(index, 1);
        if (move !== "remove") {
          const to = index + (move === "earlier" ? -1 : 1);
          valid(to >= 0 && to <= plan.length, "Choose another position.");
          plan.splice(to, 0, x.id);
        }
      }
      return { ...state, plan };
    }
    case "save":
    case "unsave": {
      const x = exercise(key);
      valid(x);
      const rest = state.saved.filter((id) => id !== x.id);
      return { ...state, saved: move === "save" ? [x.id, ...rest] : rest };
    }
    case "start": {
      const sheet = defaultSheet(key);
      valid(sheet);
      return beginWorkout(state, sheet, now, key);
    }
    case "set":
    case "undo":
    case "stop": {
      const active = state.active;
      valid(active && active.key === key, "Open your current workout.");
      const { active: _, ...rest } = state;
      if (move === "stop") return rest;
      if (move === "undo") return undoLast(state, now);
      const step = currentSet(state);
      valid(step);
      const next = recordWorkout(
        state,
        {
          op: "workout",
          move: "check",
          key,
          exercise: step.x.id,
          set: step.n - 1,
          dose: step.set,
        },
        now,
      );
      return step.last
        ? recordWorkout(next, { op: "workout", move: "finish", key }, now)
        : next;
    }
    case "forget":
      valid(
        state.log.some((item) => item.id === key),
        "Workout unavailable.",
      );
      return { ...state, log: state.log.filter((item) => item.id !== key) };
    default:
      throw new InputError("Choose a workout action.");
  }
}
