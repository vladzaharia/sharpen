import { afterEach, describe, expect, it, vi } from "vitest";
import { khlSource } from "../src/team/league/sources/khl";
import { parseRoster } from "../src/team/league/sources/khl/khl";
import {
  parseDivisionDirectory,
  parseDivisionResults,
  parseDivisionStandings,
  parseTeamHeader,
  parseTeamSeasonStats,
} from "../src/team/league/sources/khl/khl-division";
import {
  parsePreview,
  parseScoresheet,
  parseSummary,
  parseSuspensions,
  parseTeamStats,
  teamLogoFile,
} from "../src/team/league/sources/khl/khl-pages";
import { cellsOf, leafRows, openRows } from "../src/team/league/sources/scan";
import { htmlText } from "../src/team/league/util";

/** Pieces of a page that never finishes what it starts. */
const UNFINISHED = [
  "<",
  "<a ",
  "<a>",
  '<a href="',
  '<a href="/team/1">',
  "<table ",
  "<table>",
  "<tr ",
  "<tr>",
  "<td>",
  "<th>",
  "<img ",
  "<h1>",
  "<h1 ",
  "<ul>",
  '<button class="dropdown-toggle">x',
  "<span>",
  "<div ",
  "Game ",
  " \n",
];

const PARSERS: Record<string, (html: string) => unknown> = {
  preview: parsePreview,
  summary: parseSummary,
  scoresheet: parseScoresheet,
  teamStats: (html) => parseTeamStats(html),
  suspensions: parseSuspensions,
  logo: teamLogoFile,
  teamHeader: parseTeamHeader,
  divisionDirectory: parseDivisionDirectory,
  divisionStandings: parseDivisionStandings,
  divisionResults: (html) => parseDivisionResults(html, "1"),
  seasonStats: (html) => parseTeamSeasonStats(html, "1"),
  roster: (html) => parseRoster(html, { seasonRef: "1", leagueTeamRef: "1" }),
  directory: (html) => khlSource.directory?.parse(html),
  text: htmlText,
};

/** A team block of the header a preview and a summary open with. */
const block = (inner: string) => `<div class="col col_1">${inner}</div>`;
const team = (id: number, name: string) =>
  block(`<a href="/team/${id}/home?season=1"></a><h1>${name}</h1>`);
const HEADER = `${team(1, "Owls")}${block("vs")}${team(2, "Pigeons")}<script>document.title="Pigeons vs. Owls - x"</script>`;

/** What a page must hold before its parser reads the rest of it. */
const PAGES: Record<string, (body: string) => string> = {
  preview: (body) => `${HEADER}${body}`,
  summary: (body) =>
    `${HEADER}<h1>SCORING SUMMARY</h1><div class="bg-secondary">1st</div><div class="row mb-3">${body}<h1>PENALTY SUMMARY</h1><div class="bg-secondary">1st</div><div class="row mb-3">${body}`,
  scoresheet: (body) => `<tr><td>HOME TEAM</td></tr>${body}`,
  teamStats: (body) => `<h1>Owls Players</h1><table>${body}</table>`,
};

/** The characters the patterns were run over while reading. */
function work(read: () => unknown): number {
  let steps = 0;
  const { exec } = RegExp.prototype;
  const { replace } = String.prototype;
  vi.spyOn(RegExp.prototype, "exec").mockImplementation(function (
    this: RegExp,
    text: string,
  ) {
    const from = this.lastIndex;
    const found = exec.call(this, text);
    // A sticky pattern that fails has looked at one place, not at the rest of the text.
    if (found || !this.sticky)
      steps += Math.max(0, (found ? this.lastIndex : text.length) - from);
    return found;
  });
  vi.spyOn(String.prototype, "replace").mockImplementation(function (
    this: string,
    ...args: unknown[]
  ) {
    steps += this.length;
    return Reflect.apply(replace, this, args);
  });
  try {
    read();
  } catch {
    // A page that is not what it should be may be refused.
  } finally {
    vi.restoreAllMocks();
  }
  return steps;
}

describe("reading a page takes time in proportion to it", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reaches past what each guarded parser asks for", () => {
    expect(parsePreview(PAGES.preview?.("") ?? "").teams).toHaveLength(2);
    expect(parseSummary(PAGES.summary?.("") ?? "").teams).toHaveLength(2);
  });

  // A reading that starts over at each unfinished tag does four times the work on a page twice as long.
  it.each(Object.entries(PARSERS))("%s", (name, parse) => {
    const wrap = PAGES[name] ?? ((body: string) => body);
    for (const piece of UNFINISHED) {
      const of = (length: number) =>
        work(() => parse(wrap(piece.repeat(Math.ceil(length / piece.length)))));
      expect(of(40_000), piece).toBeLessThanOrEqual(of(20_000) * 2.5 + 20_000);
    }
  });

  it("reads a period bar once, however many cards follow it", () => {
    const of = (n: number) =>
      work(() =>
        parseSummary(
          `${HEADER}<h1>SCORING SUMMARY</h1><div class="bg-secondary">${"1st ".repeat(n)}</div>${'<div class="row mb-3">x</div>'.repeat(n)}`,
        ),
      );
    expect(of(800)).toBeLessThanOrEqual(of(400) * 2.5 + 20_000);
  });

  it("searches rows and cells once over, however many there are", () => {
    const work = (rows: number) => {
      const page = "<tr><td>a</td><td>b</td></tr><tr><td>".repeat(rows);
      let steps = 0;
      const exec = RegExp.prototype.exec;
      vi.spyOn(RegExp.prototype, "exec").mockImplementation(function (
        this: RegExp,
        text: string,
      ) {
        const from = this.lastIndex;
        const found = exec.call(this, text);
        steps += (found ? this.lastIndex : text.length) - from;
        return found;
      });
      for (const row of openRows(page)) cellsOf(row);
      leafRows(page);
      vi.restoreAllMocks();
      return steps / page.length;
    };
    expect(work(400)).toBeGreaterThan(0);
    expect(work(400)).toBeLessThan(10);
    expect(work(800)).toBeLessThan(10);
  });
});
