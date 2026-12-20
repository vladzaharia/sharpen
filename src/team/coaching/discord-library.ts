import {
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import { counted } from "../../copy";
import { modalValue } from "../../discord-ui";
import type { MessageRows } from "../../protocol";
import {
  type Activity,
  activity,
  appearsFor,
  byBasics,
  categories,
  drillAt,
  drills,
  effortLabels,
  groupLabel,
  levels,
  matchesClass,
  previewDrill,
  ratingFor,
  searchRank,
} from "../../training/practice";
import {
  fitsSession,
  goaliePace,
  technique,
  validSetup,
} from "../../training/summary";
import { check, link, row, select, type Training } from "./discord-controls";

export const groups = [1, 2, 3].flatMap((people) =>
  [false, true].map((goalie) => ({
    people,
    goalie,
    label: groupLabel(people, goalie),
    value: `${people}${goalie ? "g" : "s"}`,
  })),
);
const categoryOptions = [...categories, "Saved drills", "In plan"];
const options = (labels: string[]) =>
  labels.map((label, index) => ({
    label,
    value: String(index),
    default: index === 0,
  }));

// A shared plan may include either role. Keep a skill library's position
// through category changes and the search form.
function scope(arg: string) {
  const net = arg === "g" ? true : arg === "s" ? false : undefined;
  return {
    net,
    key: net === undefined ? "" : arg,
    categoryChoices: options(categoryOptions).filter(
      (o) => net === undefined || o.label !== "Goalie",
    ),
  };
}
function search(c: Training) {
  const { net, key, categoryChoices } = scope(c.arg);
  const modal = new ModalBuilder()
    .setTitle("Search drills")
    .setCustomId(c.id("find", key))
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Search")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("query")
            .setStyle(1)
            .setRequired(false)
            .setMaxLength(80),
        ),
      new LabelBuilder()
        .setLabel("Skill")
        .setStringSelectMenuComponent(
          select("category", "Skill", categoryChoices),
        ),
      new LabelBuilder()
        .setLabel("Players")
        .setStringSelectMenuComponent(
          select("group", "Players", [
            { label: "Any group", value: "any", default: true },
            ...groups
              .filter((g) => net === undefined || g.goalie === net)
              .map(({ label, value }) => ({ label, value })),
          ]),
        ),
      new LabelBuilder()
        .setLabel("Difficulty")
        .setStringSelectMenuComponent(
          select("level", "Difficulty", options(levels)),
        ),
      new LabelBuilder()
        .setLabel("Intensity")
        .setStringSelectMenuComponent(
          select("effort", "Intensity", options(effortLabels)),
        ),
    );
  return { type: 9, data: modal.toJSON() };
}

const groupOf = (x: Activity) =>
  `${x.selectedCount}${x.selectedGoalie ? "g" : "s"}`;
export const drillValue = (i: number, x: Activity) => `${i}.${groupOf(x)}`;
export function drillOption(i: number, x: Activity) {
  return {
    label: x.title,
    value: drillValue(i, x),
    description: `${x.minutes} min · ${x.players} · ${x.selectedGoalie ? goaliePace(i) : x.category}`,
  };
}
function pick(c: Training, i: number, group?: string) {
  const requested = groups.find((g) => g.value === group);
  if (requested)
    return previewDrill(i, { count: requested.people, net: requested.goalie });
  const plan = c.practice.plan;
  return (
    (plan && previewDrill(i, { count: plan.people, net: plan.goalie })) ||
    previewDrill(i)
  );
}

function library(c: Training, action: string) {
  const { net, key, categoryChoices } = scope(c.arg);
  const field = (id: string) => modalValue(c.context.i, id)?.values?.[0];
  const searching = action === "find";
  const query = searching
    ? (modalValue(c.context.i, "query")?.value?.trim() ?? "")
    : "";
  const category =
    action === "saved"
      ? "Saved drills"
      : categoryOptions[
          Number(searching ? (field("category") ?? 0) : (c.value ?? 0))
        ];
  const group = searching ? field("group") : undefined;
  const level = searching ? levels[Number(field("level") ?? 0)] : undefined;
  const effort = searching
    ? effortLabels[Number(field("effort") ?? 0)]
    : undefined;
  check(
    category &&
      query.length <= 80 &&
      (!group || group === "any" || groups.some((g) => g.value === group)),
  );
  const saved = category === "Saved drills";
  const inPlan = category === "In plan";
  const plan = c.practice.plan;
  const selected = groups.find((entry) => entry.value === group);
  const match = (x: Activity | null): x is Activity =>
    !!x &&
    (net === undefined || x.selectedGoalie === net) &&
    matchesClass(x, saved || inPlan ? undefined : category, level, effort) &&
    appearsFor(x, query);
  const choices = drills
    .flatMap((_, i) => {
      if (
        (saved && !c.practice.favorites.includes(i)) ||
        (inPlan && !plan?.drills.includes(i))
      )
        return [];
      const preferred = selected ?? (plan?.drills.length ? plan : null);
      const x =
        preferred &&
        previewDrill(i, { count: preferred.people, net: preferred.goalie });
      if (match(x)) return [{ i, x }];
      if (selected || inPlan) return [];
      const usual = previewDrill(i, {
        net,
        category,
        basics: category === "Basics",
      });
      return match(usual) ? [{ i, x: usual }] : [];
    })
    .sort(
      (a, b) =>
        searchRank(a.x, query) - searchRank(b.x, query) ||
        (category === "Basics" ? byBasics(a.i, b.i) : 0),
    );
  const rows: MessageRows = [
    c.select(
      "library",
      "Filter by skill",
      categoryChoices.map((o) => ({
        ...o,
        default: o.label === category,
      })),
      key,
    ),
  ];
  for (let at = 0; at < choices.length; at += 20) {
    const part = choices.slice(at, at + 20);
    rows.push(
      c.select(
        "drill",
        choices.length <= 20
          ? "Choose a drill"
          : `Drills ${at + 1} to ${at + part.length}`,
        part.map(({ i, x }) => drillOption(i, x)),
        at,
      ),
    );
  }
  rows.push(row(c.button("search", "Search", key), c.plan, c.home));
  return c.page(
    saved ? "Saved drills" : net ? "Goalie drills" : "Drill library",
    [
      choices.length
        ? counted(choices.length, "drill")
        : saved
          ? "No saved drills match"
          : "No matching drills",
      [
        selected?.label,
        level !== levels[0] ? level : "",
        effort && effort !== effortLabels[0] ? `${effort} intensity` : "",
      ]
        .filter(Boolean)
        .join(" · "),
    ],
    rows,
  );
}

