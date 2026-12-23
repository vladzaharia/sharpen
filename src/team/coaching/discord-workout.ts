import { counted } from "../../copy";
import { pick, press } from "../../discord/parts";
import { escapeMarkdown, escapeText } from "../../discord-layout";
import { exerciseLabel, movementsFor } from "../../training/away/positions";

import {
  activeSheet,
  equipmentLabel,
  exercise,
} from "../../training/away/session";
import {
  type Action,
  type Attempt,
  doseText,
  grams,
  kinds,
  limits,
  measure,
  movementFor,
  secondsLeft,
  setCount,
  type Workout,
  weightText,
} from "../../training/away/workout";
import { positionName } from "../../training/platform";
import { check, type Training } from "./discord-controls";
import { panel, some } from "./discord-library";
import {
  amount,
  entry,
  field,
  menu,
  modal,
  picked,
} from "./discord-workout-forms";

const choice = (label: string, action: string, arg: string) => ({
  label,
  value: `${action}:${arg}`,
});

/** One page of exercises at a time, the reader's own position first. */
function choose(
  c: Training,
  sheet: Workout,
  asked: string | undefined,
  index?: number,
) {
  const pages = (["skater", "goalie"] as const).flatMap((role) => {
    const group = movementsFor(role).filter(
      (x) => !sheet.lines.some((l) => l.id === x.id),
    );
    return Array.from({ length: Math.ceil(group.length / 25) }, (_, i) => ({
      role,
      from: i * 25,
      items: group.slice(i * 25, i * 25 + 25),
    }));
  });
  const own = pages.findIndex((p) => p.role === c.practice.position);
  const at = asked === undefined ? Math.max(0, own) : Number(asked);
  const page = pages[at];
  check(page);
  const to = (n: number) =>
    index === undefined
      ? c.id("away-insert", c.stamp(n))
      : c.id("away-swap", c.stamp(`${index}.${n}`));
  return panel(c, {
    title: index === undefined ? "Add exercise" : "Replace exercise",
    body: [
      pick(
        c.id("away-pick", c.stamp(`${index ?? "new"}.${at}`)),
        `${positionName(page.role)} exercises ${page.from + 1} to ${page.from + page.items.length}`,
        page.items.map((x) => ({
          label: x.title,
          value: x.id,
          note: `${exerciseLabel(x)} · ${x.focus} · ${equipmentLabel(x.equipment)}`,
        })),
      ),
      some(
        at > 0 && press("newer", to(at - 1)),
        at < pages.length - 1 && press("older", to(at + 1)),
      ),
    ],
    back:
      index === undefined
        ? c.id("away-resume")
        : c.id("away-edit", c.stamp(index)),
  });
}

const setLabel = (
  c: Training,
  id: Parameters<typeof movementFor>[0],
  set: Attempt,
  j: number,
) =>
  `Set ${j + 1} · ${doseText(movementFor(id), set, c.practice.strength?.unit ?? "kg")}`;

function editor(c: Training, sheet: Workout, i: number) {
  const line = sheet.lines[i];
  check(line);
  const x = movementFor(line.id);
  const stamp = c.stamp(i);
  const sets = line.sets.map((set, j) => ({
    value: String(j),
    label: setLabel(c, line.id, set, j),
    note: `${set.kind ?? "Working"}${set.order ? " · Completed" : ""}`,
  }));
  const next = sheet.lines[i + 1];
  return panel(c, {
    title: x.title,
    lines: [
      `Rest ${line.rest}s`,
      line.pair && next ? `Superset with ${movementFor(next.id).title}` : "",
      escapeText(line.note ?? ""),
      ...sets.map((s) => `${s.label} · ${s.note}`),
    ],
    body: [
      pick(c.id("away-dose", stamp), "Change this set", sets),
      some(
        press(
          "open",
          (c.open("Movement demo", { away: x.id }) as { url: string }).url,
          { label: "Movement demo" },
        ),
        press("more", c.id("away-xmore", stamp)),
      ),
    ],
    back: c.id("away-resume"),
  });
}

/** What else can be done with an exercise. */
function exerciseMore(c: Training, sheet: Workout, i: number) {
  const line = sheet.lines[i];
  check(line);
  const stamp = c.stamp(i);
  return panel(c, {
    title: movementFor(line.id).title,
    body: [
      pick(c.id("away-also"), "More on this exercise", [
        ...(line.sets.length < limits.sets
          ? [choice("Add set", "away-more", stamp)]
          : []),
        choice("Rest and notes", "away-config", stamp),
        ...(line.sets.length > 1
          ? line.sets.map((set, j) =>
              choice(
                `Remove ${setLabel(c, line.id, set, j).toLowerCase()}`,
                "away-cut",
                c.stamp(`${i}.${j}`),
              ),
            )
          : []),
        ...(i ? [choice("Move up", "away-up", stamp)] : []),
        ...(i < sheet.lines.length - 1
          ? [choice("Move down", "away-down", stamp)]
          : []),
        ...(line.sets.some((s) => s.order)
          ? []
          : [choice("Replace exercise", "away-swap", stamp)]),
        choice("Remove exercise", "away-remove-x", stamp),
      ]),
    ],
    back: c.id("away-edit", stamp),
  });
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
    // A rest that ran out has nothing left to skip or extend: show the set.
    case "away-skip":
    case "away-extend":
      if (secondsLeft(run, c.data.now))
        apply({
          move: action === "away-skip" ? "skip-rest" : "extend-rest",
        });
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
      return choose(c, sheet, lineIndex);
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
  const i = Number(action === "away-edit" ? (c.value ?? lineIndex) : lineIndex);
  const line = sheet.lines[i];
  check(line);
  const x = movementFor(line.id);
  const id = x.id;
  const next = sheet.lines[i + 1];
  const pairable = next && !next.pair && !sheet.lines[i - 1]?.pair;
  switch (action) {
    case "away-edit":
      return editor(c, sheet, i);
    case "away-xmore":
      return exerciseMore(c, sheet, i);
    case "away-swap":
      return choose(c, sheet, setIndex, i);
    case "away-up":
    case "away-down":
      apply({ move: action === "away-up" ? "earlier" : "later", exercise: id });
      return;
    case "away-remove-x":
      return panel(c, {
        title: "Remove exercise?",
        lines: [`${x.title} · ${counted(line.sets.length, "set")}`],
        body: [some(press("removeexercise", c.id("away-clear", c.arg)))],
        back: c.id("away-resume"),
      });
    case "away-clear":
      apply({ move: "remove", exercise: id });
      return;
    case "away-more":
      apply({ move: "add-set", exercise: id });
      break;
    case "away-cut":
      apply({ move: "remove-set", exercise: id, set: Number(setIndex) });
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
  return panel(c, {
    title: "Log completed sets?",
    lines: [
      `${escapeMarkdown(sheet.name)} · ${current.done} of ${counted(setCount(sheet), "set")}`,
    ],
    body: [some(press("logit", c.id("away-finish", c.arg)))],
    back: c.id("away-resume"),
  });
}
