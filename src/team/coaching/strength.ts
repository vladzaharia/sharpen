import { InputError } from "../../errors.ts";
import {
  currentSet,
  exercise,
  routine,
  type StrengthChange,
  type StrengthState,
} from "../../training/away/session.ts";

function valid(
  value: unknown,
  message = "Choose an exercise or workout.",
): asserts value {
  if (!value) throw new InputError(message);
}

// A check-in advances exactly one prescribed set. The member supplies no
// timestamps, set counts, completion totals or identifiers for another member.
export function recordStrength(
  prior: StrengthState | undefined,
  change: StrengthChange,
  now: number,
): StrengthState {
  const state = prior ?? { saved: [], log: [] };
  const { key, move } = change;
  switch (move) {
    case "save":
    case "unsave": {
      const x = exercise(key);
      valid(x);
      const rest = state.saved.filter((id) => id !== x.id);
      return { ...state, saved: move === "save" ? [x.id, ...rest] : rest };
    }
    case "start":
      valid(!state.active, "Finish or end your current workout first.");
      valid(routine(key));
      return { ...state, active: { key, done: 0, at: now } };
    case "set":
    case "undo":
    case "stop": {
      const active = state.active;
      valid(active && active.key === key, "Open your current workout.");
      const { saved, log } = state;
      if (move === "stop") return { saved, log };
      const step = currentSet(state);
      valid(step);
      if (move === "undo") valid(active.done > 0, "No completed sets.");
      if (move === "set" && step.last) {
        return {
          saved,
          log: [{ id: crypto.randomUUID(), key, at: now }, ...log].slice(0, 50),
        };
      }
      return {
        saved,
        log,
        active: {
          key,
          done: active.done + (move === "set" ? 1 : -1),
          at: now,
          ...(move === "set" ? { rest: step.x.rest } : {}),
        },
      };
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
