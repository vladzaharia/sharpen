import {
  ALL_DATES,
  counted,
  DONE_TODAY,
  EVERY_STEP_DONE,
  marksSteps,
  PICK_STEP,
  POSITION_CHANGED,
  STEP_DONE,
  STEPS,
  SUGGESTED_STEP,
  TRAINING_TITLES,
} from "../../copy";
import { dayLabel } from "../../core/game-clock";
import { pick, press } from "../../discord/parts";
import { escapeMarkdown } from "../../discord-layout";
import type { MessageRows } from "../../protocol";
import { exercise } from "../../training/away/session";
import { previewDrill } from "../../training/practice";
import { relatedSkill, skills, stages } from "../../training/skills";
import { check, keyOf, row, type Training } from "./discord-controls";
import { recordingFocus, scrimmageCoaching } from "./discord-focus";
import { drillLinks, observation } from "./discord-game";
import { drillOption, lesson, panel, some } from "./discord-library";
import { lineup } from "./discord-lineup";
import { sessionMenu } from "./discord-plan";
import { rateRow } from "./discord-rate";
import { scrimmageAction } from "./discord-scrimmages";
import { topicLesson } from "./lessons";
import {
  clipSources,
  lessons,
  profiles,
  recordingDates,
  sample,
  trainingPosition,
} from "./practice-reads";
import { stepKey } from "./rating-types";
import { comparisonGames, count, sampleLabel } from "./reads";
import {
  before,
  isAhead,
  namedStep,
  opened,
  rivers,
  standingAt,
  suggested,
} from "./rivers";
import { stepCard, stepPlace } from "./step-card";
import { topics } from "./topics";

/** The https address of a link to the site. */
const address = (link: object) => (link as { url: string }).url;

type Role = "skater" | "goalie";

/** The list's way back to the suggested step, as older messages send it. */
const SUGGESTED = "suggested";

/** The place the player's steps are read at, and what they have marked done.
 * With no place in a lineup, the step in hand says which, else the newest done
 * step that only one skater place has. */
const standing = (c: Training, role: Role, id = c.practice.goals?.[role]) => ({
  at: standingAt(stepPlace(c.data, role), id, c.practice.steps).at,
  done: c.practice.steps ?? {},
});

