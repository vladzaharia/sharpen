import {
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import { counted } from "../../copy";
import { shortDay } from "../../core/game-clock";
import {
  type Buttons,
  pick,
  press,
  row,
  text,
  view,
} from "../../discord/parts";
import { answerTo, idOf } from "../../discord/views/private";
import { escapeMarkdown } from "../../discord-layout";
import { modalValue } from "../../discord-ui";
import { clubLetters, teamClub } from "../../pictures/club";
import type { PictureSpec } from "../../pictures/spec";
import { cuesOf } from "../../training/cues";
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
import { playerKind } from "../positions";
import { check, link, select, type Training } from "./discord-controls";
import { home } from "./discord-home";
import { logDrill } from "./discord-sessions";
import { mistake } from "./told";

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
        .setLabel("Word")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("query")
            .setStyle(1)
            .setPlaceholder("Passing")
            .setRequired(false)
            .setMaxLength(80),
        ),
      new LabelBuilder().setLabel("Skill").setStringSelectMenuComponent(
        select(
          "category",
          "Skill",
          categoryChoices.map((o) =>
            o.value === "0" ? { ...o, label: "Any" } : o,
          ),
        ).setRequired(false),
      ),
      new LabelBuilder()
        .setLabel("Players")
        .setStringSelectMenuComponent(
          select("group", "Players", [
            { label: "Any", value: "any", default: true },
            ...groups
              .filter((g) => net === undefined || g.goalie === net)
              .map(({ label, value }) => ({ label, value })),
          ]).setRequired(false),
        ),
      new LabelBuilder()
        .setLabel("Difficulty")
        .setStringSelectMenuComponent(
          select(
            "level",
            "Difficulty",
            options(["Any", ...levels.slice(1)]),
          ).setRequired(false),
        ),
      new LabelBuilder()
        .setLabel("How tired")
        .setStringSelectMenuComponent(
          select(
            "effort",
            "How tired",
            options(["Any", ...effortLabels.slice(1)]),
          ).setRequired(false),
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
    description: `${counted(x.minutes, "minute")}, ${x.players}, ${(x.selectedGoalie ? goaliePace(i) : x.category)?.toLowerCase()}`,
  };
}
function chosen(c: Training, i: number, group?: string) {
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
  const { net: chosenNet, key } = scope(c.arg.split("_")[0] ?? "");
  // "More drills" carries the list it goes on with: what, which page, the choices and the word.
  const at = /^(more|find)\./.test(c.value ?? "")
    ? c.value?.split(".")
    : undefined;
  const page = Number(at?.[1] ?? 0);
  const searched = action === "find" || at?.[0] === "find";
  const field = (id: string) => modalValue(c.context.i, id)?.values?.[0];
  const searching = action === "find";
  const query = at
    ? at.slice(6).join(".")
    : searching
      ? (modalValue(c.context.i, "query")?.value?.trim() ?? "")
      : "";
  const categoryAt = Number(
    at?.[2] ?? (searching ? (field("category") ?? 0) : (c.value ?? 0)),
  );
  const category =
    action === "saved" ? "Saved drills" : categoryOptions[categoryAt];
  const group = at
    ? at[3] || undefined
    : searching
      ? field("group")
      : undefined;
  const levelAt = Number(at?.[4] ?? (searching ? (field("level") ?? 0) : 0));
  const effortAt = Number(at?.[5] ?? (searching ? (field("effort") ?? 0) : 0));
  const level = searched ? levels[levelAt] : undefined;
  const effort = searched ? effortLabels[effortAt] : undefined;
  check(
    category &&
      Number.isInteger(page) &&
      page >= 0 &&
      query.length <= 80 &&
      (!group || group === "any" || groups.some((g) => g.value === group)),
  );
  const categoryIndex = Math.max(0, categoryOptions.indexOf(category));
  const saved = category === "Saved drills";
  const inPlan = category === "In plan";
  const plan = c.practice.plan;
  const selected = groups.find((entry) => entry.value === group);
  // A list to browse starts with the reader's own position, where one is
  // known; a search looks at all.
  const own =
    c.practice.position ??
    playerKind(c.sql, c.actor.personId ?? "", c.actor.teamId ?? "");
  const net =
    chosenNet ??
    (c.staff || searched || saved || inPlan || selected || category === "Goalie"
      ? undefined
      : own
        ? own === "goalie"
        : undefined);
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
  if (action === "surprise" && choices.length) {
    const one =
      choices[Number(BigInt(c.context.i.id) % BigInt(choices.length))];
    if (one) return lesson(c, one.i, one.x, "l");
  }
  // The first line says what is there, or what was looked for and not found.
  const forWhom = selected
    ? ` for ${selected.label}`
    : net === undefined
      ? ""
      : net
        ? " for goalies"
        : " for skaters";
  const count = `${counted(choices.length, "drill")}${query ? ` for “${escapeMarkdown(query)}”` : forWhom}`;
  // The same search for each other group: the closest one in size that has any.
  const nearest = () => {
    if (!selected) return "";
    const [found] = groups
      .map((g) => ({
        g,
        n: drills.filter((_, i) =>
          match(previewDrill(i, { count: g.people, net: g.goalie })),
        ).length,
      }))
      .filter(({ n }) => n)
      .sort(
        (a, b) =>
          Number(a.g.goalie !== selected.goalie) -
            Number(b.g.goalie !== selected.goalie) ||
          Math.abs(a.g.people - selected.people) -
            Math.abs(b.g.people - selected.people),
      );
    return found
      ? `\nWith ${found.g.label} there ${found.n === 1 ? "is 1" : `are ${found.n}`}`
      : "";
  };
  const body = [
    text(
      choices.length
        ? saved
          ? `### ${counted(choices.length, "saved drill")}`
          : `### ${count}`
        : saved
          ? "### No saved drills"
          : `### No drill${!selected && query ? ` for “${escapeMarkdown(query)}”` : forWhom}${nearest()}`,
    ),
  ];
  // One select: 24 drills and the way to the next ones.
  const from = page * 24;
  const more = choices.length - from > 25;
  const shown = choices.slice(from, from + (more ? 24 : 25));
  if (shown.length) {
    body.push(
      text(
        shown
          .slice(0, 5)
          .map(({ x }) => `**${escapeMarkdown(x.title)}**\n${brief(x)}`)
          .join("\n"),
      ),
    );
    body.push(
      pick(c.id("drill", `${key}_l${key}`), "Open one", [
        ...shown.map(({ i, x }) => ({
          label: x.title,
          value: drillValue(i, x),
          note: brief(x),
        })),
        ...(more
          ? [
              {
                label: "More drills",
                value: [
                  searched ? "find" : "more",
                  page + 1,
                  categoryIndex,
                  group ?? "",
                  levelAt,
                  effortAt,
                  query,
                ].join("."),
              },
            ]
          : []),
      ]),
    );
  }
  body.push(
    row(
      choices.length
        ? [
            press("search", c.id("search", key)),
            saved
              ? press("library", c.id("library", key))
              : press("saved", c.id("saved", key)),
            press("surprise", c.id("surprise", key)),
          ]
        : [
            press("searchagain", c.id("search", key)),
            press("library", c.id("library", key)),
          ],
    ),
  );
  return answerTo(
    c.context,
    view({
      body,
      ways: ways(
        c,
        page ? c.id("library", key) : c.id(),
        !!plan?.drills.length,
      ),
    }),
  );
}

