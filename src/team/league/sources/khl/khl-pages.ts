import type { LeagueSuspensionRecord, Side } from "../../provider.ts";
import {
  decodeEntities,
  htmlText,
  parseLocalClock,
  parseLocalDate,
} from "../../util.ts";

/**
 * Pure parsers for the league's game pages and its suspensions page (design 5.2, T26b). No page is fetched here:
 * a page is read element by element (its text runs together once tags are stripped), from one copy of the blocks
 * it prints twice for two screen sizes. A side comes from a team link or a "HOME TEAM" or "AWAY TEAM" header, never
 * from the order a page lists the teams in.
 *
 * `coverage.complete` records missing or dropped data. All supported page layouts have league captures.
 */
export type PageCoverage = { complete: boolean; confirmed: boolean };
export type PageResult = { coverage: PageCoverage; warnings: string[] };

export type PageTeam = {
  side: Side;
  leagueTeamRef: string;
  name: string;
  logoFile?: string;
};
export type PageGoal = {
  seq: number;
  side: Side;
  leagueTeamRef: string;
  period: "1" | "2" | "3" | "OT" | "";
  clock: string;
  scorerRef?: string;
  assistRefs: string[];
  strength?: "PP" | "SH" | "EN";
};
export type PagePenalty = {
  seq: number;
  side: Side;
  leagueTeamRef: string;
  /** Null for a bench minor, which names no player. */
  playerRef: string | null;
  bench: boolean;
  period: string;
  clock: string;
  infraction: string;
  seconds: number | null;
};
export type PreviewPage = PageResult & {
  gameRef?: string;
  seasonRef?: string;
  teams: PageTeam[];
};
export type SummaryPage = PageResult & {
  gameRef?: string;
  seasonRef?: string;
  teams: PageTeam[];
  score?: { home: number; away: number };
  goals: PageGoal[];
  penalties: PagePenalty[];
};
export type ScoresheetPage = PageResult & {
  localDate?: string;
  localTime?: string;
  division?: string;
  arena?: string;
  teams: { side: Side; name: string }[];
  score?: { home: number; away: number };
  dressed: { side: Side; number: string; name: string; goalie: boolean }[];
  /** Goals by jersey number. Numbers repeat (three #0 on one team), so a number never names a player. */
  goals: {
    seq: number;
    side: Side;
    period: "1" | "2" | "3" | "OT" | "";
    clock: string;
    scorerNumber: string;
    assistNumbers: string[];
    type: "EV" | "PP" | "SH" | "EN" | "";
  }[];
  penalties: {
    seq: number;
    side: Side;
    period: string;
    clock: string;
    number: string;
    infraction: string;
    seconds: number | null;
  }[];
  /** `repeatsTeamTotals`: two or more goalies carry one identical line, the team's totals, so it is no goalie's own. */
  goalies: {
    side: Side;
    name: string;
    minutes: string;
    goalsAgainst: number;
    shotsAgainst: number;
    saves: number;
    repeatsTeamTotals: boolean;
  }[];
};
export type TeamStatsPage = PageResult & {
  teams: { leagueTeamRef: string; name: string; side: Side | null }[];
  players: {
    leagueTeamRef: string;
    side: Side | null;
    playerRef: string;
    name: string;
    number: string;
    goals: number;
    assists: number;
    points: number;
    pim: number;
  }[];
  goalies: {
    leagueTeamRef: string;
    side: Side | null;
    playerRef: string;
    name: string;
    number: string;
    shotsAgainst: number;
    goalsAgainst: number;
    saves: number;
    minutes: string;
  }[];
};
export type SuspensionsPage = PageResult & {
  suspensions: LeagueSuspensionRecord[];
};

const result = (
  confirmed = true,
): { coverage: PageCoverage; warnings: string[] } => ({
  coverage: { complete: true, confirmed },
  warnings: [],
});

function problem(page: PageResult, text: string): void {
  page.warnings.push(text);
  page.coverage.complete = false;
}

