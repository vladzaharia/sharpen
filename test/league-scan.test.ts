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

describe("reading a page takes time in proportion to it", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Pages this long finish at once when every search goes on from the last one. A reading that starts over at each
  // unfinished tag needs billions of steps here and runs out of the test's time.
  it.each(Object.entries(PARSERS))("%s", (_name, parse) => {
    for (const piece of UNFINISHED) {
      const page = piece.repeat(Math.ceil(400_000 / piece.length));
      try {
        parse(page);
      } catch {
        // A page that is not what it should be may be refused.
      }
    }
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
