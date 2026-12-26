import {
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import { counted } from "../../copy";
import { ACTIONS, pick, press } from "../../discord/parts";
import { escapeMarkdown } from "../../discord-layout";
import { modalValue } from "../../discord-ui";
import type { Exercise } from "../../training/away/catalog";
import { exerciseLabel } from "../../training/away/positions";
import { workouts } from "../../training/away/presets";
import {
  activeSheet,
  equipmentLabel,
  matchesWorkout,
  routine,
  selectExercises,
  type TrainingFilter,
  trainingOptions,
} from "../../training/away/session";
import { awaySkill, awaySkills } from "../../training/away/skills";
import { compareTraining, positionName } from "../../training/platform";
import { check, select, type Training } from "./discord-controls";
import { panel, some } from "./discord-library";
import { gearWords } from "./discord-routines";

type Role = Exercise["role"];
function roleOf(arg: string): Role {
  check(arg === "goalie" || arg === "skater");
  return arg;
}
const commonFields = [
  ["place", "Location"],
  ["equipment", "Equipment"],
  ["level", "Difficulty"],
] as const;
const exerciseFields = [...commonFields, ["muscle", "Muscle"]] as const;
const workoutFields = [...commonFields, ["intensity", "Intensity"]] as const;
type Search = Role | "workouts";
function scope(arg: string): Search {
  return arg === "workouts" ? arg : roleOf(arg);
}

function search(c: Training, mode: Search) {
  const plans = mode === "workouts";
  const options = trainingOptions(plans ? undefined : mode);
  const modal = new ModalBuilder()
    .setTitle(plans ? "Find workouts" : "Find an exercise")
    .setCustomId(c.id("away-find", mode))
    .addLabelComponents(
      new LabelBuilder()
        .setLabel(
          plans ? "Workout, exercise or skill" : "Movement, skill or intensity",
        )
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("query")
            .setStyle(1)
            .setRequired(false)
            .setMaxLength(80),
        ),
    );
  for (const [key, label] of plans ? workoutFields : exerciseFields) {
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
function filtered(c: Training, mode: Search) {
  const plans = mode === "workouts";
  const options = trainingOptions(plans ? undefined : mode);
  const where: Partial<Record<keyof typeof options, string>> = {};
  for (const [key] of plans ? workoutFields : exerciseFields) {
    const v = modalValue(c.context.i, key)?.values?.[0];
    if (v === "all" || v === undefined) continue;
    check(options[key].includes(v));
    where[key] = v;
  }
  const query = modalValue(c.context.i, "query")?.value?.trim() ?? "";
  check(query.length <= 80);
  return { query, ...where };
}

const choice = (label: string, action: string, arg = "") => ({
  label,
  value: `${action}:${arg}`,
});
const moveChoice = (x: Exercise, from?: string) => ({
  ...choice(x.title, "away-show", from ? `${x.id}_${from}` : x.id),
  note: `${exerciseLabel(x)}, ${counted(x.sets, "set")} of ${x.reps.replace(/ reps\b/, "")}, ${gearWords(x.equipment).toLowerCase()}`,
});

function workoutChoices(role: Role, filters: TrainingFilter) {
  return workouts
    .flatMap((w) => {
      if (w.role !== role) return [];
      const plan = routine(w.id);
      if (!plan || !matchesWorkout(plan, filters)) return [];
      return [{ w, title: w.title, rating: plan.rating, plan }];
    })
    .sort((a, b) => compareTraining(a, b, undefined, filters.query))
    .map(({ w, plan }) => ({
      ...choice(w.title, "away-show", w.id),
      note: `${counted(w.minutes, "minute")}, ${gearWords(plan.gear).toLowerCase()}`,
    }));
}

/** A select holds 25 lines: these, "Find an exercise" above them and "Build a workout" below. */
const PAGE = 23;
/** One list: a role's workouts, its exercises, the saved ones or what a search found. */
export function browse(
  c: Training,
  mode: Search,
  action: string,
  page = 0,
  done?: string,
) {
  const active = c.practice.strength?.active;
  const role = mode === "workouts" ? (c.practice.position ?? "skater") : mode;
  const home = action === "away" || action === "away-home";
  const saved = action === "away-saved";
  const filters = action === "away-find" ? filtered(c, mode) : {};
  const plans = home || mode === "workouts";
  const options = home
    ? workoutChoices(role, {})
    : plans
      ? [
          ...workoutChoices("skater", filters),
          ...workoutChoices("goalie", filters),
        ]
      : selectExercises({
          ...filters,
          role,
          saved: saved ? (c.practice.strength?.saved ?? []) : undefined,
        }).map((x) => moveChoice(x, `moves.${role}.${page}`));
  const noun = plans ? "workout" : "exercise";
  const pages = action === "away-find" ? 1 : Math.ceil(options.length / PAGE);
  const at = Math.min(page, Math.max(0, pages - 1));
  const shown = options.slice(at * PAGE, (at + 1) * PAGE);
  const total = counted(options.length, noun);
  const count = !options.length
    ? saved
      ? "No saved exercises"
      : `No ${noun}s match`
    : action === "away-find" && options.length > PAGE
      ? `${PAGE} of ${total} shown`
      : home
        ? ""
        : total;
  const named = home
    ? shown.slice(0, 5).map((w) => `**${w.label}:** ${w.note}`)
    : [];
  if (home && !active)
    shown.push({
      ...choice("Build a workout", "away-build"),
      note: "",
    });
  const find = choice(
    ACTIONS[plans && !home ? "findworkout" : "findmove"][0],
    "away-search",
    plans && !home ? "workouts" : role,
  );
  const listsSkills = !plans && !saved && action !== "away-find";
  const turn = (to: number) =>
    c.id(saved ? "away-saved" : "away-moves", `${role}.${to}`);
  return panel(c, {
    done,
    title: home
      ? `${total} for ${role}s`
      : saved
        ? "Saved exercises"
        : plans
          ? "Workouts"
          : `${positionName(role)} exercises`,
    lines: [
      count,
      active
        ? `**${active.paused === undefined ? "In progress" : "Paused"}:** ${escapeMarkdown(activeSheet(active)?.name ?? "Workout")}, ${active.done ? `${counted(active.done, "set")} done` : "no sets done"}`
        : "",
      ...named,
    ],
    body: [
      pick(
        c.id("away-also"),
        home ? "Open one" : plans ? "Open a workout" : "Open an exercise",
        [find, ...shown],
      ),
      listsSkills ? skillPick(c, role) : undefined,
      some(
        active && press("goon", c.id("away-resume")),
        at > 0 && press("newer", turn(at - 1), { label: "Earlier exercises" }),
        at < pages - 1 &&
          press("older", turn(at + 1), { label: "More exercises" }),
        home && press("workoutlog", c.id("away-log")),
        press("more", c.id("away-menu", role)),
      ),
    ],
    back: home ? c.id() : c.id("away", role),
  });
}

/** What a list does not show. */
function menu(c: Training, role: Role) {
  const other = role === "skater" ? "goalie" : "skater";
  return panel(c, {
    title: `${positionName(role)} exercises`,
    body: [
      pick(c.id("away-also"), "More on this list", [
        choice(`All ${role} exercises`, "away-moves", `${role}.0`),
        choice("Saved exercises", "away-saved", role),
        choice("Find workouts", "away-search", "workouts"),
        choice(`${positionName(other)} workouts`, "away-home", other),
        choice("My off-ice plan", "away-plan"),
        choice("My routines", "away-routines"),
        ...(c.practice.strength?.active
          ? []
          : [
              choice("Build a workout", "away-build"),
              choice("Start an empty workout", "away-empty", c.stamp()),
            ]),
      ]),
    ],
    back: c.id("away", role),
  });
}

function skillPick(c: Training, role: Role) {
  return pick(
    c.id("away-skill"),
    "Pick a skill",
    awaySkills
      .filter((s) => s.role === role)
      .map((s) => ({
        value: s.id,
        label: s.title,
        note: `${positionName(s.role)}, ${counted(s.moves.length, "exercise")}`,
      })),
  );
}

function skill(c: Training) {
  const s = awaySkill(c.value ?? c.arg);
  check(s);
  const plan = routine(s.workout);
  check(plan);
  return panel(c, {
    title: s.title,
    lines: [s.cue],
    body: [
      pick(
        c.id("away-also"),
        "Open an exercise",
        s.moves.map((x) => moveChoice(x, `skill-${s.id}`)),
      ),
      some(
        press("theworkout", c.id("away-show", `${plan.key}_skill-${s.id}`), {
          label: `${plan.title}, ${counted(plan.minutes ?? 0, "minute")}`,
        }),
        press("onice", c.id("skill", s.onIce)),
      ),
    ],
    back: c.id("away-moves", `${s.role}.0`),
  });
}

export function awayLibrary(c: Training, action: string) {
  switch (action) {
    case "away":
    case "away-home":
    case "away-saved":
    case "away-moves": {
      const [role = "", page = "0"] = c.arg.split(".");
      check(/^\d+$/.test(page));
      return browse(c, roleOf(role), action, Number(page));
    }
    case "away-menu":
      return menu(c, roleOf(c.arg));
    case "away-find":
      return browse(c, scope(c.arg), action);
    case "away-search":
      return search(c, scope(c.arg));
    case "away-skills":
      // Skills and the exercises are one page.
      return browse(c, c.practice.position ?? "skater", "away-moves");
    case "away-skill":
      return skill(c);
  }
}