/** "9::02" is 9:02, "::48" is 0:48: the clock is time remaining, minutes optional, one or two colons. */
export function normalizeClock(text: string): string | null {
  const m = /^(\d{0,2}):{1,2}(\d{2})$/.exec(text.trim());
  if (!m || Number(m[2]) > 59) return null;
  return `${Number(m[1] || 0)}:${m[2]}`;
}

function normalizePeriod(text: string): "1" | "2" | "3" | "OT" | "" {
  const value = text.trim();
  const m = /^([123])(?:st|nd|rd)?(?: period)?$/i.exec(value);
  if (m) return m[1] as "1" | "2" | "3";
  return /^(?:ot|overtime)$/i.test(value) ? "OT" : "";
}

function minutesToSeconds(text: string): number | null {
  const m = /^(\d{1,3})(?::(\d{2}))?$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2] ?? 0);
}

const count = (text: string): number | null =>
  /^\d+$/.test(text.trim()) ? Number(text.trim()) : null;

const TEAM_LINK = /\/team\/(\d+)\/home\/?\?season=(\d+)/i;
const teamParam = (href: string) => /[?&](?:amp;)?team=(\d+)/i.exec(href)?.[1];
const seasonParam = (href: string) =>
  /[?&](?:amp;)?season=(\d+)/i.exec(href)?.[1];

