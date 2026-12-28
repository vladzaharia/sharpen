import {
  CheckboxGroupBuilder,
  LabelBuilder,
  ModalBuilder,
  RadioGroupBuilder,
  TextInputBuilder,
  UserSelectMenuBuilder,
} from "@discordjs/builders";
import {
  counted,
  FEELS,
  HOW_IT_WENT,
  LOG_NOTE_MAX,
  ONLY_YOU_SEE_IT,
} from "../../copy";
import { clock, gameDateTime } from "../../core/game-clock";
import { cut, fact, pick, press, text } from "../../discord/parts";
import { local } from "../../discord/views/private";
import { escapeMarkdown } from "../../discord-layout";
import { modalValue } from "../../discord-ui";
import { accountNames } from "../../people/facts";
import { loggedSheet } from "../../training/away/session";
import type { WorkoutLog } from "../../training/away/workout";
import {
  activity,
  groupLabel,
  practiceGroupLabel,
  turnList,
} from "../../training/practice";
import { goalieSessionPace, validSetup } from "../../training/summary";
import { elapsedSeconds } from "../../training/timing";
import { awayAction } from "./discord-away";
import { check, keyOf, type Training } from "./discord-controls";
import {
  drawn,
  groups,
  isPart,
  PARTS,
  panel,
  partWords,
  plannedOption,
  some,
  techniqueLinks,
  usClub,
} from "./discord-library";
import { picker } from "./discord-plan";
import type {
  IcePlan,
  PracticeLog,
  PracticePerson,
  SharedSkate,
} from "./practice-api";

const RUN_PARTS = ["how", "need", "watch"] as const;

export function label(p: PracticePerson) {
  const name = p.name.trim() || "Player";
  return p.number ? `${name} #${p.number}` : name;
}
const minutes = (seconds: number) =>
  counted(Math.max(1, Math.round(seconds / 60)), "minute");
function sessionTime(plan: IcePlan | PracticeLog) {
  const elapsed = "started" in plan ? elapsedSeconds(plan, plan.at) : undefined;
  return minutes(elapsed ?? plan.minutes * 60);
}
function stage(plan: IcePlan | PracticeLog, index: number) {
  return {
    people: ("counts" in plan && plan.counts?.[index]) || plan.people,
    goalie: plan.goalie,
  };
}
export function setupLines(plan: IcePlan | PracticeLog) {
  const names = "participants" in plan ? plan.participants : [];
  return [
    `${sessionTime(plan)}, ${plan.people === 1 && !("counts" in plan && plan.counts) ? "alone" : practiceGroupLabel(plan)}`,
    ...(plan.goalie ? [goalieSessionPace(plan.drills) ?? ""] : []),
    ...(names.length
      ? [
          names
            .map(
              (p, i) =>
                `${escapeMarkdown(label(p))}${plan.goalie && i === 0 ? " in net" : ""}`,
            )
            .join(", "),
        ]
      : []),
    ...plan.drills.map((id, index) => {
      const x = activity(id, stage(plan, index).people, plan.goalie);
      return `${index + 1}. ${x.title}, ${counted(x.minutes, "minute")}`;
    }),
  ];
}

/** How many teammates the plan still has room for beside the reader. */
const places = (c: Training, plan: IcePlan) => plan.people - (c.staff ? 0 : 1);

const personOf = (c: Training, discordId: string) =>
  c.sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM profiles WHERE discord_id=?",
      discordId,
    )
    .toArray()[0]?.person_id;

