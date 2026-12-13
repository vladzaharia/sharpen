import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { recordVerified } from "../src/core/slots";
import { Profiles } from "../src/profiles";
import type { Actor } from "../src/settings";
import type { FeedStatus, LeagueFeed } from "../src/team/league/feed";
import {
  type LeaguePort,
  leagueJobResponse,
  runLeagueJobs,
} from "../src/team/league/jobs";
import { leagueView } from "../src/team/league/page";
import type { FeedResponse, Scope } from "../src/team/league/provider";
import { teamModule } from "../src/team/module";
import { planGamePosts } from "../src/team/posts";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import {
  seasonAction,
  seasonAlertMessage,
  seasonTick,
  seasonView,
} from "../src/team/season";
import { DEFAULT_TEAM_SETTINGS } from "../src/team/settings";
import schedule from "./fixtures/khl/schedule_export.sample.csv?raw";
import { admin, guildId, namespace, turnTeamsOff, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Tuesday 1 January 2030, 12:00 league time. */
const NOW = Date.UTC(2030, 0, 1, 20);
const s = (ms: number) => Math.floor(ms / 1000);
const LEAGUE = "9941";
const SEASON = "77";
const OURS = "990001";
const CHANNEL = "100000000000000777";
const manager = { manager: true };

type Row = { ref: string; date: string };
const HEADER = schedule.split("\n")[0] as string;
function csvOf(rows: Row[]) {
  const base = "https://krakenhockeyleague.com";
  const lines = rows.map((row) =>
    [
      "",
      `"${row.date}"`,
      "3:00 PM",
      "",
      "",
      "North Rink",
      `Rival ${row.ref}`,
      "",
      "Ice Owls",
      "",
      "Division 7C",
      "Division 7C",
      `${base}/scoresheet/${row.ref}`,
      `${base}/game/${row.ref}/preview`,
      "",
      "",
      "",
    ].join(","),
  );
  return [HEADER, ...lines].join("\n");
}
/** Season 77: the last game is Sunday 20 January 2030, 15:00 league time. */
const SEASON_ROWS: Row[] = [
  { ref: "880001", date: "Jan 2, 2030" },
  { ref: "880002", date: "Jan 20, 2030" },
];
const NEXT_ROWS: Row[] = [
  { ref: "881001", date: "Mar 3, 2030" },
  { ref: "881002", date: "Mar 17, 2030" },
];

type Sent = { jobId: string; key: string; page: string; cls: number };
type Ctx = {
  core: Core;
  sql: SqlStorage;
  team: string;
  sent: Sent[];
  settings: (team?: Record<string, unknown>) => void;
  run: (ms: number) => Promise<Sent[]>;
  answer: (sent: Sent, body: string, ms: number, status?: number) => void;
  count: (query: string, ...args: (string | number)[]) => number;
};
let sequence = 0;
function inServer<T>(run: (ctx: Ctx) => Promise<T> | T): Promise<T> {
  const stub = namespace().getByName(`team-season-${sequence++}`);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const sql = state.storage.sql;
    sql.exec("DELETE FROM games");
    const team = new Profiles(sql).saveTeam({ name: "Ice Owls" });
    sql.exec(
      "UPDATE teams SET channel_id = ?, channel_confirmed_at = 1 WHERE id = ?",
      "100000000000000888",
      team,
    );
    const sent: Sent[] = [];
    const status = {
      day: "2030-01-01",
      fetch: "full",
      server: { sent: 0, reserve: 0, budget: 150 },
      all: { sent: 0, reserve: 0, budget: 2000 },
      hold: null,
      paused: false,
      disallowed: [],
      robotsReadAt: 0,
    } as unknown as FeedStatus;
    const feed = {
      request: async (_guild: string, jobId: string, request: Sent) => {
        if (request.page === "preview" || request.page === "logo") return;
        sent.push({ ...request, jobId });
      },
      reserve: async () => {},
      scope: async (_guild: string, _scope: Scope) => {},
      forget: async () => {},
      status: async () => structuredClone(status),
    } as unknown as Pick<
      LeagueFeed,
      "request" | "reserve" | "scope" | "status" | "image" | "forget"
    >;
    const port: LeaguePort = { guildId: "g", fetch: "full", feed: () => feed };
    const core: Core = { storage: state.storage, league: port };
    const settings = (team: Record<string, unknown> = {}) => {
      state.storage.kv.put("settings", {
        timeZone: "America/Los_Angeles",
        team: {
          ...DEFAULT_TEAM_SETTINGS,
          alertsChannelId: CHANNEL,
          ...team,
        },
      });
      recordVerified(state.storage, [CHANNEL, "100000000000000888"]);
    };
    settings();
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES (?, 'khl', ?, ?, ?, 'm', ?, 'auto')",
      team,
      LEAGUE,
      SEASON,
      OURS,
      s(NOW),
    );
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
    const ctx: Ctx = {
      core,
      sql,
      team,
      sent,
      settings,
      run: async (ms) => {
        const before = sent.length;
        await runLeagueJobs(core, ms);
        return sent.slice(before);
      },
      answer,
      count: (query, ...args) =>
        sql.exec<{ n: number }>(query, ...args).one().n,
    };
    // Season 77 is imported when the link is confirmed.
    const first = await ctx.run(NOW);
    const csv = first.find((one) => one.page === "schedule") as Sent;
    answer(csv, csvOf(SEASON_ROWS), NOW);
    return run(ctx);
  });
}
const probes = (sent: Sent[]) =>
  sent.filter((one) => one.jobId.startsWith("season-probe:"));
