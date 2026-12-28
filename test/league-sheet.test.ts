import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core, Post } from "../src/core/module";
import { recordVerified } from "../src/core/slots";
import { Profiles } from "../src/profiles";
import { alertTitle, resolveAlert } from "../src/team/alerts";
import { applyGamedayOp } from "../src/team/gameday";
import type { Who } from "../src/team/games";
import type { FeedStatus, LeagueFeed } from "../src/team/league/feed";
import {
  type LeaguePort,
  leagueJobResponse,
  runLeagueJobs,
  uploadFile,
} from "../src/team/league/jobs";
import { refreshPlayerSuggestions } from "../src/team/league/matching";
import type {
  FeedResponse,
  LeagueSheetRecord,
} from "../src/team/league/provider";
import {
  applySheet,
  chooseSheet,
  sheetAlertText,
  sheetGame,
} from "../src/team/league/sheet";
import { parseSummary } from "../src/team/league/sources/khl/khl-pages";
import { decideReview } from "../src/team/league/sync";
import { DEFAULT_CHOICES, linkAccount } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import scoresheet from "./fixtures/khl/g53470_game_53470_scoresheet_complete.html?raw";
import summary from "./fixtures/khl/g53470_game_53470_summary.html?raw";
import teamStats from "./fixtures/khl/g53470_game_53470_team_stats.html?raw";
import { namespace, turnTeamsOff } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
/** Tuesday 1 January 2030, 12:00 league time. */
const NOW = Date.UTC(2030, 0, 1, 20);
const s = (ms: number) => Math.floor(ms / 1000);
const LEAGUE = "9941";
const SEASON = "77";
/** The fixture game: we are the away side. */
const OURS = "9939";
const THEIRS = "15309";
const GAME_REF = "53470";
const GAME = "g1";

type Sent = {
  jobId: string;
  key: string;
  page: string;
  cls: number;
  notBefore?: number;
};
type Pages = {
  summary?: string | null;
  scoresheet?: string | null;
  "team-stats"?: string | null;
};
const FULL: Pages = {
  summary,
  scoresheet,
  "team-stats": teamStats,
};

type Ctx = {
  core: Core;
  sql: SqlStorage;
  storage: DurableObjectStorage;
  team: string;
  sent: Sent[];
  run: (ms: number) => Promise<Sent[]>;
  answer: (sent: Sent, body: string, ms: number, status?: number) => void;
  /** Runs the due jobs at `ms` and answers each sheet page; a null page is not published yet (404). */
  night: (ms: number, pages?: Pages) => Promise<Sent[]>;
  /** A "Check again" of the game's three pages at `ms`, answered with `pages`. */
  again: (ms: number, pages?: Pages, only?: string) => Promise<Sent[]>;
  person: (id: string, name: string, ref?: string) => void;
  mark: (person: string, status: string) => void;
  attendance: () => Record<string, unknown>[];
  alerts: () => { id: string; detail: string; resolved_at: number | null }[];
  review: (kind: string) => {
    id: string;
    subject: string;
    detail: string;
    decision: string | null;
  }[];
  stats: () => Record<string, unknown>[];
};

let sequence = 0;
async function inServer<T>(
  body: (ctx: Ctx) => Promise<T> | T,
  options: { confirmedAt?: number; state?: string; started?: boolean } = {},
): Promise<T> {
  const stub = namespace().getByName(`league-sheet-${sequence++}`);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const sql = state.storage.sql;
    sql.exec("DELETE FROM games");
    const team = new Profiles(sql).saveTeam({ name: "Ice Owls" });
    const sent: Sent[] = [];
    const status: FeedStatus = {
      day: "2030-01-01",
      fetch: "full",
      server: { sent: 0, reserve: 0, budget: 1000 },
      all: { sent: 0, reserve: 0, budget: 10000 },
      hold: null,
      paused: false,
      disallowed: [],
      robotsReadAt: 0,
    };
    const feed = {
      request: async (_guild: string, jobId: string, request: Sent) => {
        sent.push({
          jobId,
          key: request.key,
          page: request.page,
          cls: request.cls,
          ...(request.notBefore && { notBefore: request.notBefore }),
        });
      },
      reserve: async () => {},
      scope: async () => {},
      forget: async () => {},
      status: async () => structuredClone(status),
    } as unknown as Pick<
      LeagueFeed,
      "request" | "reserve" | "scope" | "status" | "image" | "forget"
    >;
    const port: LeaguePort = {
      guildId: "g",
      fetch: "full",
      feed: () => feed,
    };
    const core: Core = { storage: state.storage, league: port };
    if (options.state === "off") turnTeamsOff(state.storage);
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES (?, 'khl', ?, ?, ?, 'm', ?, 'auto')",
      team,
      LEAGUE,
      SEASON,
      OURS,
      options.confirmedAt ?? s(NOW - 30 * DAY),
    );
    sql.exec(
      "INSERT INTO league_seasons (provider, league_ref, season_ref, started_at, started_by, discovered_at) VALUES ('khl', ?, ?, ?, 'm', 0)",
      LEAGUE,
      SEASON,
      options.started === false ? null : s(NOW - 30 * DAY),
    );
    addGame(sql, team, GAME, GAME_REF, s(NOW - 3 * HOUR));
    const run = async (ms: number) => {
      const before = sent.length;
      await runLeagueJobs(core, ms);
      return sent.slice(before);
    };
    let rechecks = 0;
    const night = async (ms: number, pages: Pages = FULL) => {
      const out = (await run(ms)).filter((one) =>
        /^(game-sheet|sheet-backfill):/.test(one.jobId),
      );
      for (const one of out) {
        const body = pages[one.page as keyof Pages];
        if (body === undefined) continue;
        answer(one, body ?? "", ms, body === null ? 404 : 200);
      }
      return out;
    };
    const answer = (one: Sent, body: string, ms: number, code = 200) =>
      state.storage.transactionSync(() =>
        leagueJobResponse(
          core,
          one.jobId,
          {
            key: one.key,
            status: code,
            body,
            fetchedAt: ms,
            fromCache: false,
          } satisfies FeedResponse,
          s(ms),
        ),
      );
    return body({
      core,
      sql,
      storage: state.storage,
      team,
      sent,
      run,
      answer,
      night,
      again: async (ms, pages = FULL, only = "%") => {
        const round = `again-${++rechecks}`;
        for (const row of sql
          .exec<{ team_id: string; payload: string }>(
            "SELECT team_id, payload FROM league_jobs WHERE id LIKE ? ORDER BY id",
            `game-sheet:${GAME}:h3:${only}`,
          )
          .toArray()) {
          const payload = JSON.parse(row.payload);
          sql.exec(
            "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES (?, ?, 'game-sheet', ?, ?, 2, 'due', ?)",
            `game-sheet:${GAME}:${round}:${payload.page}`,
            row.team_id,
            JSON.stringify({ ...payload, round }),
            s(ms),
            s(ms),
          );
        }
        return night(ms, pages);
      },
      person: (id, name, ref) => {
        sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, name);
        sql.exec(
          "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, 'm', 0)",
          team,
          id,
        );
        if (ref)
          sql.exec(
            "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', ?, ?, 'm', 0)",
            id,
            LEAGUE,
            ref,
          );
      },
      mark: (person, mark) =>
        sql.exec(
          "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at, version) VALUES (?, ?, ?, 'roll-call', 'cap', ?, 0)",
          GAME,
          person,
          mark,
          s(NOW),
        ),
      attendance: () =>
        sql
          .exec(
            "SELECT person_id, status, source, recorded_by, sheet_played, disagreement, resolved_by, version FROM attendance WHERE game_id = ? ORDER BY person_id",
            GAME,
          )
          .toArray(),
      alerts: () =>
        sql
          .exec<{ id: string; detail: string; resolved_at: number | null }>(
            "SELECT id, detail, resolved_at FROM ca_alerts WHERE kind = 'sheet-differs' ORDER BY id",
          )
          .toArray(),
      review: (kind) =>
        sql
          .exec<{
            id: string;
            subject: string;
            detail: string;
            decision: string | null;
          }>(
            "SELECT id, subject, detail, decision FROM league_review WHERE kind = ? ORDER BY subject",
            kind,
          )
          .toArray(),
      stats: () =>
        sql
          .exec(
            "SELECT player_ref, league_team_ref, sheet_name, goalie, goals, assists, pim, goals_against, saves, source FROM game_player_stats ORDER BY player_ref",
          )
          .toArray(),
    });
  });
}

