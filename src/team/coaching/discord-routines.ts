import { counted } from "../../copy";
import { escapeMarkdown } from "../../discord-layout";
import type { MessageRows } from "../../protocol";
import {
  another,
  focuses,
  plannedMinutes,
  type Request,
  suggest,
  timeOptions,
} from "../../training/away/generate";
import {
  activeSheet,
  equipmentLabel,
  loggedSheet,
  trainingOptions,
} from "../../training/away/session";
import {
  doseText,
  type LoadUnit,
  limits,
  movementFor,
  setCount,
  type Workout,
} from "../../training/away/workout";
import { effortLabels, levels, type Rank } from "../../training/platform";
import { check, keyOf, row, type Training } from "./discord-controls";
import { entry, field, menu, modal, picked } from "./discord-workout-forms";

const venues = [
  "Skater · Home",
  "Skater · Gym",
  "Goalie · Home",
  "Goalie · Gym",
];
const minutes = timeOptions.map((n) => `${n} min`);
const equipment = ["Any", ...trainingOptions().equipment];
const gear = equipment.map(equipmentLabel);

export function overview(sheet: Workout, unit: LoadUnit) {
  return sheet.lines.map((line, index) => {
    const x = movementFor(line.id);
    const sets = line.sets.map((d) => doseText(x, d, unit));
    const summary = sets.every((s) => s === sets[0])
      ? `${sets.length} × ${sets[0]}`
      : counted(sets.length, "set");
    return `${index + 1}. ${x.title} · ${summary}${line.pair ? " · Superset" : ""}`;
  });
}
function build(c: Training) {
  return modal(
    c,
    "away-generate",
    c.stamp(),
    "Build workout",
    menu("place", "Position and location", venues, venues[0]),
    menu("time", "Time", minutes, "15 min"),
    menu("gear", "Equipment", gear, equipmentLabel("None")),
    menu("level", "Max difficulty", levels.slice(1), levels[1]),
    menu("intensity", "Max intensity", effortLabels.slice(1), effortLabels[2]),
  );
}
const unpack = (c: Training, action: string) => {
  if (action === "away-generate") {
    check(c.arg === c.stamp());
    return [
      venues.indexOf(picked(c, "place", venues)),
      minutes.indexOf(picked(c, "time", minutes)),
      gear.indexOf(picked(c, "gear", gear)),
      levels.indexOf(picked(c, "level", levels.slice(1))),
      effortLabels.indexOf(picked(c, "intensity", effortLabels.slice(1))),
      0,
      0,
    ];
  }
  const [rev, key, ...rest] = c.arg.split(".");
  check(
    rev === c.stamp() && key && !rest.length && /^\d+(?:-\d+){6}$/.test(key),
  );
  const values = key.split("-").map(Number);
  if (action === "away-focus") {
    check(c.value && /^\d+$/.test(c.value));
    values[5] = Number(c.value);
    values[6] = 0;
  }
  return values;
};

function generator(c: Training, action: string) {
  const [
    where = -1,
    time = -1,
    kit = -1,
    level = -1,
    intensity = -1,
    focus = -1,
    variation = -1,
  ] = unpack(c, action);
  const place = venues[where];
  check(
    place &&
      timeOptions[time] &&
      equipment[kit] &&
      level &&
      levels[level] &&
      intensity &&
      effortLabels[intensity] &&
      variation >= 0 &&
      variation <= 100,
  );
  const request: Request = {
    role: where >= 2 ? "goalie" : "skater",
    place: where % 2 ? "Gym" : "Home",
    minutes: timeOptions[time],
    equipment: equipment[kit],
    level: level as Rank,
    intensity: intensity as Rank,
  };
  const targets = ["Any skill", ...focuses(request)];
  check(targets[focus]);
  if (focus) request.focus = targets[focus];
  const args = (n: number) =>
    c.stamp([where, time, kit, level, intensity, focus, n].join("-"));
  const sheet = suggest(request, variation);
  if (action === "away-begin") {
    check(sheet);
    c.change({ op: "workout", move: "start-sheet", sheet }, args(variation));
    return;
  }
  const more = sheet && another(request, variation);
  const rows: MessageRows = [];
  if (targets.length > 1)
    rows.push(
      c.select(
        "away-focus",
        "Hockey skill",
        targets.map((label, i) => ({
          value: String(i),
          label,
          default: i === focus,
        })),
        args(variation),
      ),
    );
  rows.push(
    row(
      ...(sheet
        ? [c.button("away-begin", "Start workout", args(variation), 1)]
        : []),
      ...(more !== undefined
        ? [c.button("away-next", "Another workout", args(more))]
        : []),
      c.button("away-build", "Build workout"),
      c.button("away", "TrainAway", request.role),
    ),
  );
  return c.page(
    sheet?.name ?? "No workouts match",
    [
      `${place} · ${gear[kit]} · ${levels[level]} · ${effortLabels[intensity]} intensity`,
      ...(sheet
        ? [
            `About ${plannedMinutes(sheet)} min`,
            ...overview(sheet, c.practice.strength?.unit ?? "kg"),
          ]
        : []),
    ],
    rows,
  );
}

