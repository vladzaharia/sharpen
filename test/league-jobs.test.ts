import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { CAL_UNREADABLE, LEAGUE_NOT_FOLLOWING } from "../src/copy";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core, Post } from "../src/core/module";
import { recordVerified } from "../src/core/slots";
import { Profiles } from "../src/profiles";
import type { Who } from "../src/team/games";
import { leagueAlert, syncStoppedAlerts } from "../src/team/league/alerts";
import type { FeedStatus, LeagueFeed } from "../src/team/league/feed";
import {
  type LeaguePort,
  leagueJobResponse,
  leagueReserve,
  leagueWake,
  requestReplan,
  runLeagueJobs,
  SYNC_PAUSED,
  syncNow,
  uploadFile,
} from "../src/team/league/jobs";
import { leagueView } from "../src/team/league/page";
import type { FeedResponse, Scope } from "../src/team/league/provider";
import { teamModule } from "../src/team/module";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import schedule from "./fixtures/khl/schedule_export.sample.csv?raw";
import ticker from "./fixtures/khl/ticker_api.sample.json?raw";
import { admin, guildId, namespace, workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Tuesday 1 January 2030, 12:00 league time. */
const NOW = Date.UTC(2030, 0, 1, 20);
const at = (iso: string) => Date.parse(iso);
const s = (ms: number) => Math.floor(ms / 1000);
const LEAGUE = "9941";
const SEASON = "77";
const OURS = "990001";
const ZONE = "America/Los_Angeles";

type Row = {
  ref: string;
  date?: string;
  time?: string;
  opponent?: string;
  home?: boolean;
  score?: [number, number];
};
const HEADER = schedule.split("\n")[0] as string;
const ANCHOR: Row = {
  ref: "889999",
  date: "Mar 7, 2027",
  opponent: "Pine Hawks",
};
function exportOf(rows: Row[]) {
  const lines = [...rows, ANCHOR].map((row) => {
    const ours = "Ice Owls";
    const them = row.opponent ?? "Night Ferns";
    const [home, away] = row.home === false ? [them, ours] : [ours, them];
    const [homeScore, awayScore] = row.score
      ? row.home === false
        ? [row.score[1], row.score[0]]
        : row.score
      : ["", ""];
    const final = row.score !== undefined;
    const base = "https://krakenhockeyleague.com";
    return [
      "",
      `"${row.date ?? "Jan 2, 2030"}"`,
      row.time ?? "3:00 PM",
      "",
      "",
      "North Rink",
      away,
      awayScore,
      home,
      homeScore,
      "Division 7C",
      "Division 7C",
      `${base}/${final ? "scoresheet-complete" : "scoresheet"}/${row.ref}`,
      final ? "" : `${base}/game/${row.ref}/preview`,
      final ? "REG" : "",
      final ? `${base}/game/${row.ref}/summary` : "",
      "",
    ].join(",");
  });
  return [HEADER, ...lines].join("\n");
}
/** Tomorrow's game (inside the 2-day horizon) and one three weeks out. */
const SEASON_ROWS: Row[] = [
  { ref: "880001", date: "Jan 2, 2030" },
  { ref: "880002", date: "Jan 20, 2030" },
];
const rosterHtml = `<html><body><table>
<tr><th>#</th><th>Name</th><th>Pos</th></tr>
<tr><td>9</td><td><a href="https://krakenhockeyleague.com/player/900001/home?team=${OURS}">Ada Pine</a></td><td>Skater</td></tr>
<tr><td>31</td><td><a href="https://krakenhockeyleague.com/player/900002/home?team=${OURS}">Bo Fern</a></td><td>Goalie</td></tr>
</table></body></html>`;

type Sent = {
  jobId: string;
  key: string;
  page: string;
  cls: number;
  background?: boolean;
};
type Fake = {
  port: LeaguePort;
  sent: Sent[];
  reserves: [string, number][];
  scopes: Scope[];
  forgotten: string[];
  status: FeedStatus;
};
function fake(fetch = "full"): Fake {
  const sent: Sent[] = [];
  const reserves: [string, number][] = [];
  const scopes: Scope[] = [];
  const forgotten: string[] = [];
  const status: FeedStatus = {
    day: "2030-01-01",
    fetch: "full",
    server: { sent: 0, reserve: 0, budget: 200 },
    all: { sent: 0, reserve: 0, budget: 1000 },
    hold: null,
    paused: false,
    disallowed: [],
    robotsReadAt: 0,
  };
  let told = "khl";
  const feed = {
    request: async (_guild: string, jobId: string, request: Sent) => {
      // Logos and previews are covered in league-logos.test.ts, the suspensions list in team-served.test.ts; here they are not counted.
      if (["preview", "logo", "suspensions"].includes(request.page)) return;
      sent.push({
        jobId,
        key: request.key,
        page: request.page,
        cls: request.cls,
        ...(request.background ? { background: true } : {}),
      });
    },
    reserve: async (_guild: string, day: string, count: number) => {
      reserves.push([day, count]);
    },
    // Only the Kraken feed is under test: a source no team uses is told off, and is not counted.
    scope: async (_guild: string, scope: Scope) => {
      if (told === "khl") scopes.push(scope);
    },
    forget: async (_guild: string, keys: string[]) => {
      forgotten.push(...keys);
    },
    status: async () => structuredClone(status),
  } as unknown as Pick<
    LeagueFeed,
    "request" | "reserve" | "scope" | "status" | "image" | "forget"
  >;
  return {
    port: {
      guildId: "g",
      fetch,
      feed: (provider: string) => {
        told = provider;
        return feed;
      },
    },
    sent,
    reserves,
    scopes,
    forgotten,
    status,
  };
}

type Job = {
  id: string;
  kind: string;
  due_at: number;
  cls: number;
  state: string;
  attempts: number;
  last_error: string | null;
  request_key: string | null;
};
type Ctx = {
  core: Core;
  sql: SqlStorage;
  team: string;
  feed: Fake;
  link: (sync?: "auto" | "manual") => void;
  jobs: () => Job[];
  job: (id: string) => Job | undefined;
  run: (ms: number) => Promise<Sent[]>;
  answer: (sent: Sent, body: string, ms: number, status?: number) => void;
};
let sequence = 0;
async function inServer<T>(
  run: (ctx: Ctx) => Promise<T> | T,
  options: { fetch?: string } = {},
): Promise<T> {
  const stub = namespace().getByName(`league-jobs-${sequence++}`);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const sql = state.storage.sql;
    sql.exec("DELETE FROM games");
    const team = new Profiles(sql).saveTeam({ name: "Ice Owls" });
    const feed = fake(options.fetch);
    const core: Core = { storage: state.storage, league: feed.port };
    const jobs = () =>
      sql
        .exec<Job>(
          "SELECT * FROM league_jobs WHERE kind NOT IN ('logo', 'preview', 'suspensions') ORDER BY due_at, id",
        )
        .toArray();
    return run({
      core,
      sql,
      team,
      feed,
      link: (sync = "auto") =>
        sql.exec(
          "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES (?, 'khl', ?, ?, ?, 'm', ?, ?)",
          team,
          LEAGUE,
          SEASON,
          OURS,
          s(NOW),
          sync,
        ),
      jobs,
      job: (id) => jobs().find((row) => row.id === id),
      run: async (ms) => {
        const before = feed.sent.length;
        await runLeagueJobs(core, ms);
        return feed.sent.slice(before);
      },
      answer: (sent, body, ms, status = 200) =>
        state.storage.transactionSync(() =>
          leagueJobResponse(
            core,
            sent.jobId,
            {
              key: sent.key,
              status,
              body,
              fetchedAt: ms,
              fromCache: false,
            } satisfies FeedResponse,
            s(ms),
          ),
        ),
    });
  });
}
const manager: Who = {
  access: { manager: true },
  actorId: "m",
  rank: () => null,
};
const player: Who = {
  access: { manager: false },
  actorId: "p",
  rank: () => "player",
};
const kinds = (sent: Sent[]) =>
  sent.map((one) => `${one.jobId.split(":")[0]}:${one.page}:${one.cls}`);
