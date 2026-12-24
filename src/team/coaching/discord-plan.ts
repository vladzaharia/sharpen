import { LabelBuilder, ModalBuilder } from "@discordjs/builders";
import { counted } from "../../copy";
import { list, pick, press } from "../../discord/parts";
import { local } from "../../discord/views/private";
import { escapeMarkdown } from "../../discord-layout";
import { modalValue } from "../../discord-ui";
import type { MessageRows } from "../../protocol";
import { categories } from "../../training/filters";
import { ratingText } from "../../training/platform";
import { activity, groupLabel } from "../../training/practice";
import { quickSessions } from "../../training/sessions";
import {
  fitsSession,
  goalieSessionPace,
  summaries,
} from "../../training/summary";
import { DEFAULT_TIMEZONE } from "../../zones";
import { check, keyOf, select, type Training } from "./discord-controls";
import {
  groups,
  iceTimes,
  lesson,
  panel,
  planIce,
  plannedOption,
  some,
} from "./discord-library";
import {
  label,
  sessionAction,
  setupLines,
  shareForm,
} from "./discord-sessions";
import { guidedSession } from "./lesson-links";
import type { IcePlan, IceSetup } from "./practice-api";

/** What the builder can work on besides the two kinds of drill: it puts these first. */
const skills = categories.slice(2, 5);
const lengths = [5, 10, 15, 20, 25, 30, 40, 45, 50, 60, 75, 90, 120];
/** "Sat, Dec 19, 12:30 PM", in the club's time. */
const dateAndTime = new Intl.DateTimeFormat("en-US", {
  timeZone: DEFAULT_TIMEZONE,
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export function sessionMenu(
  c: Training,
  current?: number | string,
  goalie?: boolean,
  /** "_k" or "_n" where the list stands on Skills or Goalie skills: Back leads there. */
  from = "",
): MessageRows {
  const options = quickSessions.flatMap(
    ({ title, setup, drills, rating }, i) => {
      if (
        i === current ||
        !drills.length ||
        (goalie !== undefined && setup.goalie !== goalie)
      )
        return [];
      return [
        {
          label: title,
          value: String(i),
          description: [
            counted(setup.minutes, "minute"),
            groupLabel(setup.people, setup.goalie),
            setup.goalie && goalieSessionPace(drills),
            ratingText(rating),
          ]
            .filter(Boolean)
            .join(", "),
        },
      ];
    },
  );
  const label = goalie
    ? "Goalie sessions"
    : current === undefined
      ? "Practice sessions"
      : "Other sessions";
  // A Discord select takes at most 25 choices. Keep the original session
  // values, including when the current preset is missing from the list.
  const rows: MessageRows = [];
  for (let i = 0; i < options.length; i += 25)
    rows.push(
      c.select(
        "session",
        i ? "More sessions" : label,
        options.slice(i, i + 25),
        `${i ? `more${i}` : ""}${from}`,
      ),
    );
  return rows;
}

function preset(c: Training, action: string) {
  const stamped = action === "use" || action === "replace";
  const selecting =
    action === "session-drill" ||
    (action === "session" && c.value !== undefined);
  const from = c.arg.split("_")[1];
  const tail = from ? `_${from}` : "";
  const raw = (
    stamped
      ? c.arg.split(".")[1]
      : action === "session"
        ? (c.value ?? c.arg)
        : c.arg
  )?.split("_")[0];
  const index = raw?.startsWith("f") ? raw : Number(raw);
  const session =
    typeof index === "number"
      ? quickSessions[index]
      : c.data.plus && c.data.hone && !c.actor.review
        ? guidedSession(c.data.learning, index)
        : undefined;
  check(
    raw === String(index) &&
      session?.drills.length &&
      (c.context.i.data?.values?.length ?? 0) === (selecting ? 1 : 0) &&
      session.drills.every((i) => fitsSession(i, session.setup)),
    "Session unavailable.",
  );
  const { setup, drills, title, work } = session;
  const { people, goalie, minutes } = setup;
  if (action === "session-drill") {
    const i = drills.find((id) => plannedOption(id, setup).value === c.value);
    check(i !== undefined, "Drill unavailable.");
    return lesson(c, i, activity(i, people, goalie), `s${index}${tail}`);
  }
  const { plan } = c.practice;
  const { teamId, userId, personId, staff } = c.actor;
  // Only a first plan or an explicit replacement confirmation issues a save.
  const token = (step: string) =>
    c.stamp(
      `${index}.${keyOf([step, teamId, userId, personId, staff, session, plan])}${tail}`,
    );
  if (action === "use") {
    // The ice already chosen stays with a ready-made plan.
    const on = plan?.on;
    c.change(
      {
        op: "edit",
        setup: { ...setup, ...(on !== undefined && { on }) },
        drills,
        participants: [],
      },
      token("use"),
    );
    return planPage(c);
  }
  const lines = setupLines({ ...setup, drills, participants: [] });
  lines.splice(
    1,
    0,
    ratingText(session.rating),
    `Warm-up and resets, ${counted(minutes - work, "minute")}`,
  );
  if (action === "replace") {
    check(
      plan && c.arg === token("replace"),
      "Your plan changed. Open it again.",
    );
    return panel(c, {
      title: "Replace your plan?",
      lines: [
        `**Yours:** ${counted(plan.drills.length, "drill")}, ${counted(plan.minutes, "minute")}`,
        `**New:** ${counted(drills.length, "drill")}, ${counted(minutes, "minute")}`,
        plan.participants.length ? "This clears your player choices." : "",
      ],
      body: [
        some(
          press("replaceplan", c.id("use", token("use"))),
          press("keepplan", c.id("session", `${index}${tail}`)),
        ),
      ],
      back: "",
    });
  }
  const next = plan ? "replace" : "use";
  return panel(c, {
    title,
    lines,
    body: [
      pick(
        c.id("session-drill", `${index}${tail}`),
        "View a drill",
        drills.map((i) => {
          const { label, value, description } = plannedOption(i, setup);
          return { label, value, note: description };
        }),
      ),
      some(press("usesession", c.id(next, token(next)))),
      ...sessionMenu(c, index, undefined, tail),
      some(
        press(
          "openapp",
          (c.open("Open in app", { session: index }) as { url: string }).url,
        ),
      ),
    ],
    back: c.id(from === "k" ? "skills" : from === "n" ? "goalies" : "plan"),
    planned: !!plan?.drills.length,
  });
}

function form(c: Training, build: boolean) {
  const plan = c.practice.plan;
  const people = plan?.people ?? (c.staff ? 3 : 1);
  const wanted = plan?.minutes ?? 25;
  const ice = build ? iceTimes(c) : [];
  const work = [
    { label: "Basics", value: "basics", default: !!plan?.basics },
    { label: "Small area", value: "small", default: !!plan?.small },
    // A plan being adjusted keeps its drills, so only a new one can favour a skill.
    ...(build ? skills.map((label) => ({ label, value: label })) : []),
  ];
  const title = build ? "Build a plan" : "Adjust plan";
  const modal = new ModalBuilder()
    .setTitle(title)
    .setCustomId(c.id(build ? "built" : "edited", c.stamp()))
    .addLabelComponents(
      new LabelBuilder().setLabel("Minutes").setStringSelectMenuComponent(
        select(
          "minutes",
          "Minutes",
          [...new Set([...lengths, wanted])]
            .sort((a, b) => a - b)
            .map((n) => ({
              label: String(n),
              value: String(n),
              default: n === wanted,
            })),
        ),
      ),
      new LabelBuilder().setLabel("Players").setStringSelectMenuComponent(
        select(
          "group",
          "Players",
          groups.map((g) => ({
            label: g.label,
            value: g.value,
            default: g.people === people && g.goalie === !!plan?.goalie,
          })),
        ),
      ),
      new LabelBuilder()
        .setLabel("Work on")
        .setStringSelectMenuComponent(
          select("focus", "All skills", work)
            .setRequired(false)
            .setMinValues(0)
            .setMaxValues(work.length),
        ),
    );
  if (ice.length)
    modal.addLabelComponents(
      new LabelBuilder().setLabel("For").setStringSelectMenuComponent(
        select("when", "For", [
          ...ice.map(({ starts_at }, n) => ({
            label: dateAndTime.format(starts_at * 1000),
            value: String(starts_at),
            default: plan?.on === undefined ? n === 0 : starts_at === plan.on,
          })),
          { label: "No date", value: "0", default: plan?.on === 0 },
        ]),
      ),
    );
  return { type: 9, data: modal.toJSON() };
}

function setup(c: Training, build: boolean) {
  const input = (name: string) => modalValue(c.context.i, name);
  // A form opened before this one typed the minutes and named one focus.
  const minutes = (
    input("minutes")?.values?.[0] ?? input("minutes")?.value
  )?.trim();
  const group = groups.find((g) => g.value === input("group")?.values?.[0]);
  const work = input("focus")?.values ?? [];
  const mode = /^\d$/.test(work[0] ?? "") ? Number(work[0]) : 0;
  const when = input("when")?.values?.[0];
  check(
    minutes &&
      /^\d{1,3}$/.test(minutes) &&
      Number(minutes) >= 5 &&
      Number(minutes) <= 120,
    "Choose 5 to 120 minutes.",
  );
  check(group, "Choose players.");
  const { people, goalie } = group;
  const setup: IceSetup = {
    minutes: Number(minutes),
    people,
    goalie,
    small: mode >= 2 || work.includes("small"),
    basics: mode % 2 === 1 || work.includes("basics"),
  };
  const plan = c.practice.plan;
  if (build) {
    if (when !== undefined) {
      check(
        when === "0" ||
          iceTimes(c, -1).some((ice) => String(ice.starts_at) === when),
        "That ice time has passed.",
      );
      setup.on = Number(when);
    }
  } else if (plan?.on !== undefined) setup.on = plan.on;
  const participants =
    plan && plan.goalie === goalie
      ? plan.participants.slice(0, people).map((p) => p.id)
      : [];
  const priority = summaries.flatMap((x, i) =>
    work.includes(x.category) ? [i] : [],
  );
  if (build) c.change({ op: "build", setup, participants, priority });
  else {
    const drills = plan?.drills ?? [];
    check(
      drills.every((i) => fitsSession(i, setup)),
      "Remove drills that need a different setup first.",
    );
    c.change({ op: "edit", setup, participants, drills });
  }
  return planPage(c);
}

function namePlayers(c: Training, action: string) {
  const plan = c.practice.plan;
  check(plan, "Plan unavailable.");
  // The last part says that Share asked, and goes on to share.
  const [, rawSlot, rawPage, sharing] = c.arg.split(".");
  // Players opens the first empty place, or the last one when all are named.
  const slot = Number(
    rawSlot ?? Math.min(plan.participants.length, plan.people - 1),
  );
  check(
    Number.isInteger(slot) &&
      slot >= 0 &&
      slot < plan.people &&
      slot <= plan.participants.length,
  );
  if (action === "unnamed" || action === "picked") {
    const participants = plan.participants.map((p) => p.id);
    if (action === "unnamed") participants.length = 0;
    else {
      check(c.value, "Choose a player.");
      participants[slot] = c.value;
    }
    c.change({ op: "edit", setup: plan, participants, drills: plan.drills });
    const updated = c.practice.plan;
    if (sharing) return shareForm(c);
    if (
      action === "unnamed" ||
      !updated ||
      updated.participants.length === updated.people
    )
      return planPage(c);
    return picker(c, updated, updated.participants.length, 0);
  }
  return picker(c, plan, slot, Number(rawPage ?? 0), !!sharing);
}

export function picker(
  c: Training,
  plan: IcePlan,
  slot: number,
  requested: number,
  sharing = false,
) {
  const available = c.practice.roster.filter(
    (p) =>
      (p.id === c.practice.self?.id || p.name.trim() || p.number) &&
      !plan.participants.some((person, i) => i !== slot && p.id === person.id),
  );
  const page = Math.max(
    0,
    Math.min(requested, Math.ceil(available.length / 25) - 1),
  );
  const goal = plan.goalie && slot === 0;
  const tail = sharing ? ".s" : "";
  const title = goal
    ? sharing
      ? "Who is in net?"
      : "Choose the goalie"
    : `Choose skater ${slot + 1 - Number(plan.goalie)}`;
  const choices = available.slice(page * 25, page * 25 + 25);
  const slots = [];
  for (let n = 0; n < plan.people && n <= plan.participants.length; n++)
    if (n !== slot)
      slots.push(
        press("person", c.id("players", c.stamp(n)), {
          label:
            plan.goalie && n === 0
              ? "Goalie"
              : `Skater ${n + 1 - Number(plan.goalie)}`,
        }),
      );
  return panel(c, {
    title,
    lines: [
      // Time and size, the net's pace, then who is named.
      ...setupLines(plan).slice(
        0,
        1 + Number(plan.goalie) + Number(plan.participants.length > 0),
      ),
      choices.length ? "" : "No more teammates available",
    ],
    body: [
      choices.length > 0 &&
        pick(
          c.id("picked", c.stamp(sharing ? `${slot}.0.s` : slot)),
          title,
          choices.map((p) => ({
            label: label(p),
            value: p.id,
            note: p.id === c.practice.self?.id ? "You" : undefined,
          })),
          plan.participants[slot]?.id,
        ),
      some(
        page > 0 &&
          press(
            "newer",
            c.id("players", c.stamp(`${slot}.${page - 1}${tail}`)),
          ),
        (page + 1) * 25 < available.length &&
          press(
            "older",
            c.id("players", c.stamp(`${slot}.${page + 1}${tail}`)),
          ),
      ),
      some(
        ...slots,
        plan.participants.length > 0 &&
          press("clearnames", c.id("unnamed", c.stamp())),
      ),
    ],
    back: c.id("plan"),
    planned: true,
  });
}

/** Whom a drill of the plan is done with. */
function company(c: Training, plan: IcePlan, x: ReturnType<typeof activity>) {
  if (x.selectedCount === 1 && !x.selectedGoalie) return "alone";
  const others = plan.participants
    .map((p, n) =>
      p.id === c.practice.self?.id
        ? ""
        : `${plan.goalie && n === 0 ? "Goalie " : ""}${escapeMarkdown(label(p))}`,
    )
    .slice(0, x.selectedCount + Number(x.selectedGoalie))
    .filter(Boolean);
  return others.length ? `with ${list(others)}` : x.players;
}

/** The plan: its drills in order. `editing` is the chosen drill while the plan is being changed. */
function planPage(c: Training, editing?: number, done?: string) {
  const plan = c.practice.plan;
  const drills = plan?.drills ?? [];
  const planned = drills.map((i) =>
    activity(i, plan?.people ?? 1, plan?.goalie ?? false),
  );
  const chosen =
    editing === undefined ? -1 : Math.min(editing, drills.length - 1);
  const one = planned[chosen];
  const id = drills[chosen];
  const ice = planIce(c);
  const minutes = counted(
    planned.reduce((sum, x) => sum + x.minutes, 0),
    "minute",
  );
  const title = !drills.length
    ? "No drills planned"
    : c.staff
      ? `Group plan, ${minutes}`
      : ice
        ? `${minutes} for ${local(ice.starts_at).toLocaleString("en-US", { weekday: "long" })}`
        : `My plan, ${minutes}`;
  const more = [
    ...(drills.length
      ? [{ label: "Session timer", value: "timer" }]
      : [{ label: "Change minutes or players", value: "adjust" }]),
    ...(drills.length && !c.staff
      ? [{ label: "Log the whole session", value: "finish" }]
      : []),
    ...(plan && c.practice.roster.length
      ? [{ label: "Players", value: "players" }]
      : []),
    ...(drills.length
      ? [
          { label: "Change minutes or players", value: "adjust" },
          { label: "Ready-made plans", value: "presets" },
        ]
      : []),
    { label: "Shared plans", value: "shared" },
    ...(!c.staff ? [{ label: "Log", value: "log" }] : []),
    { label: "Library", value: "library" },
  ];
  const share =
    !!drills.length &&
    c.practice.roster.some((p) => p.id !== c.practice.self?.id);
  return panel(c, {
    title,
    done,
    lines: plan
      ? planned.map(
          (x) =>
            `**${x.title}:** ${counted(x.minutes, "minute")}, ${company(c, plan, x)}`,
        )
      : [],
    body: one
      ? [
          pick(
            c.id("planat", c.stamp()),
            "Choose a drill",
            planned.map((x, n) => ({
              label: `${n + 1}. ${x.title}`,
              value: String(n),
            })),
            String(chosen),
          ),
          some(
            chosen > 0 && press("moveup", c.id("moveup", c.stamp(chosen))),
            press("takeout", c.id("takeout", c.stamp(chosen))),
            press("adddrill", c.id("library")),
          ),
        ]
      : [
          some(
            ...(drills.length
              ? [
                  press("start", c.id("run", c.stamp(0))),
                  press("changeplan", c.id("order")),
                  share && press("sharesession", c.id("share")),
                ]
              : [
                  press("buildplan", c.id("build")),
                  press("readymade", c.id("presets")),
                ]),
          ),
          pick(c.id("more", c.stamp()), "More on this plan", [
            // Its drills come first; each opens its own page.
            ...[...new Set(drills)].slice(0, 25 - more.length).map((i) => {
              const x = planned[drills.indexOf(i)] as (typeof planned)[number];
              return {
                label: x.title,
                value: `drill:${i}.${x.selectedCount}${x.selectedGoalie ? "g" : "s"}`,
                note: counted(x.minutes, "minute"),
              };
            }),
            ...more,
          ]),
        ],
    ...(one && { back: c.id("plan"), planned: true }),
  });
}

/** The ready-made sessions, or one built afresh. */
function otherSessions(c: Training) {
  return panel(c, {
    title: "Ready-made plans",
    body: [...sessionMenu(c), some(press("buildplan", c.id("build")))],
    back: c.id("plan"),
    planned: true,
  });
}

function timer(c: Training) {
  check(c.practice.plan?.drills.length, "Plan unavailable.");
  const url = (c.open("Open plan", "plan") as { url: string }).url;
  return panel(c, {
    title: "Session timer",
    body: [some(press(c.staff ? "openplan" : "timer", url))],
    back: c.id("plan"),
    planned: true,
  });
}

/** Another drill of the plan shown, or one moved earlier or taken out. */
function reorder(c: Training, action: string) {
  const plan = c.practice.plan;
  const [rev, raw] = c.arg.split(".");
  const at = Number(action === "planat" ? c.value : raw);
  check(
    plan && rev === c.stamp() && plan.drills[at] !== undefined,
    "Your plan changed. Open it again.",
  );
  if (action === "planat") return planPage(c, at);
  const drills = [...plan.drills];
  const [moved] = drills.splice(at, 1);
  check(moved !== undefined && (action === "takeout" || at > 0));
  if (action === "moveup") drills.splice(at - 1, 0, moved);
  c.change({
    op: "edit",
    setup: plan,
    participants: plan.participants.map((p) => p.id),
    drills,
  });
  return action === "moveup"
    ? planPage(c, at - 1, "Moved up")
    : planPage(c, 0, "Taken out");
}

export function planAction(c: Training, action: string) {
  switch (action) {
    case "session":
    case "session-drill":
    case "replace":
    case "use":
      return preset(c, action);
    case "plan":
      return planPage(c);
    case "order":
      return planPage(c, 0);
    case "presets":
      return otherSessions(c);
    case "timer":
      return timer(c);
    case "planat":
    case "moveup":
    case "takeout":
      return reorder(c, action);
    case "build":
    case "adjust":
      return form(c, action === "build");
    case "built":
    case "edited":
      return setup(c, action === "built");
    case "players":
    case "unnamed":
    case "picked":
      return namePlayers(c, action);
    default:
      return sessionAction(c, action);
  }
}
