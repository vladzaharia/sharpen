import { counted, OPEN_LINEUP } from "../../copy";
import { PAGE_TEXT } from "../../discord/parts";
import { escapeMarkdown, webUrl } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import type { MessageRows } from "../../protocol";
import { slotTitle } from "../lineup-slots";
import type { DraftInsights } from "../smartmatch/insights";
import {
  type DraftLine,
  draftReasons,
  draftSummary,
  groupLabel,
  hubNames,
} from "../smartmatch/reasons";
import type { UnitReview } from "../smartmatch/unit-review";
import { button, check, link, row, type Training } from "./discord-controls";
import { drillLinks } from "./discord-game";
import { rateRow } from "./discord-rate";
import { lineupKey } from "./rating-types";
import {
  count,
  groupFindings,
  lineDrills,
  sharedCounters,
  unitOf,
} from "./reads";
import { scrimmageKey } from "./scrimmage-types";
import { type Metric, topics } from "./topics";

const outcomes: Partial<Record<Metric, string>> = {
  retrieval: "Completed first passes",
  support: "Clear outlets before the pass",
  press1: "Controlled exits",
  press2: "Controlled exits",
  finish: topics.finish.name,
};

const pressure = { one: "One forechecker", two: "Two forecheckers" };
const sample = ({ games }: { games: number }) => counted(games, "game");

function connectedLink(
  c: Training,
  title: string,
  { source, at }: NonNullable<DraftLine["connected"]>,
) {
  if (!Number.isFinite(at) || at < 0) return;
  const label = `Watch skaters on ${title.toLowerCase()}`;
  const session = c.data.scrimmages?.sessions.find(
    (s) => scrimmageKey(s.date) === source,
  );
  if (session && at < session.endsAt - session.startsAt)
    return c.open(label, { scrimmage: session.date, replay: at });
  if (c.data.replays?.some((r) => r.id === source && at < r.seconds))
    return c.open(label, { reel: source, replay: at });
}

// Use only markers that still resolve in the group or the next opponent's
// report. The processor's source key never belongs in a Discord link.
function examples(c: Training) {
  const { evidence, next } = c.data;
  const team = groupFindings(evidence);
  const counters = sharedCounters(
    evidence?.scouts.find((s) => s.id === next?.opponent),
  );
  const links = new Map<string, ReturnType<Training["open"]>>();
  function add(
    label: string,
    key: Metric,
    game: string,
    clip: string,
    opponent?: string,
  ) {
    if (
      links.has(clip) ||
      (opponent !== undefined && opponent !== next?.opponent) ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(clip)
    )
      return;
    const findings = opponent === undefined ? team : counters;
    const finding = findings.find((f) => f.key === key);
    if (
      finding?.games.some(
        (g) =>
          !g.session && g.id === game && g.clips.some((m) => m.id === clip),
      )
    )
      links.set(clip, c.open(label, { example: clip, key }));
  }
  return { links, add };
}

function rosterNames(c: Training, draft: DraftInsights) {
  const { team, next, draftRoster } = c.data;
  const names = hubNames(draft, team, next?.id, draftRoster);
  // A placeholder can include a raw person ID. Use the roster only to
  // veto such labels, never to reconstruct a missing slot assignment.
  if (names) {
    const ids = new Set(c.practice.roster.map((p) => p.id));
    for (const [slot, name] of names)
      if (name.split(/\s+/).some((part) => ids.has(part))) names.delete(slot);
  }
  return names;
}

// Five results leave space for two clips each, both forechecks, a replay
// and the lineup in three link rows, plus practice and navigation.
const limit = 5;
function preview(draft: DraftInsights) {
  const eligible = (u: UnitReview) => u.slots.length >= 2 && !!outcomes[u.key];
  const current = draft.units?.filter(eligible) ?? [];
  const comparison = draft.alternative ? draft.comparison : undefined;
  const related = comparison?.related?.filter(eligible) ?? [];
  const primary = comparison?.review;
  let after = primary && eligible(primary) ? [primary, ...related] : related;
  const total = current.length + after.length;
  const room = limit - (current.length ? 1 : 0);
  if (after.length > room) {
    // Show both destinations and the range of observed outcomes, even
    // when every group has a mix of hits and misses. Keep report order.
    const first = after[0]?.slots[0];
    const range = related.toSorted((a, b) => a.hits * b.seen - b.hits * a.seen);
    const keep = new Set([
      after[0],
      range[0],
      range.at(-1),
      after.find(
        ({ slots }) =>
          slots[0] && first && slotTitle(slots[0]) !== slotTitle(first),
      ),
    ]);
    keep.delete(undefined);
    for (const u of after) if (keep.size < room) keep.add(u);
    after = after.filter((u) => keep.has(u)).slice(0, room);
  }
  const playable = (u: UnitReview) => Number(!!(u.example || u.contrast));
  if (current.length > limit - after.length)
    current.sort((a, b) => playable(b) - playable(a));
  return {
    current: current.slice(0, limit - after.length),
    after,
    total,
    full: total > 1 || related.length > 0,
  };
}