function skillPlan(
  c: Training,
  role: Role,
  {
    empty,
    stream,
    note = "",
  }: { empty?: boolean; stream?: string; note?: string } = {},
) {
  check(!c.staff && c.data.hone && c.data.plus);
  const kept = c.kept?.subject;
  const card = stepCard(
    { ...c.data, practice: c.practice },
    role,
    kept?.kind === "step" ? kept : undefined,
  );
  const { at, done: marked } = standing(c, role);
  const streams = rivers(at, marked);
  const shown =
    streams.find((s) => s.id === stream) ??
    (card &&
      (streams.find((s) => s.steps.some((r) => r.step.id === card.step.id)) ??
        streams.find((s) => s.id === card.step.stream))) ??
    streams[0];
  check(shown);
  const list = [
    pick(
      c.id("stepstream", role),
      "Stream",
      streams.map((s) => ({
        label: s.name,
        value: s.id,
        note: `${s.done} of ${s.steps.length}`,
      })),
      shown.id,
    ),
    pick(
      c.id("goal", c.stamp(role)),
      PICK_STEP,
      [
        ...(card
          ? [
              {
                label: SUGGESTED_STEP,
                value: SUGGESTED,
                note: suggested(at, marked)?.name,
              },
            ]
          : []),
        ...shown.steps.map(({ step: s, state }) => ({
          label: s.name,
          value: s.id,
          note:
            state === "done"
              ? STEP_DONE
              : state === "ahead"
                ? marksSteps(before(s.id, at, marked).length)
                : s.cue,
        })),
      ],
      card && (card.why ? card.step.id : SUGGESTED),
    ),
  ];
  const reviews = some(
    ...(empty && role === c.practice.position ? c.switchReviews() : []),
  );
  const back = c.id(role === "goalie" ? "goalies" : "skills");
  // Every step is done and none is picked: the list is what is left to offer.
  if (!card)
    return panel(c, {
      title: STEPS,
      lines: [note, EVERY_STEP_DONE],
      body: [...list, reviews],
      back,
    });
  const { step, x, drill, detail } = card;
  const mark =
    marked[step.id] !== undefined
      ? "stepundo"
      : isAhead(step.id, at, marked)
        ? "stepahead"
        : "stepdone";
  const move = exercise(card.exercise.id);
  const all = relatedSkill(drill.i, role === "goalie");
  const done = (on: boolean) => (on ? `, ${DONE_TODAY.toLowerCase()}` : "");
  return panel(c, {
    title: step.name,
    lines: [
      note,
      empty
        ? role === "goalie"
          ? "No goalie footage reviewed"
          : "No observations yet"
        : "",
      `**Next:** ${step.cue} ${step.question}`,
      `**On ice:** ${x.title}, ${counted(x.minutes, "minute")}, ${x.players}${done(drill.done)}`,
      move ? `**Off the ice:** ${move.title}${done(card.exercise.done)}` : "",
    ],
    body: [
      ...rateRow(c, stepKey(step.id, drill.id), role === "goalie" ? "g" : "s"),
      ...list,
      some(
        press(
          mark,
          // Start here on the card only asks, so it needs no revision.
          c.id(
            mark,
            mark === "stepahead"
              ? `${role}.${step.id}`
              : c.stamp(`${role}.${step.id}`),
          ),
        ),
      ),
      // The skill's page has its drills and its off-ice exercise.
      some(
        all
          ? press("alldrills", c.id("skill", all.id))
          : press(
              "opendrill",
              c.id(
                "drill",
                `${drill.i}.${detail}_${role === "goalie" ? "n" : "k"}`,
              ),
            ),
      ),
      reviews,
    ],
    back,
  });
}

/** Said before a step that is ahead is started: it marks what comes before. */
function startHere(c: Training, role: Role, id: string) {
  const { at, done } = standing(c, role, id);
  const step = namedStep(id, role === "goalie");
  check(step);
  return panel(c, {
    title: step.name,
    lines: [`This ${marksSteps(before(id, at, done).length).toLowerCase()}`],
    body: [
      some(press("stepstart", c.id("stepstart", c.stamp(`${role}.${id}`)))),
    ],
    back: c.id("develop", role),
  });
}

/** What to go on with: what the step opened, then the other streams. */
function stepDone(c: Training, role: Role, id: string) {
  const { at, done } = standing(c, role, id);
  const step = namedStep(id, role === "goalie");
  check(step);
  const streams = rivers(at, done);
  const nameOf = (stream: string) =>
    streams.find((s) => s.id === stream)?.name ?? "";
  const next = [
    ...opened(id, at, done),
    ...streams
      .filter((s) => s.id !== step.stream)
      .flatMap((s) => s.steps)
      .flatMap((r) => (r.state === "open" ? [r.step] : [])),
  ];
  const choices = [...new Set(next)].slice(0, 25);
  return panel(c, {
    title: step.name,
    lines: [suggested(at, done) ? STEP_DONE : EVERY_STEP_DONE],
    body: [
      ...(choices.length
        ? [
            pick(
              c.id("goal", c.stamp(role)),
              PICK_STEP,
              choices.map((s) => ({
                label: s.name,
                value: s.id,
                note: nameOf(s.stream),
              })),
            ),
          ]
        : []),
      some(press("stepundo", c.id("stepundo", c.stamp(`${role}.${id}`)))),
    ],
    back: c.id("develop", role),
  });
}

