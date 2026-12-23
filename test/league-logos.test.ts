import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { moduleWake } from "../src/core/delivery";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { type CardGame, cardMessage, GAME_SQL } from "../src/team/card";
import { type FeedStatus, leagueDay } from "../src/team/league/feed";
import {
  type LeaguePort,
  leagueJobResponse,
  runLeagueJobs,
} from "../src/team/league/jobs";
import {
  leagueLogoState,
  leagueLogoWake,
  retryLogo,
  syncLeagueLogos,
} from "../src/team/league/logos";
import type { FeedResponse } from "../src/team/league/provider";
import { khlProvider } from "../src/team/league/sources/khl/khl";
import { planJobs } from "../src/team/league/sync";
import { imageProblem } from "../src/team/league/util";
import { teamModule } from "../src/team/module";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import preview from "./fixtures/khl/g53470_game_53470_preview.html?raw";
import { guildId, namespace } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Tuesday 1 January 2030, 12:00 league time. */
const NOW = Date.UTC(2030, 0, 1, 20);
const s = (ms: number) => Math.floor(ms / 1000);
const LEAGUE = "9941";
const SEASON = "77";
const OURS = "990001";
const THEIRS = "990002";
const FULL = { scope: "full" as const, disallowed: [] as string[] };

// Images are built here, never fetched: a PNG, a JPEG and a GIF with real headers.
const png = (width: number, height: number, ...rest: (number | number[])[]) =>
  Uint8Array.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    0,
    0,
    0,
    13,
    0x49,
    0x48,
    0x44,
    0x52,
    width >>> 24,
    width >>> 16,
    width >>> 8,
    width,
    height >>> 24,
    height >>> 16,
    height >>> 8,
    height,
    8,
    6,
    0,
    0,
    0,
    ...rest.flat(),
  ]);
const jpeg = (width: number, height: number) =>
  Uint8Array.from([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0,
    4,
    0,
    0,
    0xff,
    0xc0,
    0,
    11,
    8,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
    1,
    1,
    0x11,
    0,
  ]);
const two = (n: number) => [n & 255, n >> 8];
/** One frame at the left top corner, as wide and high as the picture unless told otherwise. */
const gif = (width: number, height: number, frame = [width, height]) =>
  Uint8Array.from([
    ...[0x47, 0x49, 0x46, 0x38, 0x39, 0x61],
    ...two(width),
    ...two(height),
    ...[0, 0, 0],
    ...[0x21, 0xf9, 4, 0, 0, 0, 0, 0],
    ...[0x2c, 0, 0, 0, 0],
    ...frame.flatMap(two),
    ...[0, 2, 1, 0x44, 0, 0x3b],
  ]);
const pad = (n: number) => Array.from({ length: n }, () => 1);
const binary = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => String.fromCharCode(b)).join("");
const hashOf = async (bytes: Uint8Array) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

describe("image checks", () => {
  it("accepts a PNG, JPEG and GIF of a sensible size", () => {
    expect(imageProblem(png(100, 100))).toBeNull();
    expect(imageProblem(jpeg(100, 86))).toBeNull();
    expect(imageProblem(gif(100, 100))).toBeNull();
  });
  it("refuses a picture that is not what its header says", () => {
    const scan = [0xff, 0xda, 0, 2];
    const scans = (n: number) =>
      Uint8Array.from([
        ...jpeg(100, 86),
        ...Array.from({ length: n }, () => scan).flat(),
      ]);
    expect(imageProblem(scans(10))).toBeNull();
    expect(imageProblem(scans(33))).toBe("too many scans");
    expect(imageProblem(gif(100, 100, [40, 60]))).toBeNull();
    expect(imageProblem(gif(100, 100, [101, 100]))).toBe(
      "a frame outside the image",
    );
    expect(imageProblem(gif(100, 100).slice(0, 21))).toBe(
      "a frame outside the image",
    );
  });
  it("refuses a file that is too large, too small, too big a picture or has no header", () => {
    expect(imageProblem(png(100, 100, pad(256 * 1024)))).toBe("too large");
    expect(imageProblem(png(8, 8))).toBe("bad dimensions");
    expect(imageProblem(png(4000, 4000))).toBe("bad dimensions");
    expect(imageProblem(jpeg(2000, 100))).toBe("bad dimensions");
    expect(imageProblem(png(100, 100).slice(0, 12))).toBe("no dimensions");
    expect(imageProblem(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))).toBe(
      "no dimensions",
    );
  });
  const parse = (bytes: Uint8Array) =>
    khlProvider.parse(
      { kind: "logo", file: "f.png", leagueTeamRef: "7" },
      [
        {
          key: "khl:logo:f.png",
          status: 200,
          body: binary(bytes),
          fetchedAt: 0,
          fromCache: false,
        },
      ],
      { leagueTeamRef: "7" },
    ).logo;
  it("keeps a usable image and settles every other file as unusable", async () => {
    expect(parse(png(100, 100))).toMatchObject({
      hash: await hashOf(png(100, 100)),
      mime: "image/png",
    });
    expect(parse(jpeg(100, 86))).toMatchObject({ mime: "image/jpeg" });
    expect(parse(png(8, 8))).toEqual({
      leagueTeamRef: "7",
      unusable: "bad dimensions",
    });
    expect(parse(png(100, 100, pad(300_000)))).toEqual({
      leagueTeamRef: "7",
      unusable: "too large",
    });
    expect(parse(Uint8Array.from([0x42, 0x4d, 0, 0]))).toEqual({
      leagueTeamRef: "7",
      unusable: "bmp",
    });
    expect(parse(Uint8Array.from([0x49, 0x49, 0x2a, 0, 1]))).toEqual({
      leagueTeamRef: "7",
      unusable: "tiff",
    });
    expect(parse(new TextEncoder().encode("<html></html>"))).toEqual({
      leagueTeamRef: "7",
      unusable: "not an image",
    });
  });
});

