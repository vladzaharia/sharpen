import { counted, TRAINING_TITLES } from "../../copy";
import type { MessageRows } from "../../protocol";
import type { Exercise } from "../../training/away/catalog";
import {
  currentSet,
  equipmentLabel,
  exercise,
  exerciseRating,
  planKey,
  planLimit,
  routine,
  safety,
  workload,
} from "../../training/away/session";
import { awaySkill } from "../../training/away/skills";
import { positionName, ratingText } from "../../training/platform";
import { awayLibrary, browse, movements } from "./discord-away-library";
import { check, keyOf, link, row, type Training } from "./discord-controls";

function instructions(x: Exercise) {
  return [
    `${positionName(x.role)} · ${x.focus} · ${ratingText(exerciseRating(x))} · ${equipmentLabel(x.equipment)}`,
    `**Muscles** ${x.muscles}`,
    x.why,
    `**Setup** ${x.setup}`,
    ...x.steps.map((s, i) => `${i + 1}. ${s}`),
    `**Target** ${x.target}`,
    `**Form check** ${x.fix}`,
    `**Easier** ${x.easier}`,
    `**Harder** ${x.harder}`,
  ];
}
function references(c: Training, x: Exercise) {
  return row(
    c.open("Movement demo", { away: x.id }),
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
  const x = exercise(key);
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
  const parent = x && c.value && routine(c.arg)?.moves.includes(x);
  const path =
    x && c.value && c.arg.startsWith("skill-") && awaySkill(c.arg.slice(6));
  const rows: MessageRows = x
    ? [references(c, x)]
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
          ? c.button("away-show", "Back to workout", c.arg)
          : c.button("away", "TrainAway", plan.role),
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
      description: `${positionName(x.role)} · ${ratingText(exerciseRating(x))}`,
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
  const step = currentSet(c.practice.strength);
  if (!step) return history(c);
  const { plan, x, current, n, last, index } = step;
  const stamp = c.stamp(current.key);
  const next = plan.moves[index + 1];
  const restEnd = current.at + (current.rest ?? 0);
  return c.page(
    x.title,
    [
      plan.moves.length > 1
        ? `${plan.title} · Exercise ${index + 1} of ${plan.moves.length}`
        : "",
      `**Set ${n} of ${x.sets}** · ${x.reps}`,
      restEnd > c.data.now
        ? `Rest until <t:${restEnd}:T>`
        : `Rest ${x.rest}s between sets`,
      ...instructions(x),
      next ? `**Next** ${next.title}` : "",
    ],
    [
      row(
        c.button(
          "away-set",
          last ? "Finish workout" : "Complete set",
          stamp,
          1,
        ),
        ...(current.done ? [c.button("away-undo", "Undo set", stamp)] : []),
        c.button("away-end", "End workout", stamp),
      ),
      references(c, x),
      row(bookmark(c, x), c.button("away", "TrainAway", plan.role)),
    ],
  );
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
          label: routine(item.key)?.title ?? "Workout",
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
      complete ? `**Workout logged** ${complete}` : "",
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
      const step = currentSet(c.practice.strength);
      check(
        step && step.current.key === key && c.stamp(key) === c.arg,
        "Open your current workout.",
      );
      return c.page(
        "End without logging?",
        [
          `${step.plan.title} · ${step.current.done} of ${counted(step.plan.sets.length, "set")} complete`,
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
      check(plan, "Workout unavailable.");
      const move =
        action === "away-start"
          ? "start"
          : action === "away-stop"
            ? "stop"
            : action === "away-undo"
              ? "undo"
              : "set";
      c.change({ op: "strength", key, move }, c.stamp(key));
      if (move === "stop") return browse(c, plan.role, "away");
      if (move === "set" && !c.practice.strength?.active)
        return history(c, plan.title);
      return active(c);
    }
    case "away-log":
      return history(c);
    case "away-entry":
    case "away-delete":
    case "away-forget": {
      const item = c.practice.strength?.log.find(
        (w) => keyOf(w.id) === (action === "away-entry" ? c.value : key),
      );
      check(item, "Workout unavailable.");
      const plan = routine(item.key);
      check(plan);
      const id = c.stamp(keyOf(item.id));
      if (action === "away-forget") {
        c.change({ op: "strength", move: "forget", key: item.id }, id);
        return history(c);
      }
      if (action === "away-delete") {
        check(c.arg === id);
        return c.page(
          "Remove workout from log?",
          [`${plan.title} · <t:${item.at}:f>`],
          [
            row(
              c.button("away-forget", "Remove", id, 4),
              c.button("away-log", "Back"),
            ),
          ],
        );
      }
      return c.page(
        plan.title,
        [`<t:${item.at}:f> · ${counted(plan.sets.length, "set")}`],
        [
          row(
            c.button("away-show", "View workout", item.key),
            c.button("away-delete", "Remove from log", id),
            c.button("away-log", "Workout log"),
          ),
        ],
      );
    }
    default:
      return awayLibrary(c, action);
  }
}