const fails = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
};
/** Imports the season at NOW and returns the planned jobs. */
async function imported(ctx: Ctx, linked = false) {
  if (!linked) ctx.link();
  const sent = await ctx.run(NOW);
  const csv = sent.find((one) => one.page === "schedule") as Sent;
  ctx.answer(csv, exportOf(SEASON_ROWS), NOW);
  const roster = sent.find((one) => one.page === "roster");
  if (roster) ctx.answer(roster, rosterHtml, NOW);
  return sent;
}
const gameId = (ctx: Ctx, ref: string) =>
  ctx.sql
    .exec<{ id: string; starts_at: number; ends_at: number; status: string }>(
      "SELECT id, starts_at, ends_at, status FROM games WHERE game_ref = ?",
      ref,
    )
    .one();

describe("season import", () => {
  it("fetches the season and its roster once when a link is confirmed, then plans only inside the horizon", async () => {
    await inServer(async (ctx) => {
      expect(leagueWake(ctx.core, NOW)).toEqual([]);
      ctx.link();
      // A new link wakes the alarm at once.
      expect(leagueWake(ctx.core, NOW)).toContain(NOW);
      const sent = await imported(ctx, true);
      expect(kinds(sent)).toEqual([
        "season-import:schedule:5",
        "roster:roster:3",
      ]);
      expect(
        ctx.sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) n FROM games WHERE game_ref IN ('880001','880002')",
          )
          .one().n,
      ).toBe(2);
      expect(
        ctx.sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) n FROM league_roster WHERE removed_at IS NULL",
          )
          .one().n,
      ).toBe(2);
      // Planning creates no posts, and nothing for the game three weeks out.
      expect(
        ctx.sql.exec<{ n: number }>("SELECT COUNT(*) n FROM posts").one().n,
      ).toBe(0);
      const tomorrow = gameId(ctx, "880001");
      const later = gameId(ctx, "880002");
      const planned = ctx.jobs().filter((row) => row.state === "due");
      expect(planned.some((row) => row.id.includes(later.id))).toBe(false);
      expect(planned.every((row) => row.due_at <= s(NOW) + 7 * 86_400)).toBe(
        true,
      );
      expect(
        planned.map((row) => [
          row.id.replace(tomorrow.id, "G").replace(ctx.team, "T"),
          row.due_at,
          row.cls,
        ]),
      ).toEqual([
        // Six hours before tomorrow's 3:00 PM game.
        [
          `schedule-check:T:77:pre:G:${tomorrow.starts_at}`,
          tomorrow.starts_at - 6 * 3600,
          5,
        ],
        // The weekly roster and the weekly refresh of the season, on Monday at 06:00. The after-game rounds are planned
        // when they come, at 1, 2, 3, 12, 24 and 48 hours after the game ends.
        ["roster:T:77:w2030-01-07", s(at("2030-01-07T14:00:00Z")), 3],
        ["schedule-check:T:77:w2030-01-07", s(at("2030-01-07T14:00:00Z")), 5],
      ]);
      // A tick before anything is due fetches nothing.
      expect(await ctx.run(NOW + 10 * MINUTE)).toEqual([]);
      expect(leagueWake(ctx.core, NOW + 10 * MINUTE)).toContain(
        tomorrow.starts_at * 1000 - 6 * HOUR,
      );
    });
  });

  it("is a no-op when planned twice or delivered twice", async () => {
    await inServer(async (ctx) => {
      const sent = await imported(ctx);
      const before = ctx.jobs();
      const games = ctx.sql.exec("SELECT * FROM games ORDER BY id").toArray();
      expect(await ctx.run(NOW + SECOND)).toEqual([]);
      // The same response again, and a late one for a job that is done.
      ctx.answer(sent[0] as Sent, exportOf(SEASON_ROWS), NOW + 2 * SECOND);
      ctx.answer(
        sent[0] as Sent,
        exportOf([{ ref: "880003", date: "Jan 9, 2030" }]),
        NOW + 3 * SECOND,
      );
      expect(ctx.jobs()).toEqual(before);
      expect(ctx.sql.exec("SELECT * FROM games ORDER BY id").toArray()).toEqual(
        games,
      );
    });
  });

  it("sends each due job once when two ticks overlap", async () => {
    await inServer(async (ctx) => {
      ctx.link();
      await Promise.all([ctx.run(NOW), ctx.run(NOW)]);
      expect(ctx.feed.sent.map((one) => one.jobId).sort()).toEqual(
        ctx
          .jobs()
          .map((row) => row.id)
          .sort(),
      );
      expect(ctx.feed.sent).toHaveLength(2);
    });
  });

  it("asks again for a request the feed has not answered within an hour", async () => {
    await inServer(async (ctx) => {
      ctx.link();
      const first = await ctx.run(NOW);
      expect(await ctx.run(NOW + 30 * MINUTE)).toEqual([]);
      expect(leagueWake(ctx.core, NOW + 30 * MINUTE)).toContain(NOW + HOUR);
      // An hour without an answer is an attempt, and the next send waits out its backoff.
      expect(await ctx.run(NOW + HOUR)).toEqual([]);
      expect(ctx.job((first[0] as Sent).jobId)).toMatchObject({
        state: "due",
        attempts: 1,
      });
      const again = await ctx.run(NOW + HOUR + 5 * MINUTE);
      expect(again.map((one) => one.key)).toEqual(first.map((one) => one.key));
      // The answer to either request settles the job once.
      ctx.answer(again[0] as Sent, exportOf(SEASON_ROWS), NOW + HOUR);
      expect(ctx.job((again[0] as Sent).jobId)?.state).toBe("done");
    });
  });

  it("reads past games' sheets in the quiet, and waits a day for them", async () => {
    await inServer(async (ctx) => {
      const backfill = (one: Sent) => one.jobId.startsWith("sheet-backfill:");
      ctx.link();
      const sent = await ctx.run(NOW);
      ctx.answer(sent[1] as Sent, rosterHtml, NOW);
      ctx.answer(
        sent[0] as Sent,
        exportOf([{ ref: "880004", date: "Dec 28, 2029", score: [3, 1] }]),
        NOW,
      );
      ctx.sql.exec("UPDATE league_seasons SET started_at = 1");
      await ctx.run(NOW + MINUTE);
      const asked = ctx.feed.sent.filter(backfill);
      expect(asked.length).toBeGreaterThan(0);
      for (const one of ctx.feed.sent)
        expect(!!one.background).toBe(backfill(one));
      const jobs = () => asked.map((one) => ctx.job(one.jobId)?.state);
      await ctx.run(NOW + 2 * HOUR);
      expect(new Set(jobs())).toEqual(new Set(["waiting"]));
      await ctx.run(NOW + DAY + HOUR);
      expect(jobs()).not.toContain("waiting");
    });
  });

  it("plans only the import and the roster for a manually synced link", async () => {
    await inServer(async (ctx) => {
      ctx.link("manual");
      const sent = await ctx.run(NOW);
      ctx.answer(sent[0] as Sent, exportOf(SEASON_ROWS), NOW);
      expect(ctx.jobs().filter((row) => row.state === "due")).toEqual([]);
    });
  });
});

describe("scope and robots.txt", () => {
  it("plans no roster at schedule scope and nothing when off", async () => {
    await inServer(
      async (ctx) => {
        ctx.link();
        expect(kinds(await ctx.run(NOW))).toEqual(["season-import:schedule:5"]);
      },
      { fetch: "schedule" },
    );
    await inServer(
      async (ctx) => {
        ctx.link();
        expect(await ctx.run(NOW)).toEqual([]);
        expect(ctx.jobs()).toEqual([]);
        // Off: only league midnight wakes the alarm.
        expect(leagueWake(ctx.core, NOW)).toEqual([at("2030-01-02T08:00:00Z")]);
      },
      { fetch: "off" },
    );
  });

  it("follows the server's own lower scope and tells the feed when it changes", async () => {
    await inServer(async (ctx) => {
      await imported(ctx);
      ctx.core.storage.kv.put("settings", { team: { fetchScope: "schedule" } });
      expect(await ctx.run(NOW + MINUTE)).toEqual([]);
      expect(ctx.feed.scopes).toEqual(["schedule"]);
      // The weekly roster is gone before it was due.
      expect(ctx.jobs().some((row) => /^roster:.*:w2030/.test(row.id))).toBe(
        false,
      );
      ctx.core.storage.kv.put("settings", { team: { fetchScope: "off" } });
      expect(await ctx.run(at("2030-01-02T14:00:00Z"))).toEqual([]);
      expect(ctx.feed.scopes).toEqual(["schedule", "off"]);
    });
  });

  it("plans nothing on a page robots.txt disallows", async () => {
    await inServer(async (ctx) => {
      ctx.feed.status.disallowed = ["roster"];
      await imported(ctx);
      expect(ctx.jobs().some((row) => row.kind === "roster")).toBe(false);
      ctx.feed.status.disallowed = ["roster", "schedule", "ticker"];
      expect(await ctx.run(NOW + MINUTE)).toEqual([]);
      expect(ctx.jobs().filter((row) => row.state === "due")).toEqual([]);
    });
  });

  it("settles a refused request as skipped, never as a failure", async () => {
    await inServer(async (ctx) => {
      ctx.link();
      const [csv] = await ctx.run(NOW);
      ctx.core.storage.transactionSync(() =>
        leagueJobResponse(
          ctx.core,
          (csv as Sent).jobId,
          {
            key: (csv as Sent).key,
            status: 0,
            body: "",
            fetchedAt: NOW,
            fromCache: false,
            refused: "budget",
          },
          s(NOW),
        ),
      );
      expect(ctx.job((csv as Sent).jobId)).toMatchObject({
        state: "skipped",
        last_error: "budget",
        attempts: 0,
      });
    });
  });
});

