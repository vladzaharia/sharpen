import {
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import { counted } from "../../copy";
import { pick, press } from "../../discord/parts";
import { local } from "../../discord/views/private";
import { escapeMarkdown } from "../../discord-layout";
import { modalValue } from "../../discord-ui";
import type { MessageRows } from "../../protocol";
import { ratingText } from "../../training/platform";
import {
  activity,
  groupLabel,
  practiceGroupLabel,
} from "../../training/practice";
import { quickSessions } from "../../training/sessions";
import { fitsSession, goalieSessionPace } from "../../training/summary";
import { check, keyOf, select, type Training } from "./discord-controls";
import {
  drawn,
  groups,
  lesson,
  panel,
  plannedOption,
  some,
} from "./discord-library";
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
    return lesson(c, i, activity(i, people, goalie), c.id("session", index));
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
    return panel(c, {
      title: "Replace your plan?",
      lines: [
        `**${title}**`,
        ...lines,
        plan.participants.length ? "This clears your player choices." : "",
      ],
      body: [some(press("replaceplan", c.id("use", token("use"))))],
      back: c.id("session", index),
    });
  }
  const next = plan ? "replace" : "use";
  return panel(c, {
    title,
    lines,
    body: [
      pick(
        c.id("session-drill", index),
        "View a drill",
        drills.map((i) => {
          const { label, value, description } = plannedOption(i, setup);
          return { label, value, note: description };
        }),
      ),
      some(press("usesession", c.id(next, token(next)))),
      ...sessionMenu(c, index),
      some(
        press(
          "openapp",
          (c.open("Open in app", { session: index }) as { url: string }).url,
        ),
      ),
    ],
    back: c.id("plan"),
    planned: !!plan?.drills.length,
  });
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
      ...setupLines(plan).slice(0, 1 + plan.participants.length),
      choices.length ? "" : "No more teammates available",
    ],
    body: [
      choices.length > 0 &&
        pick(
          c.id("picked", c.stamp(slot)),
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
          press("newer", c.id("players", c.stamp(`${slot}.${page - 1}`))),
        (page + 1) * 25 < available.length &&
          press("older", c.id("players", c.stamp(`${slot}.${page + 1}`))),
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

/** The plan: the chosen drill's picture, one line of facts, the drills in order and what can be done with each. */
function planPage(c: Training, at = 0, done?: string) {
  const plan = c.practice.plan;
  const drills = plan?.drills ?? [];
  const chosen = Math.min(at, drills.length - 1);
  const planned = drills.map((i) =>
    activity(i, plan?.people ?? 1, plan?.goalie ?? false),
  );
  const one = planned[chosen];
  const id = drills[chosen];
  const share = plan && recipients(c, plan).length;
  const next = c.data.next;
  const minutes = plan ? counted(plan.minutes, "minute") : "";
  const title = !drills.length
    ? "No drills planned"
    : c.staff
      ? `Group plan, ${minutes}`
      : next
        ? `${minutes} for ${local(next.startsAt).toLocaleString("en-US", { weekday: "long" })}`
        : `My plan, ${minutes}`;
  const choosing = !!plan && c.practice.roster.length > 0;
  const more = [
    ...(choosing ? [{ label: "Choose players", value: "players" }] : []),
    ...(plan && !drills.length
      ? [{ label: "Change minutes or players", value: "adjust" }]
      : []),
    ...(drills.length && !c.staff
      ? [{ label: "Log the whole session", value: "finish" }]
      : []),
    ...(drills.length
      ? [{ label: "Build another session", value: "build" }]
      : []),
    { label: "Shared plans", value: "shared" },
    ...(!c.staff ? [{ label: "Training log", value: "log" }] : []),
    { label: "Drill library", value: "library" },
  ];
  const url = drills.length
    ? (c.open("Open plan", "plan") as { url: string }).url
    : "";
  return panel(c, {
    title,
    done,
    picture: one && drawn(c, one),
    lines: [
      c.staff ? escapeMarkdown(c.data.name) : "",
      plan
        ? [
            drills.length ? "" : minutes,
            practiceGroupLabel(plan),
            plan.goalie ? goalieSessionPace(drills) : "",
            ...plan.participants.flatMap((p, n) =>
              p.id === c.practice.self?.id
                ? []
                : [
                    `${plan.goalie && n === 0 ? "Goalie " : ""}${escapeMarkdown(label(p))}`,
                  ],
            ),
          ]
            .filter(Boolean)
            .join(", ")
        : "",
      ...planned.map(
        (x, n) => `${n + 1}. **${x.title}** ${counted(x.minutes, "minute")}`,
      ),
    ],
    body: [
      one &&
        pick(
          c.id("planat", c.stamp()),
          "View or change a drill",
          planned.map((x, n) => ({
            label: `${n + 1}. ${x.title}`,
            value: String(n),
          })),
          String(chosen),
        ),
      one &&
        id !== undefined &&
        some(
          press(
            "howto",
            c.id(
              "drill",
              `${id}.${one.selectedCount}${one.selectedGoalie ? "g" : "s"}`,
            ),
          ),
          chosen > 0 && press("moveup", c.id("moveup", c.stamp(chosen))),
          press("takeout", c.id("takeout", c.stamp(chosen))),
          !c.staff &&
            press(
              "logit",
              c.id(
                "single",
                c.stamp(
                  `${id}.${one.selectedCount}${one.selectedGoalie ? "g" : "s"}`,
                ),
              ),
            ),
        ),
      some(
        drills.length
          ? press("start", c.id("run", c.stamp(0)))
          : press("buildplan", c.id("build")),
        drills.length > 0 && press("changeplan", c.id("adjust")),
        !!share && press("sharesession", c.id("share")),
      ),
      url !== "" && some(press(c.staff ? "openplan" : "timer", url)),
      ...sessionMenu(c),
      pick(c.id("more", c.stamp()), "More on this plan", more),
    ],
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
