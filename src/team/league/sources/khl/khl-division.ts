import type { LeagueDivisionRecord } from "../../provider.ts";
import { htmlText } from "../../util.ts";
import { teamLogoFile } from "./khl-pages.ts";

/**
 * The division read, from three kinds of page: any standings page (its division menu names every division's standings page),
 * one division's standings page (its teams and the games each has played) and a team's season stats page (skaters and goalies).
 * Pure functions over the page text.
 */

/** The league's label for a division as its teams store it: the heading without its leading "Division". */
export const divisionLabel = (text: string): string =>
  htmlText(text).replace(/^Division\s+/i, "");

export type DivisionPageResult<T> = T & { warnings: string[] };

/** A team page's heading: the team's name and its division's label. */
export function parseTeamHeader(
  html: string,
): { name: string; division: string; logoFile?: string } | null {
  const head =
    /<h1\b[^>]*>([^<]+)<\/h1>\s*<div\b[^>]*class="[^"]*\bp3\b[^"]*"[^>]*>([^<]+)<\/div>/i.exec(
      html,
    );
  const name = head ? htmlText(head[1] as string) : "";
  const division = head ? divisionLabel(head[2] as string) : "";
  if (!head || !name || !division) return null;
  // Only the image immediately before the team heading belongs to this team.
  const start = html.lastIndexOf("<img", head.index);
  const logoFile =
    start >= 0 && head.index - start < 512
      ? teamLogoFile(html.slice(start, head.index))
      : undefined;
  return { name, division, ...(logoFile ? { logoFile } : {}) };
}

/** Every division in the menu of a standings page, with the id of its standings page. */
export function parseDivisionDirectory(
  html: string,
): { divisionRef: string; standingsRef: string }[] {
  const found = new Map<string, string>();
  for (const link of html.matchAll(
    /<a\b[^>]*href="\/standings\/(\d+)\/?\?season=\d+"[^>]*>([\s\S]*?)<\/a>/gi,
  )) {
    const divisionRef = divisionLabel(link[2] as string);
    if (divisionRef && !found.has(divisionRef))
      found.set(divisionRef, link[1] as string);
  }
  return [...found].map(([divisionRef, standingsRef]) => ({
    divisionRef,
    standingsRef,
  }));
}

export type DivisionStandings = {
  /** The label the page's heading gives; empty when it has none. */
  divisionRef: string;
  teams: { leagueTeamRef: string; name: string; played: number }[];
};

/** One division's standings page: each team with the games it has played. */
export function parseDivisionStandings(
  html: string,
): DivisionPageResult<DivisionStandings> {
  const warnings: string[] = [];
  const heading = /<h2\b[^>]*>\s*(Division[^<]*)<\/h2>/i.exec(html);
  const teams = new Map<
    string,
    { leagueTeamRef: string; name: string; played: number }
  >();
  const body = html.slice(html.search(/<tbody\b/i) + 1);
  for (const row of body.matchAll(/<tr>([\s\S]*?)<\/tr>/gi)) {
    const link =
      /<a\b[^>]*href="\/team\/(\d+)\/home\/?\?season=\d+"[^>]*>([\s\S]*?)<\/a>/i.exec(
        row[1] as string,
      );
    if (!link) continue;
    const after = (row[1] as string).slice((link.index ?? 0) + link[0].length);
    // The page closes its number cells with the wrong tag: the first number after the name is the games played.
    const played = /<t[hd]\b[^>]*>\s*(\d+)\s*<\/t[hd]>/i.exec(after)?.[1];
    if (played === undefined) {
      warnings.push(`standings: team ${link[1]} has no games played`);
      continue;
    }
    teams.set(link[1] as string, {
      leagueTeamRef: link[1] as string,
      name: htmlText(link[2] as string),
      played: Number(played),
    });
  }
  if (!teams.size) warnings.push("standings: no teams");
  return {
    divisionRef: heading ? divisionLabel(heading[1] as string) : "",
    teams: [...teams.values()],
    warnings,
  };
}

const whole = (text: string): number | null =>
  /^\d+$/.test(text) ? Number(text) : null;