describe("results", () => {
  it("reads the ticker at 1, 2, 3 and 12 hours after the game, then the CSV at 24, until the score is in", async () => {
    await inServer(async (ctx) => {
      await imported(ctx);
      const game = gameId(ctx, "880001");
      const end = game.ends_at * 1000;
      // Before the game only the pre-game check is sent: the weekly refresh is on Monday.
      const pre = await ctx.run(game.starts_at * 1000 - 6 * HOUR);
      expect(kinds(pre)).toEqual(["schedule-check:schedule:5"]);
      ctx.answer(
        pre[0] as Sent,
        exportOf(SEASON_ROWS),
        game.starts_at * 1000 - 6 * HOUR,
      );
      // Nothing between the end and the first round.
      expect(await ctx.run(end + 50 * MINUTE)).toEqual([]);
      for (const at of [end + HOUR, end + 2 * HOUR]) {
        const early = await ctx.run(at);
        expect(kinds(early)).toEqual(["results:ticker:5"]);
        ctx.answer(early[0] as Sent, ticker, at);
      }
      const h3 = await ctx.run(end + 3 * HOUR);
      expect(kinds(h3)).toEqual(["results:ticker:5"]);
      expect(ctx.job(`results:${game.id}:${game.ends_at}:h3`)).toMatchObject({
        cls: 5,
      });
      // The ticker does not show it final: the next round is at 12 hours.
      ctx.answer(h3[0] as Sent, ticker, end + 3 * HOUR);
      expect(await ctx.run(end + 6 * HOUR)).toEqual([]);
      const h12 = await ctx.run(end + 12 * HOUR);
      expect(kinds(h12)).toEqual(["results:ticker:4"]);
      ctx.answer(h12[0] as Sent, ticker, end + 12 * HOUR);
      // From 24 hours the ticker has rolled off: the schedule file.
      const h24 = await ctx.run(end + 24 * HOUR);
      expect(kinds(h24)).toEqual(["results:schedule:2"]);
      ctx.answer(
        h24[0] as Sent,
        exportOf([
          { ...(SEASON_ROWS[0] as Row), score: [4, 2] },
          SEASON_ROWS[1] as Row,
        ]),
        end + 24 * HOUR,
      );
      expect(gameId(ctx, "880001").status).toBe("final");
      // The score is in: the sheet pages are next, and no score read at 48 hours.
      const h48 = await ctx.run(end + 48 * HOUR);
      expect(h48.filter((one) => one.jobId.startsWith("results:"))).toEqual([]);
      expect(h48.every((one) => one.jobId.startsWith("game-sheet:"))).toBe(
        true,
      );
      // Nothing after the last round: no late daily check, and the weekly refresh is on Monday.
      expect(await ctx.run(end + 4 * DAY)).toEqual([]);
    });
  });

  it("counts no miss for a game a round did not ask about, however many rounds run in a week", async () => {
    await inServer(async (ctx) => {
      ctx.link();
      const sent = await ctx.run(NOW);
      ctx.answer(
        sent[0] as Sent,
        exportOf([...SEASON_ROWS, { ref: "880003", date: "Jan 3, 2030" }]),
        NOW,
      );
      ctx.answer(sent[1] as Sent, rosterHtml, NOW);
      const first = gameId(ctx, "880001");
      const second = gameId(ctx, "880003");
      const untouched = () => {
        expect(
          ctx.sql
            .exec(
              "SELECT game_ref FROM games WHERE missing_syncs > 0 OR status != 'scheduled'",
            )
            .toArray(),
        ).toEqual([]);
        expect(ctx.sql.exec("SELECT 1 FROM league_review").toArray()).toEqual(
          [],
        );
      };
      untouched();
      // Two rounds for one game (3 hours, then 12), and the 3-hour round of another game, each answered by the ticker.
      for (const [game, hours] of [
        [first, 3],
        [first, 12],
        [second, 3],
      ] as const) {
        const at = game.ends_at * 1000 + hours * HOUR;
        const rounds = (await ctx.run(at)).filter((one) =>
          one.jobId.startsWith(`results:${game.id}:`),
        );
        expect(rounds).toHaveLength(1);
        ctx.answer(rounds[0] as Sent, ticker, at);
        untouched();
      }
    });
  });

  it("sends the old-shaped jobs already due or retrying once each and plans none of their shapes again", async () => {
    await inServer(async (ctx) => {
      await imported(ctx);
      const game = gameId(ctx, "880001");
      const base = {
        provider: "khl",
        leagueRef: LEAGUE,
        seasonRef: SEASON,
        leagueTeamRef: OURS,
      };
      const insert = (
        id: string,
        kind: string,
        payload: object,
        attempts: number,
      ) =>
        ctx.sql.exec(
          "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, attempts, updated_at) VALUES (?, ?, ?, ?, ?, 2, 'due', ?, 0)",
          id,
          ctx.team,
          kind,
          JSON.stringify({ ...base, ...payload }),
          s(NOW),
          attempts,
        );
      // Already due, never sent; retrying after two attempts; and a settle read.
      const due = `schedule-check:${ctx.team}:${SEASON}:d2030-01-01`;
      const retrying = `results:${game.id}:${game.ends_at}:t1`;
      const settle = `results:${game.id}:${game.ends_at}:csv`;
      insert(due, "schedule-check", {}, 0);
      insert(retrying, "results", { step: "ticker", gameId: game.id }, 2);
      insert(settle, "results", { step: "csv", gameId: game.id }, 0);
      const sent = await ctx.run(NOW + MINUTE);
      for (const id of [due, retrying, settle])
        expect(sent.filter((one) => one.jobId === id)).toHaveLength(1);
      for (const one of sent)
        ctx.answer(
          one,
          one.page === "ticker" ? ticker : exportOf(SEASON_ROWS),
          NOW + MINUTE,
        );
      for (const id of [due, retrying, settle])
        expect(ctx.job(id)?.state).toBe("done");
      // Nothing sends them again, and the planner makes none of the old shapes.
      const later = [] as Sent[];
      for (let hour = 1; hour <= 7 * 24; hour++) {
        const batch = await ctx.run(NOW + hour * HOUR);
        later.push(...batch);
        for (const one of batch)
          ctx.answer(
            one,
            one.page === "ticker" ? ticker : exportOf(SEASON_ROWS),
            NOW + hour * HOUR,
          );
      }
      expect(
        later.filter((one) => [due, retrying, settle].includes(one.jobId)),
      ).toEqual([]);
      expect(
        ctx
          .jobs()
          .filter(
            (row) =>
              ![due, retrying, settle].includes(row.id) &&
              /:(t1|t2|t3|csv|late|final|r12|r48)$|:d\d{4}-/.test(row.id),
          ),
      ).toEqual([]);
    });
  });

  it("leaves a result still missing after the rounds to the weekly refresh, with no daily check", async () => {
    const weekly = (ctx: Ctx) =>
      ctx
        .jobs()
        .filter(
          (row) =>
            row.state === "due" &&
            row.kind !== "season-probe" &&
            row.kind !== "sheet-backfill",
        )
        .map((row) => row.id.replace(ctx.team, "T"));
    await inServer(async (ctx) => {
      ctx.link();
      const sent = await ctx.run(NOW);
      ctx.answer(sent[1] as Sent, rosterHtml, NOW);
      // Only a past game left, played four days ago with no result.
      ctx.answer(
        sent[0] as Sent,
        exportOf([{ ref: "880004", date: "Dec 28, 2029" }]),
        NOW,
      );
      // No round for it (its rounds are long past), no daily check: the weekly refresh is all that is planned.
      expect(weekly(ctx)).toEqual(["schedule-check:T:77:w2030-01-07"]);
      expect(await ctx.run(at("2030-01-06T14:00:00Z"))).toEqual([]);
      const monday = at("2030-01-07T14:00:00Z");
      const [refresh] = await ctx.run(monday);
      expect(kinds([refresh as Sent])).toEqual(["schedule-check:schedule:2"]);
      ctx.answer(
        refresh as Sent,
        exportOf([{ ref: "880004", date: "Dec 28, 2029", score: [3, 1] }]),
        monday,
      );
      expect(gameId(ctx, "880004").status).toBe("final");
      // No game left to wait for: no more refreshes.
      await ctx.run(monday + HOUR);
      expect(weekly(ctx)).toEqual([]);
    });
    await inServer(async (ctx) => {
      ctx.link();
      const sent = await ctx.run(NOW);
      ctx.answer(
        sent[0] as Sent,
        exportOf([{ ref: "880005", date: "Dec 10, 2029" }]),
        NOW,
      );
      // A game before the link, past the late window, only gets its sheet backfilled: no refresh waits on it.
      expect(weekly(ctx)).toEqual([]);
    });
  });
});

