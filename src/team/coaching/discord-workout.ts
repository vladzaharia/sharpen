import { counted } from "../../copy";
import { escapeLines, escapeMarkdown } from "../../discord-layout";
import type { MessageRows } from "../../protocol";
import { exerciseLabel, movementsFor } from "../../training/away/positions";

import {
  activeSheet,
  equipmentLabel,
  exercise,
} from "../../training/away/session";
import {
  type Action,
  doseText,
  grams,
  kinds,
  limits,
  measure,
  movementFor,
  setCount,
  type Workout,
  weightText,
} from "../../training/away/workout";
import { positionName } from "../../training/platform";
import { check, row, type Training } from "./discord-controls";
import {
  amount,
  entry,
  field,
  menu,
  modal,
  picked,
} from "./discord-workout-forms";

export function editRow(c: Training, sheet: Workout) {
  const options = sheet.lines.map((l, i) => ({
    label: `${i + 1}. ${movementFor(l.id).title}`,
    value: String(i),
    description: `${l.sets.filter((s) => s.order).length} of ${counted(l.sets.length, "set")} · Rest ${l.rest}s`,
  }));
  return c.select("away-edit", "Edit exercise", options, c.stamp());
}

function choose(c: Training, sheet: Workout, index?: number) {
  const rows: MessageRows = [];
  for (const role of ["skater", "goalie"] as const) {
    const group = movementsFor(role).filter(
      (x) => !sheet.lines.some((l) => l.id === x.id),
    );
    for (let i = 0; i < group.length; i += 25) {
      rows.push(
        c.select(
          "away-pick",
          `${positionName(role)} exercises ${i + 1} to ${Math.min(group.length, i + 25)}`,
          group.slice(i, i + 25).map((x) => ({
            label: x.title,
            value: x.id,
            description: `${exerciseLabel(x)} · ${x.focus} · ${equipmentLabel(x.equipment)}`,
          })),
          c.stamp(`${index ?? "new"}.${rows.length}`),
        ),
      );
    }
  }
  rows.push(row(c.button("away-resume", "Back to workout")));
  return c.page(
    index === undefined ? "Add exercise" : "Replace exercise",
    [],
    rows,
  );
}