/** "Share the plan": whom it is with, which names the players, and a note. */
export function shareForm(c: Training) {
  const plan = c.practice.plan;
  check(plan?.drills.length, "Plan unavailable.");
  const count = places(c, plan);
  if (!count)
    return panel(c, {
      title: `Your plan is for ${groupLabel(plan.people, plan.goalie)}`,
      body: [some(press("adjust", c.id("adjust")))],
      back: c.id("plan"),
    });
  const fixed = unreachable(c, plan);
  const open = count - fixed.length;
  // Who is in net is asked before the others are.
  if (plan.goalie && !plan.participants.length)
    return picker(c, plan, 0, 0, true);
  const named = plan.participants
    .flatMap(({ id }) => {
      if (id === c.practice.self?.id) return [];
      const row = c.sql
        .exec<{ discord_id: string }>(
          "SELECT discord_id FROM profiles WHERE person_id=?",
          id,
        )
        .toArray()[0];
      return row ? [row.discord_id] : [];
    })
    .slice(0, open);
  const who = new UserSelectMenuBuilder()
    .setCustomId("who")
    .setPlaceholder("Pick a person")
    .setRequired(true)
    // Discord refuses a form with fewer people filled in than its minimum.
    .setMinValues(named.length || open || 1)
    .setMaxValues(open || 1);
  if (named.length) who.setDefaultUsers(named);
  const modal = new ModalBuilder()
    .setTitle("Share the plan")
    .setCustomId(c.id("sharing", c.stamp()))
    .addLabelComponents(
      ...(open
        ? [new LabelBuilder().setLabel("With").setUserSelectMenuComponent(who)]
        : []),
      new LabelBuilder()
        .setLabel("Note")
        .setDescription("Everybody in the plan sees it")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("note")
            .setStyle(2)
            .setRequired(false)
            .setMaxLength(200)
            .setPlaceholder("Bring a dark sweater"),
        ),
    );
  return { type: 9, data: modal.toJSON() };
}

/** Those already named whom a user picker cannot show. They keep their places. */
function unreachable(
  c: Training,
  plan: NonNullable<Training["practice"]["plan"]>,
) {
  return plan.participants.flatMap(({ id }) => {
    const shown =
      id === c.practice.self?.id
        ? !c.staff
        : c.sql.exec("SELECT 1 FROM profiles WHERE person_id=?", id).toArray()
            .length > 0;
    return shown ? [] : [id];
  });
}

function share(c: Training) {
  const plan = c.practice.plan;
  const self = c.practice.self?.id;
  check(plan?.drills.length && self, "Plan unavailable.");
  const picked = modalValue(c.context.i, "who")?.values ?? [];
  const note = modalValue(c.context.i, "note")?.value?.trim();
  const others = [...new Set(picked.map((id) => personOf(c, id)))].filter(
    (id): id is string => !!id && id !== self,
  );
  const fixed = unreachable(c, plan);
  const count = places(c, plan) - fixed.length;
  // A form opened before the plan changed says so, not how many to pick.
  check(c.arg === c.stamp(), "Your plan changed. Open it again.");
  const stranger = picked.find((id) => {
    const person = personOf(c, id);
    return !c.practice.roster.some((p) => p.id === person);
  });
  if (stranger)
    check(
      false,
      `${pickedName(c.sql, c.context.i.data, stranger)} is not on this team.`,
    );
  check(
    others.length === count && picked.length === count,
    `Choose ${counted(count, "teammate")}.`,
  );
  // Those already in the plan keep their places; the others fill the empty
  // ones, the sharer last, so that nobody else moves into net.
  const wanted = [...others, ...fixed, ...(c.staff ? [] : [self])];
  const kept = Array.from({ length: plan.people }, (_, n) => {
    const id = plan.participants[n]?.id;
    return id && wanted.includes(id) ? id : undefined;
  });
  const rest = wanted.filter((id) => !kept.includes(id));
  c.change({
    op: "share",
    participants: kept.flatMap((id) => id ?? rest.shift() ?? []),
    ...(note && { note }),
  });
  return history(c, true, 0, "Plan shared", "p");
}

/** The person's own name, else the one Discord sent with the form, else a mention. */
export function pickedName(sql: SqlStorage, data: unknown, id: string) {
  const known = accountNames(sql, [id]).get(id);
  if (known) return escapeMarkdown(known);
  const { resolved } = data as {
    resolved?: {
      users?: Record<string, { username?: string; global_name?: string }>;
      members?: Record<string, { nick?: string }>;
    };
  };
  const user = resolved?.users?.[id];
  const name =
    resolved?.members?.[id]?.nick || user?.global_name || user?.username;
  return name ? escapeMarkdown(name) : `<@${id}>`;
}

function sessionLabel(item: PracticeLog | SharedSkate) {
  return "owner" in item
    ? item.owner.trim() || "Teammate"
    : practiceGroupLabel(item);
}

/** "3 times this week", or how many are kept. */
function count(c: Training, entries: { at: number }[]) {
  const week = (at: number) => {
    const { yearOfWeek, weekOfYear } = local(at, c.zone());
    return `${yearOfWeek}-${weekOfYear}`;
  };
  const n = entries.filter((e) => week(e.at) === week(c.data.now)).length;
  return n
    ? `${counted(n, "time")} this week`
    : `${counted(entries.length, "session")} logged`;
}