function addGame(
  sql: SqlStorage,
  team: string,
  id: string,
  ref: string,
  endsAt: number,
) {
  sql.exec(
    `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, opponent_ref, home, source, status, created_at, updated_at)
     VALUES (?, ?, 'khl', ?, ?, ?, ?, ?, 'America/Los_Angeles', '2030-01-01', '10:00', 'Orcas', ?, 0, 'league', 'final', 0, 0)`,
    id,
    team,
    LEAGUE,
    SEASON,
    ref,
    endsAt - 3600,
    endsAt,
    THEIRS,
  );
}

const visible = (row: string) =>
  row.replace(/<a?:\w+:\d+>/g, "E").replace(/\\(.)/g, "$1").length;
const captain: Who = {
  access: { manager: false },
  actorId: "cap",
  rank: () => "captain",
};
const player: Who = {
  access: { manager: false },
  actorId: "p",
  rank: () => "player",
};
const UPLOAD = [
  "player,Player 29,43,1,0,0",
  "player,Player 30,96,0,1,4",
  "player,Player 19,0,1,0,0",
].join("\n");

describe("game sheet penalties", () => {
  it("stores the summary's penalties for our side once, however often the sheet is fetched", async () => {
    const ours = parseSummary(summary).penalties.filter(
      (p) => p.side === "away",
    );
    expect(ours.length).toBeGreaterThan(0);
    await inServer(async (ctx) => {
      const count = () =>
        ctx.sql.exec("SELECT COUNT(*) AS n FROM penalties").one().n;
      await ctx.night(s(NOW) * 1000);
      expect(count()).toBe(ours.length);
      // Everything is in, so a later round reads nothing. A Check again with a corrected summary replaces the rows by
      // place, never adds.
      expect(await ctx.night(NOW + 9 * HOUR)).toEqual([]);
      await ctx.again(NOW + 10 * HOUR, {
        ...FULL,
        summary: summary.replace("Player 30", "Player 30 "),
      });
      expect(count()).toBe(ours.length);
      expect(
        ctx.sql
          .exec("SELECT DISTINCT source FROM penalties")
          .toArray()
          .map((row) => row.source),
      ).toEqual(["league"]);
    });
  });
});

describe("game sheet fetch plan", () => {
  it("reads the three pages at 3 h, then only the pages still missing at 12, 24 and 48 h", async () => {
    await inServer(async (ctx) => {
      const partial: Pages = { ...FULL, "team-stats": null };
      const first = await ctx.night(NOW, partial);
      expect(first.map((one) => `${one.page}:${one.cls}`).sort()).toEqual([
        "scoresheet:5",
        "summary:5",
        "team-stats:4",
      ]);
      // Nothing new until the 12 h round, and then only the missing page.
      expect(await ctx.night(NOW + 2 * HOUR, partial)).toEqual([]);
      const r12 = await ctx.night(NOW + 9 * HOUR, partial);
      expect(r12.map((one) => `${one.page}:${one.cls}`)).toEqual([
        "team-stats:4",
      ]);
      const r24 = await ctx.night(NOW + 21 * HOUR, partial);
      expect(r24.map((one) => `${one.page}:${one.cls}`)).toEqual([
        "team-stats:2",
      ]);
      // The page is in at 48 h: nothing is left to read, then or later.
      const r48 = await ctx.night(NOW + 45 * HOUR, FULL);
      expect(r48.map((one) => `${one.page}:${one.cls}`)).toEqual([
        "team-stats:2",
      ]);
      expect(await ctx.night(NOW + 4 * DAY)).toEqual([]);
    });
  });

  it("uses a sheet published at 12 hours after all three pages were missing", async () => {
    await inServer(async (ctx) => {
      await ctx.night(NOW, {
        summary: null,
        scoresheet: null,
        "team-stats": null,
      });
      expect(ctx.stats()).toEqual([]);
      expect(await ctx.night(NOW + 9 * HOUR)).toHaveLength(3);
      expect(ctx.stats().length).toBeGreaterThan(0);
      expect(await ctx.night(NOW + 21 * HOUR)).toEqual([]);
    });
  });

  it("reads nothing after 3 h once the sheet and stats are in", async () => {
    await inServer(async (ctx) => {
      expect(await ctx.night(NOW)).toHaveLength(3);
      for (const hours of [9, 21, 45, 96])
        expect(await ctx.night(NOW + hours * HOUR)).toEqual([]);
    });
  });

  it("reads again at 12, 24 and 48 h while a sheet is not published, then stops with no late check", async () => {
    await inServer(async (ctx) => {
      ctx.person("a", "Ann", "900019");
      const none: Pages = {
        summary: null,
        scoresheet: null,
        "team-stats": null,
      };
      expect(await ctx.night(NOW, none)).toHaveLength(3);
      expect(await ctx.night(NOW + 9 * HOUR, none)).toHaveLength(3);
      expect(await ctx.night(NOW + 21 * HOUR, none)).toHaveLength(3);
      expect(await ctx.night(NOW + 45 * HOUR, none)).toHaveLength(3);
      // A sheet published later is not fetched: a late correction comes only through Check again.
      for (const day of [3, 4, 5, 14, 21])
        expect(await ctx.night(NOW + day * DAY)).toEqual([]);
      expect(ctx.attendance()).toEqual([]);
    });
  });

  it("takes no copy of a sheet from before the round was due", async () => {
    await inServer(async (ctx) => {
      const round = await ctx.night(NOW);
      expect(round).toHaveLength(3);
      for (const one of round)
        expect(one.notBefore).toBe(
          ctx.sql
            .exec<{ due: number }>(
              "SELECT due_at * 1000 due FROM league_jobs WHERE id = ?",
              one.jobId,
            )
            .one().due,
        );
      // Check again is a Sync Now: it has its own rule.
      for (const one of await ctx.again(NOW + HOUR))
        expect(one.notBefore).toBeUndefined();
    });
  });

  // Another ask for the same page takes the round's place in the feed's queue, and the answer comes under its name.
  it("applies an answer that comes under another ask's name, unless it was read before the round was due", async () => {
    await inServer(async (ctx) => {
      const round = await ctx.run(NOW);
      const one = round.find((sent) => sent.page === "scoresheet");
      if (!one) throw new Error("No scoresheet asked");
      const state = () =>
        ctx.sql
          .exec<{ state: string }>(
            "SELECT state FROM league_jobs WHERE id = ?",
            one.jobId,
          )
          .one().state;
      const answer = (fetchedAt: number, status: number, body: string) =>
        ctx.storage.transactionSync(() =>
          leagueJobResponse(
            ctx.core,
            "hone-sheets:film",
            { key: one.key, status, body, fetchedAt, fromCache: true },
            s(NOW),
          ),
        );
      answer((one.notBefore ?? 0) - 1, 404, "");
      expect(state()).toBe("waiting");
      answer(NOW, 200, scoresheet);
      expect(state()).toBe("done");
    });
  });

  it("asks nothing at the 'schedule' scope", async () => {
    await inServer(async (ctx) => {
      ctx.storage.kv.put("settings", {
        team: { state: "on", fetchScope: "schedule" },
      });
      const sent = await ctx.run(NOW);
      expect(sent.filter((one) => one.jobId.startsWith("game-sheet"))).toEqual(
        [],
      );
    });
  });
});

