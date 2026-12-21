import { describe, expect, it } from "vitest";
import type { FeedResponse, SyncJob } from "../src/team/league/provider.ts";
import {
  khlProvider,
  neverFetched,
  parseLogo,
  parseRoster,
  parseScheduleCsv,
  parseTicker,
} from "../src/team/league/sources/khl/khl.ts";
import { detectUpload, uploadProvider } from "../src/team/league/upload.ts";
import { sha256Hex } from "../src/team/league/util.ts";
import orangeLogo from "./fixtures/khl/logos/team-20890-40orange12.png?inline";
import shakeLogo from "./fixtures/khl/logos/team-24000-shake-n-bake.jpeg.png?inline";
import csvSample from "./fixtures/khl/schedule_export.sample.csv?raw";
import rosterSample from "./fixtures/khl/team_roster.sample.html?raw";
import rosterTheadSample from "./fixtures/khl/team_roster.thead.html?raw";
import tickerSample from "./fixtures/khl/ticker_api.sample.json?raw";

const binary = (dataUrl: string) =>
  atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
const response = (body: string, status = 200): FeedResponse => ({
  key: "k",
  status,
  body,
  fetchedAt: 0,
  fromCache: false,
});
const input = (key: string, body: string, status = 200): FeedResponse => ({
  ...response(body, status),
  key,
});

