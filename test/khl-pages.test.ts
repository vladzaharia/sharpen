import { describe, expect, it } from "vitest";
import {
  normalizeClock,
  parsePreview,
  parseScoresheet,
  parseSummary,
  parseSuspensions,
  parseTeamStats,
  repeatedGoalieTotals,
} from "../src/team/league/sources/khl/khl-pages.ts";
import preview from "./fixtures/khl/g53470_game_53470_preview.html?raw";
import scoresheet from "./fixtures/khl/g53470_game_53470_scoresheet_complete.html?raw";
import summary from "./fixtures/khl/g53470_game_53470_summary.html?raw";
import benchSummary from "./fixtures/khl/g53470_game_53470_summary_bench_minor.synth.html?raw";
import teamStats from "./fixtures/khl/g53470_game_53470_team_stats.html?raw";
import suspensions from "./fixtures/khl/suspensions.html?raw";

const AWAY = "9939";
const HOME = "15309";

describe("clock", () => {
  it("normalizes the clock as the page prints it", () => {
    expect(normalizeClock("9::02")).toBe("9:02");
    expect(normalizeClock("::48")).toBe("0:48");
    expect(normalizeClock("17:26")).toBe("17:26");
    expect(normalizeClock("0:01")).toBe("0:01");
    expect(normalizeClock("9:75")).toBeNull();
    expect(normalizeClock("soon")).toBeNull();
  });
});

describe("preview", () => {
  it("reads both teams, their logos and the season, away first on the page", () => {
    const page = parsePreview(preview);
    expect(page.coverage).toEqual({ complete: true, confirmed: true });
    expect(page.warnings).toEqual([]);
    expect(page.gameRef).toBe("53470");
    expect(page.seasonRef).toBe("2132");
    expect(page.teams).toEqual([
      {
        side: "away",
        leagueTeamRef: AWAY,
        name: "Scrooge McPuck",
        logoFile: "McPucks24.png",
      },
      {
        side: "home",
        leagueTeamRef: HOME,
        name: "Orcas",
        logoFile: "Orcas-Logo.png",
      },
    ]);
  });

  it("flags a page without team blocks", () => {
    const page = parsePreview("<div>maintenance</div>");
    expect(page.coverage.complete).toBe(false);
    expect(page.teams).toEqual([]);
  });
});

describe("summary", () => {
  const page = parseSummary(summary);

  it("takes the sides from the title and the team links, and the score as away - home", () => {
    expect(page.coverage).toEqual({ complete: true, confirmed: true });
    expect(page.warnings).toEqual([]);
    expect(page.seasonRef).toBe("2132");
    expect(page.score).toEqual({ home: 8, away: 2 });
    expect(page.teams.map((t) => [t.side, t.leagueTeamRef])).toEqual([
      ["away", AWAY],
      ["home", HOME],
    ]);
  });

  it("lists every goal once, in page order, with scorer, assists and strength", () => {
    expect(page.goals).toHaveLength(10);
    expect(page.goals.map((g) => g.seq)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    expect(page.goals.filter((g) => g.side === "home")).toHaveLength(8);
    expect(page.goals.filter((g) => g.side === "away")).toHaveLength(2);
    const first = page.goals[0];
    expect(first).toMatchObject({
      side: "home",
      leagueTeamRef: HOME,
      period: "1",
      clock: "17:26",
    });
    expect(first?.scorerRef).toMatch(/^\d{6}$/);
    expect(first?.assistRefs).toHaveLength(1);
    expect(page.goals[2]?.assistRefs).toEqual([]);
    const short = page.goals.filter((g) => g.strength);
    expect(short).toHaveLength(1);
    expect(short[0]).toMatchObject({
      strength: "SH",
      clock: "2:55",
      period: "1",
    });
    expect(short[0]?.assistRefs).toHaveLength(2);
  });

  it("lists every penalty once, with the player's id and minutes in seconds", () => {
    expect(page.penalties.length).toBeGreaterThan(0);
    expect(page.penalties).toHaveLength(
      new Set(page.penalties.map((p) => p.seq)).size,
    );
    const first = page.penalties[0];
    expect(first).toMatchObject({
      side: "away",
      leagueTeamRef: AWAY,
      bench: false,
      period: "1",
      clock: "8:21",
      infraction: "Hooking",
      seconds: 120,
    });
    expect(first?.playerRef).toMatch(/^\d{6}$/);
    for (const p of page.penalties) expect(p.playerRef).not.toBeNull();
  });

  it("keeps a bench minor without a player and normalizes the clocks", () => {
    const bench = parseSummary(benchSummary);
    expect(bench.coverage.complete).toBe(true);
    expect(bench.penalties).toHaveLength(page.penalties.length);
    expect(bench.penalties[0]).toEqual({
      seq: 1,
      side: "away",
      leagueTeamRef: AWAY,
      playerRef: null,
      bench: true,
      period: "1",
      clock: "9:02",
      infraction: "Too Many Men",
      seconds: 120,
    });
    expect(bench.penalties[1]?.playerRef).not.toBeNull();
    expect(bench.goals.find((g) => g.strength === "SH")?.clock).toBe("0:48");
  });

  it("does not take a penalty without a player for a bench minor", () => {
    const odd = benchSummary.replaceAll("Bench Minor", "Somebody");
    const result = parseSummary(odd);
    expect(result.coverage.complete).toBe(false);
    expect(result.warnings.join()).toContain("not a bench minor");
    expect(result.penalties[0]?.playerRef).toBeNull();
    expect(result.penalties[0]?.bench).toBe(false);
  });

  it("keeps the digits that end a team name", () => {
    const result = parseSummary(
      summary
        .replace(">Orcas</h1>", ">Pigeons 2</h1>")
        .replace(
          /document\.title = "[^"]*"/,
          'document.title = "Pigeons 2 8 vs. Scrooge McPuck 2 - x"',
        ),
    );
    expect(result.warnings).toEqual([]);
    expect(result.coverage.complete).toBe(true);
    expect(result.teams.map((t) => [t.side, t.name])).toEqual([
      ["away", "Scrooge McPuck"],
      ["home", "Pigeons 2"],
    ]);
    const bare = parseSummary(
      summary
        .replace(">Orcas</h1>", ">Pigeons 2</h1>")
        .replace(
          /document\.title = "[^"]*"/,
          'document.title = "Scrooge McPuck vs. Pigeons 2 - x"',
        ),
    );
    expect(bare.coverage.complete).toBe(true);
  });

  it("flags a title that names other teams", () => {
    const result = parseSummary(
      summary.replace(
        /document\.title = "[^"]*"/,
        'document.title = "A 1 vs. B 2 - x"',
      ),
    );
    expect(result.coverage.complete).toBe(false);
  });
});