/** "alone, 14 minutes, 2 drills", or who shared it. */
function iceLine(item: PracticeLog | SharedSkate) {
  const elapsed = "started" in item ? elapsedSeconds(item, item.at) : undefined;
  const who =
    "owner" in item
      ? sessionLabel(item)
      : item.people === 1 && !item.counts
        ? "alone"
        : sessionLabel(item);
  return [who, minutes(elapsed ?? item.minutes * 60), drillCount(item.drills)]
    .filter(Boolean)
    .join(", ");
}

/** A session with no drill finished says its minutes alone. */
const drillCount = (drills: number[]) =>
  drills.length ? counted(drills.length, "drill") : "";

/** A logged workout, under its own name. */
function gymLine(item: WorkoutLog) {
  const name = loggedSheet(item)?.name ?? "Workout";
  const elapsed = elapsedSeconds(item, item.at);
  return elapsed === undefined ? name : `${name}, ${minutes(elapsed)}`;
}

function history(
  c: Training,
  shared: boolean,
  requested: number,
  done?: string,
  from?: string,
) {
  const tail = from ? `_${from}` : "";
  const row = (id: string, at: number, about: string) => ({ id, at, about });
  const ice: (PracticeLog | SharedSkate)[] = shared
    ? c.practice.shared
    : c.practice.log;
  // One log: the ice and the gym, newest first.
  const gym =
    !shared && !c.staff && c.data.plus && c.data.hone
      ? (c.practice.strength?.log ?? [])
      : [];
  const entries = [
    ...ice.map((item) => row(item.id, item.at, iceLine(item))),
    ...gym.map((item) => row(item.id, item.at, gymLine(item))),
  ].sort((a, b) => b.at - a.at);
  const action = shared ? "shared" : "log";
  const page = Math.max(
    0,
    Math.min(requested, Math.ceil(entries.length / 25) - 1),
  );
  const items = entries.slice(page * 25, page * 25 + 25);
  return panel(c, {
    title: !entries.length
      ? shared
        ? "No shared plans"
        : "No sessions logged"
      : shared
        ? "Shared plans"
        : count(c, entries),
    lines: items.slice(0, 5).map((item) =>
      [
        `**${c.day(item.at)}:** ${escapeMarkdown(item.about)}`,
        // Only the reader's own log carries these. The list shows how a note
        // begins, so that five of them fit in one message; its own page has all.
        ...(shared
          ? []
          : said(
              (ice.find((x) => x.id === item.id) ?? {}) as PracticeLog,
              NOTE_START,
            )),
      ].join("\n"),
    ),
    body: [
      items.length > 0 &&
        pick(
          c.id(shared ? "skate" : "entry", tail),
          "Open one",
          items.map((item) => ({
            label: `${c.day(item.at)}, ${clock(item.at, c.zone())}`,
            note: item.about,
            value: keyOf(item.id),
          })),
        ),
      some(
        page > 0 && press("newer", c.id(action, `${page - 1}${tail}`)),
        (page + 1) * 25 < entries.length &&
          press("older", c.id(action, `${page + 1}${tail}`)),
      ),
      !shared &&
        some(
          press("logmore", c.id("library"), {
            label: entries.length ? undefined : "Log a drill",
          }),
        ),
    ],
    done,
    back: from === "p" ? c.id("plan") : c.id(),
  });
}

export const trainingLog = (c: Training) => history(c, false, 0);

/** The used ticket of a skate: how long it took, how many drills and the day. */
function usedTicket(c: Training, item: PracticeLog) {
  const [big = "", word = ""] = sessionTime(item).split(" ");
  const name = drillCount(item.drills) || "On the ice";
  return {
    face: "workout",
    alt: [`On the ice ${c.day(item.at)}`, `${big} ${word}`]
      .concat(drillCount(item.drills) || [])
      .join(", "),
    data: {
      us: usClub(c),
      name,
      big,
      word,
      day: c.weekday(item.at, false),
      date: String(gameDateTime(item.at, c.zone(item.at)).day),
      where: "On ice",
    },
  } as const;
}

