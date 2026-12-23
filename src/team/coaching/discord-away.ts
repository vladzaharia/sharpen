import { counted, TRAINING_TITLES } from "../../copy";
import { escapeLines, escapeMarkdown } from "../../discord-layout";
import type { MessageRows } from "../../protocol";
import type { Exercise } from "../../training/away/catalog";
import {
  exerciseLabel,
  forPosition,
  otherPosition,
} from "../../training/away/positions";
import {
  activeSheet,
  currentSet,
  equipmentLabel,
  exercise,
  exerciseRating,
  loggedSheet,
  planKey,
  planLimit,
  routine,
  safety,
  workload,
} from "../../training/away/session";
import { awaySkill } from "../../training/away/skills";
import {
  doseText,
  elapsedSeconds,
  limits,
  movementFor,
  previousSet,
  secondsLeft,
  setCount,
} from "../../training/away/workout";
import { ratingText } from "../../training/platform";
import { awayLibrary, browse, movements } from "./discord-away-library";
import { check, keyOf, link, row, type Training } from "./discord-controls";
import { overview, routines } from "./discord-routines";
import { editRow, editWorkout, finishPrompt } from "./discord-workout";

function instructions(x: Exercise) {
  const other = otherPosition(x);
  return [
    `${exerciseLabel(x)} · ${x.focus} · ${ratingText(exerciseRating(x))} · ${equipmentLabel(x.equipment)}`,
    `**Muscles** ${x.muscles}`,
    x.why,
    ...(other ? [`**${other.focus}** · ${other.why}`] : []),
    `**Setup** ${x.setup}`,
    ...x.steps.map((s, i) => `${i + 1}. ${s}`),
    `**Target** ${x.target}`,
    `**Form check** ${x.fix}`,
    `**Easier** ${x.easier}`,
    `**Harder** ${x.harder}`,
  ];
}
function references(c: Training, x: Exercise, role?: Exercise["role"]) {
  return row(
    c.open("Movement demo", { away: x.id, role }),
    link("Exercise guide", x.source),
  );
}
function bookmark(c: Training, x: Exercise) {
  const saved = c.practice.strength?.saved.includes(x.id);
  return c.button(
    saved ? "away-unsave" : "away-save",
    saved ? "Unsave exercise" : "Save exercise",
    c.stamp(x.id),
  );
}
function detail(c: Training, key: string) {
  const plan = routine(key);
  check(plan, "Workout unavailable.");
  const original = exercise(key);
  const library = c.arg.startsWith("moves.goalie.")
    ? "goalie"
    : c.arg.startsWith("moves.skater.")
      ? "skater"
      : undefined;
  const role = library ?? c.practice.position ?? plan.role;
  const x = original && (forPosition(original, role) ?? original);
  const lines = x
    ? [`${workload(x)} · Rest ${x.rest}s`, ...instructions(x)]
    : [
        [
          plan.position,
          plan.minutes && `${plan.minutes} min`,
          ratingText(plan.rating),
          plan.gear,
        ]
          .filter(Boolean)
          .join(" · "),
        ...plan.moves.map((x, i) => `${i + 1}. ${x.title} · ${workload(x)}`),
      ];
  const origin = c.arg.replace(/^more\.\d+\./, "");
  const parent =
    original && c.value && routine(origin)?.moves.includes(original);
  const path =
    x && c.value && origin.startsWith("skill-") && awaySkill(origin.slice(6));
  const rows: MessageRows = x
    ? [references(c, x, library)]
    : movements(c, plan.moves, key);
  rows.push(
    row(
      c.practice.strength?.active
        ? c.button("away-resume", "Resume workout", "", 1)
        : c.button(
            "away-start",
            x ? "Start exercise" : "Start workout",
            c.stamp(key),
            1,
          ),
      ...(x ? [bookmark(c, x)] : []),
      ...(x ? [] : [c.button("away-copy", "Edit plan", c.stamp(key))]),
      path
        ? c.button("away-skill", "Back to skill", path.id)
        : parent
          ? c.button("away-show", "Back to workout", origin)
          : c.button("away", "TrainAway", role),
    ),
  );
  if (x) {
    const ids = c.practice.strength?.plan ?? [];
    const added = ids.includes(x.id);
    rows.push(
      row(
        ...(added || ids.length < planLimit
          ? [
              c.button(
                added ? "away-remove" : "away-add",
                added ? "Remove from plan" : "Add to plan",
                c.stamp(x.id),
              ),
            ]
          : []),
        ...(ids.length ? [c.button("away-plan", "My plan")] : []),
      ),
    );
  }
  return c.page(plan.title, [...lines, safety], rows);
}
function myPlan(c: Training) {
  const state = c.practice.strength;
  const key = planKey(state?.plan ?? []);
  const plan = key && routine(key);
  const rows: MessageRows = [];
  const lines: string[] = [];
  if (plan) {
    lines.push(
      `${plan.position} · ${ratingText(plan.rating)} · ${plan.gear}`,
      ...plan.moves.map((x, i) => `${i + 1}. ${x.title} · ${workload(x)}`),
      safety,
    );
    const choices = plan.moves.map((x, i) => ({
      value: x.id,
      label: `${i + 1}. ${x.title}`,
      description: `${exerciseLabel(x)} · ${ratingText(exerciseRating(x))}`,
    }));
    rows.push(...movements(c, plan.moves, "plan"));
    if (choices.length > 1) {
      rows.push(
        c.select("away-earlier", "Move up", choices.slice(1), c.stamp()),
        c.select("away-later", "Move down", choices.slice(0, -1), c.stamp()),
      );
    }
    rows.push(
      c.select("away-remove", "Remove from plan", choices, c.stamp()),
      row(
        state?.active
          ? c.button("away-resume", "Resume workout", "", 1)
          : c.button("away-start", "Start workout", c.stamp(plan.key), 1),
      ),
    );
  } else lines.push("No exercises in your plan");
  rows.push(
    row(
      c.button("away", "Skater exercises", "skater"),
      c.button("away", "Goalie exercises", "goalie"),
      c.button("away-skills", "Skills"),
      c.home,
    ),
  );
  return c.page("My plan", lines, rows);
}