describe("game sheet apply", () => {
  it("stores statistics and goals and fills an empty roll call with the dressed linked players", async () => {
    await inServer(async (ctx) => {
      ctx.person("a", "Ann", "900019");
      ctx.person("b", "Bea", "900003");
      ctx.person("c", "Cy");
      ctx.person("d", "Dee", "900006");
      ctx.person("e", "Eli", "900021");
      ctx.sql.exec(
        "UPDATE people SET number = '0' WHERE id IN ('a', 'c', 'd', 'e')",
      );
      await ctx.night(NOW);
      const stats = ctx.stats();
      // Both sides, the two goalies of ours by ref, every line from team stats.
      expect(stats.length).toBeGreaterThan(20);
      expect(stats.find((r) => r.player_ref === "900003")).toMatchObject({
        league_team_ref: OURS,
        goals: 1,
        source: "league",
      });
      expect(stats.find((r) => r.player_ref === "900001")).toMatchObject({
        assists: 1,
        pim: 4,
      });
      const goalies = stats.filter(
        (r) => r.goalie === 1 && r.league_team_ref === OURS,
      );
      expect(goalies).toHaveLength(2);
      expect(
        goalies.every((g) => g.goals_against === null && g.saves === null),
      ).toBe(true);
      expect(
        stats.find((r) => r.goalie === 1 && r.league_team_ref !== OURS),
      ).toMatchObject({ goals_against: 2, saves: 19 });
      // The captured away team dressed one goalie and two skaters with jersey 0.
      const zeros = ctx.sql
        .exec(
          "SELECT player_ref, goalie FROM game_player_stats WHERE game_ref = ? AND league_team_ref = ? AND sheet_number = '0' ORDER BY player_ref",
          GAME_REF,
          OURS,
        )
        .toArray();
      expect(zeros).toEqual([
        { player_ref: "900006", goalie: 1 },
        { player_ref: "900019", goalie: 0 },
        { player_ref: "900021", goalie: 0 },
      ]);
      expect(
        ctx.sql
          .exec(
            "SELECT scorer_ref FROM game_goals WHERE game_ref = ? AND league_team_ref = ? ORDER BY scorer_ref",
            GAME_REF,
            OURS,
          )
          .toArray(),
      ).toEqual([{ scorer_ref: "900003" }, { scorer_ref: "900019" }]);
      const goals = ctx.sql
        .exec<{ league_team_ref: string; strength: string }>(
          "SELECT league_team_ref, strength FROM game_goals ORDER BY seq",
        )
        .toArray();
      expect(goals).toHaveLength(10);
      expect(goals.filter((g) => g.league_team_ref === OURS)).toHaveLength(2);
      expect(goals.every((g) => g.strength !== "")).toBe(true);
      expect(ctx.attendance()).toMatchObject([
        {
          person_id: "a",
          status: "here",
          source: "game-sheet",
          sheet_played: 1,
        },
        {
          person_id: "b",
          status: "here",
          source: "game-sheet",
          sheet_played: 1,
        },
        {
          person_id: "d",
          status: "here",
          source: "game-sheet",
          sheet_played: 1,
        },
        {
          person_id: "e",
          status: "here",
          source: "game-sheet",
          sheet_played: 1,
        },
      ]);
      expect(ctx.review("dressed")).toEqual([]);
      const candidate = ctx.sql
        .exec<{ name: string }>(
          "SELECT name FROM league_players WHERE player_ref = '900028'",
        )
        .one();
      ctx.person("unlinked", candidate.name);
      refreshPlayerSuggestions(ctx.sql);
      expect(
        ctx.sql
          .exec(
            "SELECT target_ref FROM link_suggestions WHERE subject_id = 'unlinked' AND kind = 'player-league'",
          )
          .toArray(),
      ).toContainEqual({ target_ref: `khl:${LEAGUE}:900028` });
      expect(
        ctx.sql
          .exec(
            "SELECT 1 FROM player_league_links WHERE person_id = 'unlinked'",
          )
          .toArray(),
      ).toEqual([]);
    });
  });

  it("fills only the unmarked on a partial roll call, flags disagreements once and never overwrites a mark", async () => {
    await inServer(async (ctx) => {
      ctx.person("a", "Ann", "900019");
      ctx.person("b", "Bea", "900003");
      ctx.person("c", "Cy Longername-Smithson", "900777");
      ctx.person("d", "Dee", "900778");
      ctx.mark("b", "no_show");
      ctx.mark("c", "here");
      await ctx.night(NOW);
      expect(ctx.attendance()).toMatchObject([
        { person_id: "a", status: "here", source: "game-sheet" },
        {
          person_id: "b",
          status: "no_show",
          source: "roll-call",
          sheet_played: 1,
          disagreement: "sheet-played",
        },
        {
          person_id: "c",
          status: "here",
          source: "roll-call",
          sheet_played: 0,
          disagreement: "sheet-absent",
        },
      ]);
      // Dee: not marked and not on the sheet, stays unmarked.
      const alerts = ctx.alerts();
      expect(alerts).toHaveLength(2);
      for (const alert of alerts) {
        const detail = JSON.parse(alert.detail) as {
          title: string;
          lines: string[];
        };
        expect(
          visible(alertTitle("sheet-differs", detail.title, false)),
        ).toBeLessThan(40);
        expect(detail.lines).toHaveLength(1);
        for (const line of detail.lines) expect(visible(line)).toBeLessThan(40);
      }
      expect(JSON.parse(alerts[0]?.detail ?? "{}")).toMatchObject({
        title: "Game sheet differs · Bea",
        key: "b:sheet-played",
      });
      expect(JSON.parse(alerts[1]?.detail ?? "{}").title).toBe(
        "Game sheet differs · Cy Longername-S…",
      );
      // The same sheet again (a Check again) raises nothing more and changes nothing.
      const before = ctx.attendance();
      await ctx.again(NOW + 12 * HOUR);
      expect(ctx.attendance()).toEqual(before);
      expect(ctx.alerts()).toHaveLength(2);
    });
  });

  it("says each fact in words beside its emoji", () => {
    const text = sheetAlertText("Bea", "excused", "sheet-played");
    expect(text.lines[0]).toMatch(/Marked excused · .* sheet says played$/);
    const absent = sheetAlertText("Bea", "late", "sheet-absent");
    expect(absent.lines[0]).toMatch(/Marked late · .* not on sheet$/);
    expect(alertTitle("sheet-differs", text.title, false)).toMatch(
      /^<:sharpen_warning\w*:\d+> Game sheet differs/,
    );
  });

  it("cuts a long name on a whole character, never inside an emoji", () => {
    const name = `${"A".repeat(14)}\u{1F3D2}\u{1F3D2}\u{1F3D2}`;
    const { title } = sheetAlertText(name, "here", "sheet-played");
    expect([...new Intl.Segmenter().segment(title)].length).toBeLessThanOrEqual(
      40,
    );
    expect(title.endsWith(`${"A".repeat(14)}\u{1F3D2}\u2026`)).toBe(true);
  });

  it("raises no alert while Teams is off or before the season starts", async () => {
    for (const options of [{ state: "off" }, { started: false }])
      await inServer(async (ctx) => {
        ctx.person("b", "Bea", "900003");
        ctx.mark("b", "no_show");
        const pages = await ctx.night(NOW);
        if (options.started === false) expect(pages).toEqual([]);
        expect(ctx.attendance()).toMatchObject([
          {
            person_id: "b",
            disagreement: options.started === false ? null : "sheet-played",
          },
        ]);
        expect(ctx.alerts()).toEqual([]);
      }, options);
  });

  it("holds unmatched and ambiguous names as dressed rows and never guesses", async () => {
    await inServer(async (ctx) => {
      ctx.person("b", "Bea", "900003");
      ctx.person("e", "Eve", "900001");
      // A second Player 29 on our league roster.
      ctx.sql.exec(
        "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', ?, '990029', 'Player 29', 0)",
        LEAGUE,
      );
      ctx.sql.exec(
        "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, first_seen, last_seen) VALUES ('khl', ?, ?, ?, '990029', 0, 0)",
        LEAGUE,
        SEASON,
        OURS,
      );
      await ctx.night(NOW, {
        ...FULL,
        scoresheet: scoresheet.replace("Player 30", "Zed Quill"),
      });
      const rows = ctx.review("dressed");
      expect(rows.map((row) => row.subject)).toEqual([
        `${GAME}:player 29`,
        `${GAME}:zed quill`,
      ]);
      expect(JSON.parse(rows[1]?.detail ?? "{}").league).toBe(
        "Sheet: Zed Quill #96",
      );
      // Neither Bea (ambiguous name) nor Eve (her name is not on the sheet) is marked.
      expect(ctx.attendance()).toEqual([]);
      // Use league with the player picked marks them here from the sheet.
      decideReview(
        ctx.sql,
        captain,
        s(NOW),
        rows[0]?.id as string,
        "apply",
        "b",
      );
      expect(ctx.attendance()).toMatchObject([
        { person_id: "b", status: "here", source: "game-sheet" },
      ]);
      // A corrected sheet that names Player 30 again closes the Zed Quill row.
      await ctx.again(NOW + 12 * HOUR, {
        ...FULL,
        summary: summary.replace("Player 30", "Player 30 "),
      });
      expect(
        ctx.review("dressed").find((r) => r.subject === `${GAME}:zed quill`)
          ?.decision,
      ).toBe("closed");
    });
  });

  it("claims neither side for a game whose home is unknown", async () => {
    await inServer(({ sql, team }) => {
      addGame(sql, team, "g-unknown", "5001", 1_900_000_000);
      expect(sheetGame(sql, "g-unknown", team)?.side).toBe("away");
      sql.exec("UPDATE games SET home = NULL WHERE id = 'g-unknown'");
      expect(sheetGame(sql, "g-unknown", team)?.side).toBeNull();
      sql.exec("UPDATE games SET home = 1 WHERE id = 'g-unknown'");
      expect(sheetGame(sql, "g-unknown", team)?.side).toBe("home");
    });
  });

  it("changes nothing with an incomplete sheet", async () => {
    await inServer(async (ctx) => {
      ctx.person("a", "Ann", "900019");
      await ctx.night(NOW, { ...FULL, "team-stats": "<html></html>" });
      expect(ctx.stats()).toEqual([]);
      expect(ctx.attendance()).toEqual([]);
    });
  });

  it("replaces only the sheet's own marks when a corrected sheet drops a player", async () => {
    await inServer(async (ctx) => {
      ctx.person("a", "Ann", "900019");
      ctx.person("b", "Bea", "900003");
      ctx.mark("b", "here");
      await ctx.night(NOW);
      expect(ctx.attendance()).toHaveLength(2);
      await ctx.again(NOW + 12 * HOUR, {
        summary: summary.replace("Player 30", "Player 30 "),
        scoresheet: scoresheet.replace("Player 19", "Zed Quill"),
        "team-stats": teamStats,
      });
      // The row stays, cleared, so Game day sees a version move rather than a missing row.
      expect(ctx.attendance()).toMatchObject([
        { person_id: "a", status: null, source: "game-sheet", version: 1 },
        { person_id: "b", status: "here", source: "roll-call", version: 0 },
      ]);
    });
  });

  it("moves the Game day revision when a sheet clears a mark, and a queued op that saw no row conflicts", async () => {
    await inServer(async (ctx) => {
      ctx.person("a", "Ann", "900019");
      await ctx.night(NOW);
      const revision = () =>
        ctx.sql
          .exec<{ r: number }>(
            "SELECT gameday_revision AS r FROM games WHERE id = ?",
            GAME,
          )
          .one().r;
      const before = revision();
      await ctx.again(NOW + 12 * HOUR, {
        summary: summary.replace("Player 30", "Player 30 "),
        scoresheet: scoresheet.replace("Player 19", "Zed Quill"),
        "team-stats": teamStats,
      });
      expect(revision()).toBeGreaterThan(before);
      const result = applyGamedayOp(
        ctx.sql,
        { discordId: "cap", rank: () => "captain" },
        s(NOW + 13 * HOUR),
        {
          action: "attendance-mark",
          gameId: GAME,
          personId: "a",
          status: "late",
          expectedVersion: null,
        },
      );
      expect(result).toHaveProperty("conflict");
    });
  });

  it("fills a mark a Captain cleared, like any unmarked player", async () => {
    await inServer(async (ctx) => {
      ctx.person("a", "Ann", "900019");
      ctx.sql.exec(
        "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at, version) VALUES (?, 'a', NULL, 'roll-call', 'cap', ?, 2)",
        GAME,
        s(NOW),
      );
      await ctx.night(NOW);
      expect(ctx.attendance()).toMatchObject([
        { person_id: "a", status: "here", source: "game-sheet", version: 3 },
      ]);
    });
  });

  it("never marks a player the sheet leaves off, and only a sheet line that says played changes a mark", async () => {
    await inServer(async (ctx) => {
      ctx.person("d", "Dee", "900778");
      await ctx.night(NOW);
      expect(ctx.attendance()).toEqual([]);
    });
  });
});