/** A private view of Training: what was done, a picture, a first line, the lines under it and its controls. */
export function panel(
  c: Training,
  {
    title,
    lines = [],
    body = [],
    done,
    picture,
    back = c.id(),
    planned = false,
  }: {
    title: string;
    lines?: string[];
    body?: (object | false | undefined)[];
    done?: string;
    picture?: PictureSpec;
    back?: string;
    planned?: boolean;
  },
) {
  const words = lines.filter(Boolean).join("\n");
  return answerTo(
    c.context,
    view({
      done,
      ...(picture && { picture }),
      body: [
        text(`### ${title}`),
        ...(words ? [text(words)] : []),
        ...(body.flat().filter(Boolean) as never[]),
      ],
      ways: ways(c, back, planned),
    }),
  );
}
/** The first five of a list, and how many more there are. */
export const five = (lines: string[]) =>
  lines.length > 6 ? [...lines.slice(0, 5), `${lines.length - 5} more`] : lines;
/** The buttons that are there, in as many rows as they need. */
export const some = (...buttons: (object | false | undefined)[]) => {
  const given = buttons.filter(Boolean);
  const size = given.length > 4 ? 3 : 4;
  return Array.from({ length: Math.ceil(given.length / size) }, (_, i) =>
    row(given.slice(i * size, i * size + size) as unknown as Buttons),
  );
};

