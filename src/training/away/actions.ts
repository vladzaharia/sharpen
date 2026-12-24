import { InputError } from "../../errors.ts";
import type { WatchRecipe } from "../watch.ts";
import type { Exercise } from "./catalog.ts";
import {
  activeSheet,
  exercise,
  loggedSheet,
  type StrengthState,
  sheetKey,
} from "./session.ts";
import { DEFAULT_LOAD_UNIT } from "./workout";
import {
  type ActiveWorkout,
  completed,
  type Dose,
  kinds,
  limits,
  type Movement,
  measure,
  movement,
  movementFor,
  nextSet,
  previousSet,
  recorded,
  repeatSheet,
  secondsLeft,
  setCount,
  target,
  type Workout,
  type WorkoutChange,
} from "./workout.ts";

function valid(value: unknown, message = "Check your workout."): asserts value {
  if (!value) throw new InputError(message);
}
function number(value: unknown, min: number, max: number) {
  valid(
    typeof value === "number" &&
      Number.isInteger(value) &&
      value >= min &&
      value <= max,
  );
  return value;
}
function text(value: unknown, max: number) {
  valid(
    typeof value === "string" &&
      value.length <= max &&
      !/[\p{Cc}\p{Cf}]/u.test(value),
    "Check the text length and remove special control characters.",
  );
  return value.trim();
}
function nameOf(value: unknown) {
  const name = text(value, limits.name);
  valid(name.length, "Name your workout.");
  return name;
}
function notes(value: unknown) {
  if (value === undefined) return {};
  const note = text(value, limits.note);
  return note ? { note } : {};
}
function doseFor(x: Exercise, d: Dose) {
  valid(d && typeof d === "object");
  const value = number(d.value, 1, measure(x).max);
  const grams = d.grams === undefined ? 0 : number(d.grams, 0, 1_000_000);
  valid(d.kind === undefined || kinds.includes(d.kind));
  return target({ value, grams, kind: d.kind });
}
// Reconstruct every field. A template can never supply completed work,
// elapsed time, a log ID or an arbitrary target belonging to another owner.
function template(input: Workout): Workout {
  valid(
    input &&
      Array.isArray(input.lines) &&
      input.lines.length > 0 &&
      input.lines.length <= limits.exercises,
  );
  const used = new Set<string>();
  const lines = input.lines.map((line, i) => {
    const x = line && exercise(line.id);
    valid(x && !used.has(x.id), "Choose each exercise once.");
    used.add(x.id);
    const rest = number(line.rest, 0, limits.rest);
    valid(
      Array.isArray(line.sets) &&
        line.sets.length > 0 &&
        line.sets.length <= limits.sets,
    );
    valid(
      line.pair === undefined ||
        (line.pair === true &&
          i + 1 < input.lines.length &&
          !input.lines[i - 1]?.pair),
    );
    return {
      id: x.id,
      sets: line.sets.map((d) => doseFor(x, d)),
      rest,
      ...notes(line.note),
      ...(line.pair ? { pair: true as const } : {}),
    };
  });
  return { name: nameOf(input.name), lines, ...notes(input.note) };
}
export function beginWorkout(
  state: StrengthState,
  sheet: Workout,
  now: number,
  key = sheetKey(sheet),
): StrengthState {
  valid(!state.active, "Finish or end your current workout first.");
  return { ...state, active: { key, done: 0, at: now, started: now, sheet } };
}