describe("delivery", () => {
  it("applies a page delivered twice once", async () => {
    await inServer(async (ctx) => {
      ctx.person("a", "Ann", "900019");
      const sent = await ctx.night(NOW);
      const before = ctx.attendance();
      for (const one of sent)
        ctx.answer(one, FULL[one.page as keyof Pages] as string, NOW + 1000);
      expect(ctx.attendance()).toEqual(before);
      expect(
        ctx.sql
          .exec(
            "SELECT COUNT(*) AS n FROM league_sync_log WHERE kind = 'game-sheet' AND outcome = 'applied'",
          )
          .one().n,
      ).toBe(3);
    });
  });

  it("leaves nothing half applied when the apply fails, and retries", async () => {
    await inServer(async (ctx) => {
      ctx.person("a", "Ann", "900019");
      // The goals insert fails after the statistics are written.
      ctx.sql.exec(
        "CREATE TRIGGER fail_goals BEFORE INSERT ON game_goals BEGIN SELECT RAISE(ABORT, 'disk gone'); END",
      );
      const sent = await ctx.night(NOW);
      expect(ctx.stats()).toEqual([]);
      expect(ctx.attendance()).toEqual([]);
      const failed = ctx.sql
        .exec<{ id: string; state: string; last_error: string }>(
          "SELECT id, state, last_error FROM league_jobs WHERE kind = 'game-sheet' AND state = 'due' AND attempts = 1",
        )
        .toArray();
      expect(failed.length).toBeGreaterThan(0);
      expect(failed[0]?.last_error).toContain("disk gone");
      ctx.sql.exec("DROP TRIGGER fail_goals");
      expect(sent).toHaveLength(3);
      await ctx.night(NOW + HOUR);
      expect(ctx.stats().length).toBeGreaterThan(0);
      expect(ctx.attendance()).toMatchObject([
        { person_id: "a", status: "here" },
      ]);
    });
  });
});

