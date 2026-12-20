import { counted, TRAINING_TITLES } from "../../copy";
import { dayLabel } from "../../core/game-clock";
import { escapeMarkdown } from "../../discord-layout";
import type { MessageRows } from "../../protocol";
import { exercise } from "../../training/away/session";
import { ratingText } from "../../training/platform";
import { previewDrill } from "../../training/practice";
import { quickSessions } from "../../training/sessions";
import { relatedSkill, skills, stages } from "../../training/skills";
import { goalieSessionPace } from "../../training/summary";
import { draftReasons, draftSummary } from "../smartmatch/reasons";
import { button, check, keyOf, row, type Training } from "./discord-controls";
import { drillLinks, observation } from "./discord-game";
import { drillOption, lesson } from "./discord-library";
import { lessons, profiles, recordingDates, sample } from "./practice-reads";
import { count, sampleLabel } from "./reads";
import { topics } from "./topics";

function skillMenu(c: Training, goalie: boolean) {
  const rows: MessageRows = [
    c.select(
      "skill",
      "Choose a skill",
      skills
        .filter((p) => p.goalie === goalie)
        .map((p) => ({
          label: p.title,
          value: p.id,
          description: counted(p.steps.length, "drill"),
        })),
    ),
  ];
  if (goalie)
    rows.push(
      c.select(
        "session",
        "Goalie sessions",
        quickSessions.flatMap(({ setup: s, title, drills, rating }, i) =>
          s.goalie
            ? [
                {
                  label: title,
                  value: String(i),
                  description: [
                    `${s.minutes} min`,
                    s.people === 1 ? "Solo" : s.people === 2 ? "Pair" : "Trio",
                    goalieSessionPace(drills),
                    ratingText(rating),
                  ].join(" · "),
                },
              ]
            : [],
        ),
      ),
    );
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
        c.button("away", "TrainAway", group),
      ),
    );
  rows.push(row(c.button("library", "Drill library"), c.plan, c.home));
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
  const offIce = c.data.hone && c.data.plus && exercise(p.away);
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

// Choices are short references to a live, role-filtered report. A changed
// roster or revoked attribution must not move a stale selection to someone else.
function reports(c: Training, action: string) {
  check(c.data.hone && c.data.plus, "Review unavailable.");
  const goalie = c.arg === "g" || c.arg.startsWith("g.");
  const prefix = goalie ? "g." : "";
  const group = goalie ? c.arg.slice(2) : c.arg;
  const [source, game] = group.split(".");
  const all = profiles(c.data, c.staff, goalie);
  const selected = action === "coach-person" ? c.value : source;
  const target = selected
    ? all.find((p) => keyOf(p.subject) === selected)
    : all[0];
  if (!target) {
    check(!selected, "Review unavailable.");
    return c.page(
      goalie ? "Goalie coaching" : "Coaching",
      [goalie ? "No goalie footage reviewed" : "No observations yet"],
      [
        row(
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
    lines.push(
      observation(f),
      date ? "" : sampleLabel(f),
      topic.observed,
      topic.action,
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
    if (path) rows.push(row(c.button("skill", path.title, path.id)));
  } else if (recap) {
    lines.push(
      date
        ? ""
        : `${dayLabel(recap.startsAt)} · ${escapeMarkdown(recap.title)}`,
      recap.plan.strength,
      recap.plan.during,
      recap.plan.measure,
    );
    rows.push(...drillLinks(c, [], recap.drill));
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
            label: `${when(d.at)} · ${d.title}`,
            value: keyOf(d.id),
            default: d.id === date?.id,
          })),
        ],
        `${token}.${i}`,
      ),
    );
  }
  if (all.length > 1)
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
  rows.push(
    row(
      c.open("Game video", "watch"),
      c.open("Full coaching", goalie ? "goalies" : "coaching"),
      c.home,
    ),
  );
  return c.page(goalie ? "Goalie coaching" : "Coaching", lines, rows);
}

function lineup(c: Training) {
  const { draft, next, hone } = c.data;
  check(c.staff && hone && draft && next, "Lineup unavailable.");
  return c.page(
    "Why these lines",
    [
      `${escapeMarkdown(next.title)} · <t:${next.startsAt}:f>`,
      draftSummary(draft),
      ...draftReasons(draft).map(
        ({ title, facts }) => `**${title}** · ${facts.slice(0, 2).join(" · ")}`,
      ),
      ...draft.highlights.slice(0, 2).map(escapeMarkdown),
      ...draft.tradeoffs.slice(0, 2).map(escapeMarkdown),
    ],
    [row(button(`tm:game:${next.id}:manage`, "Manage game"), c.home)],
  );
}

export function learnAction(c: Training, action: string) {
  switch (action) {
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