function active(c: Training) {
  const state = c.practice.strength;
  const run = state?.active;
  const sheet = run && activeSheet(run);
  if (!run || !sheet || !state) return history(c);
  const step = currentSet(state);
  const stamp = c.stamp(run.key);
  const left = secondsLeft(run, c.data.now);
  const unit = state.unit ?? "kg";
  const lines = [escapeLines(sheet.note ?? "")];
  const rows: MessageRows = [];
  const name = escapeMarkdown(sheet.name);
  const end = c.button("away-end", "End workout", stamp);
  const log = c.button("away-wrap", "Log completed sets", c.stamp());
  if (run.paused !== undefined) {
    return c.page(
      name,
      ["Paused", ...overview(sheet, unit)],
      [
        row(
          c.button("away-go", "Resume workout", c.stamp(), 1),
          ...(run.done ? [log] : []),
          end,
        ),
      ],
    );
  }
  if (step) {
    const { x, plan, line, n, last, index, set } = step;
    const previous = previousSet(state.log, x.id, n - 1);
    lines.push(
      plan.moves.length > 1
        ? `${name} · Exercise ${index + 1} of ${plan.moves.length}`
        : "",
      `**Set ${n} of ${line.sets.length}** · ${set.kind ?? "Working"} · ${doseText(x, set, unit)}`,
      previous ? `Previous · ${doseText(x, previous, unit)}` : "",
      left > 0 ? `Rest until <t:${c.data.now + left}:T>` : `Rest ${line.rest}s`,
      escapeLines(line.note ?? ""),
      ...instructions(x),
    );
    rows.push(
      row(
        c.button(
          "away-set",
          last ? "Finish workout" : "Complete set",
          stamp,
          1,
        ),
        c.button("away-fill", "Log set", c.stamp(`${index}.${n - 1}`)),
        ...(run.done ? [c.button("away-undo", "Undo set", stamp)] : []),
      ),
      references(c, x),
    );
    if (left > 0)
      rows.push(
        row(
          c.button("away-skip", "Skip rest", c.stamp()),
          c.button("away-extend", "Add 15 sec", c.stamp()),
        ),
      );
  } else {
    lines.push(
      sheet.lines.length
        ? `${counted(run.done, "set")} completed`
        : "No exercises yet",
      ...overview(sheet, unit),
    );
    if (run.done)
      rows.push(
        row(
          c.button("away-finish", "Finish workout", c.stamp(), 1),
          c.button("away-undo", "Undo set", stamp),
        ),
      );
  }
  if (sheet.lines.length) rows.push(editRow(c, sheet));
  rows.push(
    row(
      ...(sheet.lines.length < limits.exercises
        ? [c.button("away-insert", "Add exercise", c.stamp())]
        : []),
      c.button("away-title", "Edit workout", c.stamp()),
      c.button("away-unit", unit === "lb" ? "Use kg" : "Use lb", c.stamp()),
      ...(sheet.lines.length
        ? [c.button("away-keep", "Save routine", c.stamp("active"))]
        : []),
    ),
    row(
      c.button("away-pause", "Pause workout", c.stamp()),
      ...(run.done && step ? [log] : []),
      end,
    ),
    row(
      ...(step ? [bookmark(c, step.x)] : []),
      c.button("away", "TrainAway", step?.x.role ?? "skater"),
    ),
  );
  return c.page(step?.x.title ?? name, lines, rows);
}
function history(c: Training, complete?: string) {
  const log = c.practice.strength?.log ?? [];
  const rows: MessageRows = [];
  for (let i = 0; i < log.length; i += 25) {
    const part = log.slice(i, i + 25);
    rows.push(
      c.select(
        "away-entry",
        log.length <= 25
          ? "Logged workouts"
          : `Workouts ${i + 1} to ${i + part.length}`,
        part.map((item) => ({
          label: loggedSheet(item)?.name ?? "Workout",
          value: keyOf(item.id),
          description: new Intl.DateTimeFormat("en-US", {
            timeZone: "America/Los_Angeles",
            dateStyle: "medium",
            timeStyle: "short",
          }).format(item.at * 1000),
        })),
        i,
      ),
    );
  }
  rows.push(
    row(
      c.button("away", "Skater", "skater"),
      c.button("away", "Goalie", "goalie"),
      c.home,
    ),
  );
  return c.page(
    "Workout log",
    [
      complete ? `**Workout logged** ${escapeMarkdown(complete)}` : "",
      log.length ? counted(log.length, "workout") : "No workouts logged",
    ],
    rows,
  );
}