function skillMenu(c: Training, goalie: boolean) {
  const paths = skills.filter((p) => p.goalie === goalie);
  const groups = [];
  for (let i = 0; i < paths.length; i += 20) {
    const group = paths.slice(i, i + 20);
    groups.push(
      pick(
        c.id("skill", i || ""),
        i === 0 ? "Pick a skill" : `Skills ${i + 1} to ${i + group.length}`,
        group.map((p) => ({
          label: p.title,
          value: p.id,
          note: counted(p.steps.length, "drill"),
        })),
      ),
    );
  }
  const plus = c.data.hone && c.data.plus;
  const group = goalie ? "goalie" : "skater";
  return panel(c, {
    title: goalie ? "Goaltending" : TRAINING_TITLES.onice,
    body: [
      ...groups,
      ...sessionMenu(c, undefined, goalie, goalie ? "_n" : "_k"),
      some(
        plus &&
          press("coachhome", c.id("coaching", goalie ? "g" : ""), {
            label: goalie ? "Goalie coaching" : undefined,
          }),
        plus && !c.staff && press("trainaway", c.id("away", group)),
        plus && !c.staff && press("skillplan", c.id("develop", group)),
        press("library", c.id("library", goalie ? "g" : "s")),
      ),
    ],
    planned: true,
  });
}

function path(c: Training, drill: boolean) {
  const p = skills.find((p) => p.id === (drill ? c.arg : (c.value ?? c.arg)));
  check(p);
  const steps = stages(p).flatMap((s) => {
    const x = previewDrill(s.i, s);
    return x ? [{ i: s.i, x, option: drillOption(s.i, x) }] : [];
  });
  if (drill) {
    const step = steps.find(({ option }) => option.value === c.value);
    check(step, "Drill unavailable.");
    return lesson(c, step.i, step.x, `q${p.id}`);
  }
  const moves = steps.map(({ option }) => option);
  const offIce = !c.staff && c.data.hone && c.data.plus && exercise(p.away);
  return panel(c, {
    title: p.title,
    lines: [
      p.cue,
      ...moves.map((x, i) => `${i + 1}. ${x.label}, ${x.description}`),
      offIce ? `**Off the ice:** ${offIce.title}` : "",
    ],
    body: [
      c.select("skill-drill", "Practice a drill", moves, p.id),
      some(offIce && press("trainaway", c.id("away-show", offIce.id))),
    ],
    back: c.id(p.goalie ? "goalies" : "skills"),
  });
}

type Profile = ReturnType<typeof profiles>[number];

function reportMenu(
  c: Training,
  all: Profile[],
  prefix: string,
  target?: Profile,
) {
  const rows: MessageRows = [];
  for (let i = 0; i < all.length; i += 25) {
    const part = all.slice(i, i + 25);
    rows.push(
      c.select(
        "coach-person",
        all.length <= 25
          ? "Pick a report"
          : `Reports ${i + 1} to ${i + part.length}`,
        part.map((p) => ({
          label: p.label,
          value: keyOf(p.subject),
          default: p === target,
        })),
        prefix + i,
      ),
    );
  }
  return rows;
}