function list(c: Training) {
  const items = c.practice.strength?.routines ?? [];
  const rows: MessageRows = [];
  if (items.length)
    rows.push(
      c.select(
        "away-routine",
        "Choose a routine",
        items.map((item) => ({
          value: keyOf(item.id),
          label: item.name,
          description: `${counted(item.lines.length, "exercise")} · ${counted(setCount(item), "set")}`,
        })),
      ),
    );
  rows.push(
    row(
      c.button("away", "TrainAway", "skater"),
      c.button("away-log", "Workout log"),
      c.home,
    ),
  );
  return c.page("My routines", items.length ? [] : ["No saved routines"], rows);
}
export function routines(c: Training, action: string) {
  const state = c.practice.strength;
  const key = c.arg.split(".")[1];
  switch (action) {
    case "away-build":
      return build(c);
    case "away-generate":
    case "away-next":
    case "away-focus":
    case "away-begin":
      return generator(c, action);
    case "away-routines":
      return list(c);
    case "away-routine":
    case "away-use":
    case "away-drop":
    case "away-erase": {
      const item = state?.routines?.find(
        (w) => keyOf(w.id) === (action === "away-routine" ? c.value : key),
      );
      check(item, "Routine unavailable.");
      const id = c.stamp(keyOf(item.id));
      if (action === "away-use") {
        c.change({ op: "workout", move: "use-routine", id: item.id }, id);
        return;
      }
      if (action === "away-erase") {
        c.change({ op: "workout", move: "delete-routine", id: item.id }, id);
        return list(c);
      }
      if (action === "away-drop") {
        check(c.arg === id);
        return c.page(
          "Delete routine?",
          [escapeMarkdown(item.name)],
          [
            row(
              c.button("away-erase", "Delete routine", id, 4),
              c.button("away-routines", "My routines"),
            ),
          ],
        );
      }
      return c.page(
        escapeMarkdown(item.name),
        [
          escapeMarkdown(item.note ?? ""),
          ...overview(item, state?.unit ?? "kg"),
        ],
        [
          row(
            state?.active
              ? c.button("away-resume", "Resume workout")
              : c.button("away-use", "Start workout", id, 1),
            c.button("away-keep", "Edit routine", id),
            c.button("away-drop", "Delete routine", id),
            c.button("away-routines", "My routines"),
          ),
        ],
      );
    }
    case "away-keep":
    case "away-store": {
      const item = state?.log.find((w) => keyOf(w.id) === key);
      const existing = state?.routines?.find((w) => keyOf(w.id) === key);
      const sheet =
        key === "active" && state?.active
          ? activeSheet(state.active)
          : item
            ? loggedSheet(item)
            : existing;
      check(sheet?.lines.length && c.arg === c.stamp(key));
      if (action === "away-keep")
        return modal(
          c,
          "away-store",
          c.arg,
          existing ? "Edit routine" : "Save routine",
          field("name", "Routine name", limits.name, sheet.name),
          field("note", "Note", limits.note, sheet.note, false),
        );
      c.change({
        op: "workout",
        move: "save-routine",
        sheet: {
          lines: sheet.lines,
          name: entry(c, "name"),
          note: entry(c, "note"),
        },
        id: existing?.id,
      });
      return list(c);
    }
  }
}
