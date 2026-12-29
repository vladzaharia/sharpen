import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { confirm } from "../src/core/links";
import type { Core } from "../src/core/module";
import { activeLinks } from "../src/team/league/active";
import { raiseSyncFailed } from "../src/team/league/alerts";
import { leagueWake, runLeagueJobs } from "../src/team/league/jobs";
import { stageKey } from "../src/team/league/source";
import { LEAGUE_SOURCES } from "../src/team/league/sources";
import { SOURCE_RUNTIMES } from "../src/team/league/sources/runtimes";
import {
  FORGET_KEY,
  forgetDue,
  KEPT_DONE,
  setTeamSource,
  settleFeed,
} from "../src/team/league/stop";
import { jobStreakKey } from "../src/team/league/sync";
import preview from "./fixtures/khl/g53470_game_53470_preview.html?raw";
import suspensions from "./fixtures/khl/suspensions.html?raw";
import roster from "./fixtures/khl/team_roster.sample.html?raw";
import open from "./fixtures/league-replay/site/schedule-open.csv?raw";
import { admin, workshop } from "./helpers";
import {
  type Delivery,
  HOUR,
  type Snapshot,
  START,
  TEAM,
  Timeline,
  tappedTeamModule,
} from "./helpers/league-timeline";
import { useTeamModule } from "./team-stub";

/**
 * L05a: "no league source" is a state of a team. The tests drive the replay
 * harness (both objects, a fixture league site, a fake clock) through each row
 * of the design's state table (3.2), the stop transaction (3.3) and re-adding a
 * source (3.4).
 */
const deliveries: Delivery[] = [];
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(tappedTeamModule(deliveries));
});
afterAll(() => restore());

const SCHEDULE = "/hlm/schedule_export.asp?season=2132&team=9939";
const SOON = START + 30 * 60 * 1000;
const LATER = START + 48 * HOUR;
let sequence = 0;
const requestId = () =>
  `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`;

type Row = Record<string, SqlStorageValue>;
/** Runs a read or a write in the Workshop's storage. */
const shop = <T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T | Promise<T>,
) =>
  runInDurableObject(workshop(), (_, state) =>
    run(state.storage.sql, state.storage),
  );
const rows = (sql: SqlStorage, query: string, ...bindings: unknown[]) =>
  sql.exec<Row>(query, ...bindings).toArray();
const count = (sql: SqlStorage, query: string, ...bindings: unknown[]) =>
  Number(Object.values(rows(sql, query, ...bindings)[0] ?? {})[0]);

/** The Workshop's league core, as it builds it, with the environment the test asks for. */
const coreOf = (storage: DurableObjectStorage, extra: object = {}) =>
  ({
    storage,
    env: { ...env, ...extra },
    league: {
      guildId: "100000000000000002",
      fetch: "full",
      feed: (provider: string) => env.LEAGUE_FEEDS.getByName(provider),
    },
  }) as unknown as Core;

/** A server with one team linked to the league season, the fixture site serving its schedule and roster. */
async function begin() {
  deliveries.length = 0;
  const t = new Timeline(deliveries);
  t.site.serve(SCHEDULE, open);
  t.site.serve(
    "/team/9939/roster/?season=2132",
    roster.replaceAll("20890", "9939"),
  );
  t.site.serve("/game/53470/preview", preview);
  await t.link({ leagueRef: "9941", seasonRef: "2132", teamRef: "9939" });
  return t;
}

/** Jumps to just before `end`: alarms due in between run once, as after a long gap, instead of every hour. */
function settleAt(t: Timeline, end: number) {
  if (Date.now() < end - 2 * HOUR) vi.setSystemTime(end - 2 * HOUR);
  return t.settle(end);
}

const stop = (id = requestId()) =>
  workshop().teamLeagueStop(admin, { teamId: TEAM, requestId: id });
const choose = (source: string, id = requestId()) =>
  workshop().teamLeagueSourceSet(admin, {
    teamId: TEAM,
    source,
    requestId: id,
  });

/** A snapshot without what a snapshot drains: the step's name, Discord calls, requests made and deliveries seen. */
const quiet = (snapshot: Snapshot) => ({
  ...snapshot,
  step: "",
  discord: [],
  feed: { ...snapshot.feed, fetched: [], unrouted: [], delivered: [] },
});

/** The jobs, without the done markers a stop keeps so the same source chosen again does not run them twice (3.4). */
const jobsOf = (sql: SqlStorage) =>
  rows(
    sql,
    `SELECT id, state FROM league_jobs WHERE NOT (state = 'done' AND ${KEPT_DONE}) ORDER BY id`,
  );
const wake = () =>
  shop((_, storage) => leagueWake(coreOf(storage), Date.now()));

/** What a team with no active link must leave: no job, no request to the site, no Discord call, no alert, no due time. */
async function expectQuiet(t: Timeline) {
  await t.settle(LATER);
  const snapshot = await t.snapshot("quiet");
  expect(await shop((sql) => jobsOf(sql))).toEqual([]);
  expect(snapshot.feed.fetched).toEqual([]);
  expect(snapshot.feed.queue).toEqual([]);
  // Only the harness's own member sync reads from Discord; nothing is posted.
  expect(snapshot.discord.filter((call) => !call.startsWith("GET"))).toEqual(
    [],
  );
  expect(snapshot.alerts.filter((alert) => alert.active)).toEqual([]);
  expect(await wake()).toEqual([]);
  expect(await t.syncNow(requestId())).toHaveProperty("error");
}