describe("failures", () => {
  it("backs off 5 minutes doubling, fails after five, and prunes settled jobs after 30 days", async () => {
    await inServer(async (ctx) => {
      ctx.link();
      let now = NOW;
      let [csv] = await ctx.run(now);
      const id = (csv as Sent).jobId;
      const delays: number[] = [];
      for (let i = 0; i < 5; i++) {
        ctx.answer(csv as Sent, "", now, 503);
        const row = ctx.job(id) as Job;
        if (row.state === "failed") break;
        delays.push(row.due_at - s(now));
        now = row.due_at * 1000;
        [csv] = (await ctx.run(now)).filter((one) => one.jobId === id);
      }
      expect(delays).toEqual([300, 600, 1200, 2400]);
      expect(ctx.job(id)).toMatchObject({ state: "failed", attempts: 5 });
      expect(await ctx.run(now + DAY)).toEqual(
        expect.not.arrayContaining([expect.objectContaining({ jobId: id })]),
      );
      // Settled and failed rows go 30 days after they settled; the link's own import and roster stay, because they are never sent again.
      const roster = ctx.jobs().find((row) => row.kind === "roster") as Job;
      ctx.sql.exec(
        "UPDATE league_jobs SET state = 'done', updated_at = ? WHERE id = ?",
        s(NOW),
        roster.id,
      );
      ctx.sql.exec(
        "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES ('results:g:1:t1', ?, 'results', '{}', 1, 5, 'done', ?)",
        ctx.team,
        s(NOW),
      );
      ctx.sql.exec(
        "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES ('results:g:2:t1', ?, 'results', '{}', 1, 5, 'failed', ?)",
        ctx.team,
        s(NOW),
      );
      expect(await ctx.run(NOW + 31 * DAY)).toEqual([]);
      expect(ctx.job("results:g:1:t1")).toBeUndefined();
      expect(ctx.job(roster.id)?.state).toBe("done");
      expect(ctx.job(id)?.state).toBe("failed");
      expect(ctx.job("results:g:2:t1")).toBeUndefined();
    });
  });
});

describe("reserve", () => {
  it("reports the protected requests still planned today once, and again when the count changes", async () => {
    await inServer(async (ctx) => {
      await imported(ctx);
      // The season is not confirmed while its import waits, so nothing is held back.
      expect(ctx.feed.reserves).toEqual([["2030-01-01", 0]]);
      await ctx.run(NOW + MINUTE);
      await ctx.run(NOW + 2 * MINUTE);
      expect(ctx.feed.reserves).toEqual([["2030-01-01", 0]]);
      // Tomorrow: the pre-game check. The game's first round after it ends is the league-wide ticker at 3 hours,
      // which is charged to the global ceiling only, whether or not its job exists yet.
      const tomorrow = at("2030-01-02T08:30:00Z");
      expect(leagueReserve(ctx.core, s(tomorrow))).toBe(1);
    });
  });
});

describe("Sync now", () => {
  it("allows a manager, a Captain or an Alternate, with a 15-minute cooldown and 6 a day", async () => {
    await inServer(async (ctx) => {
      await imported(ctx);
      const status = ctx.feed.status;
      expect(
        fails(() => syncNow(ctx.core, player, ctx.team, status, ZONE, NOW)),
      ).toBe("Only a Captain, an Alternate or a manager can sync this team.");
      syncNow(ctx.core, manager, ctx.team, status, ZONE, NOW + MINUTE);
      const sent = await ctx.run(NOW + MINUTE);
      expect(kinds(sent).sort()).toEqual([
        "sync:roster:5",
        "sync:schedule:5",
        "sync:ticker:5",
      ]);
      expect(
        fails(() =>
          syncNow(ctx.core, manager, ctx.team, status, ZONE, NOW + 10 * MINUTE),
        ),
      ).toBe("Synced at 12:01 PM. Try again after 12:16 PM.");
      let now = NOW + MINUTE;
      for (let i = 1; i < 6; i++) {
        now += 15 * MINUTE;
        syncNow(ctx.core, manager, ctx.team, status, ZONE, now);
      }
      expect(
        fails(() =>
          syncNow(ctx.core, manager, ctx.team, status, ZONE, now + HOUR),
        ),
      ).toBe("Synced 6 times today. Try again tomorrow.");
      // A new league day starts the count again.
      syncNow(
        ctx.core,
        manager,
        ctx.team,
        status,
        ZONE,
        at("2030-01-02T08:30:00Z"),
      );
    });
  });

  it("refuses when the budget left cannot hold it, when sync is off, and without a link", async () => {
    await inServer(async (ctx) => {
      expect(
        fails(() =>
          syncNow(ctx.core, manager, ctx.team, ctx.feed.status, ZONE, NOW),
        ),
      ).toBe(LEAGUE_NOT_FOLLOWING);
      ctx.link();
      const status = structuredClone(ctx.feed.status);
      status.server = { sent: 190, reserve: 9, budget: 200 };
      expect(
        fails(() => syncNow(ctx.core, manager, ctx.team, status, ZONE, NOW)),
      ).toBe(SYNC_PAUSED);
      status.server = { sent: 0, reserve: 0, budget: 200 };
      status.paused = true;
      expect(
        fails(() => syncNow(ctx.core, manager, ctx.team, status, ZONE, NOW)),
      ).toBe(SYNC_PAUSED);
      expect(
        fails(() => syncNow(ctx.core, manager, ctx.team, null, ZONE, NOW)),
      ).toBe("League sync is off.");
      expect(ctx.jobs()).toEqual([]);
    });
  });

  it("pins the job ids, request keys and kv keys", async () => {
    await inServer(async (ctx) => {
      ctx.link();
      const sent = await ctx.run(NOW);
      expect(
        sent.map((request) => [request.jobId.split(":")[0], request.key]),
      ).toEqual([
        ["season-import", `khl:schedule:${SEASON}:${OURS}`],
        ["roster", `khl:roster:${OURS}:${SEASON}`],
      ]);
      expect(
        ctx
          .jobs()
          .map((job) => [
            job.id.split(":").slice(0, 3).join(":"),
            job.request_key,
          ]),
      ).toEqual([
        [`roster:${ctx.team}:${SEASON}`, `khl:roster:${OURS}:${SEASON}`],
        [
          `season-import:${ctx.team}:${SEASON}`,
          `khl:schedule:${SEASON}:${OURS}`,
        ],
      ]);
      syncNow(ctx.core, manager, ctx.team, ctx.feed.status, ZONE, NOW + HOUR);
      expect([...ctx.core.storage.kv.list()].map(([key]) => key)).toEqual(
        expect.arrayContaining([
          "league-plan",
          "league-reserve",
          `league-sync-now:${ctx.team}`,
        ]),
      );
    });
  });

  it("refuses Sync now while the source is off, without spending a use", async () => {
    await inServer(async (ctx) => {
      ctx.link();
      const off = structuredClone(ctx.feed.status);
      off.fetch = "off";
      expect(
        fails(() => syncNow(ctx.core, manager, ctx.team, off, ZONE, NOW)),
      ).toBe("League sync is off.");
      expect(ctx.jobs()).toEqual([]);
      // The refusal left neither the cooldown nor the day's count behind.
      syncNow(ctx.core, manager, ctx.team, ctx.feed.status, ZONE, NOW);
      expect(ctx.jobs().length).toBeGreaterThan(0);
    });
  });

  it("runs a failed job again", async () => {
    await inServer(async (ctx) => {
      ctx.link();
      const [csv] = await ctx.run(NOW);
      ctx.sql.exec(
        "UPDATE league_jobs SET state = 'failed', attempts = 5 WHERE id = ?",
        (csv as Sent).jobId,
      );
      syncNow(ctx.core, manager, ctx.team, ctx.feed.status, ZONE, NOW + MINUTE);
      expect(ctx.job((csv as Sent).jobId)).toMatchObject({
        state: "due",
        attempts: 0,
      });
    });
  });
});