describe("a page that does not fully parse", () => {
  const BAD = "<html></html>";
  const job = (ctx: Ctx, page: string) =>
    ctx.sql
      .exec<{ state: string; attempts: number; last_error: string | null }>(
        "SELECT state, attempts, last_error FROM league_jobs WHERE id LIKE ? ORDER BY id",
        `game-sheet:${GAME}:h3:${page}`,
      )
      .one();

  it("counts as a failed attempt, stages and applies nothing, and a later attempt parses the same page again", async () => {
    await inServer(async (ctx) => {
      ctx.person("a", "Ann", "900019");
      await ctx.night(NOW, { ...FULL, "team-stats": BAD });
      expect(job(ctx, "team-stats")).toMatchObject({
        state: "due",
        attempts: 1,
      });
      expect(job(ctx, "team-stats").last_error).toContain(
        "did not fully parse",
      );
      expect(ctx.stats()).toEqual([]);
      // The same bad page again is a second attempt, not a skipped hash match.
      await ctx.night(NOW + HOUR, { "team-stats": BAD });
      expect(job(ctx, "team-stats").attempts).toBe(2);
      await ctx.night(NOW + 2 * HOUR, { "team-stats": teamStats });
      expect(job(ctx, "team-stats").state).toBe("done");
      expect(ctx.stats().length).toBeGreaterThan(0);
      expect(ctx.attendance()).toMatchObject([
        { person_id: "a", status: "here" },
      ]);
    });
  });

  it("hands a retrying page to the next round: one row for the page at a time, and its failed attempts carry over", async () => {
    await inServer(async (ctx) => {
      await ctx.night(NOW, { ...FULL, "team-stats": BAD });
      expect(job(ctx, "team-stats")).toMatchObject({
        state: "due",
        attempts: 1,
      });
      // The 12 h round comes while the 3 h page is retrying: it replaces it, it does not run beside it.
      await ctx.night(NOW + 9 * HOUR, { "team-stats": BAD });
      const rows = ctx.sql
        .exec<{ id: string; attempts: number }>(
          "SELECT id, attempts FROM league_jobs WHERE id LIKE ? AND state IN ('due', 'waiting') ORDER BY id",
          `game-sheet:${GAME}:h%:team-stats`,
        )
        .toArray();
      expect(rows).toEqual([
        { id: `game-sheet:${GAME}:h12:team-stats`, attempts: 2 },
      ]);
    });
  });

  it("ends as failed after five attempts, alerts the managers once, and is not fetched again", async () => {
    await inServer(async (ctx) => {
      ctx.storage.kv.put("settings", {
        team: { state: "on", alertsChannelId: "700000000000000001" },
      });
      recordVerified(ctx.storage, ["700000000000000001"]);
      for (let i = 0; i < 5; i++)
        await ctx.night(NOW + i * HOUR, { ...FULL, "team-stats": BAD });
      expect(job(ctx, "team-stats")).toMatchObject({
        state: "failed",
        attempts: 5,
      });
      const alerts = () =>
        ctx.sql
          .exec(
            "SELECT id FROM posts WHERE kind = 'league-alert' AND subject LIKE 'failed:%'",
          )
          .toArray();
      expect(alerts()).toHaveLength(1);
      const later = await ctx.night(NOW + 3 * DAY, { "team-stats": BAD });
      expect(later.filter((one) => one.page === "team-stats")).toEqual([]);
      expect(alerts()).toHaveLength(1);
    });
  });

  it("takes the team stats before the summary on a game whose other side is not known yet", async () => {
    await inServer(async (ctx) => {
      ctx.sql.exec("UPDATE games SET opponent_ref = NULL");
      await ctx.night(NOW, {
        "team-stats": teamStats,
        summary: null,
        scoresheet: null,
      });
      expect(ctx.stats()).toEqual([]);
      await ctx.night(NOW + 12 * HOUR, FULL);
      await ctx.night(NOW + 13 * HOUR, FULL);
      expect(ctx.stats().length).toBeGreaterThan(0);
    });
  });
});

describe("a game both teams of this server play", () => {
  it("queues the follow-up pages for each team's game when the summary changed", async () => {
    await inServer(async (ctx) => {
      const other = new Profiles(ctx.sql).saveTeam({ name: "Ice Cubs" });
      ctx.sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES (?, 'khl', ?, ?, ?, 'm', ?, 'auto')",
        other,
        LEAGUE,
        SEASON,
        THEIRS,
        s(NOW - 30 * DAY),
      );
      addGame(ctx.sql, other, "g9", GAME_REF, s(NOW - 3 * HOUR));
      ctx.sql.exec(
        "UPDATE games SET home = 1, opponent_ref = ? WHERE id = 'g9'",
        OURS,
      );
      await ctx.night(NOW);
      const home = ctx
        .stats()
        .find((line) => line.league_team_ref === THEIRS && !line.goalie);
      ctx.person(
        "home-player",
        String(home?.sheet_name),
        String(home?.player_ref),
      );
      // A Check again that reads the summary, which came back changed, asks for the other two pages of both games.
      await ctx.again(
        NOW + 48 * HOUR,
        { ...FULL, summary: summary.replace("Player 30", "Player 30 ") },
        "summary",
      );
      const queued = ctx.sql
        .exec<{ id: string }>(
          "SELECT id FROM league_jobs WHERE id LIKE 'game-sheet:%:again-1:%' AND id NOT LIKE '%:summary' ORDER BY id",
        )
        .toArray()
        .map((r) => r.id);
      expect(queued).toEqual([
        `game-sheet:${GAME}:again-1:scoresheet`,
        `game-sheet:${GAME}:again-1:team-stats`,
        "game-sheet:g9:again-1:scoresheet",
        "game-sheet:g9:again-1:team-stats",
      ]);
      await ctx.night(NOW + 48 * HOUR + 1000);
      expect(
        ctx.sql
          .exec(
            "SELECT game_id, status FROM attendance WHERE person_id = 'home-player'",
          )
          .toArray(),
      ).toEqual([{ game_id: "g9", status: "here" }]);
    });
  });
});