const planned = (ctx: Ctx) =>
  ctx.sql
    .exec<{ id: string; due_at: number; cls: number }>(
      "SELECT id, due_at, cls FROM league_jobs WHERE kind = 'season-probe' AND state = 'due' ORDER BY id",
    )
    .toArray();
const lastEnd = (ctx: Ctx) =>
  ctx.count("SELECT MAX(ends_at) AS n FROM games WHERE season_ref = ?", SEASON);
const startByHand = (ctx: Ctx, ms = NOW) =>
  seasonAction(
    ctx.sql,
    manager,
    "m",
    { action: "season-start", season: SEASON },
    s(ms),
  );
/** Sends the probes due at `ms`, answers the next season with `rows` and the two after it as missing. */
async function probe(ctx: Ctx, ms: number, rows = NEXT_ROWS) {
  const sent = probes(await ctx.run(ms));
  for (const one of sent)
    if (one.key.endsWith(":78:990001") || one.jobId.includes(":+1:"))
      ctx.answer(one, csvOf(rows), ms);
    else ctx.answer(one, "", ms, 404);
  return sent;
}
const season = (ctx: Ctx, ref: string) =>
  ctx.sql
    .exec<{
      started_at: number | null;
      started_by: string | null;
      state: string;
      first_game_at: number | null;
    }>(
      "SELECT started_at, started_by, state, first_game_at FROM league_seasons WHERE season_ref = ?",
      ref,
    )
    .toArray()[0];
const alerts = (ctx: Ctx) =>
  ctx.count(
    "SELECT COUNT(*) AS n FROM posts WHERE kind = 'league-alert' AND subject LIKE 'season:%'",
  );
/** Monday 14 January 2030, 06:00 league time. */
const PROBE_DAY = Date.UTC(2030, 0, 14, 14);