const ways = (c: Training, back: string, planned: boolean): Buttons => {
  const first = press("back", back);
  const next = press("next", idOf(c.context, "next"));
  const plan = () => press(c.staff ? "groupplan" : "myplan", c.id("plan"));
  // A question carries its own way back beside its answer.
  if (!back) return [next];
  if (!planned) return [first, next];
  // Where Back would lead to the plan too, the plan's own name stands alone.
  return back === c.id("plan") ? [plan(), next] : [first, plan(), next];
};

/** "6 minutes, 2 players, easy" */
const brief = (x: Activity) =>
  [
    counted(x.minutes, "minute"),
    x.players,
    levels[ratingFor(x).difficulty]?.toLowerCase(),
  ].join(", ");

export const PARTS = {
  watch: "What to watch for",
  how: "How it goes",
  need: "What you need",
  harder: "Make it harder",
} as const;
type Chosen = keyof typeof PARTS;
export const isPart = (value: string | undefined): value is Chosen =>
  !!value && Object.hasOwn(PARTS, value);

export function partWords(
  i: number,
  x: Activity,
  part: Chosen,
  opens?: Chosen,
) {
  const rating = ratingFor(x);
  const lines = {
    how: [
      ...x.steps.map((step, n) => `${n + 1}. ${step}`),
      x.rotation ?? "",
      `**Target:** ${x.target}`,
    ],
    need: [
      `**Players:** ${x.players}`,
      `**Gear:** ${x.gear}`,
      `**Setup:** ${x.setup}`,
      x.space[1],
      `**Time:** ${counted(x.minutes, "minute")}`,
      `**Difficulty:** ${levels[rating.difficulty]}`,
      `**How tired:** ${effortLabels[rating.intensity]}`,
      x.selectedGoalie ? (goaliePace(i)?.toLowerCase() ?? "") : "",
    ],
    // How to put it right goes on in the row of what is better.
    watch: [x.fix ? `${mistake(x)}. ${x.fix}` : mistake(x)],
    harder: [x.progression ?? ""],
  }[part];
  // The drill's own page needs no heading for what it opens on.
  const heading = part === opens ? "" : `**${PARTS[part]}**\n`;
  return `${heading}${lines.filter(Boolean).join("\n")}`;
}

/** Where the technique of a drill is shown: a video, and a guide to read. */
export function techniqueLinks(i: number, x: Activity) {
  const { video, guide } = technique(i, x.idKey);
  return [link("Technique video", video), link("Guide", guide)] as const;
}

/** The team as a picture draws it. */
export const usClub = (c: Training) =>
  teamClub(c.context.core, c.actor.teamId) ?? {
    name: c.data.name,
    short: clubLetters(c.data.name),
  };

/** The team's next three times on the ice. */
export const iceTimes = (c: Training, limit = 3) =>
  c.sql
    .exec<{ starts_at: number; rink: string | null }>(
      "SELECT starts_at,min(rink) rink FROM games WHERE team_id=? AND archived_at IS NULL AND status='scheduled' AND ends_at>? GROUP BY starts_at ORDER BY starts_at LIMIT ?",
      c.actor.teamId,
      c.data.now,
      limit,
    )
    .toArray();