describe("uploads", () => {
  it("holds a differing league sheet only for the team that uploaded", async () => {
    await inServer(async (ctx) => {
      ctx.person("a", "Ann", "900019");
      const other = new Profiles(ctx.sql).saveTeam({ name: "Orcas" });
      ctx.sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES (?, 'khl', ?, ?, ?, 'm', ?, 'auto')",
        other,
        LEAGUE,
        SEASON,
        THEIRS,
        s(NOW - 30 * DAY),
      );
      addGame(ctx.sql, other, "g2", GAME_REF, s(NOW - 3 * HOUR));
      ctx.sql.exec(
        "UPDATE games SET home = 1, opponent_ref = ? WHERE id = 'g2'",
        OURS,
      );
      uploadFile(
        ctx.core,
        captain,
        { teamId: ctx.team, kind: "sheet", gameId: GAME, text: UPLOAD },
        NOW,
      );
      await ctx.night(NOW);
      expect(ctx.review("sheet").map((row) => row.subject)).toEqual([GAME]);
    });
  });

  it("follows an alert to the survivor of a merge, and ends it where both had a row", async () => {
    await inServer(async (ctx) => {
      ctx.person("acc", "Account", "900003");
      ctx.person("p", "Pat");
      ctx.sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000900', 'acc', '[]')",
      );
      ctx.mark("acc", "no_show");
      await ctx.night(NOW);
      linkAccount(
        ctx.sql,
        "100000000000000900",
        "p",
        DEFAULT_CHOICES,
        "mgr",
        s(NOW),
      );
      const [alert] = ctx.alerts();
      expect(JSON.parse(alert?.detail ?? "{}").key).toBe("p:sheet-played");
      expect(alert?.resolved_at).toBeNull();
      expect(
        chooseSheet(
          ctx.sql,
          GAME,
          "p:sheet-played",
          "keep-mine",
          "cap",
          s(NOW),
        ),
      ).toBe("kept");
    });
    await inServer(async (ctx) => {
      ctx.person("acc", "Account", "900003");
      ctx.person("p", "Pat");
      ctx.sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000900', 'acc', '[]')",
      );
      ctx.mark("acc", "no_show");
      ctx.mark("p", "here");
      await ctx.night(NOW);
      linkAccount(
        ctx.sql,
        "100000000000000900",
        "p",
        DEFAULT_CHOICES,
        "mgr",
        s(NOW),
      );
      expect(
        ctx
          .alerts()
          .filter(
            (alert) =>
              alert.resolved_at === null &&
              alert.detail.includes(":sheet-played"),
          ),
      ).toEqual([]);
    });
  });

  it("lets a Captain upload a sheet, holds a league sheet that differs as one row, and Use league replaces it", async () => {
    await inServer(async (ctx) => {
      ctx.person("a", "Ann", "900019");
      ctx.person("b", "Bea", "900003");
      ctx.sql.exec(
        "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', ?, '900019', 'Player 19', 0)",
        LEAGUE,
      );
      ctx.sql.exec(
        "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, first_seen, last_seen) VALUES ('khl', ?, ?, ?, '900019', 0, 0)",
        LEAGUE,
        SEASON,
        OURS,
      );
      const upload = (who: Who) =>
        uploadFile(
          ctx.core,
          who,
          { teamId: ctx.team, kind: "sheet", gameId: GAME, text: UPLOAD },
          NOW,
        );
      expect(() => upload(player)).toThrow(
        "Only a Captain or Alternate can upload a sheet.",
      );
      ctx.sql.exec(
        "INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at) VALUES ('susp', 'b', ?, 'entered', 'active', '2029-12-30', 1, 'manager', 0)",
        ctx.team,
      );
      ctx.sql.exec(
        "UPDATE games SET roll_call_confirmed_at = ? WHERE id = ?",
        s(NOW),
        GAME,
      );
      const served = () =>
        ctx.sql
          .exec<{ state: string }>(
            "SELECT state FROM suspension_games WHERE suspension_id = 'susp' AND game_id = ?",
            GAME,
          )
          .one().state;
      expect(upload(captain).complete).toBe(true);
      expect(served()).toBe("served");
      expect(ctx.stats().map((r) => r.source)).toEqual([
        "upload",
        "upload",
        "upload",
      ]);
      expect(ctx.attendance()).toMatchObject([
        { person_id: "a", status: "here", source: "game-sheet" },
      ]);
      // The league lists more lines than the upload: held, the upload stands.
      await ctx.night(NOW);
      const rows = ctx.review("sheet");
      expect(rows).toHaveLength(1);
      expect(ctx.stats().every((r) => r.source === "upload")).toBe(true);
      // A re-check with the same lines keeps the one row.
      await ctx.night(NOW + 12 * HOUR);
      expect(ctx.review("sheet")).toHaveLength(1);
      // While it waits for a person, the daily check does not fetch again.
      await ctx.night(NOW + 48 * HOUR);
      expect(await ctx.night(NOW + 4 * DAY)).toEqual([]);
      expect(ctx.attendance().map((a) => a.person_id)).toEqual(["a"]);
      decideReview(
        ctx.sql,
        captain,
        s(NOW),
        rows[0]?.id as string,
        "apply",
        undefined,
        ctx.core,
      );
      expect(served()).toBe("not-served");
      expect(ctx.stats().every((r) => r.source === "league")).toBe(true);
      expect(ctx.stats().length).toBeGreaterThan(20);
      // The whole sheet came in: goals, and attendance for the players it lists.
      expect(
        ctx.sql
          .exec(
            "SELECT DISTINCT source FROM game_goals WHERE game_ref = ?",
            GAME_REF,
          )
          .toArray(),
      ).toEqual([{ source: "league" }]);
      expect(ctx.attendance().map((a) => a.person_id)).toEqual(["a", "b"]);
      expect(() => upload(captain)).toThrow(
        "The league’s sheet is already in.",
      );
    });
  });

  it("refuses an upload over a league sheet that has goals but no player lines", async () => {
    await inServer(async (ctx) => {
      ctx.sql.exec(
        "INSERT INTO game_goals (provider, league_ref, game_ref, seq, league_team_ref, period, clock, strength, source) SELECT provider, league_ref, game_ref, 1, ?, '1', '10:00', 'EV', 'league' FROM games WHERE id = ?",
        OURS,
        GAME,
      );
      expect(() =>
        uploadFile(
          ctx.core,
          captain,
          { teamId: ctx.team, kind: "sheet", gameId: GAME, text: UPLOAD },
          NOW,
        ),
      ).toThrow("The league’s sheet is already in.");
    });
  });

  it("updates an open sheet change in place and closes it when the league agrees with the upload", async () => {
    await inServer(async (ctx) => {
      const game = {
        id: GAME,
        team_id: ctx.team,
        provider: "khl",
        league_ref: LEAGUE,
        season_ref: SEASON,
        game_ref: GAME_REF,
        home: 0,
        opponent_ref: THEIRS,
        roll_call_confirmed_at: null,
      };
      const sheet = (goals: number): LeagueSheetRecord => ({
        gameRef: GAME_REF,
        complete: true,
        sections: {
          dressed: false,
          goals: false,
          stats: true,
          penalties: false,
        },
        teams: [],
        dressed: [],
        goalies: [],
        goals: [],
        penalties: [],
        players: [
          {
            side: "away",
            playerRef: "900019",
            name: "Player 19",
            number: "0",
            goals,
            assists: 0,
            pim: 0,
          },
        ],
      });
      // The pause between two film passes ends with the sheet's arrival.
      ctx.core.storage.kv.put("film-ran", s(NOW));
      applySheet(ctx.core, game, sheet(1), "upload", s(NOW));
      expect(ctx.core.storage.kv.get("film-ran")).toBeUndefined();
      const league = (goals: number) =>
        applySheet(ctx.core, game, sheet(goals), "league", s(NOW) + goals);
      league(2);
      const [held] = ctx.review("sheet");
      expect(held?.decision).toBeNull();
      league(3);
      expect(ctx.review("sheet")).toMatchObject([
        { id: held?.id, decision: null },
      ]);
      expect(ctx.review("sheet")[0]?.detail).toContain("3 G");
      const decide = (who: Who) =>
        decideReview(ctx.sql, who, s(NOW), held?.id as string, "keep");
      expect(() => decide(player)).toThrow(/Captain/);
      expect(() =>
        decide({
          ...captain,
          rank: (id) => (id === ctx.team ? null : "captain"),
        }),
      ).toThrow(/Captain/);
      decide({ ...captain, rank: () => "alternate" });
      league(3);
      expect(ctx.review("sheet")).toMatchObject([{ decision: "keep" }]);
      league(4);
      expect(
        ctx.review("sheet").filter((row) => row.decision === null),
      ).toHaveLength(1);
      league(1);
      expect(
        ctx.review("sheet").filter((row) => row.decision === null),
      ).toHaveLength(0);
      expect(ctx.stats()).toMatchObject([{ goals: 1, source: "league" }]);
    });
  });

  it("decides a held sheet saved before sections existed", async () => {
    await inServer(async (ctx) => {
      ctx.person("a", "Ann", "900019");
      ctx.person("b", "Bea", "900003");
      ctx.sql.exec(
        "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', ?, '900019', 'Player 19', 0)",
        LEAGUE,
      );
      ctx.sql.exec(
        "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, first_seen, last_seen) VALUES ('khl', ?, ?, ?, '900019', 0, 0)",
        LEAGUE,
        SEASON,
        OURS,
      );
      uploadFile(
        ctx.core,
        captain,
        { teamId: ctx.team, kind: "sheet", gameId: GAME, text: UPLOAD },
        NOW,
      );
      await ctx.night(NOW);
      const rows = ctx.review("sheet");
      expect(rows).toHaveLength(1);
      // Save the row as it was before sections: `pages` in place of `sections` and `complete`.
      const detail = JSON.parse(rows[0]?.detail ?? "{}") as {
        sheet: Record<string, unknown>;
      };
      const { sections, complete: _complete, ...rest } = detail.sheet;
      expect(sections).toBeDefined();
      detail.sheet = {
        ...rest,
        pages: { summary: true, scoresheet: true, teamStats: true },
      };
      ctx.sql.exec(
        "UPDATE league_review SET detail = ? WHERE id = ?",
        JSON.stringify(detail),
        rows[0]?.id,
      );
      decideReview(
        ctx.sql,
        captain,
        s(NOW),
        rows[0]?.id as string,
        "apply",
        undefined,
        ctx.core,
      );
      expect(ctx.stats().every((r) => r.source === "league")).toBe(true);
      expect(ctx.stats().length).toBeGreaterThan(20);
      expect(ctx.review("sheet")[0]?.decision).toBe("apply");
    });
  });

  it("replaces an upload at once when the league's lines agree", async () => {
    await inServer(async (ctx) => {
      // The league's own lines for our side, written as an upload of a second game.
      await ctx.night(NOW);
      const text = ctx
        .stats()
        .filter((r) => r.league_team_ref === OURS)
        .map((r) =>
          r.goals === null
            ? `player,${r.sheet_name},,0,0,0,${Number(r.saves) || 1},${r.goals_against},`
            : `player,${r.sheet_name},,${r.goals},${r.assists},${r.pim}`,
        )
        .map((line) =>
          line.replace(
            /^player,([^,]*)/,
            (_m, name: string) => `player,  ${name.toUpperCase()} `,
          ),
        )
        .concat(
          ctx.sql
            .exec<{ period: string; clock: string; line: string }>(
              `SELECT g.period, g.clock,
                 lower(COALESCE((SELECT sheet_name FROM game_player_stats WHERE player_ref = g.scorer_ref AND game_ref = g.game_ref), '')) ||
                 COALESCE(',' || (SELECT lower(sheet_name) FROM game_player_stats WHERE player_ref = g.assist1_ref AND game_ref = g.game_ref), '') ||
                 COALESCE(',' || (SELECT lower(sheet_name) FROM game_player_stats WHERE player_ref = g.assist2_ref AND game_ref = g.game_ref), '') AS line
               FROM game_goals g WHERE g.league_team_ref = ? ORDER BY g.seq`,
              OURS,
            )
            .toArray()
            .map((g) => `goal,${g.period},${g.clock},${g.line}`),
        )
        .join("\n");
      addGame(ctx.sql, ctx.team, "g2", "53471", s(NOW - 3 * HOUR));
      uploadFile(
        ctx.core,
        captain,
        { teamId: ctx.team, kind: "sheet", gameId: "g2", text },
        NOW,
      );
      const sources = () =>
        ctx.sql
          .exec(
            "SELECT DISTINCT source FROM game_player_stats WHERE game_ref = '53471'",
          )
          .toArray();
      expect(sources()).toEqual([{ source: "upload" }]);
      const swap = (html: string) => html.replaceAll(GAME_REF, "53471");
      await ctx.night(NOW + 1000, {
        summary: swap(summary),
        scoresheet: swap(scoresheet),
        "team-stats": swap(teamStats),
      });
      expect(sources()).toEqual([{ source: "league" }]);
      expect(ctx.review("sheet")).toEqual([]);
    });
  });

  it("treats a sheet line that differs only by case, spacing or punctuation as the same player", async () => {
    await inServer(async (ctx) => {
      await ctx.night(NOW);
      const text = ctx
        .stats()
        .filter((r) => r.league_team_ref === OURS)
        .map((r) =>
          r.goals === null
            ? `player,${r.sheet_name},,0,0,0,${Number(r.saves) || 1},${r.goals_against},`
            : `player,${r.sheet_name},,${r.goals},${r.assists},${r.pim}`,
        )
        .map((line) =>
          line.replace(
            /^player,([^,]*)/,
            (_m, name: string) =>
              `player, ${name.toUpperCase().replace(" ", " . ")}  `,
          ),
        )
        .concat(
          ctx.sql
            .exec<{ period: string; clock: string; line: string }>(
              `SELECT g.period, g.clock,
                 lower(COALESCE((SELECT sheet_name FROM game_player_stats WHERE player_ref = g.scorer_ref AND game_ref = g.game_ref), '')) ||
                 COALESCE(',' || (SELECT lower(sheet_name) FROM game_player_stats WHERE player_ref = g.assist1_ref AND game_ref = g.game_ref), '') ||
                 COALESCE(',' || (SELECT lower(sheet_name) FROM game_player_stats WHERE player_ref = g.assist2_ref AND game_ref = g.game_ref), '') AS line
               FROM game_goals g WHERE g.league_team_ref = ? ORDER BY g.seq`,
              OURS,
            )
            .toArray()
            .map((g) => `goal,${g.period},${g.clock},${g.line}`),
        )
        .join("\n");
      addGame(ctx.sql, ctx.team, "g2", "53471", s(NOW - 3 * HOUR));
      uploadFile(
        ctx.core,
        captain,
        { teamId: ctx.team, kind: "sheet", gameId: "g2", text },
        NOW,
      );
      const swap = (html: string) => html.replaceAll(GAME_REF, "53471");
      await ctx.night(NOW + 1000, {
        summary: swap(summary),
        scoresheet: swap(scoresheet),
        "team-stats": swap(teamStats),
      });
      expect(ctx.review("sheet")).toEqual([]);
      expect(
        ctx.sql
          .exec(
            "SELECT DISTINCT source FROM game_player_stats WHERE game_ref = '53471'",
          )
          .toArray(),
      ).toEqual([{ source: "league" }]);
    });
  });
});

