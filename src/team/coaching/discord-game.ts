import { ALL_DATES, counted } from "../../copy";
import { escapeMarkdown } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import type { MessageRows } from "../../protocol";
import { previewDrill } from "../../training/practice";
import { activeLinks } from "../league/active";
import { divisionResults } from "../league/division-rows";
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
import { rateRow } from "./discord-rate";
import { recordingDates } from "./practice-reads";
import { habitKey } from "./rating-types";
import {
  benchCall,
  benchReads,
  briefing,
  count,
  directGames,
  forGame,
  goalieCounters,
  sampleLabel,
  teachingSetup,
  unitOf,
} from "./reads";
import { type EvidenceGame, type Finding, topics } from "./topics";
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
  return `**${t.name}**, ${count(f)} ${unitOf(f.key, f.seen)}`;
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
    shown?.has(t.action) ? "" : benchCall(f.key),
    t.more ?? "",
  );
  setups.push(teachingSetup(f.key));
  const counter = t.kind === "scout" && goalieCounters[f.key];
  if (counter) {
    if (!shown?.has(counter.action))
      lines.push(`**Goalie:** ${counter.action}`);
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
        `${textEmoji("league")} **${label}:** ${counted(wins, "win")}, ${counted(losses, "loss", "losses")}, ${counted(ties, "tie")}`,
      );
  }
  return lines;
}

/** The next opponent's strength, for a Captain or Alternate. */
function strengthLines(c: Training) {
  const { next, evidence } = c.data;
  const block =
    c.staff && evidence?.strength?.teams.find((t) => t.id === next?.opponent);
  if (!block || (next?.kind !== "game" && next?.kind !== "playoff")) return [];
  return [
    ...(block.lead ? [`${block.lead.word}: ${block.lead.detail}`] : []),
    ...block.rows.map((r) => `${r.name}: ${r.value}, ${r.usual}`),
  ];
}

function nextOpponent(c: Training) {
  const { hone, plus, next, evidence } = c.data;
  if (
    hone &&
    plus &&
    next?.opponent &&
    (next.kind === "game" || next.kind === "playoff")
  )
    return evidence?.scouts.find((s) => s.id === next.opponent);
}