// Choices are short references to a live, role-filtered report. A changed
// roster or revoked attribution must not move a stale selection to someone else.
function reports(c: Training, action: string) {
  check(c.data.hone && c.data.plus, "Review unavailable.");
  const goalie = c.arg === "g" || c.arg.startsWith("g.");
  const skating = c.arg === "s" || c.arg.startsWith("s.");
  if (skating) c.reviewAs("skater");
  if (goalie && c.practice.position === "skater" && c.hasReview("goalie"))
    c.reviewAs("goalie");
  const prefix = goalie ? "g." : skating ? "s." : "";
  const group = c.arg.slice(prefix.length);
  const [source, game] = group.split(".");
  const all = profiles(c.data, c.staff, goalie);
  const selected = action === "coach-person" ? c.value : source;
  // Staff can explicitly open a player's report. Never use the first
  // person on the roster as the fallback when the group has no evidence.
  if (action === "coach-person") check(selected, "Review unavailable.");
  const target = selected
    ? all.find((p) => keyOf(p.subject) === selected)
    : all.find((p) => p.subject.kind !== "player");
  if (!target) {
    check(!selected, "Review unavailable.");
    const reports =
      !goalie && action === "coaching" && !c.arg && !c.value
        ? c.data.scrimmages?.sessions.length
        : undefined;
    if (reports && (!c.staff || !all.length))
      return scrimmageCoaching(c) ?? scrimmageAction(c, "scrimmages");
    if (!c.staff && !reports && !all.length)
      return skillPlan(c, goalie ? "goalie" : trainingPosition(c.data, false), {
        empty: true,
      });
    return panel(c, {
      title: goalie ? "Goalie coaching" : "Coaching",
      lines: [
        reports
          ? counted(reports, "scrimmage")
          : all.length
            ? "No team observations yet"
            : goalie
              ? "No goalie footage reviewed"
              : "No observations yet",
      ],
      body: [
        ...reportMenu(c, all, prefix),
        some(Boolean(reports) && press("scrimmagelist", c.id("scrimmages"))),
      ],
      back: c.id(goalie ? "goalies" : "skills"),
    });
  }
  const token = prefix + keyOf(target.subject);
  const requested = action === "coach-date" ? c.value : game;
  const overall = sample(target);
  const pinned =
    requested && requested !== "all"
      ? overall.dates.find((d) => keyOf(d.id) === requested)
      : undefined;
  check(!requested || requested === "all" || pinned, "Review unavailable.");
  const { dates, date, findings, recap } = pinned
    ? sample(target, pinned.id)
    : overall;
  const args = token + (date ? `.${keyOf(date.id)}` : "");
  const picks = lessons(findings, c.data.rate?.last.topics);
  const primary =
    action === "coach-pick" ? picks.find((p) => p.f.key === c.value) : picks[0];
  if (action === "coach-pick") check(primary);
  const rows: MessageRows = [];
  const when = recordingDates(dates.map((d) => d.at));
  const lines = [
    target.label !== c.data.name ? escapeMarkdown(target.label) : "",
    date ? `${when(date.at)}, ${escapeMarkdown(date.title)}` : "",
  ];
  if (primary) {
    const { f, setup } = primary;
    const path = relatedSkill(setup.i, setup.net);
    const topic = topics[f.key];
    const decision = topicLesson(f.key);
    const context = comparisonGames(f).find((g) => g.seen)?.session;
    const card = c.data.learning?.cards.find(
      (o) =>
        o.source === target.subject.kind &&
        o.key === f.key &&
        o.samples.some((s) =>
          date ? s.game === date.id : s.session === context,
        ),
    );
    lines.push(
      observation(f),
      date ? "" : sampleLabel(f),
      `**Counted** ${topic.observed}`,
      decision?.cue ?? topic.action,
      decision?.check ?? "",
    );
    if (picks.length > 1)
      rows.push(
        c.select(
          "coach-pick",
          "Findings",
          picks.map((p) => ({
            label: topics[p.f.key].name,
            value: p.f.key,
            description: count(p.f),
            default: p === primary,
          })),
          args,
        ),
      );
    rows.push(...drillLinks(c, [setup]));
    if (path || card)
      rows.push(
        row(
          ...(path
            ? [
                press("opendrill", c.id("skill", path.id), {
                  label: path.title,
                  look: "plain",
                }),
              ]
            : []),
          ...(card ? [recordingFocus(c, card, date?.id)] : []),
        ),
      );
  } else if (recap) {
    lines.push(
      date
        ? ""
        : `${dayLabel(recap.startsAt, Date.now() / 1000)}, ${escapeMarkdown(recap.title)}`,
      recap.plan.strength,
      recap.plan.during,
      recap.plan.measure,
    );
    const card =
      target.subject.kind === "personal" &&
      c.data.learning?.cards.find(
        (o) => o.source === "report" && o.samples[0]?.game === recap.gameId,
      );
    if (card) {
      rows.push(
        ...drillLinks(c, [card.lesson.ice]),
        row(recordingFocus(c, card)),
      );
    } else rows.push(...drillLinks(c, [], recap.drill));
  } else lines.push("No observations");
  for (let i = 0; i < dates.length; i += 24) {
    const part = dates.slice(i, i + 24);
    rows.push(
      c.select(
        "coach-date",
        dates.length <= 24
          ? "Footage"
          : `Recordings ${i + 1} to ${i + part.length}`,
        [
          { label: ALL_DATES, value: "all", default: !date },
          ...part.map((d) => ({
            label: `${d.title}, ${when(d.at)}`,
            value: keyOf(d.id),
            default: d.id === date?.id,
          })),
        ],
        `${token}.${i}`,
      ),
    );
  }
  if (all.length > 1) rows.push(...reportMenu(c, all, prefix, target));
  return panel(c, {
    title: goalie ? "Goalie coaching" : "Coaching",
    lines,
    body: [
      ...rows,
      some(
        ...c.switchReviews(),
        Boolean(clipSources(c.data, c.staff).length) &&
          press("reviewedclips", address(c.open("Reviewed clips", "watch"))),
        press(
          "fullcoaching",
          address(c.open("Full coaching", goalie ? "goalies" : "coaching")),
        ),
      ),
    ],
  });
}