describe("season probe", () => {
  it("asks for the next three seasons each Monday at 06:00 from two weeks before the last game, monthly after eight weeks", async () => {
    await inServer(async (ctx) => {
      expect(planned(ctx)).toEqual([]);
      // Monday 7 January, 12:00: the last game is 13 days away.
      await ctx.run(Date.UTC(2030, 0, 7, 20));
      expect(planned(ctx).map((job) => [job.due_at, job.cls])).toEqual([
        [s(PROBE_DAY), 1],
        [s(PROBE_DAY), 1],
        [s(PROBE_DAY), 1],
      ]);
      const sent = probes(await ctx.run(PROBE_DAY));
      expect(sent.map((one) => one.key).sort()).toEqual([
        `khl:schedule:78:${OURS}`,
        `khl:schedule:79:${OURS}`,
        `khl:schedule:80:${OURS}`,
      ]);
      expect(sent.every((one) => one.cls === 1)).toBe(true);
      // A rerun the same day sends nothing new.
      expect(probes(await ctx.run(PROBE_DAY + HOUR))).toEqual([]);
      for (const one of sent) ctx.answer(one, "", PROBE_DAY, 404);
      // Across the change to daylight time on 10 March, 06:00 is 13:00 UTC.
      await ctx.run(Date.UTC(2030, 2, 5, 20));
      expect(
        planned(ctx).filter(
          (job) => job.due_at === s(Date.UTC(2030, 2, 11, 13)),
        ),
      ).toHaveLength(3);
      // Eight weeks after the last game: the first Monday of the month.
      await ctx.run(Date.UTC(2030, 2, 18, 20));
      expect(
        planned(ctx).filter(
          (job) => job.due_at === s(Date.UTC(2030, 3, 1, 13)),
        ),
      ).toHaveLength(3);
      expect(planned(ctx).every((job) => job.id.includes(":+"))).toBe(true);
    });
  });

  it("stops once the next season is found", async () => {
    await inServer(async (ctx) => {
      startByHand(ctx);
      await ctx.run(Date.UTC(2030, 0, 7, 20));
      await probe(ctx, PROBE_DAY);
      expect(season(ctx, "78")?.first_game_at).toBe(
        s(Date.UTC(2030, 2, 3, 23)),
      );
      await ctx.run(PROBE_DAY + 2 * DAY);
      expect(planned(ctx)).toEqual([]);
    });
  });
});

describe("League workspace", () => {
  it("counts the full review queue and offers the file types this team can use", () =>
    inServer((ctx) => {
      ctx.sql.exec(`WITH RECURSIVE n(v) AS (SELECT 1 UNION ALL SELECT v + 1 FROM n WHERE v < 201)
        INSERT INTO league_review(id, kind, subject, detail, created_at, updated_at)
        SELECT 'review:'||v,'missing','game:'||v,'{}',v,v FROM n`);
      const view = leagueView(ctx.core, null, true, s(NOW));
      expect(view.held).toHaveLength(200);
      expect(view.heldTotal).toBe(201);
      expect(view.uploadTeams.find((row) => row.id === ctx.team)).toMatchObject(
        { roster: true, schedule: true },
      );
      ctx.sql.exec(
        "UPDATE league_review SET decision='keep' WHERE id='review:1'",
      );
      const next = leagueView(ctx.core, null, true, s(NOW));
      expect(next.heldTotal).toBe(200);
      expect(next.held.at(-1)?.id).toBe("review:201");
    }));
});

describe("found season", () => {
  it("asks a manager once, and the League page shows it", async () => {
    await inServer(async (ctx) => {
      startByHand(ctx);
      await ctx.run(Date.UTC(2030, 0, 7, 20));
      const sent = await probe(ctx, PROBE_DAY);
      seasonTick(ctx.core, s(PROBE_DAY));
      expect(alerts(ctx)).toBe(1);
      // The same responses delivered again, and later ticks, add nothing.
      for (const one of sent)
        ctx.answer(
          one,
          one.jobId.includes(":+1:") ? csvOf(NEXT_ROWS) : "",
          PROBE_DAY,
          one.jobId.includes(":+1:") ? 200 : 404,
        );
      seasonTick(ctx.core, s(PROBE_DAY + HOUR));
      seasonTick(ctx.core, s(PROBE_DAY + DAY));
      expect(alerts(ctx)).toBe(1);
      expect(season(ctx, "78")?.started_at).toBeNull();
      const view = leagueView(ctx.core, null, true, s(PROBE_DAY));
      expect(view.now).toBe(s(PROBE_DAY));
      expect(view.newSeason).toMatchObject({ id: "78", name: "Spring 2030" });
      const alert = ctx.sql
        .exec<{ subject: string }>(
          "SELECT subject FROM posts WHERE kind = 'league-alert'",
        )
        .one();
      const text = JSON.stringify(seasonAlertMessage(ctx.core, alert.subject));
      expect(text).toContain("New season found");
      expect(text).toContain("Set up season");
      expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
    });
  });

  it("waits for the league's probes before deciding", async () => {
    await inServer(async (ctx) => {
      startByHand(ctx);
      await ctx.run(Date.UTC(2030, 0, 7, 20));
      const sent = probes(await ctx.run(PROBE_DAY));
      const next = sent.find((one) => one.key.includes(":78:")) as Sent;
      ctx.answer(next, csvOf(NEXT_ROWS), PROBE_DAY);
      seasonTick(ctx.core, s(PROBE_DAY));
      expect(alerts(ctx)).toBe(0);
      for (const one of sent)
        if (one !== next) ctx.answer(one, "", PROBE_DAY, 404);
      seasonTick(ctx.core, s(PROBE_DAY));
      expect(alerts(ctx)).toBe(1);
    });
  });
});