function entry(c: Training, action: string) {
  const shared = !["entry", "forget", "forgot"].includes(action);
  const key = c.value && action !== "drill" ? c.value : c.arg.split(".").at(-1);
  const entries: (PracticeLog | SharedSkate)[] = shared
    ? c.practice.shared
    : c.practice.log;
  // A workout in the log opens as a workout.
  if (
    action === "entry" &&
    c.practice.strength?.log.some((w) => keyOf(w.id) === key)
  )
    return awayAction(c, "away-entry")!;
  const item = entries.find((x) => keyOf(x.id) === key);
  check(item && key, "Session unavailable.");
  const mine = "mine" in item && item.mine;
  if (action === "unshare" || action === "unshared")
    check(mine, "Session unavailable.");
  if (action === "copied" || action === "unshared" || action === "forgot") {
    const op =
      action === "copied"
        ? "copy"
        : action === "unshared"
          ? "unshare"
          : "forget";
    c.change({ op, id: item.id });
    if (op === "copy")
      return panel(c, {
        title: "My plan",
        done: "Plan copied",
        lines: setupLines(item),
        back: c.id("plan"),
        planned: true,
      });
    return history(
      c,
      shared,
      0,
      op === "unshare" ? "Sharing stopped" : "Removed from log",
    );
  }
  const lines = [
    c.day(item.at),
    "owner" in item ? `Shared by ${escapeMarkdown(sessionLabel(item))}` : "",
    "note" in item && item.note ? `**Note:** ${escapeMarkdown(item.note)}` : "",
    ...setupLines(item),
    ...(shared ? [] : said(item as PracticeLog)),
  ];
  const confirm =
    action === "copy" || action === "unshare" || action === "forget";
  const title =
    action === "copy"
      ? c.practice.plan
        ? "Replace your plan?"
        : "Copy plan?"
      : action === "unshare"
        ? "Stop sharing?"
        : action === "forget"
          ? "Remove from log?"
          : shared
            ? `${mine ? "Your" : `${escapeMarkdown(sessionLabel(item))}'s`} session, ${c.day(item.at)}`
            : `${c.day(item.at)}: ${[drillCount(item.drills), sessionTime(item)].filter(Boolean).join(", ")}`;
  const list = shared ? "shared" : "log";
  const listArg = c.arg.endsWith("_p") ? "0_p" : undefined;
  if (confirm) {
    const yes =
      action === "copy"
        ? press("copysession", c.id("copied", c.stamp(key)))
        : action === "unshare"
          ? press("stopsharing", c.id("unshared", c.stamp(key)))
          : press("forget", c.id("forgot", c.stamp(key)));
    return panel(c, {
      title,
      lines,
      body: [
        some(
          yes,
          action !== "copy" &&
            press("keepit", c.id(shared ? "skate" : "entry", key)),
        ),
      ],
      back: action === "copy" ? c.id("skate", key) : "",
    });
  }
  const alone = item.people === 1 && !("counts" in item && item.counts);
  return panel(c, {
    title,
    // The first line has said the day and whose it is.
    ...(shared
      ? { lines: lines.slice(2) }
      : {
          picture: usedTicket(c, item as PracticeLog),
          lines: [
            alone ? "" : practiceGroupLabel(item),
            ...setupLines(item).slice(1),
            ...said(item as PracticeLog),
          ],
        }),
    body: [
      ...(item.drills.length
        ? [
            pick(
              // Back from the drill returns here.
              c.id("drill", `_${shared ? "w" : "e"}${key}`),
              "Pick a drill",
              item.drills.map((i, index) => {
                const {
                  label: said,
                  value,
                  description,
                } = plannedOption(i, stage(item, index));
                return { label: said, value, note: description };
              }),
            ),
          ]
        : []),
      some(
        ...(shared
          ? [
              press("copysession", c.id("copy", key), { look: "plain" }),
              mine &&
                press("stopsharing", c.id("unshare", key), { look: "plain" }),
            ]
          : [press("forget", c.id("forget", key), { look: "plain" })]),
      ),
    ],
    back: c.id(list, listArg),
  });
}

/** "Rae passes": the drill's role, told about one person. */
function does(who: string, role: string) {
  const you = who === "you";
  if (role.endsWith(" option"))
    return `${who} ${you ? "are" : "is"} the ${role.toLowerCase()}`;
  const said = role.toLowerCase();
  return `${who} ${
    you
      ? said
      : said.replace(/^\w+|(?<= and )\w+/g, (verb) =>
          /(s|ch|sh)$/.test(verb)
            ? `${verb}es`
            : /[^aeiou]y$/.test(verb)
              ? `${verb.slice(0, -1)}ies`
              : `${verb}s`,
        )
  }`;
}

