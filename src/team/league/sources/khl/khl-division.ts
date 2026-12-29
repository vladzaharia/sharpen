import type { LeagueDivisionRecord } from "../../provider.ts";
import { parseLocalClock, parseLocalDate } from "../../util.ts";
import { pageText } from "../plain.ts";
import {
  attributes,
  cellsOf,
  elements,
  findLink,
  firstElement,
  matchAt,
  startTags,
} from "../scan.ts";
import { teamLogoFile } from "./khl-pages.ts";

/**
 * The division read, from three kinds of page: any standings page (its division menu names every division's standings page),
 * one division's standings page (its teams and the games each has played) and a team's season stats page (skaters and goalies).
 * Pure functions over the page text.
 */

/** The league's label for a division as its teams store it: the heading without its leading "Division". */
export const divisionLabel = (text: string): string =>
  pageText(text).replace(/^Division\s+/i, "");

export type DivisionPageResult<T> = T & { warnings: string[] };

/** The first `<h1>name</h1>` followed by the `p3` line that names the division. */
function headingOf(
  html: string,
): { index: number; name: string; division: string } | null {
  const betweenThem = /<\/h1>\s*(?=<div\b)/iy;
  const lineEnd = /<\/div>/iy;
  for (const heading of startTags(html, "h1")) {
    const nameEnd = html.indexOf("<", heading.end);
    if (nameEnd < 0) break;
    if (nameEnd === heading.end) continue;
    const close = matchAt(betweenThem, html, nameEnd);
    if (!close) continue;
    const line = nameEnd + close[0].length;
    const tagEnd = html.indexOf(">", line);
    if (tagEnd < 0) break;
    const tag = html.slice(line, tagEnd + 1);
    if (!attributes(tag, "class").some((value) => /\bp3\b/i.test(value)))
      continue;
    const textEnd = html.indexOf("<", tagEnd + 1);
    if (textEnd <= tagEnd + 1 || !matchAt(lineEnd, html, textEnd)) continue;
    return {
      index: heading.index,
      name: html.slice(heading.end, nameEnd),
      division: html.slice(tagEnd + 1, textEnd),
    };
  }
  return null;
}

/** A team page's heading: the team's name and its division's label. */
export function parseTeamHeader(
  html: string,
): { name: string; division: string; logoFile?: string } | null {
  const head = headingOf(html);
  const name = head ? pageText(head.name) : "";
  const division = head ? divisionLabel(head.division) : "";
  if (!head || !name || !division) return null;
  // Only the image immediately before the team heading belongs to this team.
  const start = html.lastIndexOf("<img", head.index);
  const logoFile =
    start >= 0 && head.index - start < 512
      ? teamLogoFile(html.slice(start, head.index))
      : undefined;
  return { name, division, ...(logoFile ? { logoFile } : {}) };
}

/** The elements of a link whose href `pattern` takes, with what the pattern captured. */
function* linksTo(html: string, pattern: RegExp) {
  const refOf = (tag: string) =>
    attributes(tag, "href")
      .map((href) => pattern.exec(href)?.[1])
      .find((ref) => ref !== undefined);
  for (const link of elements(html, "a", (tag) => refOf(tag) !== undefined))
    yield { ...link, ref: refOf(link.tag) as string };
}