describe("the state table (3.2)", () => {
  it("no row: nothing is planned, fetched or raised, and Sync now is refused", async () => {
    const t = await begin();
    await shop((sql) => sql.exec("DELETE FROM team_league_sources"));
    await expectQuiet(t);
  });

  it("None: nothing is planned, fetched or raised, and Sync now is refused", async () => {
    const t = await begin();
    await shop((sql) =>
      sql.exec("UPDATE team_league_sources SET source = 'none'"),
    );
    await expectQuiet(t);
  });

  it("source set, no link yet: nothing is planned, fetched or raised", async () => {
    const t = await begin();
    await shop((sql) => sql.exec("DELETE FROM team_league_links"));
    expect(
      await shop((sql) =>
        count(
          sql,
          "SELECT COUNT(*) FROM team_league_sources WHERE source = 'khl'",
        ),
      ),
    ).toBe(1);
    await expectQuiet(t);
  });

  it("a link of another provider than the team's source is not active", async () => {
    const t = await begin();
    await shop((sql) =>
      sql.exec("UPDATE team_league_sources SET source = 'ical'"),
    );
    await shop((_, storage) =>
      expect(activeLinks(coreOf(storage))).toEqual([]),
    );
    await expectQuiet(t);
  });

  it("a link in conflict is not active", async () => {
    const t = await begin();
    await shop((sql) =>
      sql.exec("UPDATE team_league_links SET conflict = 'other'"),
    );
    await expectQuiet(t);
  });

  it("active: jobs are planned, the site is asked, a due time is set and Sync now is accepted", async () => {
    const t = await begin();
    expect(await wake()).not.toEqual([]);
    await t.settle(SOON);
    const snapshot = await t.snapshot("active");
    expect(snapshot.jobs.length).toBeGreaterThan(0);
    expect(snapshot.feed.fetched.length).toBeGreaterThan(0);
    await shop((_, storage) =>
      expect(activeLinks(coreOf(storage)).map((l) => l.team_id)).toEqual([
        TEAM,
      ]),
    );
    expect(await t.syncNow(requestId())).toHaveProperty("result");
  });

  it("source switched off: no job is planned or run, the rows stay, the due time is gone", async () => {
    const t = await begin();
    await t.tick(SOON);
    const before = await shop((sql) => jobsOf(sql));
    expect(before.length).toBeGreaterThan(0);
    await shop(async (sql, storage) => {
      const off = coreOf(storage, { LEAGUE_SOURCES_OFF: " KHL " });
      expect(activeLinks(off)).toEqual([]);
      expect(leagueWake(off, Date.now())).toEqual([]);
      sql.exec("DELETE FROM league_jobs WHERE state = 'due'");
      const kept = jobsOf(sql);
      await runLeagueJobs(off, Date.now() + 5 * HOUR);
      expect(jobsOf(sql)).toEqual(kept);
    });
    // Switched on again, the same link is active again.
    await shop((_, storage) =>
      expect(activeLinks(coreOf(storage))).toHaveLength(1),
    );
  });
});