/** The ice the plan is for: the one chosen while it is still ahead, else the next. */
export function planIce(c: Training) {
  const on = c.practice.plan?.on;
  if (on === 0) return;
  const ahead = iceTimes(c);
  return ahead.find((ice) => ice.starts_at === on) ?? ahead[0];
}

/** The day a drill of the plan is skated, where there is one. */
function dayStub(c: Training, i: number) {
  if (!c.practice.plan?.drills.includes(i)) return;
  const ice = planIce(c);
  if (!ice) return;
  const [day = "", date = ""] = shortDay(
    ice.starts_at,
    c.zone(ice.starts_at),
  ).split(" ");
  return {
    day,
    date,
    rink: ice.rink?.trim() ?? "",
  };
}

/** The part of the ice the drill is skated on, drawn from its own tracks. */
export const drawn = (c: Training, x: Activity, i: number): PictureSpec => {
  const { view: at, tracks, focus, cones, decision } = x.pair.show;
  const { personId } = c.actor;
  const me = personId
    ? c.context.core.storage.sql
        .exec<{ number: string | null }>(
          "SELECT number FROM people WHERE id = ?",
          personId,
        )
        .toArray()[0]?.number
    : "";
  return {
    face: "drill",
    alt: `${x.title}: the path on the ice`,
    data: {
      view: at,
      tracks,
      focus,
      cones,
      decision,
      cues: cuesOf(i),
      number: me ?? "",
      stub: dayStub(c, i) ?? {
        day: "Drill",
        date: String(x.minutes),
        rink: "minutes",
      },
      us: usClub(c),
    },
  };
};

export function lesson(
  c: Training,
  i: number,
  x: Activity,
  from = "",
  part: Chosen = "watch",
  done?: string,
  why?: string[],
) {
  const saved = c.practice.favorites.includes(i);
  const plan = c.practice.plan;
  const included = plan?.drills.includes(i);
  // A caller outside the library hands its own Back; it is not carried on.
  const own = from.startsWith("tm:");
  const value = `${drillValue(i, x)}${from && !own ? `_${from}` : ""}`;
  const arg = c.stamp(value);
  const variants = groups.filter((g) => validSetup(i, g.people, g.goalie));
  const choices = [
    ...(Object.keys(PARTS) as Chosen[])
      .filter((key) => key !== "harder" || x.progression)
      .map((key) => ({ label: PARTS[key], value: key as string })),
    ...(variants.length > 1
      ? variants.map((g) => ({ label: g.label, value: g.value }))
      : []),
    ...(c.staff ? [] : [{ label: "Log it", value: "log" }]),
  ];
  return answerTo(
    c.context,
    view({
      picture: drawn(c, x, i),
      body: [
        text(`### ${escapeMarkdown(x.title)}\n${brief(x)}`),
        text(partWords(i, x, part, "watch")),
        pick(c.id("part", value), "More on this drill", choices, part),
        ...(why ? [text(why.join("\n"))] : []),
        row([
          included
            ? press(
                done?.startsWith("Set for") ? "undo" : "unplan",
                c.id("remove", arg),
              )
            : why
              ? press("adjust", c.id("adjust"))
              : press("addplan", c.id("add", arg)),
          saved
            ? press("unsave", c.id("unsave", arg))
            : press("saveit", c.id("save", arg)),
          press(
            "howto",
            (
              c.open("Open it", { drill: i, group: groupOf(x) }) as {
                url: string;
              }
            ).url,
          ),
        ]),
        ...(part === "watch"
          ? [row(techniqueLinks(i, x) as unknown as Buttons)]
          : []),
      ],
      ways: ways(c, own ? from : cameFrom(c, from), !!plan?.drills.length),
      done,
    }),
  );
}