function resumed(run: ActiveWorkout, now: number): ActiveWorkout {
  const { paused, ...active } = run;
  if (paused === undefined) return run;
  valid(now >= paused);
  if (paused === now) return active;
  const pauses: [number, number][] = [...(run.pauses ?? [])];
  pauses.push([paused, now]);
  return { ...active, at: run.at + now - paused, pauses };
}
function finish(
  state: StrengthState,
  run: ActiveWorkout,
  sheet: Workout,
  now: number,
): StrengthState {
  const { active: _, ...rest } = state;
  const logged = recorded(sheet);
  valid(logged.lines.length, "Complete a set first.");
  const { started, pauses } = resumed(run, now);
  const entry = {
    id: crypto.randomUUID(),
    at: now,
    key: run.key,
    sheet: logged,
    unit: state.unit ?? DEFAULT_LOAD_UNIT,
    ...(started !== undefined ? { started } : {}),
    ...(pauses ? { pauses } : {}),
  };
  return { ...rest, log: [entry, ...state.log].slice(0, limits.history) };
}
function clearPair(lines: Movement[], index: number) {
  const prev = lines[index - 1],
    current = lines[index];
  if (prev?.pair) delete prev.pair;
  if (current?.pair) delete current.pair;
}
function updateSet(
  run: ActiveWorkout,
  sheet: Workout,
  line: Movement,
  index: number,
  check: boolean,
  dose: Dose,
  now: number,
) {
  const set = line.sets[number(index, 0, line.sets.length - 1)];
  valid(set);
  const next = doseFor(movementFor(line.id), dose);
  if (!check) {
    line.sets[index] = { ...next, ...(set.order ? { order: set.order } : {}) };
    return;
  }
  valid(!set.order, "This set is already complete.");
  const order =
    1 + Math.max(0, ...completed(sheet).map(({ set }) => set.order ?? 0));
  line.sets[index] = { ...next, order };
  const partner = line.pair
    ? sheet.lines[sheet.lines.indexOf(line) + 1]
    : undefined;
  run.at = now;
  run.rest =
    partner?.sets[index] && !partner.sets[index]?.order ? 0 : line.rest;
}
function recentMovement(state: StrengthState, x: Exercise) {
  const line = movement(x);
  line.sets = line.sets.map((set, i) => {
    const previous = previousSet(state.log, x.id, i);
    return previous?.grams ? { ...set, grams: previous.grams } : set;
  });
  return line;
}
export function recordWorkout(
  state: StrengthState,
  change: WorkoutChange,
  now: number,
): StrengthState {
  const move = change.move;
  switch (change.move) {
    case "unit":
      valid(change.unit === "kg" || change.unit === "lb");
      return { ...state, unit: change.unit };
    case "empty":
      return beginWorkout(state, { name: "My workout", lines: [] }, now);
    case "start-sheet":
      return beginWorkout(state, template(change.sheet), now);
    case "save-routine": {
      const sheet = template(change.sheet);
      const existing = state.routines ?? [];
      const updating = change.id !== undefined;
      if (updating)
        valid(
          existing.some((x) => x.id === change.id),
          "Routine unavailable.",
        );
      else
        valid(
          existing.length < limits.routines,
          `Save up to ${limits.routines} routines.`,
        );
      const id = change.id ?? crypto.randomUUID();
      const others = existing.filter((x) => x.id !== id);
      valid(
        !others.some((x) => x.name.toLowerCase() === sheet.name.toLowerCase()),
        "Choose a different routine name.",
      );
      return { ...state, routines: [{ ...sheet, id, at: now }, ...others] };
    }
    case "delete-routine":
    case "use-routine": {
      const item = state.routines?.find((x) => x.id === change.id);
      valid(item, "Routine unavailable.");
      if (change.move === "delete-routine")
        return {
          ...state,
          routines: state.routines?.filter((x) => x !== item),
        };
      return beginWorkout(state, repeatSheet(item), now);
    }
    case "repeat": {
      const item = state.log.find((x) => x.id === change.id);
      const sheet = item && loggedSheet(item);
      valid(sheet, "Workout unavailable.");
      return beginWorkout(state, repeatSheet(sheet), now, item.key);
    }
  }
  const active = state.active;
  valid(active && active.key === change.key, "Open your current workout.");

  const base = activeSheet(active);
  valid(base);
  const current = structuredClone(base);
  // Batch unsent row changes with the next action. A tap on a checkmark
  // must not race a blur save with the same practice revision.
  if (change.edits !== undefined) {
    valid(
      active.paused === undefined &&
        Array.isArray(change.edits) &&
        change.edits.length <= limits.exercises * limits.sets,
    );
    for (const edit of change.edits) {
      const line = edit && current.lines.find((l) => l.id === edit.exercise);
      valid(line);
      updateSet(active, current, line, edit.set, false, edit.dose, now);
    }
  }
  if (move === "update")
    return { ...state, active: { ...active, sheet: current } };
  if (move === "finish") return finish(state, active, current, now);
  if (move === "resume") {
    valid(active.paused !== undefined, "Your workout is already running.");
    return { ...state, active: resumed(active, now) };
  }
  // A stopped workout can be changed and a set taken back; nothing is done or timed.
  valid(
    active.paused === undefined ||
      !["check", "pause", "skip-rest", "extend-rest"].includes(move),
    "Resume your workout first.",
  );
  if (move === "pause") {
    valid((active.pauses?.length ?? 0) < 200 && now >= active.at);
    return { ...state, active: { ...active, sheet: current, paused: now } };
  }
  if (move === "skip-rest" || move === "extend-rest") {
    const left = secondsLeft(active, now);
    valid(left > 0, "Rest complete.");
    return {
      ...state,
      active: {
        ...active,
        sheet: current,
        rest: move === "skip-rest" ? 0 : Math.min(limits.rest, left + 15),
        at: now,
      },
    };
  }
  // The server owns the check-off sequence. Copy before updating so a failed
  // edit can neither corrupt the current version nor rewrite an old session.
  const sheet = current;
  const run = { ...active, sheet };
  const lines = sheet.lines;
  if (change.move === "name") {
    sheet.name = nameOf(change.name);
    delete sheet.note;
    Object.assign(sheet, notes(change.note));
    return { ...state, active: run };
  }
  valid("exercise" in change);
  const x = exercise(change.exercise);
  valid(x);
  const index = lines.findIndex((line) => line.id === x.id);
  const line = lines[index];
  if (change.move === "insert") {
    valid(!line, "Already in this workout.");
    valid(
      lines.length < limits.exercises,
      `Choose up to ${limits.exercises} exercises.`,
    );
    lines.push(recentMovement(state, x));
    run.key = sheetKey(sheet);
    return { ...state, active: run };
  }
  valid(line, "Exercise unavailable.");
  switch (change.move) {
    case "swap": {
      const replacement = exercise(change.replacement);
      valid(replacement && !lines.some((l) => l.id === replacement.id));
      valid(
        !line.sets.some((s) => s.order),
        "Undo the completed sets before replacing this exercise.",
      );
      const fresh = recentMovement(state, replacement);
      if (line.pair) fresh.pair = true;
      lines[index] = fresh;
      run.key = sheetKey(sheet);
      break;
    }
    case "earlier":
    case "later":
    case "remove": {
      const position = index + (move === "earlier" ? -1 : 1);
      clearPair(lines, index);
      lines.splice(index, 1);
      if (move !== "remove") {
        valid(position >= 0 && position <= lines.length);
        if (lines[position - 1]?.pair) clearPair(lines, position - 1);
        lines.splice(position, 0, line);
      }
      run.key = sheetKey(sheet);
      break;
    }
    case "configure": {
      line.rest = number(change.rest, 0, limits.rest);
      delete line.note;
      Object.assign(line, notes(change.note));
      valid(change.pair === undefined || typeof change.pair === "boolean");
      if (change.pair) {
        valid(
          index + 1 < lines.length &&
            !lines[index + 1]?.pair &&
            !lines[index - 1]?.pair,
          "Choose two unpaired exercises.",
        );
        line.pair = true;
      } else delete line.pair;
      break;
    }
    case "add-set": {
      const last = line.sets.at(-1);
      valid(
        last && line.sets.length < limits.sets,
        `Use up to ${limits.sets} sets.`,
      );
      line.sets.push(target(last));
      break;
    }
    case "remove-set": {
      valid(line.sets.length > 1, "Keep at least one set.");
      line.sets.splice(number(change.set, 0, line.sets.length - 1), 1);
      break;
    }
    case "edit":
    case "check":
      updateSet(
        run,
        sheet,
        line,
        change.set,
        change.move === "check",
        change.dose,
        now,
      );
      break;
    case "uncheck": {
      const set = line.sets[number(change.set, 0, line.sets.length - 1)];
      valid(set?.order, "This set is unfinished.");
      if (
        set.order ===
        Math.max(...completed(sheet).map(({ set }) => set.order ?? 0))
      )
        delete run.rest;
      delete set.order;
      break;
    }
    default:
      throw new InputError("Choose a workout action.");
  }
  run.done = completed(sheet).length;
  return { ...state, active: run };
}

