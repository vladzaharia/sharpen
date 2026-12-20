import { counted } from "../../copy";
import { escapeMarkdown } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import type { MessageRows } from "../../protocol";
import { previewDrill } from "../../training/practice";
import { activeLinks } from "../league/active";
import { divisionResults } from "../league/division";
import { opponentDivision } from "../opponent-division";
import {
  button,
  check,
  keyOf,
  type Option,
  row,
  type Training,
} from "./discord-controls";
import { gameCues } from "./discord-focus";
import { drillOption } from "./discord-library";
import {
  benchReads,
  briefing,
  count,
  goalieCounters,
  groupFindings,
  teachingSetup,
} from "./reads";
import { type Finding, topics } from "./topics";
import { nextGame } from "./view";

type Setup = ReturnType<typeof teachingSetup>;

export function drillLinks(c: Training, setups: Setup[], recap?: number) {
  const options = new Map<string, Option>();
  function add(i: number, setup?: Setup) {
    const x = previewDrill(i, setup);
    if (!x) return;
    const option = drillOption(i, x);
    options.set(option.value, option);
  }
  for (const setup of setups) if (setup) add(setup.i, setup);
  // A report without a metric uses the catalog setup, never the saved plan.
  if (recap !== undefined) add(recap);
  return options.size
    ? [c.select("drill", "Practice a drill", [...options.values()])]
    : [];
}
export function observation(f: Finding) {
  const t = topics[f.key];
  return `**${t.name}** · ${count(f)} · ${t.denom}${f.unclear ? ` · ${f.unclear} unclear` : ""}`;
}

function staffCue(
  f: Finding,
  lines: string[],
  setups: Setup[],
  shown?: Set<string>,
) {
  const t = topics[f.key];
  lines.push(
    observation(f),
    f.hits ? t.observed : "",
    shown?.has(t.action) ? "" : t.action,
    t.more ?? "",
  );
  setups.push(teachingSetup(f.key));
  const counter = t.kind === "scout" && goalieCounters[f.key];
  if (counter) {
    if (!shown?.has(counter.action))
      lines.push(`**Goalie** · ${counter.action}`);
    setups.push(teachingSetup(f.key, true));
  }
}

function standings(c: Training) {
  const game = nextGame(c.sql, c.actor.teamId, c.data.now);
  if (!game || !["game", "playoff"].includes(game.kind)) return [];
  const found = opponentDivision(c.sql, game);
  if (!found) return [];
  const link = activeLinks(c.context.core, c.actor.teamId).find(
    (l) =>
      l.provider === game.provider &&
      l.league_ref === game.league_ref &&
      l.season_ref === game.season_ref,
  );
  if (!link) return [];
  const results = divisionResults(c.sql, found.season, found.division);
  const lines: string[] = [];
  for (const [id, label] of [
    [link.league_team_ref, "Our record"],
    [found.opponentRef, "Opponent record"],
  ] as const) {
    let wins = 0,
      losses = 0,
      ties = 0;
    for (const g of results) {
      if (id !== g.homeRef && id !== g.awayRef) continue;
      const difference =
        (g.homeScore - g.awayScore) * (id === g.homeRef ? 1 : -1);
      if (difference > 0) wins++;
      else if (difference < 0) losses++;
      else ties++;
    }
    if (wins + losses + ties)
      lines.push(
        `${textEmoji("league")} ${label} · ${counted(wins, "win")} · ${counted(losses, "loss", "losses")} · ${counted(ties, "tie")}`,
      );
  }
  return lines;
}