describe("stopping a team (3.3)", () => {
  /** The team has synced a while: requests queued in the feed, jobs waiting, and what a failure and a review leave. */
  async function busy() {
    const t = await begin();
    expect(await t.tick(SOON)).toBe(true);
    await shop((sql, storage) => {
      expect(
        count(sql, "SELECT COUNT(*) FROM league_jobs WHERE state = 'waiting'"),
      ).toBeGreaterThan(0);
      storage.kv.put(`league-fail:${TEAM}:schedule`, 3);
      storage.kv.put("league-sync-now:t1", { day: "x", count: 1, at: 1 });
      raiseSyncFailed(coreOf(storage), TEAM, Math.floor(Date.now() / 1000));
      sql.exec(
        "INSERT INTO league_review (id, team_id, kind, subject, field, detail, created_at, updated_at) VALUES ('r1', ?, 'missing', 'game-1', '', '{}', 1, 1)",
        TEAM,
      );
    });
    return t;
  }

  it("deletes the jobs, forgets the queue, clears the memory, resolves the alert and closes the reviews", async () => {
    const t = await busy();
    expect((await t.snapshot("before")).feed.queue.length).toBeGreaterThan(0);
    expect(await stop()).toEqual({ result: { changed: true } });
    await shop((sql, storage) => {
      expect(jobsOf(sql)).toEqual([]);
      expect(rows(sql, "SELECT source FROM team_league_sources")).toEqual([
        { source: "none" },
      ]);
      expect([...storage.kv.list({ prefix: "league-fail:" })]).toEqual([]);
      expect(storage.kv.get("league-sync-now:t1")).toBeUndefined();
      expect(storage.kv.get("league-forget")).toBeUndefined();
      expect(
        rows(
          sql,
          "SELECT active FROM posts WHERE subject = ?",
          `failed:${TEAM}`,
        ),
      ).toEqual([{ active: 0 }]);
      expect(
        rows(sql, "SELECT decision, decided_by FROM league_review"),
      ).toEqual([{ decision: "closed", decided_by: "source-change" }]);
      // The links stay (3.4).
      expect(count(sql, "SELECT COUNT(*) FROM team_league_links")).toBe(1);
    });
    expect((await t.snapshot("after")).feed.queue).toEqual([]);
    await expectQuiet(t);
  });

  it("is atomic: a failure in the middle leaves nothing half-stopped", async () => {
    await busy();
    const before = await shop((sql, storage) => ({
      jobs: jobsOf(sql),
      kv: [...storage.kv.list({ prefix: "league" })],
      posts: rows(sql, "SELECT id, active FROM posts ORDER BY id"),
    }));
    await shop((sql) =>
      sql.exec(
        "CREATE TRIGGER boom BEFORE UPDATE ON league_review BEGIN SELECT RAISE(ABORT, 'boom'); END",
      ),
    );
    await shop((_, storage) =>
      expect(() =>
        setTeamSource(coreOf(storage), TEAM, "none", "test", 1),
      ).toThrow("boom"),
    );
    const after = await shop((sql, storage) => ({
      jobs: jobsOf(sql),
      kv: [...storage.kv.list({ prefix: "league" })],
      posts: rows(sql, "SELECT id, active FROM posts ORDER BY id"),
    }));
    expect(after).toEqual(before);
    await shop((sql) => {
      expect(rows(sql, "SELECT source FROM team_league_sources")).toEqual([
        { source: "khl" },
      ]);
      expect(rows(sql, "SELECT decision FROM league_review")).toEqual([
        { decision: null },
      ]);
      sql.exec("DROP TRIGGER boom");
    });
    expect(await stop()).toEqual({ result: { changed: true } });
    expect(await shop((sql) => jobsOf(sql))).toEqual([]);
  });

  it("changes nothing when the request arrives again, or a second stop follows", async () => {
    const t = await busy();
    const id = requestId();
    const first = await stop(id);
    expect(first).toEqual({ result: { changed: true } });
    const once = await t.snapshot("once");
    expect(await stop(id)).toEqual(first);
    expect(await stop()).toEqual({ result: { changed: false } });
    expect(quiet(await t.snapshot("twice"))).toEqual(quiet(once));
  });

  it("ignores a delivery that arrives after the stop", async () => {
    const t = await begin();
    await t.settle(SOON);
    expect(deliveries.length).toBeGreaterThan(0);
    await stop();
    const once = await t.snapshot("once");
    await t.redeliver([...deliveries]);
    expect(quiet(await t.snapshot("again"))).toEqual(quiet(once));
    await expectQuiet(t);
  });

  it("is refused for anyone but a manager, and for an unknown team or source", async () => {
    await begin();
    const member = {
      id: "100000000000000099",
      name: "Member",
      roles: [],
      permissions: "0",
    };
    expect(
      await workshop().teamLeagueStop(member, {
        teamId: TEAM,
        requestId: requestId(),
      }),
    ).toEqual({ error: "Only a manager can change this." });
    expect(
      await workshop().teamLeagueStop(admin, {
        teamId: "nope",
        requestId: requestId(),
      }),
    ).toEqual({ error: "Team not found." });
    expect(await choose("nowhere")).toEqual({ error: "Choose a league." });
    expect(await shop((sql) => jobsOf(sql))).toEqual([]);
  });

  it("survives a restart between the commit and the feed being told", async () => {
    const t = await busy();
    // The commit alone: the Workshop stops before it tells the feed.
    await shop((_, storage) =>
      setTeamSource(
        coreOf(storage),
        TEAM,
        "none",
        "test",
        Math.floor(Date.now() / 1000),
      ),
    );
    expect((await t.snapshot("committed")).feed.queue.length).toBeGreaterThan(
      0,
    );
    await t.restart();
    // The pending work is due at once; the next tick tells the feed before it sends anything.
    expect(await wake()).not.toEqual([]);
    await runDurableObjectAlarm(workshop());
    expect((await t.snapshot("told")).feed.queue).toEqual([]);
    await t.settle(LATER);
    const after = await t.snapshot("after");
    expect(after.feed.queue).toEqual([]);
    expect(after.feed.fetched).toEqual([]);
    expect(after.jobs).toEqual([]);
    expect(after.kv["league-forget"]).toBeUndefined();
    expect(await wake()).toEqual([]);
  });

  it("refuses Sync now the moment the team stops, and a Sync now before it leaves nothing", async () => {
    const t = await busy();
    expect(await t.syncNow(requestId())).toHaveProperty("result");
    await stop();
    expect(await t.syncNow(requestId())).toHaveProperty("error");
    await expectQuiet(t);
  });

  it("hands a league-wide job to another team that serves the league", async () => {
    const t = await begin();
    await shop((sql) => {
      sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Other')");
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t2', 'khl', '9941', '2132', '1', 'm', 1)",
      );
    });
    await t.settle(SOON);
    const wide = await shop((sql) =>
      rows(
        sql,
        "SELECT id FROM league_jobs WHERE team_id = ? AND kind IN ('logo', 'suspensions', 'restricted-list', 'rules-file')",
        TEAM,
      ),
    );
    expect(wide.length).toBeGreaterThan(0);
    await stop();
    await shop((sql) => {
      expect(
        count(
          sql,
          `SELECT COUNT(*) FROM league_jobs WHERE team_id = ? AND NOT (state = 'done' AND ${KEPT_DONE})`,
          TEAM,
        ),
      ).toBe(0);
      for (const { id } of wide)
        expect(
          rows(
            sql,
            "SELECT team_id FROM league_jobs WHERE id = ?",
            id as string,
          ),
        ).toEqual([{ team_id: "t2" }]);
    });
  });
});