describe("sha256", () => {
  it("matches the known digests", () => {
    const bytes = (s: string) => new TextEncoder().encode(s);
    expect(sha256Hex(bytes(""))).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(sha256Hex(bytes("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(sha256Hex(bytes("a".repeat(100)))).toBe(
      "2816597888e4a0d3a36b82b83316ab32680eb8f00f8cd3b904d681246d285a0e",
    );
  });
  it("hashes only the selected file bytes across a block boundary", async () => {
    const file = Uint8Array.from({ length: 80 }, (_, index) => index);
    for (const length of [55, 56, 63, 64, 65]) {
      const slice = file.subarray(7, 7 + length);
      const digest = new Uint8Array(
        await crypto.subtle.digest("SHA-256", slice),
      );
      const expected = Array.from(digest, (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      expect(sha256Hex(slice)).toBe(expected);
    }
  });
});

describe("schedule CSV", () => {
  it.each([
    ["KVIC", "Kent Valley Ice Centre"],
    ["SHOW", "accesso ShoWare Center"],
    ["EVT COMM", "Everett Community Ice Rink"],
    ["ANGEL", "Angel of the Winds Arena"],
    ["SHOW - team entrance", "SHOW - team entrance"],
    ["Kent Valley Ice Centre", "Kent Valley Ice Centre"],
    ["OTHER", "OTHER"],
  ])("keeps a distinct venue for %s", (code, name) => {
    const schedule = csvSample.replace("KCI VMFH Rink", code);
    expect(parseScheduleCsv(schedule, {}).games?.[0]?.rink).toBe(name);
  });

  it("parses the sample", () => {
    const batch = parseScheduleCsv(csvSample, { seasonRef: "2143" });
    expect(batch.coverage).toEqual({ season: "2143", complete: true });
    expect(batch.games).toHaveLength(4);
    expect(batch.games?.[0]).toEqual({
      gameRef: "56740",
      seasonRef: "2143",
      localDate: "2026-09-02",
      localTime: "20:15",
      rink: "KCI VMFH Rink",
      home: { name: "40+ Gritty Pylons" },
      away: { name: "40+ Mid-Ice Crisis" },
      status: "final",
      score: { home: 3, away: 3 },
      decidedIn: "REG",
    });
    expect(batch.games?.[2]).toMatchObject({
      gameRef: "57900",
      localDate: "2027-01-03",
      localTime: "15:00",
      status: "scheduled",
    });
    expect(batch.games?.[2]?.score).toBeUndefined();
  });

  it("reads a BOM, CRLF, quoted commas and reordered columns", () => {
    const csv =
      '﻿Arena,Date,Time,Home Team,Away Team,Scoresheet\r\n"Rink, East","Dec 9, 2026",12:05 AM,"A, B",C,https://krakenhockeyleague.com/game/9/preview\r\n';
    const batch = parseScheduleCsv(csv, {});
    expect(batch.games).toEqual([
      expect.objectContaining({
        gameRef: "9",
        localDate: "2026-12-09",
        localTime: "00:05",
        rink: "Rink, East",
        home: { name: "A, B" },
        away: { name: "C" },
      }),
    ]);
  });

  it("marks forfeits, overtime and the own side of a team export", () => {
    const csv = [
      "Date,Time,Arena,Away Team,Away Score,Home Team,Home Score,Scoresheet,Summary,Game Type",
      '"Sep 2, 2026",8:15 PM,R,Forfeit Loss,0,Us,1,https://x/scoresheet-complete/1,https://x/game/1/summary,REG',
      '"Sep 9, 2026",8:15 PM,R,Us,2,Them,3,https://x/scoresheet-complete/2,https://x/game/2/summary,OT',
      '"Sep 16, 2026",8:15 PM,R,Them,,Us,,https://x/scoresheet/3,,',
    ].join("\n");
    const batch = parseScheduleCsv(csv, {
      seasonRef: "1",
      leagueTeamRef: "20890",
    });
    expect(batch.games?.map((g) => g.status)).toEqual([
      "forfeit",
      "final",
      "scheduled",
    ]);
    expect(batch.games?.[1]?.decidedIn).toBe("OT");
    expect(batch.games?.[0]?.home.ref).toBe("20890");
    expect(batch.games?.[1]?.away.ref).toBe("20890");
    expect(batch.games?.[2]?.home.ref).toBe("20890");
    expect(batch.teams).toEqual([{ leagueTeamRef: "20890", name: "Us" }]);
    expect(batch.coverage).toEqual({
      season: "1",
      team: "20890",
      complete: true,
    });
  });

  it("gives a scheduled row with placeholder 0-0 scores no result", () => {
    const csv = [
      "Date,Time,Arena,Away Team,Away Score,Home Team,Home Score,Scoresheet,Summary",
      '"Sep 2, 2026",8:15 PM,R,Them,0,Us,0,https://x/scoresheet/1,',
      '"Sep 9, 2026",8:15 PM,R,Them,0,Us,0,https://x/scoresheet/2,https://x/game/2/summary',
      '"Sep 16, 2026",8:15 PM,R,Them,0,Us,0,https://x/scoresheet-complete/3,',
    ].join("\n");
    const games = parseScheduleCsv(csv, {}).games;
    expect(games?.map((g) => g.status)).toEqual([
      "scheduled",
      "final",
      "final",
    ]);
    expect(games?.[0]?.score).toBeUndefined();
    expect(games?.[1]?.score).toEqual({ home: 0, away: 0 });
    expect(games?.[2]?.score).toEqual({ home: 0, away: 0 });
  });

  it("does not guess the own side when two names are in every row", () => {
    const batch = parseScheduleCsv(
      csvSample.split("\n").slice(0, 2).join("\n"),
      {
        leagueTeamRef: "5",
      },
    );
    expect(batch.games?.[0]?.home.ref).toBeUndefined();
    expect(batch.warnings).toContain(
      "schedule: own team not determined from the rows",
    );
    expect(batch.coverage.complete).toBe(false);
  });

  it("drops unreadable rows and reports the batch incomplete", () => {
    const csv = [
      "Date,Time,Arena,Away Team,Home Team,Scoresheet",
      '"Feb 30, 2026",8:15 PM,R,A,B,https://x/game/1/preview',
      '"Sep 9, 2026",8:75 PM,R,A,B,https://x/game/2/preview',
      '"Sep 9, 2026",8:15 PM,R,A,B,',
      '"Sep 9, 2026",8:15 PM,R,A,B,https://x/game/4/preview',
      '"Sep 9, 2026",8:15 PM,R,A,B,https://x/game/4/preview',
    ].join("\n");
    const batch = parseScheduleCsv(csv, {});
    expect(batch.games?.map((g) => g.gameRef)).toEqual(["4"]);
    expect(batch.coverage.complete).toBe(false);
    expect(batch.warnings).toHaveLength(4);
  });

  it("reports empty and malformed input instead of throwing", () => {
    for (const text of ["", "<html>Error</html>", "Date,Time\n1,2"]) {
      const batch = parseScheduleCsv(text, {});
      expect(batch.coverage.complete).toBe(false);
      expect(batch.games).toBeUndefined();
      expect(batch.warnings.length).toBeGreaterThan(0);
    }
    const header = parseScheduleCsv(csvSample.split("\n")[0] as string, {});
    expect(header.coverage.complete).toBe(true);
    expect(header.games).toEqual([]);
  });
});

describe("ticker", () => {
  it("parses the sample", () => {
    const batch = parseTicker(tickerSample, {});
    expect(batch.coverage).toEqual({ season: "", complete: true });
    expect(batch.games).toHaveLength(5);
    expect(batch.games?.[0]).toMatchObject({
      gameRef: "57647",
      localDate: "2026-12-08",
      localTime: "21:10",
      home: { ref: "20871", name: "Pineapple Express" },
      away: { ref: "20869", name: "Blue Footed Bloobies" },
      status: "scheduled",
    });
    expect(batch.games?.[0]?.score).toBeUndefined();
    expect(batch.games?.[1]).toMatchObject({
      status: "final",
      score: { home: 1, away: 0 },
      decidedIn: "REG",
    });
    const shake = batch.teams?.find((t) => t.leagueTeamRef === "24000");
    expect(shake).toEqual({
      leagueTeamRef: "24000",
      name: "Shake N Bake",
      logoFile: "SHAKE N BAKE LOGO.jpeg",
    });
    expect(
      batch.teams?.find((t) => t.leagueTeamRef === "20870")?.logoFile,
    ).toBeUndefined();
  });

  it("gives a live game no score and keeps practice", () => {
    const body = JSON.stringify({
      live: [
        {
          id: 1,
          date: "2026-12-08",
          time: "20:00",
          home: "A",
          away: "B",
          homeScore: 2,
          awayScore: 1,
          gameType: "REG",
          practice: true,
          homeTeam: 1,
          awayTeam: 2,
        },
      ],
    });
    const batch = parseTicker(body, {});
    expect(batch.games?.[0]).toMatchObject({
      status: "scheduled",
      practice: true,
    });
    expect(batch.games?.[0]?.score).toBeUndefined();
  });

  it("reports malformed input instead of throwing", () => {
    for (const text of ["", "not json", "[]", "{}", "null"]) {
      const batch = parseTicker(text, {});
      expect(batch.coverage.complete).toBe(false);
      expect(batch.warnings.length).toBeGreaterThan(0);
    }
    const batch = parseTicker(
      JSON.stringify({ live: [], upcoming: [{ id: "x" }, null], recent: "no" }),
      {},
    );
    expect(batch.coverage.complete).toBe(false);
    expect(batch.games).toEqual([]);
    const empty = parseTicker(
      JSON.stringify({ live: [], upcoming: [], recent: [] }),
      {},
    );
    expect(empty.coverage.complete).toBe(true);
  });
});

describe("roster", () => {
  it("parses the sample, keeping duplicate numbers", () => {
    const batch = parseRoster(rosterSample, { seasonRef: "2143" });
    expect(batch.coverage).toEqual({
      season: "2143",
      team: "20890",
      complete: true,
    });
    expect(
      batch.roster?.map((r) => [r.number, r.playerRef, r.name, r.position]),
    ).toEqual([
      ["0", "910001", "Player 1", "Goalie"],
      ["0", "910002", "Player 2", "Skater"],
      ["1", "910003", "Player 3", "Goalie"],
      ["3", "7530", "Player 4", "Skater"],
      ["4", "910005", "Player 5", "Skater"],
    ]);
    expect(
      batch.roster?.every(
        (r) => r.leagueTeamRef === "20890" && r.seasonRef === "2143",
      ),
    ).toBe(true);
  });

  it("reads each player once from a page with a thead and a second block of headshot links", () => {
    const batch = parseRoster(rosterTheadSample, { seasonRef: "3101" });
    expect(batch.warnings).toEqual([]);
    expect(batch.coverage).toEqual({
      season: "3101",
      team: "30901",
      complete: true,
    });
    expect(
      batch.roster?.map((r) => [r.number, r.playerRef, r.name, r.position]),
    ).toEqual([
      ["0", "920001", "Avery Quill", "Goalie"],
      ["0", "920002", "Blair Ostrow", "Skater"],
      ["0", "920003", "Corin Vale", "Skater"],
      ["0", "920004", "Dale Marsh", "Goalie"],
    ]);
  });

  it("decodes entities and flags rows it cannot key", () => {
    const html = `<table>
      <tr><th>#</th><th>Name</th><th>Pos</th></tr>
      <tr><td>7</td><td><a href="/player/11/home/?team=5">Player&nbsp;&amp;  Co</a></td><td>Goalie</td></tr>
      <tr><td>8</td><td>No Link</td><td>Skater</td></tr>
      <tr><td>9</td><td><a href="/player/11/home/?team=5">Again</a></td><td>Skater</td></tr>
    </table>`;
    const batch = parseRoster(html, { leagueTeamRef: "5" });
    expect(batch.roster).toEqual([
      {
        leagueTeamRef: "5",
        seasonRef: "",
        playerRef: "11",
        name: "Player & Co",
        number: "7",
        position: "Goalie",
      },
    ]);
    expect(batch.coverage.complete).toBe(false);
    expect(batch.warnings).toHaveLength(2);
  });

  it("reads the roster heading logo and rejects encoded paths", () => {
    const logo = (file: string) =>
      parseRoster(
        `<img src="../../hockey/images/teamlogos100/${file}"><h1>Ice Owls</h1><div class="p3">Division 9B</div>${rosterSample}`,
        { leagueTeamRef: "5" },
      ).teams?.[0]?.logoFile;
    expect(logo("Ice%20Owls.png")).toBe("Ice Owls.png");
    expect(logo("folder%2Fowls.png")).toBeUndefined();
  });

  it("keeps a named player with an empty position without retrying the roster", () => {
    const batch = parseRoster(
      `<table>
      <tr><td>7</td><td><a href="/player/11/home/?team=5">Player 1</a></td><td>&nbsp;</td><td></td></tr>
    </table>`,
      { leagueTeamRef: "5" },
    );
    expect(batch.coverage.complete).toBe(true);
    expect(batch.warnings).toEqual([]);
    expect(batch.roster).toMatchObject([{ playerRef: "11", position: "" }]);
  });

  it("flags an unrecognized position instead of silently calling it Skater", () => {
    const html = `<table>
      <tr><td>7</td><td><a href="/player/11/home/?team=5">Player 1</a></td><td>Coach</td></tr>
    </table>`;
    const batch = parseRoster(html, { leagueTeamRef: "5" });
    expect(batch.coverage.complete).toBe(false);
    expect(batch.warnings).toEqual(["roster: player 11 position unknown"]);
  });

  it("flags a page whose players name another team than the one requested", () => {
    const html = `<table>
      <tr><td>7</td><td><a href="/player/11/home/?team=5">Player 1</a></td><td>Skater</td></tr>
      <tr><td>8</td><td><a href="/player/12/home/?team=9">Player 2</a></td><td>Skater</td></tr>
    </table>`;
    const batch = parseRoster(html, { leagueTeamRef: "5" });
    expect(batch.coverage.complete).toBe(false);
    expect(batch.warnings).toEqual(["roster: player 12 is on team 9, not 5"]);
    expect(batch.roster?.map((player) => player.playerRef)).toEqual(["11"]);
    const other = parseRoster(html.replace("team=5", "team=9"), {
      leagueTeamRef: "5",
    });
    expect(other.coverage.complete).toBe(false);
  });

  it("treats an empty table as an empty roster and a page without one as missing", () => {
    const empty = parseRoster("<table></table>", {});
    expect(empty.coverage.complete).toBe(true);
    expect(empty.roster).toEqual([]);
    for (const text of ["", "<html>Not found</html>"]) {
      const batch = parseRoster(text, {});
      expect(batch.coverage.complete).toBe(false);
      expect(batch.roster).toBeUndefined();
    }
  });
});

describe("logo", () => {
  it("accepts PNG whatever the extension says", () => {
    for (const [file, data] of [
      ["40orange(12).png", orangeLogo],
      ["SHAKE N BAKE LOGO.jpeg", shakeLogo],
    ] as const) {
      const body = binary(data);
      const batch = parseLogo(file, "7", response(body));
      expect(batch.logo).toEqual({
        leagueTeamRef: "7",
        file,
        hash: sha256Hex(Uint8Array.from(body, (c) => c.charCodeAt(0))),
        mime: "image/png",
      });
    }
  });

  it("accepts JPEG and GIF, rejects BMP, TIFF and the rest", () => {
    const logo = (body: string, status = 200) =>
      parseLogo("f", "7", response(body, status)).logo;
    expect(logo("\xff\xd8\xff\xe0abc")).toMatchObject({ mime: "image/jpeg" });
    expect(logo("GIF89a\x01\x00")).toMatchObject({ mime: "image/gif" });
    expect(logo("BM\x00\x00")).toEqual({ leagueTeamRef: "7", unusable: "bmp" });
    expect(logo("II*\x00abc")).toEqual({
      leagueTeamRef: "7",
      unusable: "tiff",
    });
    expect(logo("MM\x00*abc")).toEqual({
      leagueTeamRef: "7",
      unusable: "tiff",
    });
    expect(logo("<html></html>")).toEqual({
      leagueTeamRef: "7",
      unusable: "not an image",
    });
    expect(logo("")).toEqual({ leagueTeamRef: "7", unusable: "empty" });
    expect(logo("", 404)).toEqual({
      leagueTeamRef: "7",
      unusable: "status 404",
    });
    expect(logo("", 304)).toEqual({ leagueTeamRef: "7", unchanged: true });
  });
});

describe("planning", () => {
  const full = { scope: "full" } as const;
  const schedule = { scope: "schedule" } as const;
  const jobs: SyncJob[] = [
    { kind: "robots" },
    { kind: "season-import", seasonRef: "2143", leagueTeamRef: "20890" },
    { kind: "schedule-check", seasonRef: "2143", leagueTeamRef: "20890" },
    { kind: "results", seasonRef: "2143", leagueTeamRef: "20890" },
    { kind: "season-probe", seasonRef: "2143", leagueTeamRef: "20890" },
    { kind: "logo", file: "40orange(12).png", leagueTeamRef: "20890" },
    {
      kind: "rules-file",
      url: "https://krakenhockeyleague.com/docs/rules.pdf",
    },
    { kind: "roster", seasonRef: "2143", leagueTeamRef: "20890" },
    { kind: "preview", gameRef: "57652" },
    { kind: "game-sheet", gameRef: "57652" },
    { kind: "suspensions" },
    {
      kind: "player-home",
      playerRef: "7",
      leagueTeamRef: "20890",
      seasonRef: "2143",
    },
    { kind: "restricted-list" },
  ];

  it("plans nothing at scope off", () => {
    for (const job of jobs)
      expect(khlProvider.plan(job, { scope: "off" })).toEqual([]);
  });

  it("plans the CSV with season and team, and the ticker before it for results", () => {
    expect(
      khlProvider.plan(jobs[1] as SyncJob, schedule).map((r) => r.url),
    ).toEqual([
      "https://krakenhockeyleague.com/hlm/schedule_export.asp?season=2143&team=20890",
    ]);
    expect(
      khlProvider.plan(jobs[3] as SyncJob, schedule).map((r) => r.page),
    ).toEqual(["ticker", "schedule"]);
    expect(
      khlProvider
        .plan(jobs[4] as SyncJob, schedule)
        .map((r) => r.url.match(/season=(\d+)/)?.[1]),
    ).toEqual(["2144", "2145", "2146"]);
  });

  it("encodes logo filenames and passes the conditional headers", () => {
    const [req] = khlProvider.plan(
      { ...(jobs[5] as SyncJob), conditional: { etag: '"x"' } },
      schedule,
    );
    expect(req?.url).toBe(
      "https://krakenhockeyleague.com/hockey/images/teamlogos100/40orange(12).png",
    );
    expect(req?.conditional).toEqual({ etag: '"x"' });
    const [spaced] = khlProvider.plan(
      { kind: "logo", file: "SHAKE N BAKE LOGO.jpeg" },
      schedule,
    );
    expect(spaced?.url).toMatch(/SHAKE%20N%20BAKE%20LOGO\.jpeg$/);
    expect(
      khlProvider.plan({ kind: "logo", file: "../x.png" }, schedule),
    ).toEqual([]);
    expect(
      khlProvider.plan({ kind: "logo", file: "a/b.png" }, schedule),
    ).toEqual([]);
  });

  it("leaves the full-scope jobs out at schedule scope", () => {
    for (const kind of [
      "roster",
      "preview",
      "game-sheet",
      "suspensions",
      "player-home",
      "restricted-list",
    ]) {
      const job = jobs.find((j) => j.kind === kind) as SyncJob;
      expect(khlProvider.plan(job, schedule)).toEqual([]);
      expect(khlProvider.plan(job, full).length).toBeGreaterThan(0);
    }
  });

  it("refuses jobs without usable ids", () => {
    expect(
      khlProvider.plan({ kind: "season-import", seasonRef: "2143" }, full),
    ).toEqual([]);
    expect(
      khlProvider.plan(
        { kind: "roster", seasonRef: "x", leagueTeamRef: "1" },
        full,
      ),
    ).toEqual([]);
    expect(
      khlProvider.plan({ kind: "preview", gameRef: "1/../2" }, full),
    ).toEqual([]);
    expect(
      khlProvider.plan(
        { kind: "rules-file", url: "https://evil.example/rules.pdf" },
        full,
      ),
    ).toEqual([]);
    expect(
      khlProvider.plan(
        {
          kind: "rules-file",
          url: "https://krakenhockeyleague.com/hlm/rules.pdf",
        },
        full,
      ),
    ).toEqual([]);
  });

  it("never plans a never-fetched path", () => {
    const every = jobs.flatMap((job) => khlProvider.plan(job, full));
    expect(every.length).toBeGreaterThan(10);
    for (const req of every) {
      expect(neverFetched(req.url)).toBe(false);
      expect(req.url).not.toMatch(
        /\/hlm\/(player|team|schedule_page|game)\.asp|\/sites\/print\//,
      );
      expect(req.url).not.toMatch(/\/scoresheet\/\d|suspension-details/);
    }
    expect(
      neverFetched("https://krakenhockeyleague.com/hlm/player.asp?id=1"),
    ).toBe(true);
    expect(neverFetched("https://krakenhockeyleague.com/hlm/team.asp")).toBe(
      true,
    );
    expect(neverFetched("https://krakenhockeyleague.com/HLM/game.asp")).toBe(
      true,
    );
    expect(neverFetched("https://krakenhockeyleague.com/sites/print/x")).toBe(
      true,
    );
    expect(
      neverFetched("https://krakenhockeyleague.com/scoresheet/57652"),
    ).toBe(true);
    expect(
      neverFetched("https://krakenhockeyleague.com/suspension-details/9"),
    ).toBe(true);
    expect(
      neverFetched("https://krakenhockeyleague.com/hlm/ticker_api.php"),
    ).toBe(false);
    expect(
      neverFetched("https://krakenhockeyleague.com/scoresheet-complete/57652"),
    ).toBe(false);
  });

  it("lists capabilities by scope", () => {
    expect([...khlProvider.capabilities("off")]).toEqual([]);
    const schedule = khlProvider.capabilities("schedule");
    expect([...schedule].sort()).toEqual([
      "logos",
      "results",
      "rulesFile",
      "schedule",
      "teamIds",
    ]);
    const all = khlProvider.capabilities("full");
    expect(all.size).toBe(12);
    expect(all.has("roster") && all.has("restricted")).toBe(true);
    expect(all.has("divisionStats")).toBe(true);
  });
});

describe("parseUrl", () => {
  it("reads team, season and game ids without fetching", () => {
    const p = khlProvider.parseUrl;
    expect(
      p("https://krakenhockeyleague.com/team/20890/home?season=2143"),
    ).toEqual({ leagueTeamRef: "20890", seasonRef: "2143" });
    expect(p("https://www.krakenhockeyleague.com/team/20890/roster")).toEqual({
      leagueTeamRef: "20890",
    });
    expect(
      p("https://krakenhockeyleague.com/team/20890/roster/?season=2143"),
    ).toEqual({ leagueTeamRef: "20890", seasonRef: "2143" });
    expect(p("https://krakenhockeyleague.com/game/56740/summary")).toEqual({
      gameRef: "56740",
    });
    expect(
      p("https://krakenhockeyleague.com/scoresheet-complete/56740"),
    ).toEqual({ gameRef: "56740" });
    expect(
      p("https://krakenhockeyleague.com/schedule?season=2143&team=20890"),
    ).toEqual({ leagueTeamRef: "20890", seasonRef: "2143" });
    expect(p("https://krakenhockeyleague.com/team/abc/home")).toBeNull();
    expect(p("https://example.org/team/20890/home")).toBeNull();
    expect(p("https://krakenhockeyleague.com/")).toBeNull();
    expect(p("not a url")).toBeNull();
    expect(p("")).toBeNull();
  });
});

describe("khl parse by job", () => {
  it("parses each job kind from its responses", () => {
    const sched = khlProvider.parse(
      { kind: "season-import", seasonRef: "2143", leagueTeamRef: "20890" },
      [input("khl:schedule:2143:20890", csvSample)],
      {},
    );
    expect(sched.games).toHaveLength(4);
    expect(sched.coverage.season).toBe("2143");

    const roster = khlProvider.parse(
      { kind: "roster", seasonRef: "2143", leagueTeamRef: "20890" },
      [input("khl:roster:20890:2143", rosterSample)],
      {},
    );
    expect(roster.roster).toHaveLength(5);

    const logo = khlProvider.parse(
      { kind: "logo", file: "40orange(12).png", leagueTeamRef: "20890" },
      [input("khl:logo:40orange(12).png", binary(orangeLogo))],
      {},
    );
    expect(logo.logo).toMatchObject({ mime: "image/png" });
  });

  it("overlays the ticker's result and team ids on the CSV for results", () => {
    const csv = [
      "Date,Time,Arena,Away Team,Away Score,Home Team,Home Score,Scoresheet,Summary,Game Type",
      '"Dec 8, 2026",9:25 PM,R,Sirens,,Shake N Bake,,https://x/scoresheet/57651,,',
    ].join("\n");
    const batch = khlProvider.parse(
      { kind: "results", seasonRef: "2143", leagueTeamRef: "24000" },
      [
        input("khl:ticker", tickerSample),
        input("khl:schedule:2143:24000", csv),
      ],
      {},
    );
    expect(batch.games).toEqual([
      expect.objectContaining({
        gameRef: "57651",
        status: "final",
        score: { home: 1, away: 0 },
        decidedIn: "REG",
        home: { name: "Shake N Bake", ref: "24000" },
        away: { name: "Sirens", ref: "20870" },
      }),
    ]);
    expect(batch.teams?.map((t) => t.leagueTeamRef)).toContain("20870");
  });

  it("falls back to the ticker when the CSV is unavailable", () => {
    const batch = khlProvider.parse(
      { kind: "results", seasonRef: "2143", leagueTeamRef: "24000" },
      [
        input("khl:ticker", tickerSample),
        input("khl:schedule:2143:24000", "", 503),
      ],
      {},
    );
    expect(batch.games).toHaveLength(5);
    expect(batch.coverage.season).toBe("");
    expect(batch.warnings.some((w) => w.includes("status 503"))).toBe(true);
  });

  it("settles refused and failed responses as incomplete batches", () => {
    const refused: FeedResponse = {
      ...input("khl:roster:1:2", ""),
      status: 0,
      refused: "disallowed",
    };
    const batch = khlProvider.parse(
      { kind: "roster", seasonRef: "2", leagueTeamRef: "1" },
      [refused],
      {},
    );
    expect(batch.coverage.complete).toBe(false);
    expect(batch.warnings[0]).toContain("refused: disallowed");
    expect(
      khlProvider.parse(
        { kind: "roster", seasonRef: "2", leagueTeamRef: "1" },
        [],
        {},
      ).coverage.complete,
    ).toBe(false);
    expect(
      khlProvider.parse({ kind: "suspensions" }, [], {}).warnings[0],
    ).toContain("parser not available");
  });

  it("finds the probed season that has games", () => {
    const header = `${csvSample.split("\n")[0] as string}\n`;
    const batch = khlProvider.parse(
      { kind: "season-probe", seasonRef: "2143", leagueTeamRef: "20890" },
      [
        input("khl:schedule:2144:20890", header),
        input(
          "khl:schedule:2145:20890",
          csvSample.split("\n").slice(0, 3).join("\n"),
        ),
        input("khl:schedule:2146:20890", header),
      ],
      {},
    );
    expect(batch.seasons).toEqual([{ seasonRef: "2145" }]);
    expect(batch.games).toHaveLength(2);
    expect(batch.games?.[0]?.seasonRef).toBe("2145");
    expect(batch.coverage.complete).toBe(true);
    expect(batch.coverage.season).toBe("");
  });
});

describe("upload", () => {
  const upload = (body: string, ctx = {}) =>
    uploadProvider.parse({ kind: "upload" }, [input("upload", body)], ctx);

  it("detects each template", () => {
    expect(detectUpload(csvSample)).toBe("khl-csv");
    expect(detectUpload("date,time,rink,opponent,home\n")).toBe("schedule");
    expect(detectUpload("Number,Name,Position\n")).toBe("roster");
    expect(detectUpload("goal,1,5:00,Ann,Bob\n")).toBe("sheet");
    expect(detectUpload("a,b,c")).toBeNull();
    expect(detectUpload("")).toBeNull();
  });

  it("hands a KHL export to the khl parser", () => {
    expect(upload(csvSample, { seasonRef: "2143" }).games).toHaveLength(4);
  });

  it("parses the schedule template", () => {
    const batch = upload(
      [
        "date,time,rink,opponent,home",
        "2026-09-02,8:15 PM,KCI VMFH Rink,Gritty Pylons,yes",
        '"Sep 9, 2026",21:00,KCI Smartsheet Rink,Geri Hat Tricks,no',
        "2026-09-02,8:15 PM,x,Gritty  Pylons,yes",
        "2026-13-02,8:15 PM,x,Nope,yes",
        "2026-09-03,8:15 PM,x,,yes",
        "2026-09-04,8:15 PM,x,Other,maybe",
      ].join("\n"),
      { teamName: "Us", leagueTeamRef: "9", seasonRef: "1" },
    );
    expect(batch.games).toEqual([
      {
        gameRef: "upload:2026-09-02T20:15:gritty-pylons",
        seasonRef: "1",
        localDate: "2026-09-02",
        localTime: "20:15",
        rink: "KCI VMFH Rink",
        home: { name: "Us", ref: "9" },
        away: { name: "Gritty Pylons" },
        status: "scheduled",
      },
      expect.objectContaining({
        localDate: "2026-09-09",
        localTime: "21:00",
        home: { name: "Geri Hat Tricks" },
        away: { name: "Us", ref: "9" },
      }),
    ]);
    expect(batch.coverage.complete).toBe(false);
    expect(batch.warnings).toHaveLength(4);
  });

  it("parses the roster template, keying by id or by normalized name", () => {
    const batch = upload(
      [
        "number,name,position,player id",
        "0,Zoë Á. Player,Goalie,",
        "7,Player B,Skater,4411",
        "7,Player B,Skater,4411",
        "9,Player C,Winger,",
        "10,,Skater,",
        "11,Player D,Skater,12ab",
      ].join("\n"),
      { leagueTeamRef: "9", seasonRef: "1" },
    );
    expect(
      batch.roster?.map((r) => [r.number, r.playerRef, r.position]),
    ).toEqual([
      ["0", "name:zoe a player", "Goalie"],
      ["7", "4411", "Skater"],
    ]);
    expect(batch.coverage.complete).toBe(false);
    expect(batch.warnings).toHaveLength(4);
  });

  it("keeps the goals, assists and PIM of a goalie row", () => {
    const batch = upload("player,Goalie G,1,1,0,2,22,3,60:00", {
      gameRef: "1",
    });
    expect(batch.sheet?.goalies).toHaveLength(1);
    expect(
      batch.sheet?.players.map((p) => [p.playerRef, p.goals, p.assists, p.pim]),
    ).toEqual([["name:goalie g", 1, 0, 2]]);
  });

  it("parses the game sheet template: players, goalies, goals, penalties", () => {
    const batch = upload(
      [
        "player,4411,7,2,1,4,,,",
        "player,Player C,9,0,0,0,,,",
        "player,Goalie G,1,0,0,0,22,3,60:00",
        "goal,1,9:02,4411,Player C,",
        "goal,ot,0:48,Player C,4411,Goalie G",
        "penalty,4411,2,5:00,Tripping,2",
        "penalty,,3,1:10,Bench Minor,2:00",
        "penalty,Player C,3,1:10,Hooking,",
      ].join("\n"),
      { gameRef: "57652", side: "away" },
    );
    expect(batch.coverage.complete).toBe(true);
    expect(
      batch.sheet?.players.map((p) => [
        p.side,
        p.playerRef,
        p.goals,
        p.assists,
        p.pim,
      ]),
    ).toEqual([
      ["away", "4411", 2, 1, 4],
      ["away", "name:player c", 0, 0, 0],
    ]);
    expect(batch.sheet?.goalies).toEqual([
      {
        side: "away",
        playerRef: "name:goalie g",
        name: "Goalie G",
        number: "1",
        shotsAgainst: 25,
        goalsAgainst: 3,
        saves: 22,
        minutes: "60:00",
      },
    ]);
    expect(batch.sheet?.goals).toEqual([
      {
        seq: 1,
        side: "away",
        period: "1",
        clock: "9:02",
        scorerRef: "4411",
        assistRefs: ["name:player c"],
      },
      {
        seq: 2,
        side: "away",
        period: "OT",
        clock: "0:48",
        scorerRef: "name:player c",
        assistRefs: ["4411", "name:goalie g"],
      },
    ]);
    expect(
      batch.sheet?.penalties.map((p) => [p.seq, p.playerRef, p.seconds]),
    ).toEqual([
      [1, "4411", 120],
      [2, null, 120],
      [3, "name:player c", null],
    ]);
  });

  it("reports bad sheet rows, a missing game and unknown templates", () => {
    const bad = upload(
      [
        "player,,7",
        "player,A,7,x",
        "goal,5,9:02,A",
        "goal,1,9:75,A",
        "penalty,A,1,1:00,,2",
        "shot,1",
        "player,B,1,0,0,0",
        "player,B,1,0,0,0",
      ].join("\n"),
      { gameRef: "1" },
    );
    expect(bad.coverage.complete).toBe(false);
    expect(bad.warnings).toHaveLength(7);
    expect(bad.sheet?.players).toHaveLength(1);
    expect(upload("player,A,1\n", {}).sheet).toBeUndefined();
    expect(upload("hello", {}).warnings).toEqual([
      "upload: template not recognized",
    ]);
    expect(upload("", {}).coverage.complete).toBe(false);
    expect(uploadProvider.parse({ kind: "upload" }, [], {}).warnings).toEqual([
      "upload: no file",
    ]);
  });

  it("plans nothing and parses no url", () => {
    expect(
      uploadProvider.plan(
        { kind: "roster", seasonRef: "1", leagueTeamRef: "2" },
        { scope: "full" },
      ),
    ).toEqual([]);
    expect(
      uploadProvider.parseUrl("https://krakenhockeyleague.com/team/1/home"),
    ).toBeNull();
    expect([...uploadProvider.capabilities("off")].sort()).toEqual([
      "roster",
      "schedule",
      "sheet",
    ]);
  });
});
