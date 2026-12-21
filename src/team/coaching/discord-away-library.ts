import {
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import { counted, TRAINING_TITLES } from "../../copy";
import { modalValue } from "../../discord-ui";
import type { MessageRows } from "../../protocol";
import type { Exercise } from "../../training/away/catalog";
import { exerciseLabel } from "../../training/away/positions";
import { workouts } from "../../training/away/presets";
import {
  equipmentLabel,
  exerciseRating,
  matchesWorkout,
  routine,
  selectExercises,
  type TrainingFilter,
  trainingOptions,
  workload,
} from "../../training/away/session";
import { awaySkill, awaySkills } from "../../training/away/skills";
import {
  compareTraining,
  positionName,
  ratingText,
} from "../../training/platform";
import { check, row, select, type Training } from "./discord-controls";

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
    .setTitle(plans ? "Find workouts" : "Find exercises")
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

export function movements(
  c: Training,
  xs: Exercise[],
  parent?: string,
): MessageRows {
  const menus: MessageRows = [];
  const pageSize = 25;
  for (let i = 0; i < xs.length; i += pageSize) {
    const part = xs.slice(i, i + pageSize);
    menus.push(
      c.select(
        "away-show",
        xs.length <= pageSize
          ? "Choose an exercise"
          : `Exercises ${i + 1} to ${i + part.length}`,
        part.map((x) => ({
          label: x.title,
          value: x.id,
          description: `${exerciseLabel(x)} · ${workload(x)} · ${ratingText(exerciseRating(x))} · ${equipmentLabel(x.equipment)}`,
        })),
        parent
          ? i
            ? `more.${i}.${parent}`
            : parent
          : `moves.${part[0]?.role}.${i}`,
      ),
    );
  }
  return menus;
}

function workoutMenu(c: Training, role: Role, filters: TrainingFilter) {
  const choices = workouts
    .flatMap((w) => {
      if (w.role !== role) return [];
      const plan = routine(w.id);
      if (!plan || !matchesWorkout(plan, filters)) return [];
      return [
        {
          value: w.id,
          label: w.title,
          description: `${w.minutes} min · ${plan.position} · ${ratingText(plan.rating)} · ${plan.gear}`,
          title: w.title,
          rating: plan.rating,
        },
      ];
    })
    .sort((a, b) => compareTraining(a, b, undefined, filters.query));
  if (!choices.length) return [];
  return [
    c.select(
      "away-show",
      `${positionName(role)} workouts`,
      choices.map(({ value, label, description }) => ({
        value,
        label,
        description,
      })),
      role,
    ),
  ];
}

export function browse(c: Training, mode: Search, action: string) {
  const active = c.practice.strength?.active;
  const saved = action === "away-saved";
  const all = action === "away";
  const filters = action === "away-find" ? filtered(c, mode) : {};
  const rows: MessageRows = [];
  if (all && mode !== "workouts" && c.practice.position)
    rows.push(...workoutMenu(c, mode, filters));
  else if (all || mode === "workouts") {
    rows.push(
      ...workoutMenu(c, "skater", filters),
      ...workoutMenu(c, "goalie", filters),
    );
  }
  const list =
    mode === "workouts"
      ? []
      : selectExercises({
          ...filters,
          role: mode,
          saved: saved ? (c.practice.strength?.saved ?? []) : undefined,
        });
  const summary =
    mode === "workouts"
      ? rows.length
        ? ""
        : "No workouts match"
      : list.length
        ? `${positionName(mode)} · ${counted(list.length, "exercise")}`
        : saved
          ? "No saved exercises"
          : "No exercises match";
  rows.push(
    ...movements(c, list),
    row(
      c.button("away-search", "Find workouts", "workouts"),
      ...(mode === "workouts"
        ? []
        : [
            c.button("away-search", "Find exercises", mode),
            c.button("away-saved", "Saved exercises", mode),
          ]),
    ),
    row(
      ...(active ? [c.button("away-resume", "Resume workout", "", 1)] : []),
      c.button("away-skills", "Skills"),
      c.button("away-plan", "My plan"),
      c.button("away-log", "Workout log"),
    ),
    row(
      ...(active
        ? []
        : [
            c.button("away-build", "Build workout"),
            c.button("away-empty", "Start empty", c.stamp()),
          ]),
      c.button("away-routines", "My routines"),
    ),
    row(
      ...(mode === "skater" && all
        ? []
        : [c.button("away", "Skater", "skater")]),
      ...(mode === "goalie" && all
        ? []
        : [c.button("away", "Goalie", "goalie")]),
      c.home,
    ),
  );
  return c.page(
    TRAINING_TITLES.away,
    [
      summary,
      active
        ? `**${active.paused === undefined ? "In progress" : "Paused"}** · ${counted(active.done, "set")} completed`
        : "",
    ],
    rows,
  );
}

function skills(c: Training) {
  return c.page(
    "Skills",
    [],
    [
      c.select(
        "away-skill",
        "Choose a skill",
        awaySkills
          .filter((s) => !c.practice.position || s.role === c.practice.position)
          .map((s) => ({
            value: s.id,
            label: s.title,
            description: `${positionName(s.role)} · ${counted(s.moves.length, "exercise")}`,
          })),
      ),
      row(
        c.button("away", "TrainAway", c.practice.position ?? "skater"),
        c.button("away-plan", "My plan"),
      ),
    ],
  );
}

function skill(c: Training) {
  const s = awaySkill(c.value ?? c.arg);
  check(s);
  const plan = routine(s.workout);
  check(plan);
  return c.page(
    s.title,
    [positionName(s.role), s.cue],
    [
      ...movements(c, s.moves, `skill-${s.id}`),
      row(
        c.button("away-show", plan.title, plan.key),
        c.button("skill", TRAINING_TITLES.onice, s.onIce),
        c.button("away-skills", "Skills"),
        c.button("away", "TrainAway", s.role),
      ),
    ],
  );
}

export function awayLibrary(c: Training, action: string) {
  switch (action) {
    case "away":
    case "away-saved":
      return browse(c, roleOf(c.arg), action);
    case "away-find":
      return browse(c, scope(c.arg), action);
    case "away-search":
      return search(c, scope(c.arg));
    case "away-skills":
      return skills(c);
    case "away-skill":
      return skill(c);
  }
}