describe("choosing the source again (3.4)", () => {
  it("resumes from the kept link without a second game, player or link", async () => {
    const t = await begin();
    await t.settle(SOON);
    const sizes = (sql: SqlStorage) => ({
      games: count(sql, "SELECT COUNT(*) FROM games"),
      refs: count(sql, "SELECT COUNT(DISTINCT game_ref) FROM games"),
      leaguePlayers: count(sql, "SELECT COUNT(*) FROM league_players"),
      roster: count(sql, "SELECT COUNT(*) FROM league_roster"),
      people: count(sql, "SELECT COUNT(*) FROM people"),
      links: count(sql, "SELECT COUNT(*) FROM team_league_links"),
    });
    const before = await shop((sql) => sizes(sql));
    expect(before.games).toBeGreaterThan(0);
    expect(before.leaguePlayers).toBeGreaterThan(0);
    await stop();
    await t.settle(LATER);
    expect(await shop((sql) => sizes(sql))).toEqual(before);
    const markers = (sql: SqlStorage) =>
      rows(
        sql,
        `SELECT id, updated_at FROM league_jobs WHERE state = 'done' AND ${KEPT_DONE} ORDER BY id`,
      );
    const kept = await shop((sql) => markers(sql));
    expect(
      kept.some((row) => String(row.id).startsWith("season-import:")),
    ).toBe(true);
    const imports = (sql: SqlStorage) =>
      count(
        sql,
        "SELECT COUNT(*) FROM league_sync_log WHERE outcome = 'applied' AND (job_id GLOB 'season-import:*' OR job_id GLOB 'suspensions:*:first:*')",
      );
    const ran = await shop((sql) => imports(sql));
    expect(await choose("khl")).toEqual({ result: { changed: true } });
    expect(await wake()).not.toEqual([]);
    await t.snapshot("drop");
    await settleAt(t, LATER + 24 * HOUR);
    const snapshot = await t.snapshot("again");
    expect(snapshot.feed.fetched).toContain(SCHEDULE);
    expect(await shop((sql) => sizes(sql))).toEqual(before);
    // A done import or first suspensions read-back is not run again.
    expect(await shop((sql) => markers(sql))).toEqual(kept);
    expect(await shop((sql) => imports(sql))).toBe(ran);
  });

  it("a team with no row takes the source of the league it is linked to", async () => {
    const t = await begin();
    await shop((sql) => {
      sql.exec("DELETE FROM team_league_links");
      sql.exec("DELETE FROM team_league_sources");
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '9941', '2132', '9939', 'm', 2)",
        TEAM,
      );
      expect(
        rows(sql, "SELECT source, set_by FROM team_league_sources"),
      ).toEqual([{ source: "khl", set_by: "m" }]);
    });
    await t.settle(SOON);
    expect((await t.snapshot("linked")).jobs.length).toBeGreaterThan(0);
  });
});

