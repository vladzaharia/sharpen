import { counted, TRAINING_TITLES } from "../../copy";
import { dayLabel } from "../../core/game-clock";
import { escapeMarkdown } from "../../discord-layout";
import type { MessageRows } from "../../protocol";
import { exercise } from "../../training/away/session";
import { previewDrill } from "../../training/practice";
import { relatedSkill, skills, stages } from "../../training/skills";
import { development } from "./development";
import { check, keyOf, row, type Training } from "./discord-controls";
import { recordingFocus, scrimmageCoaching } from "./discord-focus";
import { drillLinks, observation } from "./discord-game";
import { drillOption, lesson } from "./discord-library";
import { lineup } from "./discord-lineup";
import { sessionMenu } from "./discord-plan";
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
import { comparisonGames, count, sampleLabel } from "./reads";
import { topics } from "./topics";

function skillPlan(c: Training, role: "skater" | "goalie", empty = false) {
  check(!c.staff && c.data.hone && c.data.plus);
  const path = development(c.practice, role);
  check(path);
  const { skill, options, steps, step, count, watch, next } = path;
  const drill = previewDrill(step.i, step);
  check(drill);
  return c.page(
    skill.title,
    [
      empty
        ? role === "goalie"
          ? "No goalie footage reviewed"
          : "No observations yet"
        : "",
      `**${drill.title}** · ${drill.minutes} min · ${drill.players}`,
      skill.cue,
      drill.target,
      `**What to watch for** ${watch}`,
      `${count} of ${steps.length} drills practiced`,
    ],
    [
      c.select(
        "goal",
        "Skill to build",
        options.map((o) => ({
          label: o.skill.title,
          value: o.skill.id,
          default: skill.id === o.skill.id,
        })),
        c.stamp(role),
      ),
      row(
        c.button("drill", "Open drill", `${step.i}.${step.detail}`, 1),
        c.button("skill", "All drills", skill.id),
        c.button("away-show", "TrainAway", skill.away),
      ),
      row(
        ...(empty && role === c.practice.position ? c.switchReviews() : []),
        ...(count === steps.length
          ? [c.button("goal", "Next skill", c.stamp(`${role}.${next.id}`))]
          : []),
        ...(role === "goalie" && !c.actor.review
          ? [c.open("Upload goalie clip", "camera")]
          : []),
        role === "goalie"
          ? c.button("goalies", "All skills")
          : c.button("skills", "OnIce"),
        c.home,
      ),
    ],
  );
}

function skillMenu(c: Training, goalie: boolean) {
  const rows: MessageRows = [];
  const paths = skills.filter((p) => p.goalie === goalie);
  for (let i = 0; i < paths.length; i += 20) {
    const group = paths.slice(i, i + 20);
    rows.push(
      c.select(
        "skill",
        i === 0 ? "Choose a skill" : `Skills ${i + 1} to ${i + group.length}`,
        group.map((p) => ({
          label: p.title,
          value: p.id,
          description: counted(p.steps.length, "drill"),
        })),
        i || "",
      ),
    );
  }
  rows.push(...sessionMenu(c, undefined, goalie));
  const plus = c.data.hone && c.data.plus;
  const group = goalie ? "goalie" : "skater";
  if (plus)
    rows.push(
      row(
        c.button(
          "coaching",
          goalie ? "Goalie coaching" : "Coaching",
          goalie ? "g" : "",
        ),
        ...(!c.staff
          ? [
              c.button("away", "TrainAway", group),
              c.button("develop", "Skill plan", group),
            ]
          : []),
        ...(goalie && !c.actor.review
          ? [c.open("Upload goalie clip", "camera")]
          : []),
      ),
    );
  rows.push(
    row(
      c.button("library", "Drill library", goalie ? "g" : "s"),
      c.plan,
      c.home,
    ),
  );
  return c.page(goalie ? "Goaltending" : TRAINING_TITLES.onice, [], rows);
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
    return lesson(c, step.i, step.x, c.button("skill", "Back to skill", p.id));
  }
  const moves = steps.map(({ option }) => option);
  const offIce = !c.staff && c.data.hone && c.data.plus && exercise(p.away);
  return c.page(
    p.title,
    [
      p.cue,
      ...moves.map((x, i) => `${i + 1}. ${x.label} · ${x.description}`),
      offIce ? `**Off ice** ${offIce.title}` : "",
    ],
    [
      c.select("skill-drill", "Practice a drill", moves, p.id),
      ...(offIce ? [row(c.button("away-show", "TrainAway", offIce.id))] : []),
      row(c.button(p.goalie ? "goalies" : "skills", "Skills")),
    ],
  );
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
          ? "Choose a report"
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
      return skillPlan(
        c,
        goalie ? "goalie" : trainingPosition(c.data, false),
        true,
      );
    return c.page(
      goalie ? "Goalie coaching" : "Coaching",
      [
        reports
          ? counted(reports, "scrimmage")
          : all.length
            ? "No team observations yet"
            : goalie
              ? "No goalie footage reviewed"
              : "No observations yet",
      ],
      [
        ...reportMenu(c, all, prefix),
        row(
          ...(reports ? [c.button("scrimmages", "Scrimmages")] : []),
          goalie ? c.button("goalies", "Goalies") : c.button("skills", "OnIce"),
          c.home,
        ),
      ],
    );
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
  const picks = lessons(findings);
  const primary =
    action === "coach-pick" ? picks.find((p) => p.f.key === c.value) : picks[0];
  if (action === "coach-pick") check(primary);
  const rows: MessageRows = [];
  const when = recordingDates(dates.map((d) => d.at));
  const lines = [
    target.label !== c.data.name ? escapeMarkdown(target.label) : "",
    date ? `${when(date.at)} · ${escapeMarkdown(date.title)}` : "",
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
          ...(path ? [c.button("skill", path.title, path.id)] : []),
          ...(card ? [recordingFocus(c, card, date?.id)] : []),
        ),
      );
  } else if (recap) {
    lines.push(
      date
        ? ""
        : `${dayLabel(recap.startsAt)} · ${escapeMarkdown(recap.title)}`,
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
  } else lines.push("No clear observations");
  for (let i = 0; i < dates.length; i += 24) {
    const part = dates.slice(i, i + 24);
    rows.push(
      c.select(
        "coach-date",
        dates.length <= 24
          ? "Footage"
          : `Recordings ${i + 1} to ${i + part.length}`,
        [
          { label: "All dates", value: "all", default: !date },
          ...part.map((d) => ({
            label: `${d.title} · ${when(d.at)}`,
            value: keyOf(d.id),
            default: d.id === date?.id,
          })),
        ],
        `${token}.${i}`,
      ),
    );
  }
  if (all.length > 1) rows.push(...reportMenu(c, all, prefix, target));
  rows.push(
    row(
      ...c.switchReviews(),
      ...(clipSources(c.data, c.staff).length
        ? [c.open("Reviewed clips", "watch")]
        : []),
      c.open("Full coaching", goalie ? "goalies" : "coaching"),
      c.home,
    ),
  );
  return c.page(goalie ? "Goalie coaching" : "Coaching", lines, rows);
}

export function learnAction(c: Training, action: string) {
  switch (action) {
    case "develop":
      check(c.arg === "goalie" || c.arg === "skater");
      return skillPlan(c, c.arg);
    case "goal": {
      const [, position, next] = c.arg.split(".");
      const skill = next ?? c.value;
      check(
        !c.staff && skill && (position === "goalie" || position === "skater"),
      );
      c.change(
        { op: "goal", position, skill },
        c.stamp(next ? `${position}.${next}` : position),
      );
      return skillPlan(c, position);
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