describe("the season read carries each team's logo", () => {
  it("is the emoji id and its link for a team with a logo and null for one without", async () => {
    await inServer(async (ctx) => {
      const teams = () =>
        seasonView(ctx.sql, SEASON, s(NOW), false)?.teams ?? [];
      expect(teams().length).toBeGreaterThan(0);
      expect(teams().map((t) => [t.logo_emoji_id, t.logo])).toEqual(
        teams().map(() => [null, null]),
      );
      ctx.sql.exec(
        "UPDATE teams SET logo_emoji_id = '123456789012345678' WHERE archived_at IS NULL",
      );
      expect(teams().map((t) => [t.logo_emoji_id, t.logo])).toEqual(
        teams().map(() => [
          "123456789012345678",
          "/team-logos/123456789012345678.png",
        ]),
      );
    });
  });
});

describe("start season", () => {
  it("plans no card until a manager starts the season, and starts it once", async () => {
    await inServer(async (ctx) => {
      expect(planGamePosts(ctx.core, s(NOW))).toBe(0);
      expect(ctx.count("SELECT COUNT(*) AS n FROM posts")).toBe(0);
      expect(seasonView(ctx.sql, SEASON, s(NOW), false)?.status).toBe(
        "not-started",
      );
      expect(startByHand(ctx)).toEqual({ started: true });
      expect(startByHand(ctx, NOW + MINUTE)).toEqual({ started: false });
      expect(
        ctx.count(
          "SELECT COUNT(*) AS n FROM team_audit WHERE subject = ?",
          `season:khl:${LEAGUE}:${SEASON}`,
        ),
      ).toBe(1);
      expect(planGamePosts(ctx.core, s(NOW))).toBeGreaterThan(0);
      expect(seasonView(ctx.sql, SEASON, s(NOW), false)?.status).toBe(
        "running",
      );
    });
  });

  it("refuses a player, a season with no games and an archived season", async () => {
    await inServer(async (ctx) => {
      expect(() =>
        seasonAction(
          ctx.sql,
          { manager: false },
          "p",
          { action: "season-start", season: SEASON },
          s(NOW),
        ),
      ).toThrow("Only a manager");
      ctx.sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at) VALUES ('khl', ?, '90', 0)",
        LEAGUE,
      );
      expect(() =>
        seasonAction(
          ctx.sql,
          manager,
          "m",
          { action: "season-start", season: "90" },
          s(NOW),
        ),
      ).toThrow("Link a team");
      ctx.sql.exec(
        "UPDATE league_seasons SET state = 'archived' WHERE season_ref = ?",
        SEASON,
      );
      expect(() => startByHand(ctx)).toThrow("This season is over.");
    });
  });
});