describe("completed scoresheet", () => {
  const page = parseScoresheet(scoresheet);
  const dressed = (side: "home" | "away") =>
    page.dressed.filter((d) => d.side === side);

  it("reads the game and the score, home first on this page", () => {
    expect(page.coverage).toEqual({ complete: true, confirmed: true });
    expect(page.warnings).toEqual([]);
    expect(page.teams).toEqual([
      { side: "home", name: "Orcas" },
      { side: "away", name: "Scrooge McPuck" },
    ]);
    expect(page).toMatchObject({
      localDate: "2025-10-26",
      localTime: "21:15",
      division: "Division 8A",
      arena: "Olympic View Arena",
      score: { home: 8, away: 2 },
    });
  });

  it("leaves the score absent and the page incomplete when only one total row reads", () => {
    const away = scoresheet.replace(
      /(<div align="center">)AWAY(<\/div>)/g,
      "$1TOTAL$2",
    );
    const result = parseScoresheet(away);
    expect(result.score).toBeUndefined();
    expect(result.coverage.complete).toBe(false);
    expect(result.warnings).toContain("score: only one total row read");
  });

  it("lists the dressed players, three of them wearing #0 on one team", () => {
    expect(dressed("home")).toHaveLength(15);
    expect(dressed("away")).toHaveLength(15);
    const zeros = dressed("away").filter((d) => d.number === "0");
    expect(zeros).toHaveLength(3);
    expect(zeros.map((d) => d.goalie)).toEqual([true, false, false]);
    expect(new Set(zeros.map((d) => d.name)).size).toBe(3);
    expect(dressed("away").filter((d) => d.goalie)).toHaveLength(2);
    expect(dressed("home").filter((d) => d.goalie)).toHaveLength(1);
    for (const d of page.dressed) expect(d.name).toMatch(/^player \d+$/i);
  });

  it("reads goals and penalties by number, in the clock's own format", () => {
    expect(page.goals).toHaveLength(10);
    expect(page.goals[0]).toEqual({
      seq: 1,
      side: "home",
      period: "1",
      clock: "17:26",
      scorerNumber: "78",
      assistNumbers: ["0"],
      type: "EV",
    });
    expect(page.goals.filter((g) => g.type === "SH")).toHaveLength(1);
    expect(page.goals.filter((g) => g.side === "away")).toHaveLength(2);
    expect(page.penalties.length).toBeGreaterThan(0);
    expect(page.penalties[0]).toEqual({
      seq: 1,
      side: "home",
      period: "1",
      clock: "5:18",
      number: "96",
      infraction: "Tripping",
      seconds: 120,
    });
  });

  it("marks goalie totals repeated on each of two goalies, and keeps a lone goalie's own line", () => {
    const home = page.goalies.filter((g) => g.side === "home");
    expect(home).toHaveLength(1);
    expect(home[0]).toMatchObject({
      minutes: "54:00",
      goalsAgainst: 2,
      shotsAgainst: 21,
      saves: 19,
      repeatsTeamTotals: false,
    });
    const away = page.goalies.filter((g) => g.side === "away");
    expect(away).toHaveLength(2);
    for (const g of away) {
      expect(g).toMatchObject({
        minutes: "54:00",
        goalsAgainst: 8,
        shotsAgainst: 33,
        saves: 25,
        repeatsTeamTotals: true,
      });
    }
  });

  it("flags a page that is not a scoresheet", () => {
    expect(parseScoresheet("<p>nothing</p>").coverage.complete).toBe(false);
  });
});