describe("backfill", () => {
  it("asks for at most 40 sheet pages a day across all games before the link, newest first, until every game has been asked", async () => {
    await inServer(
      async (ctx) => {
        ctx.sql.exec("DELETE FROM games");
        for (let n = 0; n < 45; n++)
          addGame(
            ctx.sql,
            ctx.team,
            `old${n}`,
            String(700000 + n),
            s(NOW - 40 * DAY - n * DAY),
          );
        // The alarm sends a batch at a time; the feed spaces them.
        const drain = async (ms: number) => {
          const out: Sent[] = [];
          for (let i = 0; i < 20; i++) {
            const batch = (await ctx.run(ms + i * 1000)).filter((one) =>
              one.jobId.startsWith("sheet-backfill:"),
            );
            if (!batch.length && i > 0) break;
            out.push(...batch);
          }
          return out;
        };
        const first = await drain(NOW);
        expect(first).toHaveLength(40);
        expect(new Set(first.map((one) => one.cls))).toEqual(new Set([0]));
        // Newest first: the 13 newest games, and one page of the next.
        expect(first.some((one) => one.jobId.includes(":old13:"))).toBe(true);
        expect(first.some((one) => one.jobId.includes(":old14:"))).toBe(false);
        for (const one of first) ctx.answer(one, "", NOW, 404);
        // Later the same day: nothing again.
        expect(await drain(NOW + HOUR)).toEqual([]);
        const seen = new Set(first.map((one) => one.jobId));
        // Every later day asks for the next 40, until the 135 pages are all asked for.
        for (const [day, count] of [
          [1, 40],
          [2, 40],
          [3, 15],
        ] as const) {
          const next = await drain(NOW + day * DAY);
          expect(next).toHaveLength(count);
          for (const one of next) {
            expect(seen.has(one.jobId)).toBe(false);
            seen.add(one.jobId);
            ctx.answer(one, "", NOW + day * DAY, 404);
          }
        }
        expect(seen.size).toBe(135);
        // Settled backfill is never planned again, even weeks later.
        expect(await drain(NOW + 20 * DAY)).toEqual([]);
      },
      { confirmedAt: s(NOW - 2 * HOUR) },
    );
  });

  it("asks for the older season's pages before the newer season's", async () => {
    await inServer(
      async (ctx) => {
        ctx.sql.exec("DELETE FROM games");
        ctx.sql.exec(
          "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES (?, 'khl', ?, '50', ?, 'm', ?, 'auto')",
          ctx.team,
          LEAGUE,
          OURS,
          s(NOW - 2 * HOUR),
        );
        ctx.sql.exec(
          "INSERT INTO league_seasons (provider, league_ref, season_ref, started_at, started_by, discovered_at) VALUES ('khl', ?, '50', ?, 'm', 0)",
          LEAGUE,
          s(NOW - 60 * DAY),
        );
        for (let n = 0; n < 10; n++) {
          addGame(
            ctx.sql,
            ctx.team,
            `new${n}`,
            String(800000 + n),
            s(NOW - 40 * DAY - n * DAY),
          );
          addGame(
            ctx.sql,
            ctx.team,
            `old${n}`,
            String(700000 + n),
            s(NOW - 40 * DAY - n * DAY),
          );
          ctx.sql.exec(
            "UPDATE games SET season_ref = '50' WHERE id = ?",
            `old${n}`,
          );
        }
        const asked: Sent[] = [];
        for (let i = 0; i < 20; i++) {
          const batch = (await ctx.run(NOW + i * 1000)).filter((one) =>
            one.jobId.startsWith("sheet-backfill:"),
          );
          if (!batch.length && i > 0) break;
          asked.push(...batch);
        }
        expect(asked).toHaveLength(40);
        expect(asked.filter((one) => one.jobId.includes(":old"))).toHaveLength(
          30,
        );
        // The 40 a day go to the older season first: all of its pages, then the newer season's newest.
        expect(asked.filter((one) => one.jobId.includes(":new"))).toHaveLength(
          10,
        );
      },
      { confirmedAt: s(NOW - 2 * HOUR) },
    );
  });
});