describe("review fixes (L05a)", () => {
  it("a stop of a team whose stored source is not registered leaves nothing for the alarm", async () => {
    const t = await begin();
    await shop((sql) => {
      sql.exec("UPDATE team_league_links SET provider = 'oldprov'");
      sql.exec("UPDATE team_league_sources SET source = 'oldprov'");
    });
    expect(await stop()).toEqual({ result: { changed: true } });
    // A record left by an older build names it anyway: the tick drops it.
    await shop((_, storage) =>
      storage.kv.put(FORGET_KEY, {
        keys: { oldprov: ["k"] },
        off: ["oldprov"],
      }),
    );
    await runDurableObjectAlarm(workshop());
    await shop((_, storage) =>
      expect(storage.kv.get(FORGET_KEY)).toBeUndefined(),
    );
    expect(await wake()).toEqual([]);
    await expectQuiet(t);
  });

  it("a feed that fails after the stop keeps the work and backs off instead of waking at once", async () => {
    await begin();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await shop(async (_, storage) => {
      storage.kv.put(FORGET_KEY, { keys: { khl: ["k1"] }, off: [] });
      const broken = {
        ...coreOf(storage),
        league: {
          guildId: "100000000000000002",
          fetch: "full",
          feed: () => ({
            forget: () => Promise.reject(new Error("down")),
            scope: () => Promise.reject(new Error("down")),
          }),
        },
      } as unknown as Core;
      const now = Date.now();
      await settleFeed(broken, now);
      const pending = storage.kv.get<{
        keys: object;
        tries: number;
        at: number;
      }>(FORGET_KEY);
      expect(pending?.keys).toEqual({ khl: ["k1"] });
      expect(pending?.tries).toBe(1);
      expect(pending?.at).toBeGreaterThan(now);
      expect(forgetDue(coreOf(storage), now)).toBe(pending?.at);
      // Not due yet: a second call before the backoff asks nothing.
      await settleFeed(broken, now + 1);
      expect(storage.kv.get<{ tries: number }>(FORGET_KEY)?.tries).toBe(1);
      await settleFeed(coreOf(storage), (pending?.at ?? 0) + 1);
      expect(storage.kv.get(FORGET_KEY)).toBeUndefined();
    });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("keeps the pages that a film, auto-scout or season numbers wait for", async () => {
    await begin();
    await shop(async (sql, storage) => {
      sql.exec(
        "INSERT INTO hone_sheet_asks(job,key,ask) VALUES('v','a-film','{}')",
      );
      storage.kv.put("hone-scout:sheet:a-scout", []);
      sql.exec(
        "INSERT INTO hone_saved_sheets(provider,league_ref,season_ref,game_ref,key,tries,next_at) VALUES('khl','9941','2132','2132/9939','numbers',1,0)",
      );
      storage.kv.put(FORGET_KEY, {
        keys: { khl: ["alone", "a-film", "a-scout", "numbers"] },
        off: [],
      });
      const forgotten: string[] = [];
      const core = {
        ...coreOf(storage),
        league: {
          guildId: "100000000000000002",
          fetch: "full",
          feed: () => ({
            forget: async (_: string, keys: string[]) => {
              forgotten.push(...keys);
            },
          }),
        },
      } as unknown as Core;
      await settleFeed(core);
      expect(forgotten).toEqual(["alone"]);
    });
  });

  it("a link stored for a stopped team by an older path leaves it stopped", async () => {
    const t = await begin();
    await stop();
    await shop((sql) =>
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '9941', '2140', '9939', 'm', 3)",
        TEAM,
      ),
    );
    expect(
      await shop((sql) => rows(sql, "SELECT source FROM team_league_sources")),
    ).toEqual([{ source: "none" }]);
    await expectQuiet(t);
  });

  it("a team created on the server has no source", async () => {
    await begin();
    await shop((sql) => {
      sql.exec("INSERT INTO teams (id, name) VALUES ('t9', 'New')");
      expect(
        count(
          sql,
          "SELECT COUNT(*) FROM team_league_sources WHERE team_id = 't9'",
        ),
      ).toBe(0);
    });
  });

  describe("with a source whose links name their own host", () => {
    const sources = LEAGUE_SOURCES as unknown as Record<string, unknown>;
    const runtimes = SOURCE_RUNTIMES as unknown as Record<string, unknown>;
    beforeAll(() => {
      sources.cal = {
        ...LEAGUE_SOURCES.khl,
        id: "cal",
        link: "calendar-url",
        hosts: { perLink: true },
      };
      // A registered runtime too, so the source filter alone cannot hide a link of the wrong provider.
      runtimes.cal = { ...SOURCE_RUNTIMES.khl, id: "cal" };
    });
    afterAll(() => {
      delete sources.cal;
      delete runtimes.cal;
    });

    it("only a server administrator may choose it; a manager may still stop", async () => {
      await begin();
      const manager = {
        id: "100000000000000098",
        name: "Manager",
        roles: ["300000000000000001"],
        permissions: "0",
      };
      await shop((_, storage) => {
        const settings =
          storage.kv.get<Record<string, unknown>>("settings") ?? {};
        storage.kv.put("settings", {
          ...settings,
          managerRoleIds: ["300000000000000001"],
        });
      });
      expect(
        await workshop().teamLeagueSourceSet(manager, {
          teamId: TEAM,
          source: "cal",
          requestId: requestId(),
        }),
      ).toEqual({ error: "Only a server administrator can change this." });
      expect(await choose("cal")).toEqual({ result: { changed: true } });
      expect(
        await workshop().teamLeagueStop(manager, {
          teamId: TEAM,
          requestId: requestId(),
        }),
      ).toEqual({
        result: { changed: true },
      });
    });

    it("is refused while Team management is off, and changes nothing", async () => {
      await begin();
      await shop((_, storage) =>
        storage.kv.put("modules", { team: { on: false, at: 0, by: "test" } }),
      );
      expect(await choose("cal")).toEqual({ error: "Teams are off." });
      expect(await stop()).toEqual({ error: "Teams are off." });
      await shop((sql) => {
        expect(
          sql.exec("SELECT source FROM team_league_sources").toArray(),
        ).not.toContainEqual({ source: "cal" });
      });
    });

    it("a link of another registered source than the team's is not active", async () => {
      await begin();
      await shop((sql, storage) => {
        sql.exec("UPDATE team_league_sources SET source = 'cal'");
        expect(activeLinks(coreOf(storage))).toEqual([]);
      });
    });

    it("a link is active when its provider is its team's registered source", async () => {
      await begin();
      await shop((sql, storage) => {
        sql.exec("UPDATE team_league_links SET provider = 'cal'");
        sql.exec("UPDATE team_league_sources SET source = 'cal'");
        expect(activeLinks(coreOf(storage)).map((l) => l.provider)).toEqual([
          "cal",
        ]);
      });
    });
  });
});

/** A second team of the same server, linked to a team of the same league season. */
const addTeam = (id: string, teamRef: string, source = true) =>
  shop((sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES (?, ?)", id, `Team ${id}`);
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '9941', '2132', ?, 'm', 1)",
      id,
      teamRef,
    );
    if (!source)
      sql.exec("DELETE FROM team_league_sources WHERE team_id = ?", id);
  });
const stopTeam = (teamId: string) =>
  workshop().teamLeagueStop(admin, { teamId, requestId: requestId() });
const WIDE = "('logo', 'suspensions', 'restricted-list', 'rules-file')";

describe("what a stopped team no longer shows (3.2)", () => {
  it("the League page lists an active team and not a stopped one", async () => {
    await begin();
    await t1Syncing();
    expect(
      (await workshop().teamLeague(admin))?.teams.map((team) => team.id),
    ).toEqual([TEAM]);
    await stop();
    // Nothing follows a league any more: the page has nothing to read.
    expect(await workshop().teamLeague(admin)).toBeNull();
  });

  async function t1Syncing() {
    await shop((_, storage) =>
      expect(activeLinks(coreOf(storage)).map((l) => l.team_id)).toEqual([
        TEAM,
      ]),
    );
  }
});