type Sent = { jobId: string; key: string; page: string };
const status = (): FeedStatus => ({
  day: "2030-01-01",
  fetch: "full",
  server: { sent: 0, reserve: 0, budget: 200 },
  all: { sent: 0, reserve: 0, budget: 1000 },
  hold: null,
  paused: false,
  disallowed: [],
  robotsReadAt: 0,
});
/** The feed as a server sees it; `images` is the feed's image store. */
const images = new Map<string, { bytes: ArrayBuffer; mime: string }>();
function fakeFeed() {
  const sent: Sent[] = [];
  const port: LeaguePort = {
    guildId,
    fetch: "full",
    feed: () =>
      ({
        request: async (_g: string, jobId: string, request: Sent) => {
          sent.push({ jobId, key: request.key, page: request.page });
        },
        reserve: async () => {},
        scope: async () => {},
        status: async () => status(),
        image: async (hash: string) => images.get(hash) ?? null,
      }) as never,
  };
  return { sent, port };
}

type Ctx = {
  core: Core;
  sql: SqlStorage;
  sent: Sent[];
  stub: DurableObjectStub;
  /** Dispatches what is due and returns the logo and preview requests it sent. */
  run: (ms: number) => Promise<Sent[]>;
  answer: (
    request: Sent,
    body: Uint8Array | string,
    ms: number,
    code?: number,
  ) => void;
};
let sequence = 0;
const makeCore = (state: DurableObjectState): Ctx => {
  const feed = fakeFeed();
  const core: Core = {
    storage: state.storage,
    league: feed.port,
    env: env as never,
  };
  return {
    core,
    sql: state.storage.sql,
    sent: feed.sent,
    stub: undefined as never,
    run: async (ms) => {
      const before = feed.sent.length;
      await runLeagueJobs(core, ms);
      return feed.sent.slice(before);
    },
    answer: (request, body, ms, code = 200) =>
      state.storage.transactionSync(() =>
        leagueJobResponse(
          core,
          request.jobId,
          {
            key: request.key,
            status: code,
            body: typeof body === "string" ? body : binary(body),
            fetchedAt: ms,
            fromCache: false,
          } satisfies FeedResponse,
          s(ms),
        ),
      ),
  };
};
function seed(sql: SqlStorage, name = "server") {
  sql.exec("DELETE FROM games");
  sql.exec("INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Ice Owls')");
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', ?, ?, ?, 'm', ?)",
    LEAGUE,
    SEASON,
    OURS,
    s(NOW) - 100,
  );
  for (const [ref, file] of [
    [OURS, "owls.png"],
    [THEIRS, "wolves.png"],
  ] as const)
    sql.exec(
      "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, logo_file, seen_at) VALUES ('khl', ?, ?, ?, ?, ?, 0)",
      LEAGUE,
      SEASON,
      ref,
      ref === OURS ? "Ice Owls" : "Wolves",
      file,
    );
  return name;
}
let games = 0;
function addGame(
  sql: SqlStorage,
  startsAt: number,
  opponentRef: string | null,
  ref = String(880000 + ++games),
) {
  const id = `g${++games}`;
  sql.exec(
    `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, opponent_ref, source, created_at, updated_at)
     VALUES (?, 't1', 'khl', ?, ?, ?, ?, ?, 'America/Los_Angeles', '2030-01-02', '12:00', 'Wolves', ?, 'league', 0, 0)`,
    id,
    LEAGUE,
    SEASON,
    ref,
    startsAt,
    startsAt + 3600,
    opponentRef,
  );
  return { id, ref };
}
async function inServer<T>(run: (ctx: Ctx) => Promise<T> | T): Promise<T> {
  const stub = namespace().getByName(`league-logos-${sequence++}`);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    seed(state.storage.sql);
    return run({ ...makeCore(state), stub });
  });
}
const jobIds = (sql: SqlStorage) =>
  sql
    .exec<{ id: string }>("SELECT id FROM league_jobs ORDER BY id")
    .toArray()
    .map((row) => row.id);