describe("automatic rollover", () => {
  it("starts the next season when Start automatically is on and every team keeps its league id", async () => {
    await inServer(async (ctx) => {
      ctx.settings({ autoRollover: true });
      startByHand(ctx);
      await ctx.run(Date.UTC(2030, 0, 7, 20));
      await probe(ctx, PROBE_DAY);
      seasonTick(ctx.core, s(PROBE_DAY));
      expect(season(ctx, "78")).toMatchObject({
        started_at: s(PROBE_DAY),
        started_by: "auto",
      });
      expect(
        ctx.count(
          "SELECT COUNT(*) AS n FROM team_league_links WHERE season_ref = '78' AND team_id = ? AND league_team_ref = ?",
          ctx.team,
          OURS,
        ),
      ).toBe(1);
      expect(alerts(ctx)).toBe(1);
      expect(
        JSON.stringify(seasonAlertMessage(ctx.core, "season:khl:9941:78")),
      ).toContain("Started automatically");
      // A second tick neither starts nor alerts again.
      seasonTick(ctx.core, s(PROBE_DAY + HOUR));
      expect(alerts(ctx)).toBe(1);
    });
  });

  it("asks a manager when the team's league id is not in the new season", async () => {
    await inServer(async (ctx) => {
      ctx.settings({ autoRollover: true });
      startByHand(ctx);
      await ctx.run(Date.UTC(2030, 0, 7, 20));
      await probe(ctx, PROBE_DAY);
      // The league lists the team under another id in the new season.
      ctx.sql.exec(
        "UPDATE league_teams SET league_team_ref = '990009' WHERE season_ref = '78' AND league_team_ref = ?",
        OURS,
      );
      seasonTick(ctx.core, s(PROBE_DAY));
      expect(season(ctx, "78")?.started_at).toBeNull();
      expect(alerts(ctx)).toBe(1);
    });
  });

  it("asks a manager when a second team does not carry over", async () => {
    await inServer(async (ctx) => {
      ctx.settings({ autoRollover: true });
      const other = new Profiles(ctx.sql).saveTeam({ name: "Rink Rats" });
      ctx.sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES (?, 'khl', ?, ?, '990002', 'm', ?, 'manual')",
        other,
        LEAGUE,
        SEASON,
        s(NOW),
      );
      startByHand(ctx);
      await ctx.run(Date.UTC(2030, 0, 7, 20));
      await probe(ctx, PROBE_DAY);
      seasonTick(ctx.core, s(PROBE_DAY));
      expect(season(ctx, "78")?.started_at).toBeNull();
      expect(
        ctx.count(
          "SELECT COUNT(*) AS n FROM team_league_links WHERE season_ref = '78'",
        ),
      ).toBe(0);
      expect(alerts(ctx)).toBe(1);
    });
  });

  it("asks a manager when Start automatically is off or no season was started by hand", async () => {
    for (const [auto, by] of [
      [false, "m"],
      [true, "auto"],
    ] as const)
      await inServer(async (ctx) => {
        ctx.settings({ autoRollover: auto });
        startByHand(ctx);
        ctx.sql.exec(
          "UPDATE league_seasons SET started_by = ? WHERE season_ref = ?",
          by,
          SEASON,
        );
        await ctx.run(Date.UTC(2030, 0, 7, 20));
        await probe(ctx, PROBE_DAY);
        seasonTick(ctx.core, s(PROBE_DAY));
        expect(season(ctx, "78")?.started_at).toBeNull();
        expect(alerts(ctx)).toBe(1);
      });
  });
});

