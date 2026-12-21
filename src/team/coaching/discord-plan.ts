import {
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import { modalValue } from "../../discord-ui";
import type { MessageRows } from "../../protocol";
import { ratingText } from "../../training/platform";
import { activity, groupLabel } from "../../training/practice";
import { quickSessions } from "../../training/sessions";
import { fitsSession, goalieSessionPace } from "../../training/summary";
import { check, keyOf, row, select, type Training } from "./discord-controls";
import { groups, lesson, plannedOption } from "./discord-library";
import {
  label,
  recipients,
  sessionAction,
  setupLines,
} from "./discord-sessions";
import { guidedSession } from "./lesson-links";
import type { IcePlan, IceSetup } from "./practice-api";

const focus = ["All skills", "Basics", "Small area", "Small area basics"];

export function sessionMenu(
  c: Training,
  current?: number | string,
  goalie?: boolean,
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
            `${setup.minutes} min`,
            groupLabel(setup.people, setup.goalie),
            setup.goalie && goalieSessionPace(drills),
            ratingText(rating),
          ]
            .filter(Boolean)
            .join(" · "),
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
        i ? `more${i}` : "",
      ),
    );
  return rows;
}

function preset(c: Training, action: string) {
  const stamped = action === "use" || action === "replace";
  const selecting =
    action === "session-drill" ||
    (action === "session" && c.value !== undefined);
  const raw = stamped
    ? c.arg.split(".")[1]
    : action === "session"
      ? (c.value ?? c.arg)
      : c.arg;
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
    return lesson(
      c,
      i,
      activity(i, people, goalie),
      c.button("session", "Back to session", index),
    );
  }
  const { plan } = c.practice;
  const { teamId, userId, personId, staff } = c.actor;
  // Only a first plan or an explicit replacement confirmation issues a save.
  const token = (step: string) =>
    c.stamp(
      `${index}.${keyOf([step, teamId, userId, personId, staff, session, plan])}`,
    );
  if (action === "use") {
    c.change({ op: "edit", setup, drills, participants: [] }, token("use"));
    return planPage(c);
  }
  const lines = setupLines({ ...setup, drills, participants: [] });
  lines.splice(
    1,
    0,
    ratingText(session.rating),
    `Warm-up and resets · ${minutes - work} min`,
  );
  if (action === "replace") {
    check(
      plan && c.arg === token("replace"),
      "Your plan changed. Open it again.",
    );
    return c.page(
      "Replace your plan?",
      [
        `**${title}**`,
        ...lines,
        plan.participants.length ? "This clears your player choices." : "",
      ],
      [
        row(
          c.button("use", "Replace plan", token("use"), 4),
          c.button("session", "Back", index),
        ),
      ],
    );
  }
  const next = plan ? "replace" : "use";
  return c.page(title, lines, [
    c.select(
      "session-drill",
      "View a drill",
      drills.map((i) => plannedOption(i, setup)),
      index,
    ),
    row(c.button(next, "Use session", token(next), 1), c.plan, c.home),
    ...sessionMenu(c, index),
    row(c.open("Open in app", { session: index })),
  ]);
}

function form(c: Training, build: boolean) {
  const plan = c.practice.plan;
  const people = plan?.people ?? (c.staff ? 3 : 1);
  const mode = Number(plan?.basics ?? false) + Number(plan?.small ?? false) * 2;
  const title = build
    ? plan?.drills.length
      ? "Rebuild session"
      : "Build session"
    : "Adjust plan";
  const modal = new ModalBuilder()
    .setTitle(title)
    .setCustomId(c.id(build ? "built" : "edited", c.stamp()))
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Minutes including warm-up")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("minutes")
            .setStyle(1)
            .setRequired(true)
            .setMaxLength(3)
            .setValue(String(plan?.minutes ?? 30)),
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
      new LabelBuilder().setLabel("Focus").setStringSelectMenuComponent(
        select(
          "focus",
          "Focus",
          focus.map((label, i) => ({
            label,
            value: String(i),
            default: i === mode,
          })),
        ),
      ),
    );
  return { type: 9, data: modal.toJSON() };
}