const OWN_JOB = `logo:khl:${LEAGUE}:${OURS}:owls.png`;
const THEIR_JOB = `logo:khl:${LEAGUE}:${THEIRS}:wolves.png`;
const tomorrow = s(NOW) + 24 * 3600;

describe("planning", () => {
  it("plans each team's logo once and the previews of games that lack an opponent id", async () => {
    await inServer(({ core, sql }) => {
      const known = addGame(sql, tomorrow, THEIRS);
      const unknown = addGame(sql, tomorrow + 3600, null);
      planJobs(core, s(NOW), FULL);
      expect(jobIds(sql)).toContain(OWN_JOB);
      expect(jobIds(sql)).toContain(THEIR_JOB);
      expect(jobIds(sql)).toContain(`preview:${unknown.id}`);
      expect(jobIds(sql)).not.toContain(`preview:${known.id}`);
      const job = sql
        .exec<{ payload: string; cls: number }>(
          "SELECT payload, cls FROM league_jobs WHERE id = ?",
          `preview:${unknown.id}`,
        )
        .one();
      expect(JSON.parse(job.payload)).toMatchObject({ gameRef: unknown.ref });
      expect(job.cls).toBe(1);
      // Planning twice adds nothing.
      const before = jobIds(sql);
      planJobs(core, s(NOW), FULL);
      expect(jobIds(sql)).toEqual(before);
    });
  });

  it("plans no preview at the schedule scope and nothing for a page robots.txt disallows", async () => {
    await inServer(({ core, sql }) => {
      addGame(sql, tomorrow, null);
      planJobs(core, s(NOW), { scope: "schedule", disallowed: [] });
      expect(jobIds(sql).filter((id) => id.startsWith("preview:"))).toEqual([]);
      expect(jobIds(sql)).toContain(OWN_JOB);
      sql.exec("DELETE FROM league_jobs");
      planJobs(core, s(NOW), {
        scope: "full",
        disallowed: ["logo", "preview"],
      });
      expect(jobIds(sql).filter((id) => /^(logo|preview):/.test(id))).toEqual(
        [],
      );
    });
  });

  it("plans no logo job for a team without a file or an opponent beyond the horizon", async () => {
    await inServer(({ core, sql }) => {
      sql.exec(
        "UPDATE league_teams SET logo_file = NULL WHERE league_team_ref = ?",
        OURS,
      );
      addGame(sql, tomorrow + 30 * 24 * 3600, THEIRS);
      planJobs(core, s(NOW), FULL);
      expect(jobIds(sql).filter((id) => id.startsWith("logo:"))).toEqual([]);
    });
  });

  it("checks the own team's file again on Monday at 06:00 with one request, never a done file", async () => {
    await inServer(({ core, sql }) => {
      addGame(sql, tomorrow, THEIRS);
      sql.exec(
        "UPDATE league_teams SET logo_hash = ? WHERE league_team_ref IN (?, ?)",
        "a".repeat(64),
        OURS,
        THEIRS,
      );
      planJobs(core, s(NOW), FULL);
      const weekly = jobIds(sql).filter((id) => id.startsWith("logo:"));
      expect(weekly).toEqual([`${OWN_JOB}:w2030-01-07`]);
      const due = sql
        .exec<{ due_at: number }>(
          "SELECT due_at FROM league_jobs WHERE id = ?",
          weekly[0],
        )
        .one().due_at;
      // Monday 7 January 2030, 06:00 in Los Angeles.
      expect(due).toBe(s(Date.UTC(2030, 0, 7, 14)));
    });
  });
});