function runDrill(c: Training, swapped: boolean) {
  const plan = c.practice.plan;
  const [, at, offset, until] = c.arg.split(".");
  const index = Number(at),
    turn = Number(offset ?? 0);
  check(
    plan &&
      Number.isInteger(index) &&
      Number.isInteger(turn) &&
      c.arg.split(".")[0] === c.stamp(),
    "Your plan changed. Open it again.",
  );
  const i = plan.drills[index];
  check(i !== undefined);
  const x = activity(i, plan.people, plan.goalie);
  if (!c.staff && plan.ran !== index) c.passed(index);
  const self = c.staff ? undefined : c.practice.self?.id;
  const names = Array.from({ length: plan.people }, (_, n) => {
    const p = plan.participants[n];
    if (p ? p.id === self : !c.staff && plan.people === 1) return "you";
    if (p) return escapeMarkdown(p.name.trim() || label(p));
    // The drill's own letters stand for whoever has no name.
    return plan.goalie && n === 0 ? "the goalie" : "";
  });
  const goalie = plan.goalie ? names.shift() : undefined;
  // The reader is told last: "Rae passes, you skate".
  const now = turnList(x, names, turn)
    .sort((a, b) => Number(a.name === "you") - Number(b.name === "you"))
    .map((t) => does(t.name || t.letter, t.role))
    .join(", ");
  const end = until ? Number.parseInt(until, 36) : c.data.now + x.minutes * 60;
  check(Number.isSafeInteger(end) && end > 0);
  const last = index + 1 === plan.drills.length;
  const following = plan.drills[index + 1];
  const state = c.stamp(`${index}.${turn}.${end.toString(36)}`);
  const part = c.value && isPart(c.value) ? c.value : undefined;
  return panel(c, {
    title: `Drill ${index + 1} of ${plan.drills.length}: ${x.title}`,
    done: swapped ? "Swapped" : undefined,
    picture: drawn(c, x, i),
    lines: [
      fact("clock", "Until", `${c.time(end)}, <t:${end}:R>`),
      goalie && goalie !== "the goalie" ? `**In net:** ${goalie}` : "",
      now ? fact("people", "Now", now) : "",
      following === undefined
        ? ""
        : `**Then:** ${activity(following, plan.people, plan.goalie).title}`,
    ],
    body: [
      part && text(partWords(i, x, part)),
      part === "watch" &&
        some(
          c.open("Animated lesson", {
            drill: i,
            group: `${x.selectedCount}${x.selectedGoalie ? "g" : "s"}`,
          }),
          ...techniqueLinks(i, x),
        ),
      some(
        last
          ? !c.staff && press("logit", c.id("complete", c.stamp()))
          : press("nextdrill", c.id("run", c.stamp(index + 1))),
        names.length === 2 &&
          names.some(Boolean) &&
          !x.parallel &&
          x.roles.length > 0 &&
          press(
            "rotate",
            c.id(
              "run",
              c.stamp(
                `${index}.${(turn + 1) % names.length}.${end.toString(36)}`,
              ),
            ),
          ),
        press("endit", c.id("plan"), { label: "End it" }),
      ),
      pick(
        c.id("runpart", state),
        "More on this drill",
        RUN_PARTS.map((key) => ({ label: PARTS[key], value: key })),
        part,
      ),
    ],
  });
}

/** Ask before one drill goes into the log, from the drill's own select. */
export const logDrill = (c: Training, arg: string, from: string) =>
  finish(c, "single", arg, from);

function finish(c: Training, action: string, arg = c.arg, from = "") {
  const [, raw, size] = arg.split(".");
  const group = groups.find((g) => g.value === size);
  const part = Number(raw);
  const plan = c.practice.plan;
  const session =
    raw === undefined
      ? plan
      : group && validSetup(part, group.people, group.goalie)
        ? { people: group.people, goalie: group.goalie, drills: [part] }
        : null;
  check(session?.drills.length, "Choose a drill first.");
  const { people, goalie, drills } = session;
  // The whole plan is logged from its form; nothing is kept before it is sent.
  if (raw === undefined) {
    // A button pressed again after the session was logged says so.
    check(
      action !== "complete" || arg === c.stamp(),
      "Your plan changed. Open it again.",
    );
    // "complete" is the last running drill's own button: all were done.
    return logForm(c, drills, action === "complete" ? undefined : plan?.ran);
  }
  if (action === "complete") {
    c.change({ op: "complete", people, goalie, drills });
    return history(c, false, 0, `${c.weekday(c.data.now)} is logged`, "p");
  }
  return panel(c, {
    title: "Log drill?",
    lines: [
      groupLabel(people, goalie),
      ...drills.map((i) => activity(i, people, goalie).title),
    ],
    body: [some(press("confirmlog", c.id("complete", arg)))],
    // One drill is logged from its own page, which Back returns to.
    back: c.id("drill", `${raw}.${size}${from && `_${from}`}`),
  });
}