describe("the League page carries each team's logo", () => {
  it("is the emoji id for a team with a logo and null for one without", async () => {
    await begin();
    await addTeam("t2", "1");
    await shop((sql) =>
      sql.exec(
        "UPDATE teams SET logo_emoji_id = '123456789012345678' WHERE id = 't2'",
      ),
    );
    const teams = (await workshop().teamLeague(admin))?.teams ?? [];
    expect(
      Object.fromEntries(teams.map((team) => [team.id, team.logo_emoji_id])),
    ).toEqual({ [TEAM]: null, t2: "123456789012345678" });
  });
});

describe("a stopped team beside an active one in the same league (3.3)", () => {
  /** t1 is imported; t2 is the league's other team, linked, imported and then stopped. */
  async function pair() {
    const t = await begin();
    await t.settle(SOON);
    const orcas = await shop((sql) =>
      String(
        rows(
          sql,
          "SELECT league_team_ref FROM league_teams WHERE name = 'Orcas' AND season_ref = '2132'",
        )[0]?.league_team_ref,
      ),
    );
    expect(orcas).not.toBe("undefined");
    await addTeam("t2", orcas);
    await stopTeam("t2");
    return t;
  }
  const ofT2 = (sql: SqlStorage) => ({
    games: count(sql, "SELECT COUNT(*) FROM games WHERE team_id = 't2'"),
    reviews: count(
      sql,
      "SELECT COUNT(*) FROM league_review WHERE team_id = 't2' AND decision IS NULL",
    ),
    suspensions: count(
      sql,
      "SELECT COUNT(*) FROM suspensions WHERE team_id = 't2'",
    ),
    jobs: count(sql, "SELECT COUNT(*) FROM league_jobs WHERE team_id = 't2'"),
    log: count(
      sql,
      "SELECT COUNT(*) FROM league_sync_log WHERE team_id = 't2'",
    ),
  });

  // One test per stretch of the league's days: both reach the same alarms in the same order, and each starts from its own pair.
  for (const [days, label] of [
    [3, "three days"],
    [9, "nine days"],
  ] as const)
    it(`a run for the active team writes no game, review, suspension or job for the stopped one, ${label} on`, async () => {
      const t = await pair();
      const before = await shop((sql) => ofT2(sql));
      // The league plays on: the schedule changes, a game is missing and another is new.
      t.site.serve(SCHEDULE, open.split("\n").slice(0, 2).join("\n"));
      // Jump to the last day: alarms due in between run once, as after a long gap, instead of every hour.
      const end = LATER + days * 24 * HOUR;
      vi.setSystemTime(end - 24 * HOUR);
      await t.settle(end);
      expect(
        await shop((sql) =>
          count(sql, "SELECT COUNT(*) FROM games WHERE team_id = 't1'"),
        ),
      ).toBeGreaterThan(0);
      expect(await shop((sql) => ofT2(sql))).toEqual(before);
      expect(before).toEqual({
        games: 0,
        reviews: 0,
        suspensions: 0,
        jobs: 0,
        log: 0,
      });
    });

  it("drops a response delivered after the stop for a request sent before it", async () => {
    const t = await begin();
    await t.settle(SOON);
    await t.tick(LATER);
    const waiting = await shop((sql) =>
      rows(sql, "SELECT id FROM league_jobs WHERE state = 'waiting'").map(
        (row) => String(row.id),
      ),
    );
    expect(waiting.length).toBeGreaterThan(0);
    await stop();
    const settled = await t.snapshot("stopped");
    const late = deliveries.filter((delivery) => delivery.response);
    const [first] = late;
    if (!first) throw new Error("No delivery was recorded.");
    for (const id of waiting)
      await workshop().leagueResponse(id, structuredClone(first.response));
    await t.redeliver([...late]);
    expect(quiet(await t.snapshot("late"))).toEqual(quiet(settled));
  });
});