export function learnAction(c: Training, action: string) {
  switch (action) {
    case "develop":
      check(c.arg === "goalie" || c.arg === "skater");
      return skillPlan(c, c.arg);
    case "stepstream":
      check(c.arg === "goalie" || c.arg === "skater");
      return skillPlan(c, c.arg, { stream: c.value });
    case "goal": {
      const [, position] = c.arg.split(".");
      const { value } = c;
      check(
        !c.staff && value && (position === "goalie" || position === "skater"),
      );
      const skill = value === SUGGESTED ? "" : value;
      const { at, done } = standing(c, position, skill);
      // A list sent before the lineup moved them offers steps they lack now.
      const named = namedStep(skill, position === "goalie");
      if (named && named.order[at] === undefined)
        return skillPlan(c, position, { note: POSITION_CHANGED });
      if (done[skill] === undefined && isAhead(skill, at, done))
        return startHere(c, position, skill);
      c.change({ op: "goal", position, skill, place: at }, c.stamp(position));
      return skillPlan(c, position);
    }
    case "stepahead": {
      const [position, id = ""] = c.arg.split(".");
      check(!c.staff && (position === "goalie" || position === "skater"));
      const { at, done } = standing(c, position, id);
      return done[id] === undefined && isAhead(id, at, done)
        ? startHere(c, position, id)
        : skillPlan(c, position);
    }
    case "stepdone":
    case "stepundo":
    case "stepstart": {
      const [, position, skill = ""] = c.arg.split(".");
      check(!c.staff && (position === "goalie" || position === "skater"));
      const { at: place } = standing(c, position, skill);
      const change = { position, skill, place };
      const stamp = c.stamp(`${position}.${skill}`);
      if (action === "stepstart") c.change({ op: "start", ...change }, stamp);
      else
        c.change({ op: "step", done: action === "stepdone", ...change }, stamp);
      return action === "stepdone"
        ? stepDone(c, position, skill)
        : skillPlan(c, position);
    }
    case "skills":
    case "goalies":
      return skillMenu(c, action === "goalies");
    case "skill":
    case "skill-drill":
      return path(c, action === "skill-drill");
    case "coaching":
    case "coach-pick":
    case "coach-person":
    case "coach-date":
      return reports(c, action);
    case "why-lines":
      return lineup(c);
  }
}