describe("Use sheet and Keep ours", () => {
  it("puts Use sheet, Keep ours and the game on the alert until it is resolved", async () => {
    await inServer(async (ctx) => {
      ctx.person("b", "Bea", "900003");
      ctx.mark("b", "no_show");
      await ctx.night(NOW);
      const [alert] = ctx.alerts();
      const render = () =>
        JSON.stringify(
          teamModule.posts?.["ca-alert"]?.render(ctx.core, {
            id: `ca:${alert?.id}`,
          } as Post),
        );
      const shown = render();
      expect(shown).toContain(":use-sheet");
      expect(shown).toContain(":keep-mine");
      expect(shown).toContain(`/apps/gameday/${GAME}`);
      expect(shown).toContain('"label":"Open in Rally"');
      expect(shown).toContain("sharpen_game_day");
      expect(shown).not.toContain("Open game");
      expect(shown).toContain("Marked no-show");
      expect(shown).not.toMatch(/\p{Extended_Pictographic}/u);
      resolveAlert(ctx.core, alert?.id as string, s(NOW));
      expect(render()).not.toContain(":use-sheet");
    });
  });

  it("follows the sheet or keeps the mark, and records who resolved it", async () => {
    await inServer(async (ctx) => {
      ctx.person("b", "Bea", "900003");
      ctx.person("c", "Cy", "900777");
      ctx.mark("b", "no_show");
      ctx.mark("c", "here");
      await ctx.night(NOW);
      expect(
        chooseSheet(
          ctx.sql,
          GAME,
          "b:sheet-played",
          "use-sheet",
          "cap",
          s(NOW),
        ),
      ).toBe("here");
      expect(
        chooseSheet(
          ctx.sql,
          GAME,
          "c:sheet-absent",
          "keep-mine",
          "cap",
          s(NOW),
        ),
      ).toBe("kept");
      expect(
        chooseSheet(
          ctx.sql,
          GAME,
          "c:sheet-absent",
          "use-sheet",
          "cap",
          s(NOW),
        ),
      ).toBeNull();
      expect(ctx.attendance()).toMatchObject([
        { person_id: "b", status: "here", resolved_by: "cap", version: 1 },
        { person_id: "c", status: "here", resolved_by: "cap", version: 0 },
      ]);
    });
  });

  it("does not make a no-show of a player the sheet leaves off when Use sheet is pressed", async () => {
    await inServer(async (ctx) => {
      ctx.person("c", "Cy", "900777");
      ctx.mark("c", "here");
      await ctx.night(NOW);
      expect(
        chooseSheet(
          ctx.sql,
          GAME,
          "c:sheet-absent",
          "use-sheet",
          "cap",
          s(NOW),
        ),
      ).toBe("kept");
      expect(ctx.attendance()).toMatchObject([
        {
          person_id: "c",
          status: "here",
          source: "roll-call",
          resolved_by: "cap",
          version: 0,
        },
      ]);
    });
  });
});