describe("what a stop forgets and hands on (3.3)", () => {
  const stageOf = (sql: SqlStorage) =>
    rows(
      sql,
      "SELECT DISTINCT provider, league_ref, game_ref FROM games WHERE team_id = 't1' AND game_ref IS NOT NULL",
    ).map((row) =>
      stageKey(
        String(row.provider),
        String(row.league_ref),
        String(row.game_ref),
      ),
    );

  it("deletes the staging keys of the team's games and the streak keys of its deleted jobs", async () => {
    const t = await begin();
    await t.tick(SOON);
    await shop((sql) =>
      sql.exec(
        "INSERT INTO games (id, team_id, opponent, starts_at, ends_at, provider, league_ref, season_ref, game_ref, time_zone, local_date, local_time, source, created_at, updated_at) VALUES ('gs', 't1', 'X', 100, 200, 'khl', '9941', '2132', 'staged', 'America/Los_Angeles', '1970-01-01', '00:00', 'league', 0, 0)",
      ),
    );
    const keys = await shop((sql, storage) => {
      const stages = stageOf(sql);
      expect(stages.length).toBeGreaterThan(0);
      const job = String(
        rows(
          sql,
          `SELECT id FROM league_jobs WHERE team_id = 't1' AND state <> 'done' AND kind NOT IN ${WIDE} LIMIT 1`,
        )[0]?.id,
      );
      for (const key of stages) storage.kv.put(key as string, { page: 1 });
      storage.kv.put(jobStreakKey(job), 2);
      return { stages: stages as string[], streak: jobStreakKey(job) };
    });
    expect(keys.streak).toMatch(/^league-fail:job:/);
    await shop((_, storage) => {
      for (const key of [...keys.stages, keys.streak])
        expect(storage.kv.get(key)).toBeDefined();
    });
    await stop();
    await shop((_, storage) => {
      for (const key of [...keys.stages, keys.streak])
        expect(storage.kv.get(key)).toBeUndefined();
    });
  });

  it("keeps the staging key of a game another active team still reads", async () => {
    await begin();
    await shop((sql, storage) => {
      sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Other')");
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t2', 'khl', '9941', '2132', '1', 'm', 1)",
      );
      for (const team of [TEAM, "t2"])
        sql.exec(
          "INSERT INTO games (id, team_id, opponent, starts_at, ends_at, provider, league_ref, season_ref, game_ref, time_zone, local_date, local_time, source, created_at, updated_at) VALUES (?, ?, 'X', 100, 200, 'khl', '9941', '2132', 'shared', 'America/Los_Angeles', '1970-01-01', '00:00', 'league', 0, 0)",
          `g-${team}`,
          team,
        );
      storage.kv.put(stageKey("khl", "9941", "shared") as string, { page: 1 });
    });
    await stop();
    await shop((_, storage) =>
      expect(
        storage.kv.get(stageKey("khl", "9941", "shared") as string),
      ).toBeDefined(),
    );
  });

  it("reassigns a league-wide job to another active team of the league and keeps its state", async () => {
    const t = await begin();
    await addTeam("t2", "1");
    await t.settle(SOON);
    const wide = await shop((sql) =>
      rows(
        sql,
        `SELECT id, state FROM league_jobs WHERE team_id = 't1' AND kind IN ${WIDE} ORDER BY id`,
      ),
    );
    expect(wide.length).toBeGreaterThan(0);
    await stop();
    await shop((sql) => {
      const now = rows(
        sql,
        `SELECT id, state, team_id FROM league_jobs WHERE id IN (${wide.map(() => "?").join(",")}) ORDER BY id`,
        ...wide.map((row) => row.id),
      );
      expect(now.map((row) => row.team_id)).toEqual(wide.map(() => "t2"));
      expect(now.map((row) => row.state)).toEqual(wide.map((row) => row.state));
    });
  });

  it("deletes a league-wide job when no other team serves the league", async () => {
    const t = await begin();
    await addTeam("t2", "1");
    await t.settle(SOON);
    // The other team leaves first; its league-wide jobs pass to t1, who is then the only one left.
    await stopTeam("t2");
    const wide = await shop((sql) =>
      rows(
        sql,
        `SELECT id FROM league_jobs WHERE team_id = 't1' AND kind IN ${WIDE} AND state <> 'done'`,
      ).map((row) => String(row.id)),
    );
    expect(wide.length).toBeGreaterThan(0);
    await stop();
    await shop((sql) =>
      expect(
        count(
          sql,
          `SELECT COUNT(*) FROM league_jobs WHERE id IN (${wide.map(() => "?").join(",")})`,
          ...wide,
        ),
      ).toBe(0),
    );
  });

  it("leaves suspension rows as they are and reads no new ones", async () => {
    const t = await begin();
    await t.settle(SOON);
    await shop((sql) => {
      sql.exec("INSERT INTO people (id, name) VALUES ('p9', 'Kim')");
      sql.exec(
        "INSERT INTO suspensions (id, person_id, provider, league_ref, team_id, source, league_key, state, on_date, games, entered_by, created_at) VALUES ('s9', 'p9', 'khl', '9941', 't1', 'league', 'k9', 'active', '2030-01-01', 2, 'test', 0)",
      );
      sql.exec(
        "INSERT INTO league_suspension_rows (provider, league_ref, league_key, player_ref, league_team_ref, season_ref, on_date, games, first_seen, last_seen) VALUES ('khl', '9941', 'k9', '77', '9939', '2132', '2030-01-01', 2, 1, 1)",
      );
    });
    const state = (sql: SqlStorage) => ({
      suspensions: rows(sql, "SELECT * FROM suspensions ORDER BY id"),
      read: rows(
        sql,
        "SELECT * FROM league_suspension_rows ORDER BY league_key",
      ),
      jobs: count(
        sql,
        "SELECT COUNT(*) FROM league_jobs WHERE kind = 'suspensions'",
      ),
    });
    await stop();
    const stopped = await shop((sql) => state(sql));
    expect(stopped.suspensions).toHaveLength(1);
    expect(stopped.read).toHaveLength(1);
    expect(stopped.jobs).toBe(0);
    await settleAt(t, LATER + 3 * 24 * HOUR);
    expect(await shop((sql) => state(sql))).toEqual(stopped);
  });
});