/** The library, the plan, a ready-made plan or a skill list; else Training. */
function cameFrom(c: Training, from: string) {
  if (from.startsWith("l")) return c.id("library", from.slice(1));
  if (from === "p") return c.id("plan");
  if (from === "k") return c.id("skills");
  if (from.startsWith("e")) return c.id("entry", from.slice(1));
  if (from.startsWith("w")) return c.id("skate", from.slice(1));
  if (from === "n") return c.id("goalies");
  if (from.startsWith("q")) return c.id("skill", from.slice(1));
  if (from.startsWith("s")) return c.id("session", from.slice(1));
  return c.id();
}

export function libraryAction(
  c: Training,
  action: string,
  picker: object[] = [],
) {
  if (action === "search") return search(c);
  if (["library", "saved", "find", "surprise"].includes(action))
    return library(c, action);
  if (!["drill", "part", "save", "unsave", "add", "remove"].includes(action))
    return;
  const cut = c.arg.indexOf("_");
  const arg = cut < 0 ? c.arg : c.arg.slice(0, cut);
  const from = cut < 0 ? "" : c.arg.slice(cut + 1);
  if (action === "part" && c.value === "log")
    return logDrill(c, c.stamp(arg), from);
  if (action === "drill" && /^(more|find)\./.test(c.value ?? ""))
    return library(c, action);
  // A part of the shown drill, or the same drill for another group.
  const other = action === "part" && !isPart(c.value) ? c.value : undefined;
  const raw =
    action === "part"
      ? other
        ? `${arg.split(".")[0]}.${other}`
        : arg
      : action === "drill"
        ? (c.value ?? arg)
        : arg.split(".").slice(1).join(".");
  const [index, group, extra] = raw.split(".");
  check(
    index &&
      /^\d+$/.test(index) &&
      extra === undefined &&
      (group === undefined || groups.some((g) => g.value === group)),
  );
  const i = Number(index);
  const x = chosen(c, i, group);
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
    if (action === "add") {
      const why = unfit(c, i, x);
      if (why) return lesson(c, i, x, from, "watch", undefined, why);
    }
    const ids = plan?.drills ?? [];
    c.change({
      op: "edit",
      setup,
      participants: plan?.participants.map((p) => p.id) ?? [],
      drills: action === "add" ? [...ids, i] : ids.filter((id) => id !== i),
    });
  }
  // "h2" is the home's drill after two presses of Another.
  if (from.startsWith("h") && (action === "add" || action === "remove"))
    return home(c, picker, receipt(c, action), Number(from.slice(1)));
  const part = action === "part" && isPart(c.value) ? c.value : "watch";
  return lesson(c, i, x, from, part, receipt(c, action));
}

/** Why the plan cannot take the drill as it stands. */
function unfit(c: Training, i: number, x: Activity) {
  const plan = c.practice.plan;
  if (!plan) return;
  if (
    plan.people !== x.selectedCount ||
    plan.goalie !== x.selectedGoalie ||
    !fitsSession(i, plan)
  )
    return [
      `Your plan is for ${groupLabel(plan.people, plan.goalie)}`,
      `This drill needs ${groupLabel(x.selectedCount, x.selectedGoalie)}`,
    ];
  const total = [...plan.drills, i].reduce(
    (sum, id) => sum + drillAt(id).minutes,
    4,
  );
  if (total > plan.minutes)
    return [
      `Your plan is ${counted(plan.minutes, "minute")}`,
      `This drill needs ${total - plan.minutes} more`,
    ];
}

/** What the last press on a drill did, in the plan and on the saved list. */
function receipt(c: Training, action: string) {
  if (action === "save") return "Saved";
  if (action !== "add") return;
  const ids = c.practice.plan?.drills ?? [];
  const { next } = c.data;
  // The plan's own date, where one is chosen.
  const on = c.practice.plan?.on ?? next?.startsAt;
  if (ids.length === 1 && on) return `Set for ${c.weekday(on)}`;
  const total = ids.reduce((sum, id) => sum + drillAt(id).minutes, 0);
  return `In your plan, ${counted(total, "minute")}`;
}

export function plannedOption(
  i: number,
  setup: { people: number; goalie: boolean },
) {
  return drillOption(i, activity(i, setup.people, setup.goalie));
}