describe("team-stats", () => {
  it("reads the player and goalie tables in the captured game", () => {
    const page = parseTeamStats(teamStats, { home: HOME, away: AWAY });
    expect(page.coverage).toEqual({ complete: true, confirmed: true });
    expect(page.teams).toEqual([
      { leagueTeamRef: AWAY, name: "Scrooge McPuck", side: "away" },
      { leagueTeamRef: HOME, name: "Orcas", side: "home" },
    ]);
    expect(page.players.filter((p) => p.side === "away")).toHaveLength(15);
    expect(page.players.filter((p) => p.side === "home")).toHaveLength(15);
    expect(
      page.players.filter((p) => p.side === "away" && p.number === "0"),
    ).toHaveLength(3);
    expect(new Set(page.players.map((p) => p.playerRef)).size).toBe(
      page.players.length,
    );
    expect(page.players.reduce((n, p) => n + p.goals, 0)).toBe(10);
    expect(page.players.every((p) => p.points === p.goals + p.assists)).toBe(
      true,
    );
    expect(page.players.filter((p) => p.pim > 0)).toHaveLength(2);
  });

  it("reads the repeated team totals exactly as the publisher lists them", () => {
    const page = parseTeamStats(teamStats, { home: HOME, away: AWAY });
    const away = page.goalies.filter((g) => g.side === "away");
    expect(
      away.map((g) => [g.shotsAgainst, g.goalsAgainst, g.saves, g.minutes]),
    ).toEqual([
      [33, 8, 25, "54:00"],
      [33, 8, 25, "54:00"],
    ]);
    expect(page.goalies.filter((g) => g.side === "home")).toHaveLength(1);
  });

  it("preserves individual goalie splits even when their lines are identical", () => {
    const half = {
      minutes: "27:00",
      goalsAgainst: 4,
      shotsAgainst: 16,
      saves: 12,
    };
    expect(repeatedGoalieTotals([half, half], 8)).toBe(false);
    expect(
      repeatedGoalieTotals([half, { ...half, shotsAgainst: 17, saves: 13 }], 8),
    ).toBe(false);
  });

  it("leaves the side open and says so when the refs are not given", () => {
    const page = parseTeamStats(teamStats);
    expect(page.teams.map((t) => t.side)).toEqual([null, null]);
    expect(page.coverage).toEqual({ complete: false, confirmed: true });
  });

  it("keeps all-zero lines", () => {
    const page = parseTeamStats(teamStats, { home: HOME, away: AWAY });
    expect(
      page.players.some(
        (p) =>
          p.goals === 0 && p.assists === 0 && p.points === 0 && p.pim === 0,
      ),
    ).toBe(true);
  });

  it("flags a page without tables", () => {
    expect(parseTeamStats("<div></div>").coverage).toEqual({
      complete: false,
      confirmed: true,
    });
  });
});

describe("suspensions", () => {
  it("reads one record per row with the suspension id from its link", () => {
    const page = parseSuspensions(suspensions);
    expect(page.coverage).toEqual({ complete: true, confirmed: true });
    expect(page.suspensions).toHaveLength(25);
    expect(page.suspensions[0]).toMatchObject({
      leagueKey: "9472",
      leagueTeamRef: "11260",
      seasonRef: "2143",
      onDate: "2026-12-03",
      division: "Division 1",
      games: 2,
    });
    expect(page.suspensions[0]?.playerRef).toMatch(/^\d{6}$/);
    expect(new Set(page.suspensions.map((s) => s.leagueKey)).size).toBe(25);
  });

  it("reads one copy when the page prints the table twice", () => {
    const table = /<table[\s\S]*?<\/table>/.exec(suspensions)?.[0] as string;
    const page = parseSuspensions(
      suspensions.replace(
        table,
        `${table}<div class="d-md-none">${table}</div>`,
      ),
    );
    expect(page.suspensions).toHaveLength(25);
    expect(page.coverage.complete).toBe(true);
  });

  it("drops a row without an id and says so", () => {
    const page = parseSuspensions(
      suspensions.replace('href="/suspension-details/9472"', 'href="#"'),
    );
    expect(page.suspensions).toHaveLength(24);
    expect(page.coverage.complete).toBe(false);
  });

  it("flags a page without the table", () => {
    expect(parseSuspensions("<p>no</p>").coverage.complete).toBe(false);
  });
});
