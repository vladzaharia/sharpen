import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { activeLinks } from "../src/team/league/active";
import { raiseSyncFailed } from "../src/team/league/alerts";
import { leagueWake, runLeagueJobs } from "../src/team/league/jobs";
import { setTeamSource } from "../src/team/league/stop";
import preview from "./fixtures/khl/g53470_game_53470_preview.html?raw";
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

const jobsOf = (sql: SqlStorage) =>
  rows(sql, "SELECT id, state FROM league_jobs ORDER BY id");
const wake = () =>
  shop((_, storage) => leagueWake(coreOf(storage), Date.now()));

/** What a team with no active link must leave: no job, no request to the site, no Discord call, no alert, no due time. */
async function expectQuiet(t: Timeline) {
  await t.settle(LATER);
  const snapshot = await t.snapshot("quiet");
  expect(snapshot.jobs).toEqual([]);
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
    await t.tick(SOON);
    const wide = await shop((sql) =>
      rows(
        sql,
        "SELECT id FROM league_jobs WHERE team_id = ? AND kind IN ('logo', 'suspensions')",
        TEAM,
      ),
    );
    await stop();
    await shop((sql) => {
      expect(
        count(sql, "SELECT COUNT(*) FROM league_jobs WHERE team_id = ?", TEAM),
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
    expect(await choose("khl")).toEqual({ result: { changed: true } });
    expect(await wake()).not.toEqual([]);
    await t.snapshot("drop");
    await t.settle(LATER + 24 * HOUR);
    const snapshot = await t.snapshot("again");
    expect(snapshot.feed.fetched).toContain(SCHEDULE);
    expect(await shop((sql) => sizes(sql))).toEqual(before);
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
