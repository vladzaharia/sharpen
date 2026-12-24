import { counted } from "../../copy";
import { clock, dayLabel } from "../../core/game-clock";
import { escapeMarkdown } from "../../discord-layout";
import type { MessageRows } from "../../protocol";
import {
  activity,
  groupLabel,
  practiceGroupLabel,
  turnList,
} from "../../training/practice";
import { goalieSessionPace, validSetup } from "../../training/summary";
import { elapsedSeconds } from "../../training/timing";
import { check, keyOf, row, type Training } from "./discord-controls";
import {
  groups,
  lessonLines,
  lessonLinks,
  plannedOption,
} from "./discord-library";
import type {
  IcePlan,
  PracticeLog,
  PracticePerson,
  SharedSkate,
} from "./practice-api";

export function label(p: PracticePerson) {
  const name = p.name.trim() || "Player";
  return p.number ? `${name} · #${p.number}` : name;
}
function sessionTime(plan: IcePlan | PracticeLog) {
  const elapsed = "started" in plan ? elapsedSeconds(plan, plan.at) : undefined;
  return elapsed === undefined
    ? `${plan.minutes} min`
    : `${Math.floor(elapsed / 60)} min ${elapsed % 60}s`;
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
    `${sessionTime(plan)} · ${practiceGroupLabel(plan)}`,
    ...(plan.goalie ? [goalieSessionPace(plan.drills) ?? ""] : []),
    ...names.map(
      (p, i) =>
        `${plan.goalie && i === 0 ? "Goalie" : "Skater"} · ${escapeMarkdown(label(p))}`,
    ),
    ...plan.drills.map((id, index) => {
      const x = activity(id, stage(plan, index).people, plan.goalie);
      return `${index + 1}. ${x.title} · ${x.minutes} min`;
    }),
  ];
}

export function recipients(c: Training, plan: IcePlan) {
  const self = c.practice.self;
  const all = plan.participants;
  if (
    !self ||
    !plan.drills.length ||
    all.length !== plan.people ||
    (!c.staff && !all.some((p) => p.id === self.id))
  )
    return [];
  return all.filter((p) => p.id !== self.id);
}

function share(c: Training, confirm: boolean) {
  const plan = c.practice.plan;
  check(plan, "Plan unavailable.");
  const audience = recipients(c, plan);
  check(audience.length, "Choose your teammates first.");
  const arg = c.stamp(keyOf([plan, c.practice.self?.id]));
  if (confirm) {
    check(c.arg === arg, "Your group changed. Review the plan again.");
    c.change({ op: "share" });
    return history(c, true, 0);
  }
  return c.page(
    "Share session?",
    [
      `${audience.map((p) => escapeMarkdown(label(p))).join(", ")} will see the players, drills and timing.`,
      ...setupLines(plan),
    ],
    [row(c.button("share-yes", "Share session", arg, 1), c.plan)],
  );
}

function sessionLabel(item: PracticeLog | SharedSkate) {
  return "owner" in item
    ? item.owner.trim() || "Teammate"
    : practiceGroupLabel(item);
}

function history(c: Training, shared: boolean, requested: number) {
  const entries: (PracticeLog | SharedSkate)[] = shared
    ? c.practice.shared
    : c.practice.log;
  const action = shared ? "shared" : "log";
  const page = Math.max(
    0,
    Math.min(requested, Math.ceil(entries.length / 25) - 1),
  );
  const items = entries.slice(page * 25, page * 25 + 25);
  const rows: MessageRows = [];
  if (items.length)
    rows.push(
      c.select(
        shared ? "skate" : "entry",
        "Choose a session",
        items.map((item) => ({
          label: sessionLabel(item),
          description: `${dayLabel(item.at, Date.now() / 1000)} ${clock(item.at)} · ${sessionTime(item)} · ${counted(item.drills.length, "drill")}`,
          value: keyOf(item.id),
        })),
      ),
    );
  rows.push(
    row(
      ...(page > 0 ? [c.button(action, "Previous", page - 1)] : []),
      ...((page + 1) * 25 < entries.length
        ? [c.button(action, "Next", page + 1)]
        : []),
      c.plan,
      c.home,
    ),
  );
  return c.page(
    shared ? "Shared plans" : "Training log",
    items.length
      ? items.map(
          (item) =>
            `<t:${item.at}:f> · ${escapeMarkdown(sessionLabel(item))} · ${sessionTime(item)} · ${counted(item.drills.length, "drill")}`,
        )
      : [shared ? "No shared plans" : "No sessions logged"],
    rows,
  );
}