describe("archive", () => {
  it("archives two weeks after the last game and stops its posts and jobs", async () => {
    await inServer(async (ctx) => {
      startByHand(ctx);
      const last = lastEnd(ctx);
      const games = ctx.sql
        .exec<{ id: string }>(
          "SELECT id FROM games WHERE season_ref = ?",
          SEASON,
        )
        .toArray();
      for (const game of games) {
        ctx.sql.exec(
          "INSERT OR IGNORE INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject) VALUES (?, 'game-card', '1', 0, 0, 0, 'team', ?)",
          `game:${game.id}:card`,
          game.id,
        );
        ctx.sql.exec(
          "INSERT OR IGNORE INTO league_jobs (id, kind, due_at, cls, state, attempts, payload) VALUES (?, 'results', ?, 2, 'due', 0, '{}')",
          `results:${game.id}:x`,
          last + DAY,
        );
      }
      seasonTick(ctx.core, last + 13 * 86_400);
      expect(season(ctx, SEASON)?.state).not.toBe("archived");
      seasonTick(ctx.core, last + 14 * 86_400);
      expect(season(ctx, SEASON)?.state).toBe("archived");
      expect(
        ctx.count(
          "SELECT COUNT(*) AS n FROM games WHERE season_ref = ? AND archived_at IS NULL",
          SEASON,
        ),
      ).toBe(0);
      expect(
        ctx.count(
          "SELECT COUNT(*) AS n FROM posts WHERE kind = 'game-card' AND active = 1",
        ),
      ).toBe(0);
      expect(
        ctx.count(
          "SELECT COUNT(*) AS n FROM league_jobs WHERE id LIKE 'results:%'",
        ),
      ).toBe(0);
      expect(planGamePosts(ctx.core, last + 14 * 86_400)).toBe(0);
      expect(
        seasonView(ctx.sql, SEASON, last + 14 * 86_400, false)?.status,
      ).toBe("archived");
      // A restart's tick changes nothing more.
      const audits = ctx.count("SELECT COUNT(*) AS n FROM team_audit");
      seasonTick(ctx.core, last + 15 * 86_400);
      expect(ctx.count("SELECT COUNT(*) AS n FROM team_audit")).toBe(audits);
    });
  });

  it("archives once the next season has started, but never before the last game", async () => {
    await inServer(async (ctx) => {
      startByHand(ctx);
      const last = lastEnd(ctx);
      ctx.sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, started_at, started_by, discovered_at) VALUES ('khl', ?, '78', ?, 'm', 0)",
        LEAGUE,
        s(NOW),
      );
      seasonTick(ctx.core, last - 60);
      expect(season(ctx, SEASON)?.state).not.toBe("archived");
      seasonTick(ctx.core, last + 60);
      expect(season(ctx, SEASON)?.state).toBe("archived");
    });
  });
});