function editor(c: Training, sheet: Workout, i: number) {
  const line = sheet.lines[i];
  check(line);
  const x = movementFor(line.id);
  const unit = c.practice.strength?.unit ?? "kg";
  const choices = line.sets.map((set, j) => ({
    value: String(j),
    label: `Set ${j + 1} · ${doseText(x, set, unit)}`,
    description: `${set.kind ?? "Working"}${set.order ? " · Completed" : ""}`,
  }));
  const stamp = c.stamp(i);
  const rows: MessageRows = [c.select("away-dose", "Edit set", choices, stamp)];
  if (line.sets.length > 1)
    rows.push(c.select("away-cut", "Remove set", choices, stamp));
  rows.push(
    row(
      ...(line.sets.length < limits.sets
        ? [c.button("away-more", "Add set", stamp)]
        : []),
      c.button("away-config", "Rest and notes", stamp),
      ...(i ? [c.button("away-up", "Move up", stamp)] : []),
      ...(i < sheet.lines.length - 1
        ? [c.button("away-down", "Move down", stamp)]
        : []),
    ),
    row(
      ...(line.sets.some((s) => s.order)
        ? []
        : [c.button("away-swap", "Replace exercise", stamp)]),
      c.button("away-remove-x", "Remove exercise", stamp),
      c.open("Movement demo", { away: x.id }),
      c.button("away-resume", "Back to workout"),
    ),
  );
  const next = sheet.lines[i + 1];
  return c.page(
    x.title,
    [
      `Rest ${line.rest}s`,
      line.pair && next ? `Superset with ${movementFor(next.id).title}` : "",
      escapeLines(line.note ?? ""),
      ...choices.map((s) => `${s.label} · ${s.description}`),
    ],
    rows,
  );
}
const pairOptions = ["Separate", "Superset"];
const checkOptions = ["Planned", "Completed"];
export function editWorkout(c: Training, action: string) {
  const state = c.practice.strength;
  const run = state?.active;
  const sheet = run && activeSheet(run);
  check(
    run &&
      sheet &&
      state &&
      run.paused === undefined &&
      c.arg.split(".")[0] === c.stamp(),
    "Your workout changed. Open it again.",
  );
  function apply(change: Action) {
    check(run);
    c.change({ op: "workout", key: run.key, ...change });
  }
  const [, lineIndex, setIndex] = c.arg.split(".");
  switch (action) {
    case "away-pause":
      apply({ move: "pause" });
      return;
    case "away-skip":
      apply({ move: "skip-rest" });
      return;
    case "away-extend":
      apply({ move: "extend-rest" });
      return;
    case "away-title":
      return modal(
        c,
        "away-rename",
        c.arg,
        "Edit workout",
        field("name", "Workout name", limits.name, sheet.name),
        field("note", "Note", limits.note, sheet.note, false),
      );
    case "away-rename":
      apply({ move: "name", name: entry(c, "name"), note: entry(c, "note") });
      return;
    case "away-unit":
      c.change({
        op: "workout",
        move: "unit",
        unit: state.unit === "lb" ? "kg" : "lb",
      });
      return;
    case "away-insert":
      return choose(c, sheet);
    case "away-pick": {
      const x = c.value && exercise(c.value);
      check(x);
      if (lineIndex === "new") apply({ move: "insert", exercise: x.id });
      else {
        const line = sheet.lines[Number(lineIndex)];
        check(line);
        apply({ move: "swap", exercise: line.id, replacement: x.id });
      }
      return;
    }
  }
  const i = Number(action === "away-edit" ? c.value : lineIndex);
  const line = sheet.lines[i];
  check(line);
  const x = movementFor(line.id);
  const id = x.id;
  const next = sheet.lines[i + 1];
  const pairable = next && !next.pair && !sheet.lines[i - 1]?.pair;
  switch (action) {
    case "away-edit":
      return editor(c, sheet, i);
    case "away-swap":
      return choose(c, sheet, i);
    case "away-up":
    case "away-down":
      apply({ move: action === "away-up" ? "earlier" : "later", exercise: id });
      return;
    case "away-remove-x":
      return c.page(
        "Remove exercise?",
        [`${x.title} · ${counted(line.sets.length, "set")}`],
        [
          row(
            c.button("away-clear", "Remove exercise", c.arg, 4),
            c.button("away-resume", "Back to workout"),
          ),
        ],
      );
    case "away-clear":
      apply({ move: "remove", exercise: id });
      return;
    case "away-more":
      apply({ move: "add-set", exercise: id });
      break;
    case "away-cut":
      apply({ move: "remove-set", exercise: id, set: Number(c.value) });
      break;
    case "away-config":
      return modal(
        c,
        "away-settings",
        c.arg,
        "Rest and notes",
        field("rest", "Rest in seconds", 3, String(line.rest)),
        field("note", "Exercise note", limits.note, line.note, false),
        ...(pairable
          ? [
              menu(
                "pair",
                `With ${movementFor(next.id).title}`.slice(0, 45),
                pairOptions,
                line.pair ? "Superset" : "Separate",
              ),
            ]
          : []),
      );
    case "away-settings":
      apply({
        move: "configure",
        exercise: id,
        rest: amount(c, "rest"),
        note: entry(c, "note"),
        pair: pairable && picked(c, "pair", pairOptions) === "Superset",
      });
      break;
    case "away-dose":
    case "away-fill":
    case "away-record": {
      const j = Number(action === "away-dose" ? c.value : setIndex);
      const set = line.sets[j];
      check(set);
      const unit = state.unit ?? "kg";
      const arg = c.stamp(`${i}.${j}`);
      if (action !== "away-record") {
        const target = measure(x);
        return modal(
          c,
          "away-record",
          arg,
          `Set ${j + 1} · ${x.title}`.slice(0, 45),
          field(
            "count",
            target.timed
              ? target.sides
                ? "Seconds each side"
                : "Seconds"
              : target.sides
                ? "Reps each side"
                : "Reps",
            4,
            String(set.value),
          ),
          field(
            "weight",
            `Total load (${unit})`,
            8,
            weightText(set.grams, unit),
            false,
          ),
          menu("kind", "Set type", kinds, set.kind ?? "Working"),
          menu(
            "status",
            "Set status",
            set.order ? ["Completed"] : checkOptions,
            set.order || action === "away-fill" ? "Completed" : "Planned",
          ),
        );
      }
      check(c.arg === arg);
      const weight = entry(c, "weight").replace(",", ".");
      check(!weight || /^\d+(?:\.\d{1,3})?$/.test(weight), "Check the load.");
      const done = picked(c, "status", checkOptions) === "Completed";
      check(!set.order || done);
      apply({
        move: done && !set.order ? "check" : "edit",
        exercise: id,
        set: j,
        dose: {
          value: amount(c, "count"),
          kind: picked(c, "kind", kinds),
          grams:
            weight === weightText(set.grams, unit)
              ? set.grams
              : grams(Number(weight), unit),
        },
      });
      return;
    }
    default:
      check(false);
  }
  const updated = c.practice.strength?.active;
  const revised = updated && activeSheet(updated);
  check(revised);
  return editor(c, revised, i);
}
export function finishPrompt(c: Training) {
  const current = c.practice.strength?.active;
  const sheet = current && activeSheet(current);
  check(current && sheet && current.done > 0 && c.arg === c.stamp());
  return c.page(
    "Log completed sets?",
    [
      `${escapeMarkdown(sheet.name)} · ${current.done} of ${counted(setCount(sheet), "set")}`,
    ],
    [
      row(
        c.button("away-finish", "Log workout", c.arg, 1),
        c.button("away-resume", "Back to workout"),
      ),
    ],
  );
}