export function awayAction(c: Training, action: string) {
  if (action !== "away" && !action.startsWith("away-")) return;
  check(c.data.plus && c.data.hone, `${TRAINING_TITLES.away} unavailable.`);
  const key = c.arg.split(".")[1] ?? "";
  switch (action) {
    case "away-empty":
      c.change({ op: "workout", move: "empty" }, c.stamp());
      return active(c);
    case "away-wrap":
      return finishPrompt(c);
    case "away-finish":
    case "away-go": {
      const run = c.practice.strength?.active;
      check(run);
      const sheet = activeSheet(run);
      check(sheet);
      c.change(
        {
          op: "workout",
          move: action === "away-go" ? "resume" : "finish",
          key: run.key,
        },
        c.stamp(),
      );
      return action === "away-go" ? active(c) : history(c, sheet.name);
    }
    case "away-build":
    case "away-generate":
    case "away-begin":
    case "away-focus":
    case "away-next":
    case "away-keep":
    case "away-store":
    case "away-routines":
    case "away-routine":
    case "away-use":
    case "away-erase":
    case "away-drop":
      return routines(c, action) ?? active(c);
    case "away-plan":
      return myPlan(c);
    case "away-add":
    case "away-earlier":
    case "away-later":
    case "away-remove": {
      const id = c.value ?? key;
      const move =
        action === "away-add"
          ? "add"
          : action === "away-earlier"
            ? "earlier"
            : action === "away-later"
              ? "later"
              : "remove";
      c.change(
        { op: "strength", move, key: id },
        c.value ? c.stamp() : c.stamp(key),
      );
      return myPlan(c);
    }
    case "away-copy":
    case "away-replace": {
      const proposed = routine(key);
      check(
        proposed && !exercise(key) && c.arg === c.stamp(key),
        "Open the workout again.",
      );
      const existing = planKey(c.practice.strength?.plan ?? []);
      if (existing === planKey(proposed.moves.map((x) => x.id)))
        return myPlan(c);
      if (existing && action === "away-copy")
        return c.page(
          "Replace your plan?",
          [proposed.title],
          [
            row(
              c.button("away-replace", "Replace plan", c.arg, 4),
              c.button("away-cancel", "Cancel", key),
            ),
          ],
        );
      c.change({ op: "strength", move: "copy", key }, c.stamp(key));
      return myPlan(c);
    }
    case "away-cancel":
    case "away-show":
      return detail(c, c.value ?? c.arg);
    case "away-save":
    case "away-unsave":
      c.change(
        {
          op: "strength",
          key,
          move: action === "away-save" ? "save" : "unsave",
        },
        c.stamp(key),
      );
      return c.practice.strength?.active ? active(c) : detail(c, key);
    case "away-resume":
      return active(c);
    case "away-end": {
      const run = c.practice.strength?.active;
      const sheet = run && activeSheet(run);
      check(
        run && sheet && run.key === key && c.stamp(key) === c.arg,
        "Open your current workout.",
      );
      return c.page(
        "End without logging?",
        [
          `${escapeMarkdown(sheet.name)} · ${run.done} of ${counted(setCount(sheet), "set")} complete`,
        ],
        [
          row(
            c.button("away-stop", "End workout", c.arg, 4),
            c.button("away-resume", "Resume workout"),
          ),
        ],
      );
    }
    case "away-start":
    case "away-stop":
    case "away-set":
    case "away-undo": {
      const plan = routine(key);
      const run = c.practice.strength?.active;
      const live = run && activeSheet(run);
      check(plan || live, "Workout unavailable.");
      const move =
        action === "away-start"
          ? "start"
          : action === "away-stop"
            ? "stop"
            : action === "away-undo"
              ? "undo"
              : "set";
      c.change({ op: "strength", key, move }, c.stamp(key));
      if (move === "stop") return browse(c, plan?.role ?? "skater", "away");
      if (move === "set" && !c.practice.strength?.active)
        return history(c, live?.name ?? plan?.title);
      return active(c);
    }
    case "away-log":
      return history(c);
    case "away-repeat":
    case "away-entry":
    case "away-delete":
    case "away-forget": {
      const item = c.practice.strength?.log.find(
        (w) => keyOf(w.id) === (action === "away-entry" ? c.value : key),
      );
      check(item, "Workout unavailable.");
      const plan = loggedSheet(item);
      check(plan);
      const id = c.stamp(keyOf(item.id));
      if (action === "away-repeat") {
        c.change({ op: "workout", move: "repeat", id: item.id }, id);
        return active(c);
      }
      if (action === "away-forget") {
        c.change({ op: "strength", move: "forget", key: item.id }, id);
        return history(c);
      }
      if (action === "away-delete") {
        check(c.arg === id);
        return c.page(
          "Remove workout from log?",
          [`${escapeMarkdown(plan.name)} · <t:${item.at}:f>`],
          [
            row(
              c.button("away-forget", "Remove", id, 4),
              c.button("away-log", "Back"),
            ),
          ],
        );
      }
      const duration = elapsedSeconds(item, item.at);
      const unit = c.practice.strength?.unit ?? item.unit ?? "kg";
      return c.page(
        escapeMarkdown(plan.name),
        [
          `<t:${item.at}:f> · ${counted(setCount(plan), "set")}`,
          duration === undefined
            ? ""
            : `${Math.floor(duration / 60)} min ${duration % 60}s`,
          escapeLines(plan.note ?? ""),
          ...plan.lines.map((line) => {
            const x = movementFor(line.id);
            return `**${x.title}** · ${line.sets.map((s) => doseText(x, s, unit)).join(" · ")}`;
          }),
        ],
        [
          row(
            ...(c.practice.strength?.active
              ? [c.button("away-resume", "Resume workout")]
              : [c.button("away-repeat", "Repeat workout", id, 1)]),
            c.button("away-keep", "Save routine", id),
            c.open("Workout details", { away: "log" }),
          ),
          row(
            c.button("away-delete", "Remove from log", id),
            c.button("away-log", "Workout log"),
          ),
        ],
      );
    }
    default:
      return awayLibrary(c, action) ?? editWorkout(c, action) ?? active(c);
  }
}