describe("the logo job", () => {
  async function fetched(ctx: Ctx) {
    addGame(ctx.sql, tomorrow, THEIRS);
    const sent = await ctx.run(NOW);
    return sent.filter((one) => one.page === "logo");
  }

  it("sends one request per file, stores the image once and tells the team and the games", async () => {
    await inServer(async (ctx) => {
      const requests = await fetched(ctx);
      expect(requests.map((one) => one.key).sort()).toEqual([
        "khl:logo:owls.png",
        "khl:logo:wolves.png",
      ]);
      const bytes = png(100, 100, 1);
      const hash = await hashOf(bytes);
      ctx.answer(
        requests.find((r) => r.key === "khl:logo:owls.png") as Sent,
        bytes,
        NOW,
      );
      const team = ctx.sql
        .exec<{ league_image: string | null; logo_source: string }>(
          "SELECT league_image, logo_source FROM teams WHERE id = 't1'",
        )
        .one();
      // The league image is recorded; the chosen source is untouched.
      expect(team).toEqual({ league_image: hash, logo_source: "league" });
      expect(ctx.core.storage.kv.get(`league-logo-mime:${hash}`)).toBe(
        "image/png",
      );
      expect(
        ctx.sql
          .exec<{ state: string; last_error: string | null }>(
            "SELECT state, last_error FROM league_jobs WHERE id = ?",
            OWN_JOB,
          )
          .one(),
      ).toEqual({ state: "done", last_error: null });
      expect(leagueLogoState(ctx.core, "t1")).toBe("ready");
    });
  });

  it("is a no-op on a duplicate or late delivery", async () => {
    await inServer(async (ctx) => {
      const [first] = await fetched(ctx);
      const bytes = png(100, 100, 2);
      ctx.answer(first as Sent, bytes, NOW);
      const log = () =>
        ctx.sql.exec("SELECT COUNT(*) AS n FROM league_sync_log").one().n;
      const before = log();
      ctx.sql.exec("UPDATE teams SET league_image = NULL");
      ctx.answer(first as Sent, png(100, 100, 3), NOW + MINUTE);
      expect(log()).toBe(before);
      expect(
        ctx.sql.exec("SELECT league_image FROM teams WHERE id = 't1'").one()
          .league_image,
      ).toBeNull();
    });
  });

  it("settles a 404 and an unusable image as no image, not as a failure", async () => {
    await inServer(async (ctx) => {
      const requests = await fetched(ctx);
      const own = requests.find((r) => r.key === "khl:logo:owls.png") as Sent;
      const theirs = requests.find(
        (r) => r.key === "khl:logo:wolves.png",
      ) as Sent;
      ctx.answer(own, "", NOW, 404);
      ctx.answer(theirs, Uint8Array.from([0x42, 0x4d, 0, 0]), NOW);
      const rows = ctx.sql
        .exec<{ id: string; state: string; last_error: string }>(
          "SELECT id, state, last_error FROM league_jobs WHERE kind = 'logo' ORDER BY id",
        )
        .toArray();
      expect(rows).toEqual([
        { id: OWN_JOB, state: "done", last_error: "no image" },
        { id: THEIR_JOB, state: "done", last_error: "unusable: bmp" },
      ]);
      expect(leagueLogoState(ctx.core, "t1")).toBe("no-image");
      expect(
        ctx.sql.exec("SELECT league_image FROM teams WHERE id = 't1'").one()
          .league_image,
      ).toBeNull();
      // A settled job is never planned again.
      planJobs(ctx.core, s(NOW) + 10, FULL);
      expect(
        ctx.sql
          .exec("SELECT state FROM league_jobs WHERE id = ?", OWN_JOB)
          .one().state,
      ).toBe("done");
    });
  });

  it("backs off after a failure, fails after five and retries on request, at most once in 15 minutes", async () => {
    await inServer(async (ctx) => {
      let at = NOW;
      let [request] = await fetched(ctx);
      for (let attempt = 1; attempt <= 5; attempt++) {
        ctx.answer(request as Sent, "", at, 503);
        if (attempt === 5) break;
        const due = ctx.sql
          .exec<{ due_at: number }>(
            "SELECT due_at FROM league_jobs WHERE id = ?",
            (request as Sent).jobId,
          )
          .one().due_at;
        at = due * 1000;
        request = (await ctx.run(at)).find(
          (one) => one.jobId === (request as Sent).jobId,
        );
      }
      const job = ctx.sql
        .exec<{ state: string; attempts: number }>(
          "SELECT state, attempts FROM league_jobs WHERE id = ?",
          (request as Sent).jobId,
        )
        .one();
      expect(job.state).toBe("failed");
      expect(leagueLogoState(ctx.core, "t1")).toMatch(/failed|pending/);
      // The failed file may be the opponent's: the own team's tile is pending until its own file fails.
      const failedOwn = (request as Sent).key === "khl:logo:owls.png";
      if (!failedOwn) return;
      expect(leagueLogoState(ctx.core, "t1")).toBe("failed");
      retryLogo(ctx.core, "t1", s(at));
      expect(
        ctx.sql
          .exec("SELECT state, attempts FROM league_jobs WHERE id = ?", OWN_JOB)
          .one(),
      ).toEqual({ state: "due", attempts: 4 }); // one attempt, then it fails again
      expect(leagueLogoState(ctx.core, "t1")).toBe("pending");
    });
  });

  it("limits Try again to once in 15 minutes", async () => {
    await inServer((ctx) => {
      ctx.sql.exec(
        "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, state, attempts, updated_at) VALUES (?, 't1', 'logo', ?, 0, 'failed', 5, 0)",
        OWN_JOB,
        JSON.stringify({ seasonRef: SEASON }),
      );
      retryLogo(ctx.core, "t1", s(NOW));
      ctx.sql.exec("UPDATE league_jobs SET state = 'failed'");
      expect(() => retryLogo(ctx.core, "t1", s(NOW) + 60)).toThrow(
        "Try again in a few minutes.",
      );
      // Past the cooldown, but the day's one attempt is used.
      expect(() => retryLogo(ctx.core, "t1", s(NOW) + 16 * 60)).toThrow(
        "Try again tomorrow.",
      );
      retryLogo(ctx.core, "t1", s(NOW) + 2 * 86400);
    });
  });

  it("never raises the team's failed-sync alert for a logo, and counts its failures per file", async () => {
    await inServer(async (ctx) => {
      ctx.core.storage.kv.put("settings", {
        timeZone: "America/Los_Angeles",
        team: { alertsChannelId: "alerts" },
      });
      let at = NOW;
      let [request] = await fetched(ctx);
      const id = (request as Sent).jobId;
      for (let attempt = 1; attempt <= 5; attempt++) {
        ctx.answer(request as Sent, "", at, 503);
        if (attempt === 5) break;
        const due = ctx.sql
          .exec<{ due_at: number }>(
            "SELECT due_at FROM league_jobs WHERE id = ?",
            id,
          )
          .one().due_at;
        at = due * 1000;
        request = (await ctx.run(at)).find((one) => one.jobId === id);
      }
      expect(
        ctx.sql
          .exec<{ state: string }>(
            "SELECT state FROM league_jobs WHERE id = ?",
            id,
          )
          .one().state,
      ).toBe("failed");
      expect(
        ctx.sql
          .exec("SELECT * FROM posts WHERE kind = 'league-alert'")
          .toArray(),
      ).toEqual([]);
      expect(ctx.core.storage.kv.get(`league-fail:job:${id}`)).toBeDefined();
    });
  });

  it("asks for a permanently failing file at most once a day after its first five tries, Try again included", async () => {
    await inServer(async (ctx) => {
      addGame(ctx.sql, tomorrow, THEIRS);
      const perDay = new Map<string, number>();
      let total = 0;
      const STEP = 15 * MINUTE;
      for (let ms = NOW; ms < NOW + 7 * 24 * HOUR; ms += STEP) {
        try {
          retryLogo(ctx.core, "t1", s(ms));
        } catch {
          // Too soon, or the day's attempt is used.
        }
        for (const request of await ctx.run(ms)) {
          if (request.page !== "logo") continue;
          ctx.answer(request, "", ms, 503);
          if (request.key !== "khl:logo:owls.png") continue;
          total++;
          const { day } = leagueDay(ms);
          perDay.set(day, (perDay.get(day) ?? 0) + 1);
        }
      }
      const days = [...perDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
      // The first day holds the five tries and the one Try again; every later day holds one.
      expect(days[0]?.[1]).toBeLessThanOrEqual(6);
      for (const [, count] of days.slice(1))
        expect(count).toBeLessThanOrEqual(1);
      // The week spans eight league days: six on the first, one on each of the others.
      expect(total).toBeLessThanOrEqual(13);
      expect(total).toBeGreaterThan(5);
    });
  });

  it("survives a restart between the request and the answer", async () => {
    const stub = namespace().getByName(`league-logos-restart-${sequence++}`);
    const request = await runInDurableObject(stub, async (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      seed(state.storage.sql);
      const ctx = makeCore(state);
      return (await fetched(ctx)).find(
        (one) => one.key === "khl:logo:owls.png",
      ) as Sent;
    });
    await evictDurableObject(stub);
    const bytes = png(100, 100, 4);
    await runInDurableObject(stub, async (_, state) => {
      const ctx = makeCore(state);
      ctx.answer(request, bytes, NOW + MINUTE);
      expect(
        ctx.sql.exec("SELECT league_image FROM teams WHERE id = 't1'").one()
          .league_image,
      ).toBe(await hashOf(bytes));
    });
    await evictDurableObject(stub);
    await runInDurableObject(stub, async (_, state) => {
      const ctx = makeCore(state);
      expect(
        ctx.core.storage.kv.get(`league-logo-mime:${await hashOf(bytes)}`),
      ).toBe("image/png");
      // Nothing is asked again.
      expect(await ctx.run(NOW + 2 * MINUTE)).toEqual([]);
    });
  });

  it("gives two servers the same image from one answer", async () => {
    const hash = await hashOf(png(100, 100, 5));
    for (let server = 0; server < 2; server++)
      await inServer(async (ctx) => {
        const own = (await fetched(ctx)).find(
          (one) => one.key === "khl:logo:owls.png",
        ) as Sent;
        // The feed answers both servers with the one stored copy under the same key.
        ctx.answer(own, png(100, 100, 5), NOW);
        expect(
          ctx.sql.exec("SELECT league_image FROM teams WHERE id = 't1'").one()
            .league_image,
        ).toBe(hash);
      });
  });
});

describe("the preview job", () => {
  it("names the opponent of a game and its logo files, unless a person set the opponent", async () => {
    await inServer(async (ctx) => {
      // The fixture's two teams: ours is the home side.
      ctx.sql.exec(
        "UPDATE team_league_links SET league_team_ref = '15309' WHERE team_id = 't1'",
      );
      ctx.sql.exec("DELETE FROM league_teams");
      ctx.sql.exec(
        "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, seen_at) VALUES ('khl', ?, ?, '15309', 'Orcas', 0)",
        LEAGUE,
        SEASON,
      );
      const open = addGame(ctx.sql, tomorrow, null, "53470");
      const held = addGame(ctx.sql, tomorrow + 3600, null, "53471");
      ctx.sql.exec(
        "UPDATE games SET edited = '[\"opponent\"]' WHERE id = ?",
        held.id,
      );
      const sent = await ctx.run(NOW);
      const asked = sent.filter((one) => one.page === "preview");
      expect(asked.map((one) => one.key)).toEqual([
        "khl:preview:53470",
        "khl:preview:53471",
      ]);
      ctx.answer(asked[0] as Sent, preview, NOW);
      ctx.answer(asked[1] as Sent, preview, NOW);
      const games = ctx.sql
        .exec<{ id: string; opponent_ref: string | null }>(
          "SELECT id, opponent_ref FROM games ORDER BY id",
        )
        .toArray();
      expect(games.find((g) => g.id === open.id)?.opponent_ref).toBe("9939");
      expect(games.find((g) => g.id === held.id)?.opponent_ref).toBeNull();
      expect(
        ctx.sql
          .exec<{ league_team_ref: string; logo_file: string }>(
            "SELECT league_team_ref, logo_file FROM league_teams ORDER BY league_team_ref",
          )
          .toArray(),
      ).toEqual([
        { league_team_ref: "15309", logo_file: "Orcas-Logo.png" },
        { league_team_ref: "9939", logo_file: "McPucks24.png" },
      ]);
      // The opponent's logo is now wanted, and the preview is not asked again.
      planJobs(ctx.core, s(NOW) + 10, FULL);
      expect(jobIds(ctx.sql)).toContain(
        `logo:khl:${LEAGUE}:9939:McPucks24.png`,
      );
      expect(
        (await ctx.run(NOW + HOUR)).filter((one) => one.page === "preview"),
      ).toEqual([]);
    });
  });
});

/** An application emoji store: lists, creates and deletes. */
function discord(items: { id: string; name: string }[]) {
  const calls: string[] = [];
  let next = BigInt(Date.now()) - 1_420_070_400_000n;
  next = (next << 22n) + 1000n;
  outbound.mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const removed = /\/applications\/\d+\/emojis\/(\d+)$/.exec(url)?.[1];
    if (removed && method === "GET") {
      const item = items.find((candidate) => candidate.id === removed);
      return item ? Response.json(item) : new Response(null, { status: 404 });
    }
    if (removed && method === "DELETE") {
      calls.push(`DELETE ${removed}`);
      items.splice(
        items.findIndex((item) => item.id === removed),
        1,
      );
      return new Response(null, { status: 204 });
    }
    if (!url.endsWith("/emojis"))
      throw new Error(`Unexpected network request ${url}`);
    if (method === "GET") return Response.json({ items });
    const emoji = {
      id: String(next++),
      name: JSON.parse(String(init?.body)).name as string,
    };
    calls.push(`POST ${emoji.name}`);
    items.push(emoji);
    return Response.json(emoji);
  });
  return calls;
}
const leagueImage = async (bytes: Uint8Array) => {
  const hash = await hashOf(bytes);
  images.set(hash, { bytes: bytes.slice().buffer, mime: "image/png" });
  return hash;
};
const teamEmoji = (sql: SqlStorage) =>
  sql
    .exec<{
      logo_emoji_id: string | null;
      logo_emoji_name: string | null;
      logo_source: string;
    }>(
      "SELECT logo_emoji_id, logo_emoji_name, logo_source FROM teams WHERE id = 't1'",
    )
    .one();