const rowsOf = (table: string) =>
  [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((row) =>
    [...(row[1] as string).matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(
      (cell) => cell[1] as string,
    ),
  );

const tableOf = (html: string, id: string) =>
  new RegExp(`<table\\b[^>]*id="${id}"[^>]*>[\\s\\S]*?</table>`, "i").exec(
    html,
  )?.[0];

/** A team's final games. The league prints the winner's score first regardless of which team was home. */
export function parseDivisionResults(html: string, teamRef: string) {
  const results: NonNullable<LeagueDivisionRecord["results"]> = [];
  const warnings: string[] = [];
  let found = false;
  for (const table of html.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)) {
    const headers = [...table[0].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map(
      (cell) => htmlText(cell[1] ?? ""),
    );
    const columns = ["H/A", "Opponent", "Result", "Score", "Status"].map(
      (name) => headers.indexOf(name),
    );
    if (columns.includes(-1)) continue;
    found = true;
    for (const row of rowsOf(table[0])) {
      const [side, opponent, outcome, score, status] = columns.map(
        (i) => row[i] ?? "",
      );
      if (!/^final\b/i.test(htmlText(status ?? ""))) continue;
      const home = htmlText(side ?? "");
      const result = htmlText(outcome ?? "");
      const opponentRef = /href="\/team\/(\d+)\/home\b/i.exec(
        opponent ?? "",
      )?.[1];
      const gameRef = /href="\/game\/(\d+)\/summary\b/i.exec(status ?? "")?.[1];
      const scores = /^(\d+)\s*-\s*(\d+)$/.exec(htmlText(score ?? ""));
      const high = Number(scores?.[1]),
        low = Number(scores?.[2]);
      if (
        !gameRef ||
        !opponentRef ||
        !scores ||
        !["HOME", "AWAY"].includes(home) ||
        !["W", "L", "T"].includes(result) ||
        high < low ||
        (high === low) !== (result === "T")
      ) {
        warnings.push("schedule: unreadable final result");
        continue;
      }
      const homeWon = (home === "HOME") === (result === "W");
      results.push({
        gameRef,
        homeRef: home === "HOME" ? teamRef : opponentRef,
        awayRef: home === "AWAY" ? teamRef : opponentRef,
        homeScore: homeWon ? high : low,
        awayScore: homeWon ? low : high,
      });
    }
  }
  if (!found) warnings.push("schedule: no results table");
  return { results, warnings };
}

export type TeamSeasonStats = Required<
  Pick<LeagueDivisionRecord, "skaters" | "goalies">
>;

/**
 * A team's season stats page: a skaters table (number, player, games, goals, assists, points, points a game, shorthanded,
 * powerplay, penalty minutes) and a goalies table (number, player, games, minutes, wins, losses, ties, goals against, average,
 * shots against, save percentage, shutouts). A team with no games has both tables empty; a page with no table is not a stats page.
 */
export function parseTeamSeasonStats(
  html: string,
  leagueTeamRef: string,
): DivisionPageResult<TeamSeasonStats & { found: boolean }> {
  const warnings: string[] = [];
  const skatersTable = tableOf(html, "myTable");
  const goaliesTable = tableOf(html, "myTable2");
  const skaters: TeamSeasonStats["skaters"] = [];
  const goalies: TeamSeasonStats["goalies"] = [];
  const player = (cells: string[]) => {
    const link = /<a\b[^>]*href="[^"]*\/player\/(\d+)\/home[^"]*"[^>]*>/i.exec(
      cells[1] ?? "",
    );
    return link
      ? { playerRef: link[1] as string, name: htmlText(cells[1] as string) }
      : null;
  };
  for (const cells of rowsOf(skatersTable ?? "")) {
    const who = player(cells);
    if (!who) continue;
    const [games, goals, assists, , , , , pim] = cells
      .slice(2)
      .map((cell) => whole(htmlText(cell)));
    if (
      !who.name ||
      games == null ||
      goals == null ||
      assists == null ||
      pim == null
    ) {
      warnings.push(`stats: skater ${who.playerRef} line not read`);
      continue;
    }
    skaters.push({
      leagueTeamRef,
      ...who,
      games,
      goals,
      assists,
      pim,
    });
  }
  for (const cells of rowsOf(goaliesTable ?? "")) {
    const who = player(cells);
    if (!who) continue;
    const text = cells.map(htmlText);
    const games = whole(text[2] ?? "");
    const goalsAgainst = whole(text[7] ?? "");
    const percent = /^\.?\d+(?:\.\d+)?$/.test(text[10] ?? "")
      ? Number(text[10])
      : null;
    if (!who.name || games == null || goalsAgainst == null) {
      warnings.push(`stats: goalie ${who.playerRef} line not read`);
      continue;
    }
    goalies.push({
      leagueTeamRef,
      ...who,
      games,
      savePct: percent === null || percent > 1 ? null : percent,
      goalsAgainst,
    });
  }
  const found = skatersTable !== undefined || goaliesTable !== undefined;
  if (!found) warnings.push("stats: no stats table");
  return { skaters, goalies, found, warnings };
}

/** `10B` is tier 10, letter B; `1` and `2` have no letter. Any other label (a women's or a main division) is not on the ladder. */
const rung = (label: string) => {
  const match = /^(\d{1,2})([A-D]?)$/.exec(label);
  return match
    ? {
        tier: Number(match[1]),
        letter: match[2] ? (match[2] as string).charCodeAt(0) - 64 : 0,
      }
    : null;
};

/**
 * Strongest first, one step per division: tier times four plus the letter (10A is 41, 10B is 42). Divisions 1 and 2 have
 * no letter and sit one step each above 3A (11 and 12). A tier from 3 up without a letter is not a division, so it is not
 * on the ladder.
 */
export const khlDivisionRank = (division: string): number | undefined => {
  const here = rung(division);
  if (!here) return undefined;
  const rank =
    here.letter === 0
      ? here.tier <= 2
        ? 10 + here.tier
        : undefined
      : here.tier >= 3
        ? here.tier * 4 + here.letter
        : undefined;
  return rank !== undefined && Number.isFinite(rank) ? rank : undefined;
};

const LADDER = [
  "1",
  "2",
  ...["A", "B", "C", "D"].flatMap((letter) =>
    Array.from({ length: 10 }, (_, i) => `${i + 3}${letter}`),
  ),
];

/**
 * The divisions whose players say most about `division`, nearest first: another letter of the same tier, then the tiers
 * above and below, the stronger of two equally near first (division 1 is the strongest). Worked out from the label alone;
 * the engine keeps those the season has.
 */
export function khlDivisionNeighbours(division: string): string[] {
  const here = rung(division);
  if (!here) return [];
  const distance = (label: string) => {
    const there = rung(label) as { tier: number; letter: number };
    return (
      Math.abs(there.tier - here.tier) * 4 +
      Math.abs(there.letter - here.letter)
    );
  };
  return LADDER.filter((label) => label !== division).sort((a, b) => {
    const x = rung(a) as { tier: number; letter: number };
    const y = rung(b) as { tier: number; letter: number };
    return distance(a) - distance(b) || x.tier - y.tier || x.letter - y.letter;
  });
}