function entry(c: Training, action: string) {
  const shared = !["entry", "forget", "forgot"].includes(action);
  const key = c.value ?? c.arg.split(".").at(-1);
  const entries: (PracticeLog | SharedSkate)[] = shared
    ? c.practice.shared
    : c.practice.log;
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
      return c.page("Session copied", setupLines(item), [row(c.plan, c.home)]);
    return history(c, shared, 0);
  }
  const lines = [
    `<t:${item.at}:f>`,
    "owner" in item ? `Shared by ${escapeMarkdown(sessionLabel(item))}` : "",
    ...setupLines(item),
  ];
  const confirm =
    action === "copy" || action === "unshare" || action === "forget";
  const title =
    action === "copy"
      ? c.practice.plan
        ? "Replace your plan?"
        : "Copy session?"
      : action === "unshare"
        ? "Stop sharing?"
        : action === "forget"
          ? "Forget session?"
          : shared
            ? "Shared session"
            : "Completed session";
  const rows: MessageRows = [];
  if (confirm) {
    const yes =
      action === "copy"
        ? c.button("copied", "Copy session", c.stamp(key), 1)
        : action === "unshare"
          ? c.button("unshared", "Stop sharing", c.stamp(key), 4)
          : c.button("forgot", "Forget session", c.stamp(key), 4);
    rows.push(row(yes, c.button(shared ? "skate" : "entry", "Back", key)));
  } else {
    rows.push(
      c.select(
        "drill",
        "Choose a drill",
        item.drills.map((i, index) => plannedOption(i, stage(item, index))),
      ),
    );
    rows.push(
      row(
        ...(shared
          ? [
              c.button("copy", "Copy session", key),
              ...(mine ? [c.button("unshare", "Stop sharing", key)] : []),
            ]
          : [c.button("forget", "Forget session", key)]),
        c.button(
          shared ? "shared" : "log",
          shared ? "Shared plans" : "Training log",
        ),
        c.plan,
      ),
    );
  }
  return c.page(title, lines, rows);
}

function runDrill(c: Training) {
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
  const names = Array.from({ length: plan.people }, (_, n) => {
    const p = plan.participants[n];
    return p
      ? escapeMarkdown(label(p))
      : plan.goalie && n === 0
        ? "Goalie"
        : `Skater ${n + 1 - Number(plan.goalie)}`;
  });
  const goalie = plan.goalie ? names.shift() : undefined;
  const rotation = turnList(x, names, turn);
  const end = until ? Number.parseInt(until, 36) : c.data.now + x.minutes * 60;
  check(Number.isSafeInteger(end) && end > 0);
  const last = index + 1 === plan.drills.length;
  const advance = last
    ? c.staff
      ? []
      : [c.button("complete", "Complete session", c.stamp(), 1)]
    : [
        c.button(
          "run",
          c.staff ? "Next drill" : "Complete drill",
          c.stamp(index + 1),
          1,
        ),
      ];
  const lines = [
    `Drill ${index + 1} of ${plan.drills.length} · Finish <t:${end}:R>`,
    goalie ? `In net · ${goalie}` : "",
    ...rotation.map(
      (t) => `${t.letter ? `${t.letter} · ` : ""}${t.name} · ${t.role}`,
    ),
    ...lessonLines(i, x),
  ];
  return c.page(x.title, lines, [
    row(
      ...advance,
      ...(names.length > 1 && !x.parallel && x.roles.length
        ? [
            c.button(
              "run",
              "Rotate",
              c.stamp(
                `${index}.${(turn + 1) % names.length}.${end.toString(36)}`,
              ),
            ),
          ]
        : []),
      c.plan,
    ),
    lessonLinks(c, i, x),
  ]);
}

function finish(c: Training, action: string) {
  const [, raw, size] = c.arg.split(".");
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
  if (action === "complete") {
    c.change({ op: "complete", people, goalie, drills });
    return history(c, false, 0);
  }
  return c.page(
    raw === undefined ? "Log session?" : "Log drill?",
    [
      groupLabel(people, goalie),
      ...drills.map((i) => activity(i, people, goalie).title),
    ],
    [row(c.button("complete", "Confirm completion", c.arg, 1), c.plan)],
  );
}

export function sessionAction(c: Training, action: string) {
  switch (action) {
    case "shared":
    case "log":
      return history(c, action === "shared", Number(c.arg) || 0);
    case "share":
    case "share-yes":
      return share(c, action === "share-yes");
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
    case "run":
      return runDrill(c);
    default:
      return undefined;
  }
}