describe("the feed is told once after a stop during a request (3.3)", () => {
  /** A Workshop core whose feed stops the team the first time it is asked for a request, and counts what it is told to forget. */
  const stopping = (storage: DurableObjectStorage, told: string[][]) => {
    const core = coreOf(storage);
    let stopped = false;
    const league = core.league as unknown as {
      feed: (provider: string) => unknown;
    };
    const real = league.feed;
    league.feed = (provider: string) => {
      const feed = real(provider) as {
        request: (...args: unknown[]) => Promise<unknown>;
        forget: (guild: string, keys: string[]) => Promise<void>;
      };
      return new Proxy(feed, {
        get: (target, name) =>
          name === "request"
            ? async (...args: unknown[]) => {
                const result = await target.request(...args);
                if (!stopped) {
                  stopped = true;
                  setTeamSource(core, TEAM, "none", "test", 1);
                }
                return result;
              }
            : name === "forget"
              ? (guild: string, keys: string[]) => {
                  told.push(keys);
                  return target.forget(guild, keys);
                }
              : (...args: unknown[]) =>
                  (
                    target as unknown as Record<
                      string,
                      (...args: unknown[]) => unknown
                    >
                  )[name as string]?.(...args),
      });
    };
    return core;
  };

  it("tells the feed to drop the request in the tick that stopped the team, and nothing once it is settled", async () => {
    const t = await begin();
    const told: string[][] = [];
    await shop(async (_, storage) => {
      const core = stopping(storage, told);
      await runLeagueJobs(core, SOON);
      const first = told.length;
      expect(first).toBeGreaterThan(0);
      // The stop left the request's key pending and the tick's own settle told the feed: once, with nothing pending.
      expect(told.flat().length).toBe(
        told.flat().filter((k, i, all) => all.indexOf(k) === i).length,
      );
      expect(storage.kv.get(FORGET_KEY)).toBeUndefined();
      await runLeagueJobs(core, SOON + 1000);
      const settled = told.length;
      expect(settled).toBe(first);
      await runLeagueJobs(core, SOON + 2000);
      await runLeagueJobs(core, SOON + 3000);
      expect(told.length).toBe(settled);
    });
    // Nothing the stopped team asked for is left to send.
    const after = await t.snapshot("after");
    expect(after.feed.queue).toEqual([]);
    await t.settle(LATER);
    expect((await t.snapshot("later")).feed.fetched).toEqual([]);
  });

  it("a duplicate alarm tells the feed nothing more", async () => {
    const t = await begin();
    const told: string[][] = [];
    await shop(async (_, storage) => {
      await runLeagueJobs(stopping(storage, told), SOON);
    });
    const first = told.length;
    expect(first).toBeGreaterThan(0);
    await runDurableObjectAlarm(workshop());
    await runDurableObjectAlarm(workshop());
    expect((await t.snapshot("again")).feed.queue).toEqual([]);
    expect(told.length).toBe(first);
  });
});

describe("choosing the source of a stopped team again (3.4)", () => {
  const sizes = (sql: SqlStorage) => ({
    games: count(sql, "SELECT COUNT(*) FROM games"),
    leaguePlayers: count(sql, "SELECT COUNT(*) FROM league_players"),
    roster: count(sql, "SELECT COUNT(*) FROM league_roster"),
    people: count(sql, "SELECT COUNT(*) FROM people"),
    imports: count(
      sql,
      "SELECT COUNT(*) FROM league_sync_log WHERE outcome = 'applied' AND job_id GLOB 'season-import:*:2132:*'",
    ),
  });

  async function stopped() {
    const t = await begin();
    t.site.serve("/suspensions/?page=1", suspensions);
    await t.settle(SOON);
    const before = await shop((sql) => sizes(sql));
    expect(before.games).toBeGreaterThan(0);
    expect(before.imports).toBeGreaterThan(0);
    await stop();
    return { t, before };
  }
  const relink = (ref: string) =>
    shop((sql) => confirm(sql, "team-league", TEAM, ref, "person"));

  it("a person confirming the kept link resumes the team without another import, game or player", async () => {
    const { t, before } = await stopped();
    await relink("khl:9941:2132:9939");
    await shop((sql, storage) => {
      expect(rows(sql, "SELECT source FROM team_league_sources")).toEqual([
        { source: "khl" },
      ]);
      expect(activeLinks(coreOf(storage)).map((l) => l.team_id)).toEqual([
        TEAM,
      ]);
    });
    await settleAt(t, LATER + 24 * HOUR);
    expect((await t.snapshot("resumed")).feed.fetched).toContain(SCHEDULE);
    expect(await shop((sql) => sizes(sql))).toEqual(before);
  });

  it("a person confirming a new link resumes the team and leaves the old season's work alone", async () => {
    const { t, before } = await stopped();
    // The new season is served, with no games and no players, so nothing is retried.
    t.site.serve(
      "/hlm/schedule_export.asp?season=2140&team=9939",
      open.split("\n")[0] ?? "",
    );
    t.site.serve(
      "/team/9939/roster/?season=2140",
      '<div class="roster"><table class="table"><tbody></tbody></table></div>',
    );
    t.site.drain();
    await relink("khl:9941:2140:9939");
    await shop((sql) =>
      expect(rows(sql, "SELECT source FROM team_league_sources")).toEqual([
        { source: "khl" },
      ]),
    );
    await settleAt(t, LATER + 24 * HOUR);
    // The team resumed on the new season: its schedule and roster were fetched and applied, and the old season was not imported again.
    const fetched = t.site.drain();
    expect(fetched).toContain("/hlm/schedule_export.asp?season=2140&team=9939");
    expect(fetched).toContain("/team/9939/roster/?season=2140");
    expect(fetched).not.toContain("/team/9939/roster/?season=2132");
    await shop((sql) =>
      expect(
        count(
          sql,
          "SELECT COUNT(*) FROM league_sync_log WHERE outcome = 'applied' AND job_id GLOB 'season-import:*:2140:*'",
        ),
      ).toBe(1),
    );
    const after = await shop((sql) => sizes(sql));
    expect(after.imports).toBe(before.imports);
    expect(after.games).toBe(before.games);
    expect(after.leaguePlayers).toBe(before.leaguePlayers);
    expect(after.people).toBe(before.people);
  });
});