describe("upload", () => {
  it("applies a schedule and a roster to a linked team, and refuses the wrong file", async () => {
    await inServer(async (ctx) => {
      const body = (kind: string, text: string) => ({
        teamId: ctx.team,
        kind,
        text,
      });
      // With no link the rows are kept as the team's own (team-upload-nolink.test.ts).
      expect(
        uploadFile(
          ctx.core,
          manager,
          body("schedule", "date,time,rink,opponent,home\n"),
          NOW,
        ),
      ).toMatchObject({ inserted: [] });
      ctx.link();
      expect(
        fails(() =>
          uploadFile(ctx.core, player, body("schedule", exportOf([])), NOW),
        ),
      ).toBe("Only a manager can upload.");
      const games = uploadFile(
        ctx.core,
        manager,
        body(
          "schedule",
          "date,time,rink,opponent,home\n2030-01-09,7:00 PM,North Rink,Night Ferns,yes\n",
        ),
        NOW,
      );
      expect(games).toMatchObject({
        inserted: [expect.any(String)],
        complete: true,
        summary: "1 game added",
      });
      expect(
        uploadFile(
          ctx.core,
          manager,
          body(
            "schedule",
            "date,time,rink,opponent,home\n2030-01-09,7:00 PM,North Rink,Night Ferns,yes\n",
          ),
          NOW,
        ).summary,
      ).toBe("1 already there");
      const roster = uploadFile(
        ctx.core,
        manager,
        body(
          "roster",
          "number,name,position,id\n9,Ada Pine,Skater,900001\n31,Bo Fern,Goalie,\n",
        ),
        NOW,
      );
      expect(roster.complete).toBe(true);
      expect(roster.summary).toBe("2 players in the file");
      expect(
        ctx.sql
          .exec<{ n: number }>("SELECT COUNT(*) n FROM league_roster")
          .one().n,
      ).toBe(2);
      expect(
        fails(() =>
          uploadFile(
            ctx.core,
            manager,
            body("roster", exportOf(SEASON_ROWS)),
            NOW,
          ),
        ),
      ).toBe("That file isn’t a roster.");
      expect(
        fails(() =>
          uploadFile(
            ctx.core,
            manager,
            body("schedule", "number,name,position\n"),
            NOW,
          ),
        ),
      ).toBe("That file isn’t a schedule.");
      // An upload wakes planning; the league's export then replaces it.
      expect(leagueWake(ctx.core, NOW)).toContain(NOW);
    });
  });
});

describe("through the Workshop and the league feed", () => {
  const ORIGIN = "https://krakenhockeyleague.com";
  const WWW = "https://www.krakenhockeyleague.com";
  const feedStub = () =>
    env.LEAGUE_FEEDS.getByName("khl") as DurableObjectStub<LeagueFeed>;
  const calls: string[] = [];
  beforeEach(() => {
    calls.length = 0;
    vi.setSystemTime(NOW);
    outbound.mockImplementation(async (input) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.startsWith(`${ORIGIN}/`) && url !== `${WWW}/robots.txt`)
        throw new Error("Unexpected network request in test");
      // The preview of a game is covered in league-logos.test.ts.
      if (url.endsWith("/preview")) return new Response("", { status: 404 });
      calls.push(url);
      if (url.endsWith("/robots.txt"))
        return new Response("User-agent: *\nAllow: /\n");
      if (url.includes("schedule_export"))
        return new Response(exportOf(SEASON_ROWS));
      return new Response(rosterHtml);
    });
  });
  async function server(on: boolean) {
    await workshop().bootstrap(guildId);
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      sql.exec("DELETE FROM games");
      sql.exec("DELETE FROM league_jobs");
      sql.exec("DELETE FROM team_league_links");
      state.storage.kv.delete("league-plan");
      sql.exec(
        "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Ice Owls')",
      );
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', ?, ?, ?, 'm', ?)",
        LEAGUE,
        SEASON,
        OURS,
        s(NOW),
      );
      const stored = state.storage.kv.get<object>("settings") ?? {};
      state.storage.kv.put("settings", {
        ...stored,
        team: {},
      });
      state.storage.kv.put("modules", { team: { on, at: 0, by: "test" } });
    });
    await runInDurableObject(workshop(), (instance) =>
      (instance as unknown as { schedule(): Promise<void> }).schedule(),
    );
  }
  const alarmAt = (stub: DurableObjectStub) =>
    runInDurableObject(stub, (_, state) => state.storage.getAlarm());
  async function drain(until: number) {
    for (let i = 0; i < 100; i++) {
      const next = [await alarmAt(feedStub()), await alarmAt(workshop())]
        .filter((at): at is number => at !== null && at <= until)
        .sort((a, b) => a - b)[0];
      if (next === undefined) return;
      if (next > Date.now()) vi.setSystemTime(next);
      const feedAt = await alarmAt(feedStub());
      if (feedAt !== null && feedAt <= Date.now())
        await runDurableObjectAlarm(feedStub());
      const shopAt = await alarmAt(workshop());
      if (shopAt !== null && shopAt <= Date.now())
        await runDurableObjectAlarm(workshop());
    }
    throw new Error("Never settled");
  }
  const states = () =>
    runInDurableObject(workshop(), (_, state) =>
      state.storage.sql
        .exec<{ kind: string; state: string }>(
          "SELECT kind, state FROM league_jobs WHERE kind IN ('season-import','roster') AND id NOT LIKE '%:w%' ORDER BY kind",
        )
        .toArray(),
    );

  it("imports a linked season across a restart of both objects, one fetch per page", async () => {
    await server(true);
    await runDurableObjectAlarm(workshop());
    await evictDurableObject(workshop());
    await evictDurableObject(feedStub());
    await drain(NOW + 5 * MINUTE);
    expect(await states()).toEqual([
      { kind: "roster", state: "done" },
      { kind: "season-import", state: "done" },
    ]);
    // The first read of the suspensions list goes out too (team-served.test.ts), and the league's rules file (league-rules-file.test.ts).
    expect(
      calls.filter(
        (url) =>
          !url.endsWith("/robots.txt") &&
          !url.includes("/suspensions/") &&
          !url.endsWith(".pdf"),
      ),
    ).toHaveLength(2);
    expect(
      await runInDurableObject(
        workshop(),
        (_, state) =>
          state.storage.sql
            .exec<{ n: number }>(
              "SELECT COUNT(*) n FROM games WHERE game_ref IN ('880001','880002')",
            )
            .one().n,
      ),
    ).toBe(2);
  });

  it("runs Sync now and uploads as team actions, once per request", async () => {
    await server(true);
    await runDurableObjectAlarm(workshop());
    await drain(NOW + 5 * MINUTE);
    const requestId = crypto.randomUUID();
    const sync = { action: "sync-now", teamId: "t1", requestId };
    const first = await workshop().submitTeam(admin, sync);
    expect(first).toHaveProperty("result");
    expect(await workshop().submitTeam(admin, sync)).toEqual(first);
    expect(
      await workshop().submitTeam(admin, {
        ...sync,
        requestId: crypto.randomUUID(),
      }),
    ).toMatchObject({ error: expect.stringMatching(/^Synced at /) });
    const sent = calls.length;
    await drain(Date.now() + 5 * MINUTE);
    // Within the 10-minute copy: served from the feed's cache, no new fetch but the ticker.
    expect(calls.slice(sent).filter((url) => !url.includes("ticker"))).toEqual(
      [],
    );
    const upload = {
      requestId: crypto.randomUUID(),
      teamId: "t1",
      kind: "schedule",
      text: "date,time,rink,opponent,home\n2030-01-09,7:00 PM,North Rink,Night Ferns,yes\n",
    };
    const uploaded = await workshop().teamUpload(admin, upload);
    expect(uploaded).toMatchObject({
      result: { inserted: [expect.any(String)] },
    });
    expect(await workshop().teamUpload(admin, upload)).toEqual(uploaded);
  });

  it("plans and fetches nothing while Teams is off", async () => {
    await server(false);
    await runDurableObjectAlarm(workshop());
    await drain(NOW + HOUR);
    expect(calls).toEqual([]);
    expect(await states()).toEqual([]);
    expect(
      await workshop().teamUpload(admin, {
        requestId: crypto.randomUUID(),
        teamId: "t1",
        kind: "schedule",
        text: "x",
      }),
    ).toEqual({ error: "Teams are off." });
  });
});