describe("the own team's logo as an emoji", () => {
  it("creates the emoji once, replaces it for a new image and reclaims only this server's league emoji", async () => {
    await inServer(async ({ core, sql }) => {
      const store: { id: string; name: string }[] = [
        { id: "100000000000000001", name: "jersey_1" },
        { id: "100000000000000002", name: "t0000000000_other_00000000" },
      ];
      const calls = discord(store);
      sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Uploaders')");
      sql.exec(
        "UPDATE teams SET logo_source = 'upload', upload_image = ?, logo_emoji_id = '100000000000000002', logo_emoji_name = 't0000000000_other_00000000' WHERE id = 't2'",
        "u".repeat(64),
      );
      const first = await leagueImage(png(100, 100, 6));
      sql.exec("UPDATE teams SET league_image = ? WHERE id = 't1'", first);
      await syncLeagueLogos(core, NOW);
      const created = teamEmoji(sql);
      expect(created.logo_emoji_name).toMatch(
        /^t[a-f\d]{10}_ice_owls_[a-f\d]{8}$/,
      );
      expect(created.logo_source).toBe("league");
      expect(calls).toEqual([`POST ${created.logo_emoji_name}`]);
      // Delivered twice, nothing more happens.
      await syncLeagueLogos(core, NOW + MINUTE);
      expect(calls).toHaveLength(1);
      // A new image is a new emoji; the old league emoji goes, the others stay.
      const second = await leagueImage(png(100, 100, 7));
      sql.exec("UPDATE teams SET league_image = ? WHERE id = 't1'", second);
      await syncLeagueLogos(core, NOW + 2 * MINUTE);
      const replaced = teamEmoji(sql);
      expect(replaced.logo_emoji_id).not.toBe(created.logo_emoji_id);
      expect(calls).toContain(`DELETE ${created.logo_emoji_id}`);
      expect(calls.filter((call) => call.startsWith("DELETE"))).toHaveLength(1);
      expect(store.map((item) => item.id)).toEqual(
        expect.arrayContaining(["100000000000000001", "100000000000000002"]),
      );
      expect(
        sql.exec("SELECT logo_emoji_id FROM teams WHERE id = 't2'").one()
          .logo_emoji_id,
      ).toBe("100000000000000002");
    });
  });

  it("leaves a team on its uploaded logo alone", async () => {
    await inServer(async ({ core, sql }) => {
      const calls = discord([]);
      sql.exec(
        "UPDATE teams SET logo_source = 'upload', upload_image = ?, league_image = ? WHERE id = 't1'",
        "u".repeat(64),
        await leagueImage(png(100, 100, 8)),
      );
      await syncLeagueLogos(core, NOW);
      expect(calls).toEqual([]);
      expect(leagueLogoWake(core, NOW)).toEqual([]);
    });
  });

  it("refuses an image that fails the checks before it reaches Discord", async () => {
    await inServer(async ({ core, sql }) => {
      const calls = discord([]);
      const huge = png(100, 100, pad(300_000));
      sql.exec(
        "UPDATE teams SET league_image = ? WHERE id = 't1'",
        await leagueImage(huge),
      );
      vi.spyOn(console, "error").mockImplementation(() => {});
      await syncLeagueLogos(core, NOW);
      expect(calls).toEqual([]);
      expect(teamEmoji(sql).logo_emoji_id).toBeNull();
      // Tried again an hour later, not at once.
      expect(leagueLogoWake(core, NOW + MINUTE)).toEqual([NOW + HOUR]);
    });
  });

  it("wakes the alarm through moduleWake, which passes the storage and nothing else", async () => {
    await inServer(async ({ core, sql }) => {
      vi.setSystemTime(new Date(NOW));
      discord([]);
      sql.exec(
        "UPDATE teams SET league_image = ? WHERE id = 't1'",
        await leagueImage(png(100, 100, 12)),
      );
      // A team with no refresh yet is due now.
      expect(moduleWake(core.storage, teamModule)).toContain(NOW);
      vi.spyOn(console, "error").mockImplementation(() => {});
      sql.exec(
        "UPDATE teams SET league_image = ? WHERE id = 't1'",
        await leagueImage(png(100, 100, pad(300_000))),
      );
      await syncLeagueLogos(core, NOW);
      // A refused image is tried again in an hour.
      expect(moduleWake(core.storage, teamModule)).toContain(NOW + HOUR);
    });
  });

  it("at the server's emoji cap keeps every emoji in use, shows Not in Discord and tries again later", async () => {
    await inServer(async ({ core, sql }) => {
      const recent = (BigInt(Date.now()) - 1_420_070_400_000n) << 22n;
      const prefix = await (
        await import("../src/core/team-logos")
      ).teamLogoPrefix(guildId);
      const store = Array.from({ length: 25 }, (_, index) => ({
        id: String(recent + BigInt(index)),
        name: `${prefix}team${index}_00000000`,
      }));
      const calls = discord(store);
      sql.exec(
        "UPDATE teams SET league_image = ? WHERE id = 't1'",
        await leagueImage(png(100, 100, 9)),
      );
      vi.spyOn(console, "error").mockImplementation(() => {});
      await syncLeagueLogos(core, NOW);
      expect(calls).toEqual([]);
      expect(store).toHaveLength(25);
      expect(leagueLogoState(core, "t1")).toBe("no-emoji");
      expect(leagueLogoWake(core, NOW + MINUTE)).toEqual([NOW + HOUR]);
      // An hour later one emoji is free to reclaim (an hour old): the retry succeeds.
      const old = String(
        (BigInt(Date.now() - 2 * 3600_000) - 1_420_070_400_000n) << 22n,
      );
      store[0] = { id: old, name: store[0]?.name ?? "" };
      await syncLeagueLogos(core, NOW + HOUR);
      expect(teamEmoji(sql).logo_emoji_id).not.toBeNull();
      expect(calls).toContain(`DELETE ${old}`);
      expect(leagueLogoState(core, "t1")).toBe("ready");
    });
  });
});