export function prep(c: Training) {
  const { next, draft, evidence, reviews } = c.data;
  const plus = c.data.hone && c.data.plus;
  if (!next)
    return c.page("Game prep", ["No upcoming game"], [row(c.home, c.plan)]);
  const opponent = nextOpponent(c);
  // An old opponent report must not silently switch to a new fixture.
  if (c.arg)
    check(
      c.staff && opponent && c.arg === keyOf([next.id, opponent.id]),
      "Game changed. Open scouting again.",
    );
  const saved = gameCues(c, next.id);
  const lines = [
    `${textEmoji("game")} ${escapeMarkdown(next.title)}`,
    ...saved.lines,
    ...standings(c),
    ...strengthLines(c),
  ];
  const rows: MessageRows = [];
  const setups: Setup[] = [...saved.setups];
  let reportDrill: number | undefined;
  if (c.staff) {
    if (draft) lines.push(...draft.highlights, ...draft.tradeoffs);
    if (plus) {
      const cues = benchReads(evidence, opponent);
      for (const { finding } of cues)
        staffCue(finding, lines, setups, saved.shown);
      if (!cues.length && !saved.lines.length) lines.push("No team cues yet");
    }
    rows.push(
      row(
        button(`tm:game:${next.id}:manage`, "Who’s in"),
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
            (p) =>
              `**${escapeMarkdown(p.position)}:** ${escapeMarkdown(p.name)}`,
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
  return c.page(
    `${escapeMarkdown(c.data.name)}: ${c.staff && plus ? "bench cues" : "plan"} for ${c.weekday(next.startsAt, false)} ${c.time(next.startsAt)}`,
    lines,
    rows,
    true,
  );
}

function clips(games: EvidenceGame[]) {
  let matches = 0,
    other = 0;
  for (const game of games)
    for (const clip of game.clips)
      if (clip.matched) matches++;
      else other++;
  // Clips are kept for a while, the counts stay.
  if (!matches && !other)
    return games.some((game) => game.seen) ? "No clips left" : "No clips yet";
  return [
    matches ? counted(matches, "matching clip") : "No matching clips",
    other && counted(other, "other look"),
  ]
    .filter(Boolean)
    .join(", ");
}

function sample(game: EvidenceGame) {
  return [game.seen ? count(game) : "", clips([game])]
    .filter(Boolean)
    .join(", ");
}

// The club label can be 120 characters. Keep its distinguishing suffix
// on the second line of a Discord option, even on a doubleheader.
function namedOption(label: string, description: string, short = description) {
  if (label.length <= 100) return { label, description };
  const first = label.slice(0, 100).replace(/\p{Cs}$/u, "");
  const space = first.lastIndexOf(" ");
  const at = space >= 80 ? space : first.length;
  const rest = label.slice(at).trimStart();
  const detail =
    rest.length + 3 + description.length <= 100 ? description : short;
  return { label: first.slice(0, at), description: `${rest}, ${detail}` };
}

// Plain side keys still open old buttons and opponent menus. The two
// scoped menus pin the other choice, so a reordered report can't retarget it.
function scoutingSelection(c: Training) {
  const [club, mode, pin, extra] = c.arg.split(".");
  const values = c.context.i.data?.values;
  check(!values || (values.length === 1 && c.value));
  if (mode === undefined) {
    check(!club || !values);
    return { club: club || c.value };
  }
  check(club && c.value && extra === undefined && pin !== "");
  if (mode === "f") return { club, key: c.value, dateKey: pin };
  check(mode === "d" && pin);
  return { club, key: pin, dateKey: c.value === "all" ? undefined : c.value };
}

function counter(
  c: Training,
  name: string,
  focus: Finding,
  game?: EvidenceGame,
) {
  const topic = topics[focus.key];
  const only = game ?? (focus.games.length === 1 ? focus.games[0] : undefined);
  const lines = [
    only
      ? `**${escapeMarkdown(name)}** vs ${escapeMarkdown(only.title)}, ${c.when(only.at)}`
      : `**${escapeMarkdown(name)}**`,
    `**${topic.name}**, ${count(focus)} ${unitOf(focus.key, focus.seen)}`,
  ];
  if (focus.hits) {
    lines.push(`**Counter**: ${topic.action}`, topic.more ?? "");
    const goalie = goalieCounters[focus.key];
    if (goalie) lines.push(`**Goalie**: ${goalie.action}`);
    lines.push(topic.observed);
  } else {
    lines.push("No matching plays in this game.");
  }
  lines.push(
    [!game && sampleLabel(focus), clips(focus.games)]
      .filter(Boolean)
      .join(", "),
  );
  if (!only) {
    lines.push("**Recent games**");
    for (const g of focus.games.slice(0, 3))
      lines.push(`${c.when(g.at)} vs ${escapeMarkdown(g.title)}, ${sample(g)}`);
  }
  return lines;
}

// Only the upcoming opponent has team focus cards. A single read can
// produce separate skater and goalie lessons. Never guess between them.
function opponentFocus(c: Training, focus: Finding) {
  if (c.actor.review || !focus.hits) return;
  const cards = c.data.learning?.cards.filter(
    (o) => o.source === "opponent" && o.key === focus.key,
  );
  if (cards?.length !== 1) return;
  const card = cards[0];
  if (
    card?.samples.some(
      (s) =>
        s.count?.hits && focus.games.some((g) => g.id === s.game && g.hits),
    )
  )
    return card;
}

export function scouting(c: Training) {
  check(c.staff && c.data.hone && c.data.plus, "Scouting unavailable.");
  const scouts = c.data.evidence?.scouts ?? [];
  const { club, key, dateKey } = scoutingSelection(c);
  const index = club
    ? scouts.findIndex((s) => keyOf(s.id) === club)
    : Math.max(
        0,
        scouts.findIndex((s) => s.id === c.data.next?.opponent),
      );
  const side = scouts[index];
  if (!side)
    return c.page(
      "Scouting",
      [club ? "Report unavailable" : "No scouting yet"],
      [row(c.home, c.plan)],
    );
  const selected = key
    ? side.findings.find((f) => f.key === key)
    : side.findings[0];
  check(selected, "Finding unavailable.");
  const dates = selected.games.filter((g) => g.seen > 0);
  const game = dateKey ? dates.find((g) => keyOf(g.id) === dateKey) : undefined;
  check(!dateKey || game, "Game unavailable.");
  const findings = forGame(side.findings, game?.id);
  const focus = findings.find((f) => f.key === selected.key);
  check(focus, "Finding unavailable.");
  // A habit that never showed in this game says nothing to rate.
  const rows: MessageRows = focus.hits
    ? rateRow(c, habitKey(side.id, focus.key), game ? keyOf(game.id) : "")
    : [];
  const page = Math.floor(index / 25) * 25;
  const previous = scouts[page - 25],
    next = scouts[page + 25];
  if (scouts.length > 1)
    rows.push(
      c.select(
        "scout",
        "Pick an opponent",
        scouts.slice(page, page + 25).map((s) => ({
          ...namedOption(s.name, counted(s.played, "game")),
          value: keyOf(s.id),
          default: side === s,
        })),
      ),
    );
  const token = keyOf(side.id);
  if (findings.length > 1)
    rows.push(
      c.select(
        "scout",
        "Pick a finding",
        findings.map((f) => ({
          label: topics[f.key].name,
          value: f.key,
          description: `${count(f)} ${unitOf(f.key, f.seen)}`,
          default: f === focus,
        })),
        `${token}.f${dateKey ? `.${dateKey}` : ""}`,
      ),
    );
  const when = recordingDates(dates.map((g) => g.at));
  rows.push(
    c.select(
      "scout",
      "Pick a game",
      [
        { label: ALL_DATES, value: "all", default: !game },
        ...dates.map((g) => ({
          ...namedOption(`${when(g.at)}, vs ${g.title}`, sample(g), count(g)),
          value: keyOf(g.id),
          default: g === game,
        })),
      ],
      `${token}.d.${focus.key}`,
    ),
  );
  const upcoming = c.data.next;
  const bench = upcoming && nextOpponent(c)?.id === side.id;
  const lines = counter(c, side.name, focus, game);
  const setups: Setup[] = [];
  for (const f of [focus, ...findings.filter((f) => f !== focus)]) {
    if (!f.hits) continue;
    setups.push(teachingSetup(f.key), teachingSetup(f.key, true));
  }
  const direct = c.data.evidence?.matchups.find((m) => m.id === side.id);
  const headToHead =
    direct && directGames(direct).some((d) => !game || d.id === game.id);
  const ours = forGame(direct?.findings ?? [], game?.id).slice(0, 3);
  if (ours.length) {
    lines.push("**Head to head**: Our plays");
    for (const f of ours) {
      lines.push(observation(f) + (game ? "" : `, ${sampleLabel(f)}`));
      setups.push(teachingSetup(f.key));
    }
  }
  rows.push(...drillLinks(c, setups));
  const card = bench && opponentFocus(c, focus);
  rows.push(
    row(
      ...(previous ? [c.button("scout", "Previous", keyOf(previous.id))] : []),
      ...(next ? [c.button("scout", "Next", keyOf(next.id))] : []),
      ...(bench
        ? [c.button("prep", "Bench cues", keyOf([upcoming.id, side.id]))]
        : []),
      c.plan,
      c.home,
    ),
    row(
      c.open("Full scouting", { scout: side.id, key: focus.key }, game?.id),
      ...(headToHead
        ? [c.open("Head to head", { matchup: side.id }, game?.id)]
        : []),
      ...(card
        ? [c.open("Game focus", { focus: card.id, recording: game?.id })]
        : []),
    ),
  );
  return c.page("Scouting", lines, rows);
}