/** Rows that hold no row of their own: a nested layout table's outer row is skipped, its inner rows are read. */
function leafRows(html: string): string[][] {
  return [...html.matchAll(/<tr\b[^>]*>((?:(?!<tr\b)[\s\S])*?)<\/tr>/gi)].map(
    (row) =>
      [...(row[1] as string).matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(
        (cell) => cell[1] as string,
      ),
  );
}

function tables(html: string): string[] {
  return [...html.matchAll(/<table\b[\s\S]*?<\/table>/gi)].map((m) => m[0]);
}

function gameRefOf(html: string): string | undefined {
  return (
    /twitter:url"\s+content="[^"]*\/game\/(\d+)\//i.exec(html)?.[1] ??
    /\/game\/(\d+)\/(?:preview|summary|team-stats)/i.exec(html)?.[1]
  );
}

type Header = {
  teams: PageTeam[];
  seasonRef?: string;
  score?: { home: number; away: number };
};

/** The three header blocks of a preview and a summary: away team, game, home team. The title script names home first and settles which block is which. */
function readHeader(html: string, page: PageResult): Header {
  const blocks = html.split('<div class="col col_1">').slice(1, 4);
  if (blocks.length < 3) {
    problem(page, "header: team blocks not found");
    return { teams: [] };
  }
  const read = (block: string) => {
    const link = TEAM_LINK.exec(block);
    const logo = /teamlogos100\/([^"'?\s>]+)/i.exec(block)?.[1];
    const name = htmlText(
      /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(block)?.[1] ?? "",
    );
    return { ref: link?.[1], season: link?.[2], name, logo };
  };
  const [left, middle, right] = [
    read(blocks[0] as string),
    blocks[1] as string,
    read(blocks[2] as string),
  ];
  if (!left.ref || !right.ref || !left.name || !right.name) {
    problem(page, "header: team link or name missing");
    return { teams: [] };
  }
  let away = left;
  let home = right;
  const title = /document\.title\s*=\s*"([^"]*)"/.exec(html)?.[1];
  const heading = title ? decodeEntities(title) : null;
  // A team's own name may end in digits ("Pigeons 2"), so the title is matched against the header's names, each
  // optionally followed by its score.
  const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const titled = (first: string, second: string) =>
    new RegExp(
      `^${literal(first)}(?: \\d+)? vs\\. ${literal(second)}(?: \\d+)? - `,
    ).test(heading ?? "");
  if (heading) {
    if (titled(right.name, left.name)) {
      // header order and title agree: left is away
    } else if (titled(left.name, right.name)) {
      away = right;
      home = left;
      page.warnings.push(
        "header: title names the left team first, sides taken from the title",
      );
    } else {
      problem(page, "header: title names do not match the teams");
    }
  }
  const team = (side: Side, t: typeof left): PageTeam => ({
    side,
    leagueTeamRef: t.ref as string,
    name: t.name,
    ...(t.logo ? { logoFile: safeDecode(t.logo) } : {}),
  });
  const scoreText = /<h1\b[^>]*>\s*(\d+)\s*-\s*(\d+)\s*<\/h1>/i.exec(middle);
  const awayScore = scoreText ? Number(scoreText[1]) : null;
  const homeScore = scoreText ? Number(scoreText[2]) : null;
  const swapped = away !== left;
  return {
    teams: [team("away", away), team("home", home)],
    seasonRef: left.season ?? right.season,
    ...(awayScore !== null && homeScore !== null
      ? {
          score: swapped
            ? { home: awayScore, away: homeScore }
            : { home: homeScore, away: awayScore },
        }
      : {}),
  };
}

/** A league image is requested by filename only, never by an arbitrary URL from a page. */
export function teamLogoFile(html: string) {
  const raw =
    /<img\b[^>]*?\bsrc\s*=\s*["'][^"']*?\/teamlogos100\/([^"'?#]+)(?:[?#][^"']*)?["']/i.exec(
      html,
    )?.[1];
  if (!raw) return;
  const file = safeDecode(decodeEntities(raw)).trim();
  if (file && file.length <= 200 && !file.includes("..") && !/[\\/]/.test(file))
    return file;
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

export function parsePreview(html: string): PreviewPage {
  const page = { ...result(), teams: [] as PageTeam[] } as PreviewPage;
  if (!/<html|<div|<table/i.test(html)) {
    problem(page, "preview: not a page");
    return page;
  }
  const header = readHeader(html, page);
  page.teams = header.teams;
  const gameRef = gameRefOf(html);
  if (gameRef) page.gameRef = gameRef;
  if (header.seasonRef) page.seasonRef = header.seasonRef;
  return page;
}

function sectionOf(html: string, from: RegExp, to?: RegExp): string {
  const start = from.exec(html);
  if (!start) return "";
  const rest = html.slice(start.index + start[0].length);
  const end = to ? to.exec(rest) : null;
  return end ? rest.slice(0, end.index) : rest;
}

const PERIOD_BAR = /<div\b[^>]*bg-secondary[^>]*>([\s\S]*?)<\/div>/gi;

/** Cards of one section: every card sits in a `div.row.mb-3`, under the period bar it follows. */
function cards(section: string): { period: string; card: string }[] {
  const out: { period: string; card: string }[] = [];
  const bars = [...section.matchAll(PERIOD_BAR)];
  bars.forEach((bar, i) => {
    const start = (bar.index as number) + bar[0].length;
    const end = bars[i + 1]?.index ?? section.length;
    const chunk = section.slice(start, end);
    for (const card of chunk.split('<div class="row mb-3">').slice(1)) {
      out.push({ period: htmlText(bar[1] as string), card });
    }
  });
  return out;
}

export function parseSummary(html: string): SummaryPage {
  const page = {
    ...result(),
    teams: [],
    goals: [],
    penalties: [],
  } as SummaryPage;
  if (!/SCORING SUMMARY|PENALTY SUMMARY/.test(html)) {
    problem(page, "summary: no scoring or penalty summary");
    return page;
  }
  const header = readHeader(html, page);
  page.teams = header.teams;
  const gameRef = gameRefOf(html);
  if (gameRef) page.gameRef = gameRef;
  if (header.seasonRef) page.seasonRef = header.seasonRef;
  if (header.score) page.score = header.score;
  const sideOf = new Map(header.teams.map((t) => [t.leagueTeamRef, t.side]));

  const scoring = sectionOf(
    html,
    />\s*SCORING SUMMARY\s*<\/h1>/i,
    />\s*PENALTY SUMMARY\s*<\/h1>/i,
  );
  for (const { period: bar, card } of cards(scoring)) {
    const teamRef = TEAM_LINK.exec(card)?.[1];
    const side = teamRef ? sideOf.get(teamRef) : undefined;
    const when = /(\d*:{1,2}\d{2})\s*\|\s*(\w+)/.exec(htmlText(card));
    if (!teamRef || !side || !when) {
      problem(page, `goal ${page.goals.length + 1}: team or time not read`);
      continue;
    }
    const clock = normalizeClock(when[1] as string);
    if (!clock)
      problem(
        page,
        `goal ${page.goals.length + 1}: clock "${when[1]}" not read`,
      );
    const period = normalizePeriod(when[2] as string) || normalizePeriod(bar);
    if (!period)
      problem(page, `goal ${page.goals.length + 1}: period not read`);
    const scorer = /<a\b[^>]*href="([^"]*\/player\/(\d+)\/[^"]*)"/i.exec(card);
    const assistBlock =
      /<div class="mt-0">([\s\S]*?)<\/div>/i.exec(card)?.[1] ?? "";
    const assistRefs = [...assistBlock.matchAll(/\/player\/(\d+)\//gi)].map(
      (m) => m[1] as string,
    );
    if (!scorer) problem(page, `goal ${page.goals.length + 1}: no scorer link`);
    const badge = /class="badge[^"]*"[^>]*>\s*(PPG|SHG|ENG)\s*</i
      .exec(card)?.[1]
      ?.toUpperCase();
    page.goals.push({
      seq: page.goals.length + 1,
      side,
      leagueTeamRef: teamRef,
      period,
      clock: clock ?? "",
      ...(scorer ? { scorerRef: scorer[2] as string } : {}),
      assistRefs,
      ...(badge ? { strength: badge.slice(0, 2) as "PP" | "SH" | "EN" } : {}),
    });
  }

  const penalties = sectionOf(
    html,
    />\s*PENALTY SUMMARY\s*<\/h1>/i,
    /<h1\b[^>]*>\s*Referees\s*<\/h1>/i,
  );
  for (const { period: bar, card } of cards(penalties)) {
    const teamRef = TEAM_LINK.exec(card)?.[1];
    const side = teamRef ? sideOf.get(teamRef) : undefined;
    const when = /(\d*:{1,2}\d{2})\s*\|\s*(\w+)/.exec(htmlText(card));
    // The card prints the player and the infraction twice for two screen sizes: only the first copy is read.
    const first = /<div class="col_1">([\s\S]*?)<\/div>/i.exec(card)?.[1] ?? "";
    const link = /\/player\/(\d+)\//i.exec(first);
    const infraction = htmlText(
      /<span\b[^>]*border-left[^>]*>([\s\S]*?)<\/span>/i.exec(first)?.[1] ?? "",
    );
    const label = htmlText(
      first.replace(/<span\b[^>]*border-left[\s\S]*?<\/span>/i, ""),
    );
    const minutes = /badge[^>]*>\s*(\d+:\d{2})\s*</i.exec(card)?.[1];
    const n = page.penalties.length + 1;
    if (!teamRef || !side || !when || !infraction) {
      problem(page, `penalty ${n}: team, time or infraction not read`);
      continue;
    }
    const bench = !link && /^bench minor$/i.test(label);
    if (!link && !bench)
      problem(page, `penalty ${n}: no player link and not a bench minor`);
    const clock = normalizeClock(when[1] as string);
    if (!clock) problem(page, `penalty ${n}: clock "${when[1]}" not read`);
    page.penalties.push({
      seq: n,
      side,
      leagueTeamRef: teamRef,
      playerRef: link ? (link[1] as string) : null,
      bench,
      period: normalizePeriod(when[2] as string) || normalizePeriod(bar),
      clock: clock ?? "",
      infraction,
      seconds: minutes ? minutesToSeconds(minutes) : null,
    });
  }
  return page;
}

export function parseScoresheet(html: string): ScoresheetPage {
  const page = {
    ...result(),
    teams: [],
    dressed: [],
    goals: [],
    penalties: [],
    goalies: [],
  } as ScoresheetPage;
  if (!/(?:HOME|AWAY) TEAM/.test(html)) {
    problem(page, "scoresheet: no team header");
    return page;
  }
  type State =
    | "none"
    | "dressed"
    | "goals"
    | "penalties"
    | "goalies"
    | "periods"
    | "shots";
  let state: State = "none";
  let side: Side = "home";
  let wantName = false;
  const lines: ScoresheetPage["goalies"] = [];
  const totals: { home?: number; away?: number } = {};
  for (const cells of leafRows(html)) {
    const text = cells.map(htmlText);
    const head = text[0] ?? "";
    if (text.length === 1) {
      const m =
        /^(HOME|AWAY) TEAM(?: (SCORING SUMMARY|PENALTY SUMMARY))?$/.exec(
          head,
        ) ?? /^(HOME|AWAY) (GOALIE) STATS$/.exec(head);
      if (m) {
        side = m[1] === "HOME" ? "home" : "away";
        state = !m[2]
          ? "dressed"
          : m[2] === "SCORING SUMMARY"
            ? "goals"
            : m[2] === "GOALIE"
              ? "goalies"
              : "penalties";
        wantName = state === "dressed";
        continue;
      }
      if (head === "SCORING SUMMARY") state = "periods";
      else if (head === "SHOTS SUMMARY") state = "shots";
      else if (wantName && head) {
        page.teams.push({ side, name: head });
        wantName = false;
      } else {
        const info =
          /Date:\s*(.+?)\s+Time:\s*(.+?)\s+Division:\s*(.+?)\s+Arena:\s*(.+)$/.exec(
            head,
          );
        if (info) {
          const date = parseLocalDate(info[1] as string);
          const time = parseLocalClock(info[2] as string);
          if (date) page.localDate = date;
          if (time) page.localTime = time;
          page.division = info[3] as string;
          page.arena = info[4] as string;
        }
      }
      continue;
    }
    if (head === "No" || head === "Name" || head === "#") continue;
    if (state === "dressed" && text.length === 2) {
      const name = (text[1] as string).replace(/\s*\(G\)$/, "");
      if (name === "." || head === ".") continue;
      if (!/^\d+$/.test(head) || !name) {
        problem(page, `dressed: row "${head}" not read`);
        continue;
      }
      page.dressed.push({
        side,
        number: head,
        name,
        goalie: /\(G\)$/.test(text[1] as string),
      });
    } else if (state === "goals" && text.length === 8) {
      if (head === "." || text[1] === ".") continue;
      const clock = normalizeClock(text[2] as string);
      const period = normalizePeriod(text[1] as string);
      const type = (text[7] as string).toUpperCase();
      const n = page.goals.length + 1;
      if (!clock || !period || !/^\d+$/.test(text[3] as string)) {
        problem(page, `goal ${n}: row not read`);
        continue;
      }
      if (type !== "" && !["EV", "PP", "SH", "EN"].includes(type)) {
        problem(page, `goal ${n}: type "${type}" unknown`);
      }
      page.goals.push({
        seq: n,
        side,
        period,
        clock,
        scorerNumber: text[3] as string,
        assistNumbers: [text[4], text[6]].filter((a): a is string =>
          /^\d+$/.test(a ?? ""),
        ),
        type: ["EV", "PP", "SH", "EN"].includes(type) ? (type as "EV") : "",
      });
    } else if (state === "penalties" && text.length === 6) {
      if (head === "." || text[1] === ".") continue;
      const clock = normalizeClock(text[2] as string);
      const n = page.penalties.length + 1;
      if (!clock || !normalizePeriod(text[1] as string)) {
        problem(page, `penalty ${n}: row not read`);
        continue;
      }
      page.penalties.push({
        seq: n,
        side,
        period: normalizePeriod(text[1] as string),
        clock,
        number: text[3] as string,
        infraction: text[4] as string,
        seconds: minutesToSeconds(`${text[5]}:00`),
      });
    } else if (state === "goalies" && text.length === 5) {
      if (head === ".") continue;
      const [ga, sa, sv] = [
        count(text[2] as string),
        count(text[3] as string),
        count(text[4] as string),
      ];
      if (
        ga === null ||
        sa === null ||
        sv === null ||
        !/^\d+:\d{2}$/.test(text[1] as string)
      ) {
        problem(page, `goalie "${head}": line not read`);
        continue;
      }
      lines.push({
        side,
        name: head,
        minutes: text[1] as string,
        goalsAgainst: ga,
        shotsAgainst: sa,
        saves: sv,
        repeatsTeamTotals: false,
      });
    } else if (
      state === "periods" &&
      text.length === 6 &&
      (head === "HOME" || head === "AWAY")
    ) {
      const total = count(text[5] as string);
      if (total === null) {
        problem(page, `score: ${head} total not read`);
      } else {
        totals[head === "HOME" ? "home" : "away"] = total;
      }
    }
  }
  if (totals.home !== undefined && totals.away !== undefined)
    page.score = { home: totals.home, away: totals.away };
  else if (totals.home !== undefined || totals.away !== undefined)
    problem(page, "score: only one total row read");
  for (const s of ["home", "away"] as const) {
    const own = lines.filter((l) => l.side === s);
    const same = repeatedGoalieTotals(
      own,
      page.score?.[s === "home" ? "away" : "home"],
    );
    for (const l of own) page.goalies.push({ ...l, repeatsTeamTotals: same });
  }
  if (page.teams.length !== 2)
    problem(page, "scoresheet: team names not found");
  if (page.dressed.length === 0)
    problem(page, "scoresheet: no dressed players");
  return page;
}

type GoalieTotals = Pick<
  ScoresheetPage["goalies"][number],
  "minutes" | "goalsAgainst" | "shotsAgainst" | "saves"
>;

/** A league page can repeat the whole team's line for every dressed goalie. */
export function repeatedGoalieTotals(
  lines: GoalieTotals[],
  goalsAgainst: number | undefined,
) {
  const first = lines[0];
  return (
    lines.length > 1 &&
    !!first &&
    (goalsAgainst === undefined || goalsAgainst === first.goalsAgainst) &&
    lines.every(
      (g) =>
        g.minutes === first.minutes &&
        g.goalsAgainst === first.goalsAgainst &&
        g.shotsAgainst === first.shotsAgainst &&
        g.saves === first.saves,
    )
  );
}

/** The player and goalie tables list team refs. The summary supplies their home and away sides. */
export function parseTeamStats(
  html: string,
  sides: { home?: string; away?: string } = {},
): TeamStatsPage {
  const page = {
    ...result(),
    teams: [],
    players: [],
    goalies: [],
  } as TeamStatsPage;
  const sections = [
    ...html.matchAll(
      /<h1\b[^>]*>([^<]*?)\s+(Players|Goalies)\s*<\/h1>\s*(<table\b[\s\S]*?<\/table>)/gi,
    ),
  ];
  if (sections.length === 0) {
    problem(page, "team-stats: no player or goalie table");
    return page;
  }
  const sideOf = (ref: string): Side | null =>
    ref === sides.home ? "home" : ref === sides.away ? "away" : null;
  for (const section of sections) {
    const name = htmlText(section[1] as string);
    const goalies = (section[2] as string).toLowerCase() === "goalies";
    let ref: string | undefined;
    for (const cells of leafRows(section[3] as string)) {
      const link = /<a\b[^>]*href="([^"]*\/player\/(\d+)\/[^"]*)"/i.exec(
        cells[1] ?? "",
      );
      if (!link) continue;
      const text = cells.map(htmlText);
      const lineRef = teamParam(link[1] as string);
      if (!lineRef) {
        problem(page, `team-stats: player ${link[2]} link has no team`);
        continue;
      }
      ref ??= lineRef;
      if (lineRef !== ref) {
        problem(
          page,
          `team-stats: player ${link[2]} is on team ${lineRef}, not ${ref}`,
        );
        continue;
      }
      const nums = text.slice(2).map(count);
      const base = {
        leagueTeamRef: ref,
        side: sideOf(ref),
        playerRef: link[2] as string,
        name: text[1] as string,
        number: text[0] as string,
      };
      if (goalies) {
        const [sa, ga, sv] = nums;
        if (
          sa == null ||
          ga == null ||
          sv == null ||
          !/^\d+:\d{2}$/.test(text[6] ?? "")
        ) {
          problem(page, `team-stats: goalie ${link[2]} line not read`);
          continue;
        }
        page.goalies.push({
          ...base,
          shotsAgainst: sa,
          goalsAgainst: ga,
          saves: sv,
          minutes: text[6] as string,
        });
      } else {
        const [g, a, p, pim] = nums;
        if (g == null || a == null || p == null || pim == null) {
          problem(page, `team-stats: player ${link[2]} line not read`);
          continue;
        }
        page.players.push({ ...base, goals: g, assists: a, points: p, pim });
      }
    }
    if (ref && !page.teams.some((t) => t.leagueTeamRef === ref)) {
      page.teams.push({ leagueTeamRef: ref, name, side: sideOf(ref) });
    }
  }
  if (page.teams.some((t) => t.side === null)) {
    problem(page, "team-stats: side of a team not known");
  }
  return page;
}

/** `/suspensions`: the table with Date, Player, Team, Division, Games and Details columns; a second copy of it (a small-screen one) is ignored. The suspension id is the `/suspension-details/<id>` link. */
export function parseSuspensions(html: string): SuspensionsPage {
  const page = { ...result(), suspensions: [] } as SuspensionsPage;
  const table = tables(html).find(
    (t) =>
      /<th\b[^>]*>\s*Details\s*<\/th>/i.test(t) &&
      /<th\b[^>]*>\s*Games\s*<\/th>/i.test(t),
  );
  if (!table) {
    problem(page, "suspensions: no table");
    return page;
  }
  const seen = new Set<string>();
  for (const cells of leafRows(table)) {
    if (cells.length < 6) continue;
    const id = /\/suspension-details\/(\d+)/i.exec(cells[5] as string)?.[1];
    const player = /<a\b[^>]*href="([^"]*\/player\/(\d+)\/[^"]*)"/i.exec(
      cells[1] as string,
    );
    const team = TEAM_LINK.exec(cells[2] as string);
    const date = parseLocalDate(htmlText(cells[0] as string));
    const games = count(htmlText(cells[4] as string));
    if (!id || !player || !date || games === null) {
      problem(page, `suspensions: row ${id ?? "without id"} not read`);
      continue;
    }
    const teamRef = team?.[1] ?? teamParam(player[1] as string);
    const seasonRef = team?.[2] ?? seasonParam(player[1] as string);
    if (!teamRef || !seasonRef) {
      problem(page, `suspensions: row ${id} has no team or season`);
      continue;
    }
    if (seen.has(id)) {
      problem(page, `suspensions: id ${id} listed twice`);
      continue;
    }
    seen.add(id);
    page.suspensions.push({
      leagueKey: id,
      playerRef: player[2] as string,
      leagueTeamRef: teamRef,
      seasonRef,
      onDate: date,
      division: htmlText(cells[3] as string),
      games,
    });
  }
  if (page.suspensions.length === 0 && page.coverage.complete) {
    problem(page, "suspensions: no rows");
  }
  return page;
}