function review(
  c: Training,
  draft: DraftInsights,
  names: ReturnType<typeof hubNames>,
) {
  const { links, add } = examples(c);
  const { current, after, total, full } = preview(draft);
  const lines: { text: string; brief: string }[] = [];
  const append = (text: string, brief = text) => lines.push({ text, brief });
  if (total)
    append(
      "**Manual review only**" +
        (total > limit
          ? ` · ${counted(total - limit, "more result")} in the lineup`
          : ""),
    );
  function show(unit: UnitReview, swap: DraftInsights["alternative"]) {
    const { key, slots, example, contrast } = unit;
    const first = slots[0];
    if (!first) return;
    // A proposed unit names destinations. Read the current occupants before
    // the exchange, and never fill a missing name from a different roster.
    const before = swap
      ? slots.map((s) =>
          s === swap.from ? swap.to : s === swap.to ? swap.from : s,
        )
      : slots;
    const phase = swap ? "After swap" : "Current";
    const title = slotTitle(first);
    const group = `${phase} · ${title} · `;
    append(
      group + escapeMarkdown(groupLabel(before, names)),
      group + groupLabel(before),
    );
    append(
      `${textEmoji("stats")} ${outcomes[key]} · ${count(unit)} ${unitOf(key, unit.seen)} · ${sample(unit)}`,
    );
    const context =
      total > 1
        ? ` · ${phase} · ${title} · ${topics[key].name}`.toLowerCase()
        : "";
    if (example)
      add(`Watch example${context}`, key, example.game, example.clip);
    if (contrast)
      add(`Watch contrast${context}`, key, contrast.game, contrast.clip);
  }
  for (const unit of current) show(unit, null);
  for (const unit of after) show(unit, draft.alternative);
  const matchup = draft.matchup;
  if (matchup) {
    const { matched, attempts, reviewedOnly } = matchup;
    const exits = counted(attempts, "exit");
    append(
      `**${reviewedOnly ? "Scouting only" : "Used in ranking"}** · ${pressure[matchup.pressure]}${matched === undefined ? " · " : ` on ${matched} of `}${exits} · ${sample(matchup)}`,
    );
    const shown = new Set<string>();
    for (const e of matchup.examples ?? []) {
      if (shown.has(e.pressure) || links.has(e.watch)) continue;
      add(
        pressure[e.pressure],
        e.key,
        e.game,
        e.watch,
        e.subject === "scout" ? e.opponent : undefined,
      );
      if (links.has(e.watch)) shown.add(e.pressure);
    }
  }
  return {
    lines,
    media: [...links.values()],
    full,
  };
}

function fullLineup(c: Training, game: string) {
  const url = new URL(
    webUrl(`/apps/gameday/${encodeURIComponent(game)}`, c.actor.guildId),
  );
  url.searchParams.set("team", c.actor.teamId);
  url.searchParams.set("tab", "lineup");
  return link(OPEN_LINEUP, url.href);
}

export function lineup(c: Training) {
  const { draft, next, hone, plus } = c.data;
  check(c.staff && hone && draft && next, "Lineup unavailable.");
  const enhanced =
    plus &&
    c.data.team === c.actor.teamId &&
    !c.actor.review &&
    Number.isSafeInteger(draft.evidenceVersion);
  const reasons = draftReasons(
    enhanced
      ? draft
      : {
          ...draft,
          lines: draft.lines?.map((line) => ({
            ...line,
            connected: undefined,
          })),
        },
  );
  const names = enhanced ? rosterNames(c, draft) : undefined;
  const heading = "Why these lines";
  const lines = [
    `${textEmoji("game")} ${escapeMarkdown(next.title)} · ${c.when(next.startsAt)}`,
    draftSummary(draft),
  ];
  const notes = [
    ...draft.highlights.slice(0, 2).map(escapeMarkdown),
    ...draft.tradeoffs.slice(0, 2).map(escapeMarkdown),
  ];
  const evidence = enhanced ? review(c, draft, names) : undefined;
  // The page stops at PAGE_TEXT. Reserve each complete result
  // before expanding group names or adding the per-line summaries.
  const details = evidence?.lines ?? [];
  let room =
    PAGE_TEXT -
    [
      escapeMarkdown(c.data.name),
      ...lines,
      ...notes,
      ...details.map((d) => d.brief),
      "",
    ].join("\n").length;
  let full = evidence?.full;
  for (const { text, brief } of details) {
    if (text.length - brief.length <= room) {
      notes.push(text);
      room -= text.length - brief.length;
    } else {
      notes.push(brief);
      full = true;
    }
  }
  let replay: ReturnType<typeof connectedLink>;
  for (const [i, { title, facts }] of reasons.entries()) {
    const seen = enhanced ? draft.lines?.[i]?.connected : undefined;
    if (seen && !replay) replay = connectedLink(c, title, seen);
    const reason = [
      `**${title}**`,
      seen?.slots.every((s) => names?.has(s))
        ? escapeMarkdown(groupLabel(seen.slots, names))
        : "",
      ...facts.slice(0, seen ? 4 : 2),
    ]
      .filter(Boolean)
      .join(" · ");
    if (reason.length + 1 > room) {
      full = true;
      continue;
    }
    lines.push(reason);
    room -= reason.length + 1;
  }
  const swap = evidence && draft.alternative;
  const rows: MessageRows = swap
    ? rateRow(c, lineupKey(next.id, swap.from, swap.to))
    : [];
  if (evidence) {
    const { media } = evidence;
    if (replay) media.push(replay);
    if (full) media.push(fullLineup(c, next.id));
    if (media.length) rows.push(row(...media));
    rows.push(...drillLinks(c, lineDrills(draft)));
  }
  rows.push(row(button(`tm:game:${next.id}:manage`, "Who's in"), c.home));
  return c.page(heading, [...lines, ...notes], rows);
}
