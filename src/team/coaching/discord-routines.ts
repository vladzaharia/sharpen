import { counted } from "../../copy";
import { pick, press } from "../../discord/parts";
import { escapeMarkdown, escapeText } from "../../discord-layout";
import type { Exercise } from "../../training/away/catalog";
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
  DEFAULT_LOAD_UNIT,
  type Dose,
  doseText,
  type LoadUnit,
  limits,
  movementFor,
  setCount,
  sideWord,
  type Workout,
} from "../../training/away/workout";
import { effortLabels, levels, type Rank } from "../../training/platform";
import { check, keyOf, type Training } from "./discord-controls";
import { panel, some } from "./discord-library";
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

/** "3 sets of 8 each side" */
export function setsOf(x: Exercise, sets: readonly Dose[], unit: LoadUnit) {
  const doses = sets.map((d) =>
    doseText(x, d, unit)
      .replace(/ reps\b/, "")
      .replace(sideWord(x), ""),
  );
  return doses.every((d) => d === doses[0])
    ? `${counted(sets.length, "set")} of ${doses[0]}${sideWord(x)}`
    : `${counted(sets.length, "set")}${sideWord(x)}`;
}
export const gearWords = (gear: string) =>
  gear === "None" || gear === "No equipment"
    ? "No gear"
    : gear.replaceAll(" · ", ", ");
export function overview(sheet: Workout, unit: LoadUnit) {
  return sheet.lines.map((line) => {
    const x = movementFor(line.id);
    return `**${x.title}:** ${setsOf(x, line.sets, unit)}${line.pair ? ", back to back with the next" : ""}`;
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
  return panel(c, {
    title: sheet
      ? `${sheet.name}, ${counted(plannedMinutes(sheet), "minute")}`
      : "No workouts match",
    lines: [
      gearWords(equipment[kit] ?? "None"),
      ...(sheet
        ? overview(sheet, c.practice.strength?.unit ?? DEFAULT_LOAD_UNIT)
        : []),
    ],
    body: [
      targets.length > 1 &&
        pick(
          c.id("away-focus", args(variation)),
          "Hockey skill",
          targets.map((label, i) => ({ value: String(i), label })),
          String(focus),
        ),
      some(
        sheet && press("start", c.id("away-begin", args(variation))),
        more !== undefined &&
          press("anotherdrill", c.id("away-next", args(more))),
        press("buildworkout", c.id("away-build")),
      ),
    ],
    back: c.id("away", request.role),
  });
}

function list(c: Training, done?: string) {
  const items = c.practice.strength?.routines ?? [];
  return panel(c, {
    done,
    title: items.length ? counted(items.length, "routine") : "My routines",
    lines: items.length
      ? items.map(
          (item) =>
            `**${escapeMarkdown(item.name)}:** ${counted(item.lines.length, "exercise")}, ${counted(setCount(item), "set")}`,
        )
      : ["No saved routines"],
    body: [
      items.length > 0 &&
        pick(
          c.id("away-routine"),
          "Choose a routine",
          items.map((item) => ({
            value: keyOf(item.id),
            label: item.name,
            note: `${counted(item.lines.length, "exercise")}, ${counted(setCount(item), "set")}`,
          })),
        ),
      some(press("workoutlog", c.id("away-log"))),
    ],
    back: c.id("away", c.practice.position ?? "skater"),
  });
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
        return panel(c, {
          title: `Delete ${escapeMarkdown(item.name)}?`,
          body: [
            some(
              press("deleteroutine", c.id("away-erase", id)),
              press("keepit", c.id("away-routines")),
            ),
          ],
          back: "",
        });
      }
      return panel(c, {
        title: `${escapeMarkdown(item.name)}, ${counted(item.lines.length, "exercise")}`,
        lines: [
          escapeText(item.note ?? ""),
          ...overview(item, state?.unit ?? DEFAULT_LOAD_UNIT),
        ],
        body: [
          some(
            state?.active
              ? press("goon", c.id("away-resume"))
              : press("start", c.id("away-use", id)),
            press("changeplan", c.id("away-keep", id)),
          ),
          pick(c.id("away-also"), "More on this routine", [
            { label: "Delete routine", value: `away-drop:${id}` },
          ]),
        ],
        back: c.id("away-routines"),
      });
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
      return list(c, `${escapeMarkdown(entry(c, "name"))} is saved`);
    }
  }
}