describe("start season on the team action route", () => {
  const second: Actor = {
    id: "100000000000000299",
    name: "Second",
    roles: ["100000000000000043"],
    permissions: "0",
  };
  async function seeded() {
    await workshop().bootstrap(guildId);
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      sql.exec("DELETE FROM games");
      sql.exec("DELETE FROM league_seasons");
      sql.exec("DELETE FROM team_audit");
      sql.exec(
        "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team')",
      );
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at) VALUES ('khl', ?, ?, 0)",
        LEAGUE,
        SEASON,
      );
      sql.exec(
        "INSERT INTO games (id, team_id, source, starts_at, ends_at, time_zone, local_date, local_time, provider, league_ref, season_ref, created_at, updated_at) VALUES ('sg1', 't1', 'league', ?, ?, 'America/Los_Angeles', '2030-01-15', '19:00', 'khl', ?, ?, 0, 0)",
        s(NOW) + 14 * 86_400,
        s(NOW) + 14 * 86_400 + 3600,
        LEAGUE,
        SEASON,
      );
      const stored = state.storage.kv.get<object>("settings") ?? {};
      state.storage.kv.put("settings", {
        ...stored,
        managerRoleIds: ["100000000000000043"],
        team: { ...DEFAULT_TEAM_SETTINGS },
      });
    });
  }
  const starts = () =>
    runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM team_audit WHERE subject LIKE 'season:%'",
          )
          .one().n,
    );

  it("starts once when two managers press at the same time, and replays a request after a restart", async () => {
    await seeded();
    const body = { action: "season-start", season: SEASON };
    const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
    const [one, two] = await Promise.all([
      workshop().submitTeam(admin, { requestId: a, ...body }),
      workshop().submitTeam(second, { requestId: b, ...body }),
    ]);
    const started = [one, two].map(
      (outcome) =>
        (outcome as { result?: { started?: boolean } }).result?.started,
    );
    expect(started.sort()).toEqual([false, true]);
    expect(await starts()).toBe(1);
    await evictDurableObject(workshop());
    const again = await workshop().submitTeam(admin, {
      requestId: a,
      ...body,
    });
    expect(again).toEqual(one);
    expect(await starts()).toBe(1);
  });

  it("refuses a person who is not a manager", async () => {
    await seeded();
    const outcome = await workshop().submitTeam(
      { id: "100000000000000298", name: "P", roles: [], permissions: "0" },
      {
        requestId: crypto.randomUUID(),
        action: "season-start",
        season: SEASON,
      },
    );
    expect("error" in outcome).toBe(true);
  });
  const submit = (actor: Actor, body: Record<string, unknown>, id?: string) =>
    workshop().submitTeam(actor, {
      requestId: id ?? crypto.randomUUID(),
      season: SEASON,
      ...body,
    });
  const section = (
    actor: Actor,
    values: Record<string, unknown>,
    id?: string,
  ) =>
    workshop().submitSettings(actor, guildId, {
      requestId: id ?? crypto.randomUUID(),
      action: "settings-section",
      section: "alertsChannelId" in values ? "channels" : "teams",
      values,
    });
  const nobody: Actor = {
    id: "100000000000000297",
    name: "P",
    roles: [],
    permissions: "0",
  };
  const audits = () =>
    runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.sql
          .exec<{ n: number }>("SELECT COUNT(*) AS n FROM team_audit")
          .one().n,
    );

  it("refuses a person who is not a manager for every season action", async () => {
    await seeded();
    for (const body of [
      { action: "season-name", name: "Spring" },
      { action: "season-link" },
    ])
      expect("error" in (await submit(nobody, body)), body.action).toBe(true);
    for (const values of [
      { autoRollover: true },
      { alertsChannelId: "100000000000000555" },
    ])
      expect(
        "error" in (await section(nobody, values)),
        Object.keys(values)[0],
      ).toBe(true);
    expect(await audits()).toBe(0);
  });

  it("renames once and replays a duplicate delivery after a restart", async () => {
    await seeded();
    const id = crypto.randomUUID();
    const first = await submit(
      admin,
      { action: "season-name", name: " Spring " },
      id,
    );
    expect("error" in first).toBe(false);
    await evictDurableObject(workshop());
    expect(
      await submit(admin, { action: "season-name", name: " Spring " }, id),
    ).toEqual(first);
    expect(await audits()).toBe(1);
    const view = await workshop().teamSeason(admin, SEASON);
    expect(view).toMatchObject({ name: "Spring" });
  });

  it("saves Start automatically once per delivery and refuses a value that is not on or off", async () => {
    await seeded();
    const id = crypto.randomUUID();
    const first = await section(admin, { autoRollover: true }, id);
    expect("error" in first).toBe(false);
    await evictDurableObject(workshop());
    expect(await section(admin, { autoRollover: true }, id)).toEqual(first);
    expect("error" in (await section(admin, { autoRollover: "yes" }))).toBe(
      true,
    );
  });

  it("links the same teams once, asks for an import, and replays a duplicate delivery", async () => {
    await seeded();
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      sql.exec("DELETE FROM team_league_links");
      sql.exec("DELETE FROM league_teams");
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, started_at, started_by) VALUES ('khl', ?, '76', 0, 1, 'm')",
        LEAGUE,
      );
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', ?, '76', '5', 'm', 1)",
        LEAGUE,
      );
      sql.exec(
        "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, seen_at) VALUES ('khl', ?, ?, '5', 'Harbor', 1)",
        LEAGUE,
        SEASON,
      );
      state.storage.kv.delete("league-replan");
    });
    const replan = () =>
      runInDurableObject(workshop(), (_, state) =>
        state.storage.kv.get("league-replan"),
      );
    const id = crypto.randomUUID();
    const first = await submit(admin, { action: "season-link" }, id);
    expect(first).toMatchObject({ result: { linked: 1 } });
    expect(await replan()).toBeDefined();
    expect(await submit(admin, { action: "season-link" }, id)).toEqual(first);
    expect(await audits()).toBe(1);
  });

  it("says the season is already started on a second press", async () => {
    await seeded();
    await submit(admin, { action: "season-start" });
    expect(await submit(admin, { action: "season-start" })).toMatchObject({
      result: { started: false },
    });
  });

  it("is unreachable while teams are off", async () => {
    await seeded();
    await runInDurableObject(workshop(), (_, state) => {
      turnTeamsOff(state.storage);
    });
    const outcome = await submit(admin, { action: "season-start" });
    expect("error" in outcome).toBe(true);
  });
});