describe("the League tile states", () => {
  it.each([true, false])(
    "looks up a logo without future games and settles (image %s)",
    async (found) => {
      await inServer(async (ctx) => {
        ctx.sql.exec("UPDATE league_teams SET logo_file=NULL");
        retryLogo(ctx.core, "t1", s(NOW));
        expect(leagueLogoState(ctx.core, "t1")).toBe("pending");
        expect(() => retryLogo(ctx.core, "t1", s(NOW))).toThrow();
        const req = (await ctx.run(NOW)).find((r) => r.page === "directory");
        expect(req).toBeDefined();
        ctx.answer(
          req as Sent,
          `<a href="/team/${OURS}/home/">Ice Owls</a><a href="/team/${found ? OURS : THEIRS}/home/"><img src="../../hockey/images/teamlogos100/owls.png"></a>`,
          NOW,
        );
        if (found) {
          const img = (await ctx.run(NOW + MINUTE)).find(
            (r) => r.key === "khl:logo:owls.png",
          );
          expect(img).toBeDefined();
          ctx.answer(img as Sent, png(100, 100), NOW + MINUTE);
        }
        expect(leagueLogoState(ctx.core, "t1")).toBe(
          found ? "ready" : "no-image",
        );
      });
    },
  );
  it("reports each state from the same facts the jobs write", async () => {
    await inServer(({ core, sql }) => {
      expect(leagueLogoState(core, "t1")).toBe("fetch");
      sql.exec("UPDATE league_teams SET logo_file = NULL");
      expect(leagueLogoState(core, "t1")).toBe("fetch");
      sql.exec(
        "UPDATE league_teams SET logo_file = 'owls.png' WHERE league_team_ref = ?",
        OURS,
      );
      core.storage.kv.put("settings", { team: { fetchScope: "off" } });
      expect(leagueLogoState(core, "t1")).toBe("upload-only");
      core.storage.kv.put("settings", { team: { fetchScope: "full" } });
      sql.exec(
        "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, state, last_error, updated_at) VALUES (?, 't1', 'logo', '{}', 0, 'done', 'no image', 0)",
        OWN_JOB,
      );
      expect(leagueLogoState(core, "t1")).toBe("no-image");
      sql.exec("UPDATE teams SET league_image = ?", "b".repeat(64));
      expect(leagueLogoState(core, "t1")).toBe("ready");
      sql.exec("DELETE FROM team_league_links");
      expect(leagueLogoState(core, "t1")).toBe("no-link");
    });
  });
});

describe("the card thumbnail", () => {
  const card = (ctx: Ctx, id: string) => {
    const game = ctx.sql
      .exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, id)
      .one();
    return JSON.stringify(cardMessage(ctx.core, game, s(NOW)));
  };
  it("shows the opponent's stored logo and nothing when there is none", async () => {
    await inServer(async (ctx) => {
      const { id } = addGame(ctx.sql, tomorrow, THEIRS);
      expect(card(ctx, id)).not.toContain("/league-logos/");
      const hash = await hashOf(png(100, 100, 10));
      ctx.sql.exec(
        "UPDATE league_teams SET logo_hash = ? WHERE league_team_ref = ?",
        hash,
        THEIRS,
      );
      // The mime is not known yet: no link that could be served wrongly.
      expect(card(ctx, id)).not.toContain("/league-logos/");
      ctx.core.storage.kv.put(`league-logo-mime:${hash}`, "image/png");
      expect(card(ctx, id)).toContain(`/league-logos/khl/${hash}.png`);
      // A game with no opponent id has no thumbnail.
      const other = addGame(ctx.sql, tomorrow + 3600, null);
      expect(card(ctx, other.id)).not.toContain("/league-logos/");
    });
  });
});