describe("review fixes", () => {
  const trigger = (ctx: Ctx) =>
    ctx.sql.exec(
      "CREATE TRIGGER refuse_games BEFORE INSERT ON games BEGIN SELECT RAISE(ABORT, 'refused row'); END",
    );

  it("counts an apply that throws like a failed fetch and never sends the job again after five", async () => {
    await inServer(async (ctx) => {
      trigger(ctx);
      ctx.link();
      let now = NOW;
      let [csv] = await ctx.run(now);
      const id = (csv as Sent).jobId;
      let sends = 1;
      for (let i = 0; i < 5; i++) {
        ctx.answer(csv as Sent, exportOf(SEASON_ROWS), now);
        const row = ctx.job(id) as Job;
        expect(row.last_error).toContain("refused row");
        if (row.state === "failed") break;
        now = row.due_at * 1000;
        [csv] = (await ctx.run(now)).filter((one) => one.jobId === id);
        sends++;
      }
      expect(ctx.job(id)).toMatchObject({ state: "failed", attempts: 5 });
      expect(sends).toBe(5);
      expect(
        (await ctx.run(now + 3 * DAY)).filter((one) => one.jobId === id),
      ).toEqual([]);
    });
  });

  it("counts every hour without an answer as an attempt, then stops sending", async () => {
    await inServer(async (ctx) => {
      ctx.link();
      let now = NOW;
      const asked: string[] = [];
      for (let i = 0; i < 40; i++) {
        asked.push(
          ...(await ctx.run(now))
            .filter((one) => one.jobId.startsWith("season-import"))
            .map((one) => one.key),
        );
        now += HOUR;
      }
      expect(asked).toHaveLength(5);
      // Given up, it takes its queued request with it; while it retries, the request keeps its place.
      expect(ctx.feed.forgotten.filter((key) => key === asked[0])).toEqual([
        asked[0],
      ]);
      expect(
        ctx.jobs().find((row) => row.kind === "season-import"),
      ).toMatchObject({ state: "failed", attempts: 5 });
    });
  });

  it.each([
    ["wait for", null, 0],
    ["were answered about", "partial", 1],
  ])(
    "takes a queued page that a team's season numbers %s only when nothing waits",
    async (_, outcome, forgotten) => {
      await inServer(async (ctx) => {
        ctx.link();
        let now = NOW;
        let key = "";
        for (let i = 0; i < 40; i++) {
          const sent = await ctx.run(now);
          if (!key) {
            key =
              sent.find((one) => one.jobId.startsWith("season-import"))?.key ??
              "";
            ctx.sql.exec(
              "INSERT INTO hone_saved_sheets(provider,league_ref,season_ref,game_ref,key,tries,next_at,outcome) VALUES('khl','9941','2143','2143/1',?,1,0,?)",
              key,
              outcome,
            );
          }
          now += HOUR;
        }
        expect(key).not.toBe("");
        expect(ctx.feed.forgotten.filter((one) => one === key)).toHaveLength(
          forgotten,
        );
      });
    },
  );

  it("keeps a queued page that a film's job waits for when a league job is given up", async () => {
    await inServer(async (ctx) => {
      ctx.link();
      let now = NOW;
      let key = "";
      for (let i = 0; i < 40; i++) {
        const sent = await ctx.run(now);
        if (!key) {
          key =
            sent.find((one) => one.jobId.startsWith("season-import"))?.key ??
            "";
          ctx.sql.exec(
            "INSERT INTO hone_sheet_asks(job,key,ask) VALUES('v',?,'{}')",
            key,
          );
        }
        now += HOUR;
      }
      expect(key).not.toBe("");
      expect(ctx.feed.forgotten).not.toContain(key);
    });
  });

  it("does not send a new job for a page that already failed five times", async () => {
    await inServer(async (ctx) => {
      ctx.link();
      let now = NOW;
      let [csv] = await ctx.run(now);
      for (let i = 0; i < 5; i++) {
        ctx.answer(csv as Sent, "", now, 503);
        const row = ctx.job((csv as Sent).jobId) as Job;
        if (row.state === "failed") break;
        now = row.due_at * 1000;
        [csv] = (await ctx.run(now)).filter(
          (one) => one.jobId === (csv as Sent).jobId,
        );
      }
      const payload = ctx.sql
        .exec<{ payload: string }>(
          "SELECT payload FROM league_jobs WHERE id = ?",
          (csv as Sent).jobId,
        )
        .one().payload;
      ctx.sql.exec(
        "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES ('schedule-check:next', ?, 'schedule-check', ?, ?, 5, 'due', ?)",
        ctx.team,
        payload,
        s(now),
        s(now),
      );
      expect(
        (await ctx.run(now + MINUTE)).filter(
          (one) => one.jobId === "schedule-check:next",
        ),
      ).toEqual([]);
      expect(ctx.job("schedule-check:next")?.state).toBe("failed");
      // Sync now is the way back.
      syncNow(ctx.core, manager, ctx.team, ctx.feed.status, ZONE, now + HOUR);
      expect(ctx.job("schedule-check:next")?.state).toBe("due");
      expect((await ctx.run(now + HOUR)).map((one) => one.jobId)).toContain(
        "schedule-check:next",
      );
    });
  });

  it("refuses Sync now when the global budget cannot hold it", async () => {
    await inServer(async (ctx) => {
      ctx.link();
      const status = structuredClone(ctx.feed.status);
      status.all = { sent: 997, reserve: 1, budget: 1000 };
      expect(
        fails(() => syncNow(ctx.core, manager, ctx.team, status, ZONE, NOW)),
      ).toBe(SYNC_PAUSED);
      status.all = { sent: 900, reserve: 50, budget: 1000 };
      syncNow(ctx.core, manager, ctx.team, status, ZONE, NOW);
    });
  });

  it("revives only this season's failed jobs and the last week's on Sync now", async () => {
    await inServer(async (ctx) => {
      ctx.link();
      const add = (id: string, season: string, updated: number) =>
        ctx.sql.exec(
          "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, attempts, updated_at) VALUES (?, ?, 'schedule-check', ?, 1, 5, 'failed', 5, ?)",
          id,
          ctx.team,
          JSON.stringify({ seasonRef: season }),
          updated,
        );
      add("old-season", "12", s(NOW) - 10 * 86400);
      add("recent-season", "12", s(NOW) - 86400);
      add("old-current", SEASON, s(NOW) - 10 * 86400);
      syncNow(ctx.core, manager, ctx.team, ctx.feed.status, ZONE, NOW);
      expect(ctx.job("old-season")?.state).toBe("failed");
      expect(ctx.job("recent-season")?.state).toBe("due");
      expect(ctx.job("old-current")?.state).toBe("due");
    });
  });

  it("wakes the alarm at each round after a game ends, and runs the round when the alarm fires", async () => {
    await inServer(async (ctx) => {
      await imported(ctx);
      const game = gameId(ctx, "880001");
      const end = game.ends_at * 1000;
      const wakes = (now: number) => leagueWake(ctx.core, now);
      expect(wakes(NOW + MINUTE)).toContain(end + 3 * HOUR);
      // The 12 hour round is the next wake once the 3 hour round has passed.
      expect(wakes(end + 3 * HOUR + MINUTE)).toContain(end + 12 * HOUR);
      expect(wakes(end + 12 * HOUR + MINUTE)).toContain(end + 24 * HOUR);
      expect(wakes(end + 24 * HOUR + MINUTE)).toContain(end + 48 * HOUR);
      expect(wakes(end + 48 * HOUR + MINUTE)).not.toContain(end + 72 * HOUR);
      // Waking at the round sends it.
      expect(kinds(await ctx.run(end + 3 * HOUR)).at(-1)).toBe(
        "results:ticker:5",
      );
    });
  });

  it("goes on to the next round after a failed ticker read", async () => {
    await inServer(async (ctx) => {
      await imported(ctx);
      const game = gameId(ctx, "880001");
      const end = game.ends_at * 1000;
      const h3 = (await ctx.run(end + 3 * HOUR)).find((one) =>
        one.jobId.startsWith("results"),
      );
      ctx.answer(h3 as Sent, "", end + 3 * HOUR, 503);
      ctx.sql.exec(
        "UPDATE league_jobs SET state = 'failed' WHERE id = ?",
        (h3 as Sent).jobId,
      );
      const h12 = await ctx.run(end + 12 * HOUR);
      expect(kinds(h12)).toEqual(["results:ticker:4"]);
      expect(ctx.job(`results:${game.id}:${game.ends_at}:h12`)).toBeDefined();
    });
  });

  it("plans one set of rounds for a game whose time is edited again and again", async () => {
    await inServer(async (ctx) => {
      await imported(ctx);
      const game = gameId(ctx, "880001");
      const end = game.ends_at * 1000;
      for (const shift of [600, 1200]) {
        ctx.sql.exec(
          "UPDATE games SET starts_at = starts_at + 600, ends_at = ends_at + 600 WHERE id = ?",
          game.id,
        );
        const sent = await ctx.run(end + 50 * MINUTE + shift * SECOND);
        expect(sent.filter((one) => one.jobId.startsWith("results"))).toEqual(
          [],
        );
      }
      const sent = await ctx.run(end + 1200 * SECOND + 3 * HOUR);
      expect(
        kinds(sent.filter((one) => one.jobId.startsWith("results"))),
      ).toEqual(["results:ticker:5"]);
      const chains = new Set(
        ctx
          .jobs()
          .filter((row) => row.id.startsWith(`results:${game.id}:`))
          .map((row) => row.id.split(":")[2]),
      );
      expect([...chains]).toEqual([`${game.ends_at + 1200}`]);
    });
  });

  it("plans a skipped import and roster again the next day", async () => {
    await inServer(async (ctx) => {
      ctx.link();
      const sent = await ctx.run(NOW);
      ctx.sql.exec(
        "UPDATE league_jobs SET state = 'skipped', last_error = 'budget', request_key = NULL WHERE state = 'waiting'",
      );
      expect(await ctx.run(NOW + HOUR)).toEqual([]);
      const next = await ctx.run(NOW + DAY);
      expect(next.map((one) => one.jobId).sort()).toEqual(
        sent.map((one) => one.jobId).sort(),
      );
    });
  });

  it("refuses an upload with too many rows", async () => {
    await inServer(async (ctx) => {
      ctx.link();
      const rows = Array.from(
        { length: 501 },
        (_, i) =>
          `2031-01-01,7:${String(i % 60).padStart(2, "0")} PM,North Rink,Team ${i},yes`,
      );
      expect(
        fails(() =>
          uploadFile(
            ctx.core,
            manager,
            {
              teamId: ctx.team,
              kind: "schedule",
              text: `date,time,rink,opponent,home\n${rows.join("\n")}\n`,
            },
            NOW,
          ),
        ),
      ).toBe("That file has too many rows.");
    });
  });

  it("wakes for nothing when the only link names a provider that is not known", async () => {
    await inServer(async (ctx) => {
      ctx.sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'zzz', ?, ?, ?, 'm', ?)",
        ctx.team,
        LEAGUE,
        SEASON,
        OURS,
        s(NOW),
      );
      expect(leagueWake(ctx.core, NOW)).toEqual([]);
    });
  });

  it("keeps an uploaded game as a manual game the league's own data adopts, and never cancels a league game", async () => {
    await inServer(async (ctx) => {
      await imported(ctx);
      const upload = (rows: string) =>
        uploadFile(
          ctx.core,
          manager,
          {
            teamId: ctx.team,
            kind: "schedule",
            text: `date,time,rink,opponent,home\n${rows}\n`,
          },
          NOW,
        );
      const typed = "2030-01-09,7:00 PM,North Rink,Night Ferns,yes";
      // The league already has this game: nothing is added next to it.
      const first = upload(
        `2030-01-02,3:00 PM,North Rink,Night Ferns,yes\n${typed}`,
      );
      expect(first.inserted).toHaveLength(1);
      upload(typed);
      upload(typed);
      const games = () =>
        ctx.sql
          .exec<{
            id: string;
            source: string;
            status: string;
            game_ref: string | null;
            provider: string | null;
          }>(
            "SELECT id, source, status, game_ref, provider FROM games ORDER BY starts_at",
          )
          .toArray();
      expect(games()).toHaveLength(4);
      expect(games().filter((game) => game.source === "manual")).toEqual([
        expect.objectContaining({ game_ref: null, provider: null }),
      ]);
      expect(games().filter((game) => game.status === "cancelled")).toEqual([]);
      const [uploaded] = games().filter((game) => game.source === "manual");
      // The league's export then carries the game: it adopts the typed one.
      const [check] = await ctx.run(at("2030-01-02T17:00:00Z"));
      ctx.answer(
        check as Sent,
        exportOf([
          ...SEASON_ROWS,
          { ref: "880003", date: "Jan 9, 2030", time: "7:00 PM" },
        ]),
        at("2030-01-02T17:00:00Z"),
      );
      expect(games()).toHaveLength(4);
      expect(games().find((game) => game.id === uploaded?.id)).toMatchObject({
        source: "league",
        game_ref: "880003",
      });
    });
  });
});