export function lessonLines(i: number, x: Activity) {
  const rating = ratingFor(x);
  return [
    `${x.minutes} min · ${x.players} · ${levels[rating.difficulty]} · ${effortLabels[rating.intensity]} intensity`,
    x.selectedGoalie ? (goaliePace(i) ?? "") : "",
    `**Gear** ${x.gear}`,
    `**Setup** ${x.setup}`,
    x.space[1],
    ...x.steps.map((step, i) => `${i + 1}. ${step}`),
    x.rotation ?? "",
    `**Target** ${x.target}`,
    `**Technique** ${x.fix}`,
    x.progression ? `**Progression** ${x.progression}` : "",
  ];
}
export function lessonLinks(c: Training, i: number, x: Activity) {
  const { video, guide } = technique(i, x.idKey);
  return row(
    c.open("Animated lesson", { drill: i, group: groupOf(x) }),
    link("Technique video", video),
    link("Guide", guide),
  );
}

export function lesson(
  c: Training,
  i: number,
  x: Activity,
  back = c.button("library", "Drill library"),
) {
  const saved = c.practice.favorites.includes(i);
  const plan = c.practice.plan;
  const included = plan?.drills.includes(i);
  const value = drillValue(i, x);
  const arg = c.stamp(value);
  const rows: MessageRows = [];
  const variants = groups.filter((g) => validSetup(i, g.people, g.goalie));
  if (variants.length > 1)
    rows.push(
      c.select(
        "drill",
        "Change players",
        variants.map((g) => ({
          label: g.label,
          value: `${i}.${g.value}`,
          default: g.value === groupOf(x),
        })),
      ),
    );
  const canAdd =
    !plan ||
    (fitsSession(i, plan) &&
      plan.people === x.selectedCount &&
      plan.goalie === x.selectedGoalie &&
      [...plan.drills, i].reduce(
        (total, id) => total + drillAt(id).minutes,
        4,
      ) <= plan.minutes);
  rows.push(
    row(
      c.button(saved ? "unsave" : "save", saved ? "Unsave" : "Save", arg),
      included
        ? c.button("remove", "Remove from plan", arg)
        : canAdd
          ? c.button("add", "Add to plan", arg, 1)
          : c.button("adjust", "Adjust plan"),
      ...(!c.staff ? [c.button("single", "Log drill", arg)] : []),
    ),
    plan?.drills.length ? row(back, c.plan) : row(back),
    lessonLinks(c, i, x),
  );
  return c.page(x.title, lessonLines(i, x), rows);
}

export function libraryAction(c: Training, action: string) {
  if (action === "search") return search(c);
  if (["library", "saved", "find"].includes(action)) return library(c, action);
  if (!["drill", "save", "unsave", "add", "remove"].includes(action)) return;
  const raw =
    action === "drill"
      ? (c.value ?? c.arg)
      : c.arg.split(".").slice(1).join(".");
  const [index, group, extra] = raw.split(".");
  check(
    index &&
      /^\d+$/.test(index) &&
      extra === undefined &&
      (group === undefined || groups.some((g) => g.value === group)),
  );
  const i = Number(index);
  const x = pick(c, i, group);
  check(x, "Drill unavailable.");
  if (action === "save" || action === "unsave")
    c.change({ op: "favorite", save: action === "save", drill: i });
  if (action === "add" || action === "remove") {
    const plan = c.practice.plan;
    const setup = plan ?? {
      people: x.selectedCount,
      goalie: x.selectedGoalie,
      minutes: 30,
      small: false,
      basics: false,
    };
    if (action === "add")
      check(
        fitsSession(i, setup) &&
          setup.people === x.selectedCount &&
          setup.goalie === x.selectedGoalie,
        "Choose a setup for this drill.",
      );
    const ids = plan?.drills ?? [];
    c.change({
      op: "edit",
      setup,
      participants: plan?.participants.map((p) => p.id) ?? [],
      drills: action === "add" ? [...ids, i] : ids.filter((id) => id !== i),
    });
  }
  return lesson(c, i, x);
}

export function plannedOption(
  i: number,
  setup: { people: number; goalie: boolean },
) {
  return drillOption(i, activity(i, setup.people, setup.goalie));
}
