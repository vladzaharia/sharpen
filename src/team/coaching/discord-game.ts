import { counted } from "../../copy";
import { escapeMarkdown } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import type { MessageRows } from "../../protocol";
import { drills } from "../../training/drills";
import { activeLinks } from "../league/active";
import { divisionResults } from "../league/division";
import { opponentDivision } from "../opponent-division";
import { button, check, keyOf, row, type Training } from "./discord-controls";
import { benchReads, count, firstShift, goalieCounters } from "./reads";
import { type Finding, topics } from "./topics";
import { nextGame } from "./view";

export function drillLinks(c: Training, ids: number[]) {
  const options = [...new Set(ids)].flatMap((i) => {
    const d = drills[i];
    return d
      ? [{ label: d.title, value: String(i), description: d.skill }]
      : [];
  });
  return options.length ? [c.select("drill", "Practice a drill", options)] : [];
}
export function observation(f: Finding) {
  const t = topics[f.key];
  return `**${t.name}** · ${count(f)} · ${t.denom}${f.unclear ? ` · ${f.unclear} unclear` : ""}`;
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
  const { next, draft, evidence, plus, reviews } = c.data;
  if (!next)
    return c.page("Game prep", ["No upcoming game"], [row(c.home, c.plan)]);
  const lines = [
    `${textEmoji("game")} ${escapeMarkdown(next.title)} · <t:${next.startsAt}:f>`,
    ...standings(c),
  ];
  const rows: MessageRows = [];
  const drills: number[] = [];
  const opponent = evidence?.scouts.find((s) => s.id === next.opponent);
  if (c.staff) {
    if (draft) lines.push(...draft.highlights, ...draft.tradeoffs);
    if (plus) {
      const cues = benchReads(evidence?.team ?? [], opponent);
      for (const { finding: f } of cues) {
        const t = topics[f.key];
        lines.push(observation(f), t.observed, t.action, t.more ?? "");
        drills.push(t.drill);
      }
      if (!cues.length) lines.push("No team cues yet");
    }
    rows.push(
      row(
        button(`tm:game:${next.id}:manage`, "Manage game"),
        ...(plus ? [c.button("scout", "Scouting")] : []),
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
    const own = reviews?.filter((r) => r.personId === c.actor.personId) ?? [];
    const { goalie, focus, recap } = firstShift(
      next,
      evidence?.personal ?? [],
      own,
    );
    if (focus) {
      lines.push(observation(focus), topics[focus.key].action);
      drills.push(topics[focus.key].drill);
    } else if (recap) {
      lines.push(escapeMarkdown(recap.plan.before));
      drills.push(recap.drill);
    }
    for (const f of opponent?.findings ?? []) {
      const t = topics[f.key];
      const cue = goalie ? goalieCounters[f.key] : t;
      if (!cue) continue;
      lines.push(observation(f), cue.action, goalie ? "" : (t.more ?? ""));
      drills.push(cue.drill);
    }
  }
  rows.push(
    ...drillLinks(c, drills),
    row(c.home, c.plan, ...(plus ? [c.open("Full game prep", "prep")] : [])),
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
  for (const f of side.findings) {
    const t = topics[f.key];
    lines.push(observation(f), t.observed, t.action, t.more ?? "");
  }
  const direct = c.data.evidence?.matchups.find((m) => m.id === side.id);
  if (direct?.findings.length)
    lines.push(
      "**Head to head**",
      ...direct.findings.slice(0, 3).map(observation),
    );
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
  rows.push(
    ...drillLinks(
      c,
      side.findings.map((f) => topics[f.key].drill),
    ),
  );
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