export function prep(c: Training) {
  const { next, draft, evidence, reviews } = c.data;
  const plus = c.data.hone && c.data.plus;
  if (!next)
    return c.page("Game prep", ["No upcoming game"], [row(c.home, c.plan)]);
  const saved = gameCues(c, next.id);
  const lines = [
    `${textEmoji("game")} ${escapeMarkdown(next.title)} · <t:${next.startsAt}:f>`,
    ...saved.lines,
    ...standings(c),
  ];
  const rows: MessageRows = [];
  const setups: Setup[] = [...saved.setups];
  let reportDrill: number | undefined;
  const opponent =
    plus && next.opponent && (next.kind === "game" || next.kind === "playoff")
      ? evidence?.scouts.find((s) => s.id === next.opponent)
      : undefined;
  if (c.staff) {
    if (draft) lines.push(...draft.highlights, ...draft.tradeoffs);
    if (plus) {
      const cues = benchReads(groupFindings(evidence), opponent);
      for (const { finding } of cues)
        staffCue(finding, lines, setups, saved.shown);
      if (!cues.length && !saved.lines.length) lines.push("No team cues yet");
    }
    rows.push(
      row(
        button(`tm:game:${next.id}:manage`, "Manage game"),
        ...(plus && draft ? [c.button("why-lines", "Why these lines")] : []),
        ...(opponent
          ? [c.button("scout", "Scouting", keyOf(opponent.id))]
          : []),
      ),
    );
  } else {
    if (next.spot)
      lines.push(
        escapeMarkdown(next.spot),
        ...next.unit
          .filter((p) => !p.self)
          .map(
            (p) => `${escapeMarkdown(p.position)} · ${escapeMarkdown(p.name)}`,
          ),
      );
    const brief = briefing(
      {
        ...c.data,
        reviews: reviews?.filter((r) => r.personId === c.actor.personId),
      },
      false,
    );
    const goalie = brief?.role === "goalie";
    if (brief?.focus && brief.source !== "scout") {
      const cue = topics[brief.focus.key].action;
      lines.push(observation(brief.focus), saved.shown.has(cue) ? "" : cue);
      setups.push(teachingSetup(brief.focus.key));
    } else if (brief?.recap) {
      lines.push(escapeMarkdown(brief.recap.plan.before));
      reportDrill = brief.recap.drill;
    }
    for (const f of brief?.against ?? []) {
      const t = topics[f.key];
      const cue = goalie ? goalieCounters[f.key] : t;
      if (!cue) continue;
      lines.push(
        observation(f),
        saved.shown.has(cue.action) ? "" : cue.action,
        goalie ? "" : (t.more ?? ""),
      );
      setups.push(teachingSetup(f.key, goalie));
    }
  }
  rows.push(
    ...drillLinks(c, setups, reportDrill),
    row(
      ...saved.buttons,
      c.home,
      c.plan,
      ...(plus ? [c.open("Full game prep", "prep")] : []),
    ),
  );
  return c.page(c.staff && plus ? "Bench cues" : "Game prep", lines, rows);
}

export function scouting(c: Training) {
  check(c.staff && c.data.plus, "Scouting unavailable.");
  const scouts = c.data.evidence?.scouts ?? [];
  const requested = c.value ?? c.arg;
  const index = requested
    ? scouts.findIndex((s) => keyOf(s.id) === requested)
    : Math.max(
        0,
        scouts.findIndex((s) => s.id === c.data.next?.opponent),
      );
  const side = scouts[index];
  if (!side)
    return c.page(
      "Scouting",
      [requested ? "Report unavailable" : "No scouting reports yet"],
      [row(c.home, c.plan)],
    );
  const lines = [
    `${escapeMarkdown(side.name)} · ${counted(side.played, "game")} · <t:${side.last}:D>`,
  ];
  const setups: Setup[] = [];
  for (const f of side.findings) staffCue(f, lines, setups);
  const direct = c.data.evidence?.matchups.find((m) => m.id === side.id);
  if (direct?.findings.length) {
    const meetings = direct.findings.slice(0, 3);
    lines.push("**Head to head**", ...meetings.map(observation));
    setups.push(...meetings.map((f) => teachingSetup(f.key)));
  }
  const rows: MessageRows = [];
  const page = Math.floor(index / 25) * 25;
  const previous = scouts[page - 25],
    next = scouts[page + 25];
  if (scouts.length > 1)
    rows.push(
      c.select(
        "scout",
        "Choose an opponent",
        scouts.slice(page, page + 25).map((s) => ({
          label: s.name,
          value: keyOf(s.id),
          description: counted(s.played, "game"),
          default: side === s,
        })),
      ),
    );
  rows.push(...drillLinks(c, setups));
  rows.push(
    row(
      ...(previous ? [c.button("scout", "Previous", keyOf(previous.id))] : []),
      ...(next ? [c.button("scout", "Next", keyOf(next.id))] : []),
      ...(c.data.next ? [c.button("prep", "Bench cues")] : []),
      c.plan,
      c.home,
    ),
    row(
      c.open("Full scouting", "scouting"),
      ...(direct ? [c.open("Head to head", "matchups")] : []),
    ),
  );
  return c.page("Scouting", lines, rows);
}
