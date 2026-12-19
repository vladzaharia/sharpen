import {
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import { counted } from "../../copy";
import { modalValue } from "../../discord-ui";
import type { MessageRows } from "../../protocol";
import type { Exercise } from "../../training/away/catalog";
import { workouts } from "../../training/away/presets";
import {
  currentSet,
  equipmentLabel,
  exercise,
  routine,
  safety,
  selectExercises,
  trainingOptions,
  workload,
} from "../../training/away/session";
import {
  check,
  keyOf,
  link,
  row,
  select,
  type Training,
} from "./discord-controls";

type Role = Exercise["role"];
function roleOf(arg: string): Role {
  check(arg === "goalie" || arg === "skater");
  return arg;
}
const fields = [
  ["place", "Location"],
  ["equipment", "Equipment"],
  ["level", "Difficulty"],
  ["muscle", "Muscle"],
] as const;
function search(c: Training, role: Role) {
  const options = trainingOptions(role);
  const modal = new ModalBuilder()
    .setTitle("Find exercises")
    .setCustomId(c.id("away-find", role))
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Movement or hockey skill")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("query")
            .setStyle(1)
            .setRequired(false)
            .setMaxLength(80),
        ),
    );
  for (const [key, label] of fields) {
    modal.addLabelComponents(
      new LabelBuilder().setLabel(label).setStringSelectMenuComponent(
        select(key, label, [
          { label: "Any", value: "all", default: true },
          ...options[key].map((value) => ({
            value,
            label: equipmentLabel(value),
          })),
        ]),
      ),
    );
  }
  return { type: 9, data: modal.toJSON() };
}
function filtered(c: Training, role: Role) {
  const options = trainingOptions(role);
  const where: Partial<Record<keyof typeof options, string>> = {};
  for (const [key] of fields) {
    const v = modalValue(c.context.i, key)?.values?.[0];
    if (v === "all" || v === undefined) continue;
    check(options[key].includes(v));
    where[key] = v;
  }
  const query = modalValue(c.context.i, "query")?.value?.trim() ?? "";
  check(query.length <= 80);
  return selectExercises({ role, query, ...where });
}

function movements(c: Training, xs: Exercise[], workout?: string): MessageRows {
  const menus: MessageRows = [];
  for (let i = 0; i < xs.length; i += 15) {
    const part = xs.slice(i, i + 15);
    menus.push(
      c.select(
        "away-show",
        xs.length <= 15
          ? "Choose an exercise"
          : `Exercises ${i + 1} to ${i + part.length}`,
        part.map((x) => ({
          label: x.title,
          value: x.id,
          description: `${workload(x)} · ${equipmentLabel(x.equipment)} · ${x.level}`,
        })),
        workout ?? i,
      ),
    );
  }
  return menus;
}

function browse(c: Training, role: Role, action: string) {
  const active = currentSet(c.practice.strength);
  const saved = action === "away-saved";
  const list =
    action === "away-find"
      ? filtered(c, role)
      : selectExercises({
          role,
          saved: saved ? (c.practice.strength?.saved ?? []) : undefined,
        });
  const rows: MessageRows = [];
  if (action === "away")
    rows.push(
      c.select(
        "away-show",
        "Choose a workout",
        workouts
          .filter((w) => w.role === role)
          .map((w) => ({
            value: w.id,
            label: w.title,
            description: `${w.minutes} min · ${routine(w.id)?.requirements}`,
          })),
      ),
    );
  rows.push(
    ...movements(c, list),
    row(
      c.button("away-search", "Search", role),
      c.button("away-saved", "Saved exercises", role),
      c.button("away-log", "Workout log"),
    ),
  );
  if (active) rows.push(row(c.button("away-resume", "Resume workout", "", 1)));
  rows.push(
    row(
      ...(role === "skater" && action === "away"
        ? []
        : [c.button("away", "Skater", "skater")]),
      ...(role === "goalie" && action === "away"
        ? []
        : [c.button("away", "Goalie", "goalie")]),
      c.home,
    ),
  );
  return c.page(
    role === "goalie" ? "Goalie workouts" : "Skater workouts",
    [
      list.length
        ? counted(list.length, "exercise")
        : saved
          ? "No saved exercises"
          : "No exercises match",
      active
        ? `**In progress** ${active.plan.title} · Set ${active.n} of ${active.x.sets}`
        : "",
    ],
    rows,
  );
}
function instructions(x: Exercise) {
  return [
    `${x.focus} · ${x.level} · ${equipmentLabel(x.equipment)}`,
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
        `${plan.minutes} min · ${plan.requirements}`,
        ...plan.moves.map((x, i) => `${i + 1}. ${x.title} · ${workload(x)}`),
      ];
  const parent =
    x &&
    c.value &&
    workouts.find((w) => w.id === c.arg && w.exercises.includes(x.id));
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
      parent
        ? c.button("away-show", "Back to workout", parent.id)
        : c.button("away", "TrainAway", plan.role),
    ),
  );
  return c.page(plan.title, [...lines, safety], rows);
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
  check(c.data.plus && c.data.hone, "Off-ice training unavailable.");
  const key = c.arg.split(".")[1] ?? "";
  switch (action) {
    case "away":
    case "away-saved":
    case "away-find":
      return browse(c, roleOf(c.arg), action);
    case "away-search":
      return search(c, roleOf(c.arg));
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
  }
}