/** Every division in the menu of a standings page, with the id of its standings page. */
export function parseDivisionDirectory(
  html: string,
): { divisionRef: string; standingsRef: string }[] {
  const found = new Map<string, string>();
  for (const link of linksTo(html, /^\/standings\/(\d+)\/?\?season=\d+$/i)) {
    const divisionRef = divisionLabel(link.inner);
    if (divisionRef && !found.has(divisionRef))
      found.set(divisionRef, link.ref);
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

function divisionHeading(html: string): string | undefined {
  const text = /\s*(Division[^<]*)<\/h2>/iy;
  for (const heading of startTags(html, "h2")) {
    const found = matchAt(text, html, heading.end);
    if (found) return found[1];
  }
}

function firstNumberCell(html: string): string | undefined {
  const number = /\s*(\d+)\s*<\/t[hd]>/iy;
  for (const cell of startTags(html, "t[hd]")) {
    const found = matchAt(number, html, cell.end);
    if (found) return found[1];
  }
}

/** One division's standings page: each team with the games it has played. */
export function parseDivisionStandings(
  html: string,
): DivisionPageResult<DivisionStandings> {
  const warnings: string[] = [];
  const heading = divisionHeading(html);
  const teams = new Map<
    string,
    { leagueTeamRef: string; name: string; played: number }
  >();
  const body = html.slice(html.search(/<tbody\b/i) + 1);
  const bare = (tag: string) => tag.toLowerCase() === "<tr>";
  for (const row of elements(body, "tr", bare)) {
    const link = linksTo(
      row.inner,
      /^\/team\/(\d+)\/home\/?\?season=\d+$/i,
    ).next().value;
    if (!link) continue;
    const after = row.inner.slice(link.close);
    // The page closes its number cells with the wrong tag: the first number after the name is the games played.
    const played = firstNumberCell(after);
    if (played === undefined) {
      warnings.push(`standings: team ${link.ref} has no games played`);
      continue;
    }
    teams.set(link.ref, {
      leagueTeamRef: link.ref,
      name: pageText(link.inner),
      played: Number(played),
    });
  }
  if (!teams.size) warnings.push("standings: no teams");
  return {
    divisionRef: heading ? divisionLabel(heading) : "",
    teams: [...teams.values()],
    warnings,
  };
}

const whole = (text: string): number | null =>
  /^\d+$/.test(text) ? Number(text) : null;

const rowsOf = (table: string) =>
  [...elements(table, "tr")].map((row) => cellsOf(row.inner));

const tableOf = (html: string, id: string) => {
  const named = new RegExp(`id="${id}"`, "i");
  const found = firstElement(html, "table", (tag) => named.test(tag));
  return found && html.slice(found.index, found.close);
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Sun, Sep 20" names no year. A final game is past, so it is the newest such day, and its weekday must agree. */
function finalStart(date: string, time: string, now: number) {
  const [, weekday, day] = /^(\w{3}), (\w{3} \d{1,2})$/.exec(date) ?? [];
  const clock = parseLocalClock(time);
  if (!day || !clock) return undefined;
  const today = new Date(now).toISOString().slice(0, 10);
  const year = Number(today.slice(0, 4));
  const played = [year, year - 1]
    .map((y) => parseLocalDate(`${day}, ${y}`))
    .find((at) => at && at <= today);
  return played && WEEKDAYS[new Date(played).getUTCDay()] === weekday
    ? `${played}T${clock}`
    : undefined;
}

/** A team's final games. The league prints the winner's score first regardless of which team was home. */
export function parseDivisionResults(
  html: string,
  teamRef: string,
  now = Date.now(),
) {
  const results: NonNullable<LeagueDivisionRecord["results"]> = [];
  const warnings: string[] = [];
  let found = false;
  for (const element of elements(html, "table")) {
    const table = html.slice(element.index, element.close);
    const headers = [...elements(table, "th")].map((cell) =>
      pageText(cell.inner),
    );
    const columns = ["H/A", "Opponent", "Result", "Score", "Status"].map(
      (name) => headers.indexOf(name),
    );
    if (columns.includes(-1)) continue;
    found = true;
    const [date, time] = ["Date", "Time"].map((name) => headers.indexOf(name));
    for (const row of rowsOf(table)) {
      const [side, opponent, outcome, score, status] = columns.map(
        (i) => row[i] ?? "",
      );
      if (!/^final\b/i.test(pageText(status ?? ""))) continue;
      const home = pageText(side ?? "");
      const result = pageText(outcome ?? "");
      const opponentRef = /href="\/team\/(\d+)\/home\b/i.exec(
        opponent ?? "",
      )?.[1];
      const gameRef = /href="\/game\/(\d+)\/summary\b/i.exec(status ?? "")?.[1];
      const scores = /^(\d+)\s*-\s*(\d+)$/.exec(pageText(score ?? ""));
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
      const localStart = finalStart(
        pageText(row[date ?? -1] ?? ""),
        pageText(row[time ?? -1] ?? ""),
        now,
      );
      const name = pageText(opponent ?? "");
      results.push({
        gameRef,
        homeRef: home === "HOME" ? teamRef : opponentRef,
        awayRef: home === "AWAY" ? teamRef : opponentRef,
        homeScore: homeWon ? high : low,
        awayScore: homeWon ? low : high,
        ...(localStart && { localStart }),
        ...(name && { [home === "HOME" ? "awayName" : "homeName"]: name }),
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
    const link = findLink(cells[1] ?? "", /\/player\/(\d+)\/home/i);
    const number = pageText(cells[0] ?? "");
    return link
      ? {
          playerRef: link.match[1] as string,
          name: pageText(cells[1] as string),
          ...(/^\d{1,2}$/.test(number) && { number: Number(number) }),
        }
      : null;
  };
  for (const cells of rowsOf(skatersTable ?? "")) {
    const who = player(cells);
    if (!who) continue;
    const [games, goals, assists, , , , , pim] = cells
      .slice(2)
      .map((cell) => whole(pageText(cell)));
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
    const text = cells.map(pageText);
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