describe("league alerts", () => {
  const ALERTS = "700000000000000001";
  const settle = (ctx: Ctx, channel: string | null = ALERTS) => {
    ctx.core.storage.kv.put("settings", {
      timeZone: ZONE,
      team: { ...(channel ? { alertsChannelId: channel } : {}) },
    });
    if (channel) recordVerified(ctx.core.storage, [channel]);
  };
  const alerts = (ctx: Ctx) =>
    ctx.sql
      .exec<{ id: string; subject: string; channel_id: string }>(
        "SELECT id, subject, channel_id FROM posts WHERE kind = 'league-alert' AND active = 1 ORDER BY id",
      )
      .toArray();
  async function failFive(ctx: Ctx) {
    ctx.link();
    let now = NOW;
    let [csv] = await ctx.run(now);
    const id = (csv as Sent).jobId;
    for (let i = 0; i < 5; i++) {
      ctx.answer(csv as Sent, "", now, 503);
      const row = ctx.job(id) as Job;
      if (row.state === "failed") break;
      now = row.due_at * 1000;
      [csv] = (await ctx.run(now)).filter((one) => one.jobId === id);
    }
    return id;
  }

  it("raises one alert in the Alerts channel when a team's page fails for good", async () => {
    await inServer(async (ctx) => {
      settle(ctx);
      await failFive(ctx);
      expect(alerts(ctx)).toEqual([
        expect.objectContaining({
          subject: `failed:${ctx.team}`,
          channel_id: ALERTS,
        }),
      ]);
      const post = ctx.sql
        .exec<Post>("SELECT * FROM posts WHERE kind = 'league-alert'")
        .one();
      const message = JSON.stringify(leagueAlert.render(ctx.core, post));
      expect(message).toContain("has not answered since");
      expect(message).toContain("Not touched");
      // Silence is told a day on, never at once.
      expect(post.publish_at).toBeGreaterThan(Date.now() + 23 * 3600_000);
      expect(leagueAlert.phase(ctx.core, post)).toBe("failed");
      // Sync now revives the page: the same message turns into a recovery, never a second post.
      syncNow(ctx.core, manager, ctx.team, ctx.feed.status, ZONE, NOW + DAY);
      // Still failed: the jobs are due again, but nothing has been applied yet.
      expect(leagueAlert.phase(ctx.core, post)).toBe("failed");
      const retried = (await ctx.run(NOW + DAY)).find(
        (one) => one.page === "schedule",
      ) as Sent;
      ctx.answer(retried, exportOf(SEASON_ROWS), NOW + DAY);
      expect(leagueAlert.phase(ctx.core, post)).toBe("recovered");
      expect(alerts(ctx)).toHaveLength(1);
      // Back before it was ever sent: nothing is said; once sent, it is edited in place.
      expect(leagueAlert.render(ctx.core, post)).toBeNull();
      expect(
        JSON.stringify(
          leagueAlert.render(ctx.core, { ...post, message_id: "m1" }),
        ),
      ).toContain("is back");
    });
  });

  it("says the calendar cannot be read when a link failed for a reason only a new link cures, and keeps the retry wording otherwise", async () => {
    await inServer(async (ctx) => {
      settle(ctx);
      await failFive(ctx);
      const post = () =>
        ctx.sql
          .exec<Post>("SELECT * FROM posts WHERE kind = 'league-alert'")
          .one();
      const sealedWith = (failure: string | null) =>
        ctx.sql.exec(
          "INSERT INTO team_league_sources (team_id, source, set_by, set_at, secret, secret_iv, link_json) VALUES (?, 'khl', 'm', 0, x'00', x'00', ?) ON CONFLICT(team_id) DO UPDATE SET secret = x'00', secret_iv = x'00', link_json = excluded.link_json",
          ctx.team,
          JSON.stringify(failure ? { failure } : {}),
        );
      sealedWith("unreachable");
      expect(JSON.stringify(leagueAlert.render(ctx.core, post()))).toContain(
        "has not answered since",
      );
      sealedWith("robots");
      const message = JSON.stringify(leagueAlert.render(ctx.core, post()));
      expect(message).toContain(CAL_UNREADABLE);
      expect(message).not.toContain("has not answered");
      expect(message).not.toContain("tm:alert");
      expect(alerts(ctx)).toHaveLength(1);
    });
  });

  it("raises no alert when a past game's sheet fails for good", async () => {
    await inServer(async (ctx) => {
      settle(ctx);
      ctx.link();
      const sent = await ctx.run(NOW);
      ctx.answer(sent[1] as Sent, rosterHtml, NOW);
      ctx.answer(
        sent[0] as Sent,
        exportOf([{ ref: "880004", date: "Dec 28, 2029", score: [3, 1] }]),
        NOW,
      );
      ctx.sql.exec("UPDATE league_seasons SET started_at = 1");
      let now = NOW + MINUTE;
      let asked = (await ctx.run(now)).find((one) =>
        one.jobId.startsWith("sheet-backfill:"),
      ) as Sent;
      const id = asked.jobId;
      for (let i = 0; i < 5; i++) {
        ctx.answer(asked, "", now, 503);
        const row = ctx.job(id) as Job;
        if (row.state === "failed") break;
        now = row.due_at * 1000;
        asked = (await ctx.run(now)).find((one) => one.jobId === id) as Sent;
      }
      expect(ctx.job(id)?.state).toBe("failed");
      expect(alerts(ctx)).toEqual([]);
    });
  });

  it("creates no alert while Teams is off", async () => {
    await inServer(async (ctx) => {
      settle(ctx);
      ctx.core.storage.kv.put("modules", {
        team: { on: false, at: 0, by: "test" },
      });
      await failFive(ctx);
      expect(alerts(ctx)).toEqual([]);
    });
  });

  it("creates no alert while no Alerts channel is set", async () => {
    await inServer(async (ctx) => {
      settle(ctx, null);
      await failFive(ctx);
      expect(alerts(ctx)).toEqual([]);
    });
  });

  it("tells a refusal, a day's pause and disallowed pages once each until fetching resumes", async () => {
    await inServer(async (ctx) => {
      settle(ctx);
      ctx.link();
      ctx.feed.status.hold = { until: s(NOW) * 1000 + DAY, reason: "refused" };
      ctx.feed.status.paused = true;
      ctx.feed.status.disallowed = ["roster"];
      await ctx.run(NOW);
      await ctx.run(NOW + MINUTE);
      expect(alerts(ctx).map((row) => row.subject)).toEqual([
        "stopped:khl:budget",
        "stopped:khl:pages",
        "stopped:khl:refused",
      ]);
      const refused = ctx.sql
        .exec<Post>("SELECT * FROM posts WHERE subject = 'stopped:khl:refused'")
        .one();
      const text = JSON.stringify(leagueAlert.render(ctx.core, refused));
      expect(text).toContain("No new games from the league since Tue Jan 1");
      expect(text).toContain("It’s tried again by itself");
      expect(text).toContain("Open league");
      expect(text).not.toContain("Open dashboard");
      expect(text).toContain('"label":"Open in Rally"');
      expect(text).toContain("https://rally.sharpen.here/");
      const copy = (reason: string) =>
        JSON.stringify(
          leagueAlert.render(
            ctx.core,
            ctx.sql
              .exec<Post>(
                "SELECT * FROM posts WHERE subject = ?",
                `stopped:khl:${reason}`,
              )
              .one(),
          ),
        );
      for (const reason of ["budget", "pages"])
        expect(copy(reason)).toContain("No new games from the league since");
      ctx.feed.status.hold = null;
      await ctx.run(NOW + 2 * MINUTE);
      ctx.feed.status.hold = { until: s(NOW) * 1000 + DAY, reason: "refused" };
      await ctx.run(NOW + 3 * MINUTE);
      expect(alerts(ctx)).toHaveLength(3);
    });
  });

  it("raises one stopped alert for a source two teams read, and its links name neither team", async () => {
    await inServer(async (ctx) => {
      settle(ctx);
      ctx.link();
      const other = new Profiles(ctx.sql).saveTeam({ name: "Night Owls" });
      ctx.sql.exec(
        "INSERT OR REPLACE INTO team_league_sources (team_id, source, set_by, set_at) VALUES (?, 'khl', 'm', ?)",
        other,
        s(NOW),
      );
      ctx.sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', ?, ?, ?, 'm', ?)",
        other,
        LEAGUE,
        SEASON,
        `${OURS}-b`,
        s(NOW),
      );
      ctx.feed.status.hold = { until: s(NOW) * 1000 + DAY, reason: "refused" };
      await ctx.run(NOW);
      await ctx.run(NOW + MINUTE);
      expect(alerts(ctx).map((row) => row.subject)).toEqual([
        "stopped:khl:refused",
      ]);
      const text = JSON.stringify(
        leagueAlert.render(
          ctx.core,
          ctx.sql.exec<Post>("SELECT * FROM posts").one(),
        ),
      );
      expect(text).not.toContain("/teams/");
      expect(text).toContain("Open league");
      expect(text).toContain("https://rally.sharpen.here/");
    });
  });

  it("tells the same stops on the League page, and that updates are off", async () => {
    await inServer(async (ctx) => {
      const notices = (fetch: string | undefined, status: FeedStatus) => {
        ctx.core.league = fetch ? ({ fetch } as never) : undefined;
        return leagueView(ctx.core, status, true, s(NOW)).notices.map(
          (notice) => notice.text,
        );
      };
      const stopped = {
        ...ctx.feed.status,
        hold: { until: s(NOW) * 1000 + DAY, reason: "refused" as const },
        paused: true,
        disallowed: ["roster"] as FeedStatus["disallowed"],
      };
      expect(notices("full", stopped)).toEqual([
        "Can’t read league games today. Try again tomorrow",
      ]);
      expect(notices(undefined, ctx.feed.status)).toEqual([
        "League updates are off",
      ]);
    });
  });

  it("keeps each provider's stopped alerts apart, so one provider resuming does not repeat another's", async () => {
    await inServer(async (ctx) => {
      settle(ctx);
      const refused = {
        ...ctx.feed.status,
        hold: { until: s(NOW) * 1000 + DAY, reason: "refused" as const },
      };
      syncStoppedAlerts(ctx.core, "khl", refused, s(NOW));
      syncStoppedAlerts(ctx.core, "other", ctx.feed.status, s(NOW) + 1);
      syncStoppedAlerts(ctx.core, "khl", refused, s(NOW) + 2);
      expect(alerts(ctx).map((row) => row.subject)).toEqual([
        "stopped:khl:refused",
      ]);
    });
  });

  it("wakes the alarm for a fetch scope change even from Off", async () => {
    await inServer(
      async (ctx) => {
        ctx.link();
        await ctx.run(NOW);
        expect(leagueWake(ctx.core, NOW)).not.toContain(NOW);
        requestReplan(ctx.core);
        expect(leagueWake(ctx.core, NOW)).toContain(NOW);
      },
      { fetch: "off" },
    );
  });
});