/** An offline workout has its own snapshot. It never replaces a workout
 * in progress on the phone, even when the same exercise appears in both. */
export function recordWatchSets(
  state: StrengthState,
  recipe: Extract<WatchRecipe, { kind: "strength" }>,
  done: number,
  time: { started: number; at: number; pauses: [number, number][] },
) {
  // Saved names and private notes never leave the phone for the watch.
  const saved =
    recipe.saved && state.routines?.find((r) => r.id === recipe.saved);
  const name = saved ? saved.name : recipe.name;
  const sheet = template({ name: name ?? "TrainAway", lines: recipe.lines });
  valid(done > 0 && Number.isInteger(done) && done <= setCount(sheet));
  for (let n = 1; n <= done; n++) {
    const next = nextSet(sheet);
    valid(next);
    next.set.order = n;
  }
  const checked = recorded(sheet);
  const first = checked.lines[0];
  valid(first);
  if (!name && checked.lines.length === 1)
    checked.name = movementFor(first.id).title;
  const entry = {
    id: crypto.randomUUID(),
    key: sheetKey(checked),
    at: time.at,
    started: time.started,
    pauses: time.pauses,
    unit: state.unit ?? DEFAULT_LOAD_UNIT,
    sheet: checked,
  };
  return {
    ...state,
    log: [entry, ...state.log]
      .sort((a, b) => b.at - a.at)
      .slice(0, limits.history),
  };
}

export function undoLast(state: StrengthState, now: number) {
  const run = state.active;
  const sheet = run && activeSheet(run);
  valid(run && sheet);
  const last = completed(sheet).sort(
    (a, b) => (b.set.order ?? 0) - (a.set.order ?? 0),
  )[0];
  valid(last, "No completed sets.");
  return recordWorkout(
    state,
    {
      op: "workout",
      move: "uncheck",
      exercise: last.line.id,
      set: last.line.sets.indexOf(last.set),
      key: run.key,
    },
    now,
  );
}