function setup(c: Training, build: boolean) {
  const input = (name: string) => modalValue(c.context.i, name);
  const minutes = input("minutes")?.value?.trim();
  const group = groups.find((g) => g.value === input("group")?.values?.[0]);
  const mode = Number(input("focus")?.values?.[0]);
  check(
    minutes &&
      /^\d{1,3}$/.test(minutes) &&
      Number(minutes) >= 5 &&
      Number(minutes) <= 120,
    "Choose 5 to 120 minutes.",
  );
  check(group && focus[mode], "Choose players and a focus.");
  const { people, goalie } = group;
  const setup: IceSetup = {
    minutes: Number(minutes),
    people,
    goalie,
    small: mode >= 2,
    basics: mode % 2 === 1,
  };
  const plan = c.practice.plan;
  const participants =
    plan && plan.goalie === goalie
      ? plan.participants.slice(0, people).map((p) => p.id)
      : [];
  if (build) c.change({ op: "build", setup, participants });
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
  const [, rawSlot, rawPage] = c.arg.split(".");
  const slot = Number(rawSlot ?? 0);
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
    if (
      action === "unnamed" ||
      !updated ||
      updated.participants.length === updated.people
    )
      return planPage(c);
    return picker(c, updated, updated.participants.length, 0);
  }
  return picker(c, plan, slot, Number(rawPage ?? 0));
}

function picker(c: Training, plan: IcePlan, slot: number, requested: number) {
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
  const title = goal
    ? "Choose the goalie"
    : `Choose skater ${slot + 1 - Number(plan.goalie)}`;
  const choices = available.slice(page * 25, page * 25 + 25);
  const rows: MessageRows = [];
  if (choices.length)
    rows.push(
      c.select(
        "picked",
        title,
        choices.map((p) => ({
          label: label(p),
          value: p.id,
          default: plan.participants[slot]?.id === p.id,
          ...(p.id === c.practice.self?.id ? { description: "You" } : {}),
        })),
        c.stamp(slot),
      ),
    );
  const nav = [];
  if (page > 0)
    nav.push(c.button("players", "Previous", c.stamp(`${slot}.${page - 1}`)));
  if ((page + 1) * 25 < available.length)
    nav.push(c.button("players", "Next", c.stamp(`${slot}.${page + 1}`)));
  if (nav.length) rows.push(row(...nav));
  const slots = [];
  for (let n = 0; n < plan.people && n <= plan.participants.length; n++) {
    if (n !== slot)
      slots.push(
        c.button(
          "players",
          plan.goalie && n === 0
            ? "Goalie"
            : `Skater ${n + 1 - Number(plan.goalie)}`,
          c.stamp(n),
        ),
      );
  }
  rows.push(
    row(
      ...slots,
      ...(plan.participants.length
        ? [c.button("unnamed", "Clear names", c.stamp())]
        : []),
      c.plan,
    ),
  );
  return c.page(
    title,
    [
      ...setupLines(plan).slice(0, 1 + plan.participants.length),
      choices.length ? "" : "No more teammates available",
    ],
    rows,
  );
}

function planPage(c: Training) {
  const plan = c.practice.plan;
  const active = plan && plan.drills.length > 0;
  const rows: MessageRows = sessionMenu(c);
  if (active) {
    rows.push(
      c.select(
        "drill",
        "View or remove a drill",
        plan.drills.map((i) => plannedOption(i, plan)),
      ),
    );
    rows.push(
      row(
        c.button("run", "Start session", c.stamp(0), 1),
        ...(!c.staff ? [c.button("finish", "Log session", c.stamp())] : []),
      ),
    );
  }
  rows.push(
    row(
      c.button(
        "build",
        active ? "Rebuild session" : "Build session",
        "",
        active ? 2 : 1,
      ),
      c.button("adjust", "Adjust plan"),
      ...(plan && c.practice.roster.length
        ? [
            c.button(
              "players",
              "Choose players",
              c.stamp(
                plan.participants.length < plan.people
                  ? plan.participants.length
                  : 0,
              ),
            ),
          ]
        : []),
    ),
  );
  const share = plan && recipients(c, plan).length;
  rows.push(
    row(
      ...(share ? [c.button("share", "Share session")] : []),
      c.button("shared", "Shared plans"),
      ...(!c.staff ? [c.button("log", "Training log")] : []),
    ),
  );
  rows.push(
    row(
      c.button("library", "Drill library"),
      c.home,
      ...(active
        ? [c.open(c.staff ? "Open plan" : "Session timer", "plan")]
        : []),
    ),
  );
  return c.page(
    c.staff ? "Group plan" : "My plan",
    [...(plan ? setupLines(plan) : []), active ? "" : "No drills planned"],
    rows,
  );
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
