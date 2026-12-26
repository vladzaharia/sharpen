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
  DEFAULT_LOAD_UNIT,
  doseText,
  grams,
  kinds,
  limits,
  measure,
  movementFor,
  secondsLeft,
  type Workout,
  weightText,
} from "../../training/away/workout";
import { check, type Training } from "./discord-controls";
import { panel, some } from "./discord-library";
import { setsOf } from "./discord-routines";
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
    title:
      index === undefined
        ? `Add to ${escapeMarkdown(sheet.name === "My workout" ? "my workout" : sheet.name)}`
        : `Replace ${movementFor(sheet.lines[index]?.id ?? "squat").title.toLowerCase()}`,
    body: [
      pick(
        c.id("away-pick", c.stamp(`${index ?? "new"}.${at}`)),
        `Exercises for ${page.role}s, ${page.from + 1} to ${page.from + page.items.length}`,
        page.items.map((x) => ({
          label: x.title,
          value: x.id,
          note: `${exerciseLabel(x)}, ${x.focus}, ${equipmentLabel(x.equipment)}`,
        })),
      ),
      some(
        at > 0 && press("newer", to(at - 1), { label: "Earlier exercises" }),
        at < pages.length - 1 &&
          press("older", to(at + 1), { label: "More exercises" }),
      ),
    ],
    back:
      index === undefined
        ? c.id("away-resume")
        : c.id("away-edit", c.stamp(index)),
  });
}

/** The exercise under way: its sets and what can be changed about it. */
function editor(c: Training, sheet: Workout, i: number) {
  const line = sheet.lines[i];
  check(line);
  const x = movementFor(line.id);
  const stamp = c.stamp(i);
  const unit = c.practice.strength?.unit ?? DEFAULT_LOAD_UNIT;
  const next = sheet.lines[i + 1];
  const done = line.sets.some((s) => s.order);
  return panel(c, {
    title: `${x.title}, ${setsOf(x, line.sets, unit)}`,
    lines: [
      `${line.rest} seconds of rest`,
      line.pair && next
        ? `Back to back with ${movementFor(next.id).title.toLowerCase()}`
        : "",
      escapeText(line.note ?? ""),
      ...line.sets.map((set, j) => {
        const marks = [
          set.kind === "Warm-up" ? "warm-up" : "",
          set.order ? "done" : "",
        ].filter(Boolean);
        return marks.length ? `Set ${j + 1}: ${marks.join(", ")}` : "";
      }),
    ],
    body: [
      pick(c.id("away-also"), "Change this exercise", [
        ...line.sets.map((set, j) => ({
          ...choice(`Set ${j + 1}`, "away-dose", c.stamp(`${i}.${j}`)),
          note: doseText(x, set, unit),
        })),
        ...(line.sets.length < limits.sets
          ? [choice("Add a set", "away-more", stamp)]
          : []),
        ...(line.sets.length > 1
          ? [
              choice(
                "Remove a set",
                "away-cut",
                c.stamp(`${i}.${line.sets.length - 1}`),
              ),
            ]
          : []),
        choice("Rest and notes", "away-config", stamp),
        ...(i ? [choice("Move up", "away-up", stamp)] : []),
        ...(i < sheet.lines.length - 1
          ? [choice("Move down", "away-down", stamp)]
          : []),
        ...(done ? [] : [choice("Replace", "away-swap", stamp)]),
        choice("Remove", "away-remove-x", stamp),
      ]),
      some(
        press(
          "open",
          (c.open("Movement demo", { away: x.id }) as { url: string }).url,
          { label: "Movement demo" },
        ),
      ),
    ],
    back: c.id("away-resume"),
  });
}

const pairOptions = ["Separate", "Back to back"];
const checkOptions = ["Not yet", "Done"];
export function editWorkout(c: Training, action: string) {
  const state = c.practice.strength;
  const run = state?.active;
  const sheet = run && activeSheet(run);
  check(
    run && sheet && state && c.arg.split(".")[0] === c.stamp(),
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
      return editor(c, sheet, i);
    case "away-swap":
      return choose(c, sheet, setIndex, i);
    case "away-up":
    case "away-down":
      apply({ move: action === "away-up" ? "earlier" : "later", exercise: id });
      return;
    case "away-remove-x":
      return panel(c, {
        title: `Remove ${x.title.toLowerCase()}?`,
        lines: [counted(line.sets.length, "set")],
        body: [
          some(
            press("removeexercise", c.id("away-clear", c.arg)),
            press("keepit", c.id("away-xmore", c.arg)),
          ),
        ],
        back: "",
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
                line.pair ? "Back to back" : "Separate",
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
        pair: pairable && picked(c, "pair", pairOptions) === "Back to back",
      });
      break;
    case "away-dose":
    case "away-fill":
    case "away-record": {
      const j = Number(c.value ?? setIndex);
      const set = line.sets[j];
      check(set);
      const unit = state.unit ?? DEFAULT_LOAD_UNIT;
      const arg = c.stamp(`${i}.${j}`);
      if (action !== "away-record") {
        const target = measure(x);
        return modal(
          c,
          "away-record",
          arg,
          `${x.title}, set ${j + 1}`.slice(0, 45),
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
            `Weight in ${unit === "lb" ? "pounds" : "kilograms"}`,
            8,
            weightText(set.grams, unit),
            false,
          ),
          menu("kind", "Kind", kinds, set.kind ?? "Working"),
          // Nothing is ticked off while the workout is stopped.
          ...(state.active?.paused === undefined
            ? [
                menu(
                  "status",
                  "Done?",
                  set.order ? ["Done"] : checkOptions,
                  set.order || action === "away-fill" ? "Done" : "Not yet",
                ),
              ]
            : []),
        );
      }
      check(c.arg === arg);
      const weight = entry(c, "weight").replace(",", ".");
      check(!weight || /^\d+(?:\.\d{1,3})?$/.test(weight), "Check the load.");
      const done =
        state.active?.paused === undefined
          ? picked(c, "status", checkOptions) === "Done"
          : !!set.order;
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