/** "Log it": the plan's drills, those done checked. */
function logForm(c: Training, drills: number[], ran = drills.length) {
  const plan = c.practice.plan as IcePlan;
  const modal = new ModalBuilder()
    .setTitle("Log it")
    .setCustomId(c.id("logged", c.stamp()));
  // A checkbox group holds ten, and a form five fields: the longest plan
  // takes three, which leaves room for the two below.
  for (let at = 0; at < drills.length; at += 10)
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel(at ? "And" : "What you did")
        .setCheckboxGroupComponent(
          new CheckboxGroupBuilder()
            .setCustomId(`done${at}`)
            .setRequired(false)
            .setMinValues(0)
            .addOptions(
              drills.slice(at, at + 10).map((i, n) => ({
                label: cut(activity(i, plan.people, plan.goalie).title, 100),
                value: String(i),
                default: at + n < ran,
              })),
            ),
        ),
    );
  modal.addLabelComponents(
    new LabelBuilder().setLabel(HOW_IT_WENT).setRadioGroupComponent(
      new RadioGroupBuilder()
        .setCustomId("feel")
        .setRequired(false)
        .addOptions(
          ([3, 2, 1] as const).map((n) => ({
            label: FEELS[n],
            value: String(n),
          })),
        ),
    ),
    new LabelBuilder()
      .setLabel("Note")
      .setDescription(ONLY_YOU_SEE_IT)
      .setTextInputComponent(
        new TextInputBuilder()
          .setCustomId("note")
          .setStyle(2)
          .setMaxLength(LOG_NOTE_MAX)
          .setRequired(false),
      ),
  );
  return { type: 9, data: modal.toJSON() };
}

/** How much of a note the list of sessions shows. */
const NOTE_START = 100;

/** What the owner said of a logged session, for their own private message. */
function said({ feel, note = "" }: PracticeLog, most = LOG_NOTE_MAX) {
  const text = [...note];
  return [
    feel ? `**${HOW_IT_WENT}:** ${FEELS[feel]}` : "",
    text.length
      ? `**Note:** ${escapeMarkdown(text.slice(0, most).join("").trim())}${text.length > most ? "…" : ""}`
      : "",
  ].filter(Boolean);
}

function logged(c: Training) {
  const plan = c.practice.plan;
  check(plan && c.arg === c.stamp(), "Your plan changed. Open it again.");
  const picked = plan.drills.flatMap(
    (_, n) => modalValue(c.context.i, `done${n * 10}`)?.values ?? [],
  );
  const drills = plan.drills.filter((i) => picked.includes(String(i)));
  check(drills.length, "Choose what you did.");
  const { people, goalie } = plan;
  const feel = Number(modalValue(c.context.i, "feel")?.value) || undefined;
  const note = modalValue(c.context.i, "note")?.value;
  c.change({
    op: "complete",
    people,
    goalie,
    drills,
    feel: feel as PracticeLog["feel"],
    note,
  });
  return history(c, false, 0, `${c.weekday(c.data.now)} is logged`, "p");
}

export function sessionAction(c: Training, action: string) {
  switch (action) {
    case "shared":
    case "log": {
      // "2_p": the page, and that the list was opened from the plan.
      const [page, from] = c.arg.split("_");
      return history(
        c,
        action === "shared",
        Number(page) || 0,
        undefined,
        from,
      );
    }
    // "share-yes" is the confirm of an earlier message.
    case "share":
    case "share-yes":
      return shareForm(c);
    case "sharing":
      return share(c);
    case "entry":
    case "skate":
    case "copy":
    case "copied":
    case "unshare":
    case "unshared":
    case "forget":
    case "forgot":
      return entry(c, action);
    case "single":
    case "finish":
    case "complete":
      return finish(c, action);
    case "logged":
      return logged(c);
    case "run":
    case "runpart":
      return runDrill(c, action === "run" && c.arg.split(".").length > 2);
    default:
      return undefined;
  }
}
