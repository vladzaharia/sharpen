import {
  env,
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Core } from "../src/core/module";
import type { Env } from "../src/env";
import { budgetMonth, holdBudget } from "../src/team/coaching/budget";
import { emptyUsage } from "../src/team/coaching/budget-pricing";
import {
  drainReplayCleanup,
  replayCleanupWake,
} from "../src/team/coaching/replay-cleanup";
import { replayPartLimit } from "../src/team/coaching/replay-format";
import { keysForReplay } from "../src/team/coaching/replay-transfer";
import {
  archivePrefix,
  historyPrefix,
  replayLocation,
} from "../src/team/coaching/replays";
import { cachePath, clipPath } from "../src/team/coaching/resources";
import type { ScrimmageReport } from "../src/team/coaching/scrimmage-types";
import { videoOperation } from "../src/team/coaching/video-service";
import type { CoachingActor } from "../src/team/coaching/view";
import { runGameMerged } from "../src/team/league/game-merged";
import { teamModule } from "../src/team/module";
import { admin, guildId, userId, workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

const job = "10000000-0000-4000-8000-000000000001";
const second = "10000000-0000-4000-8000-000000000002";
const date = "2026-12-13";
const bucket = () => (env as Env).HONE_FILM;
const actor: CoachingActor = {
  guildId,
  userId,
  teamId: "t",
  now: 1893499200,
  staff: true,
  admin: false,
  review: false,
};
const own = archivePrefix(guildId, "t", job, true);
const ticket = { guildId, teamId: "t", id: job };
const db = <T>(fn: (sql: SqlStorage, ctx: DurableObjectState) => T) =>
  runInDurableObject(workshop(), (_, ctx) => fn(ctx.storage.sql, ctx));
const wake = () => db((sql) => replayCleanupWake(sql));
const alarm = () => db((_, ctx) => ctx.storage.getAlarm());
const drain = (film: Pick<R2Bucket, "list" | "delete"> = bucket()) =>
  db((_, ctx) => drainReplayCleanup(ctx.storage, film, guildId));
const insert = (sql: SqlStorage, report: ScrimmageReport, team = "t") =>
  sql.exec(
    "INSERT OR REPLACE INTO hone_scrimmages(team_id,local_date,report) VALUES (?,?,?)",
    team,
    report.date,
    JSON.stringify(report),
  );
const history = (report: ScrimmageReport, team = "t") =>
  historyPrefix(guildId, team, report);

function game(sql: SqlStorage, id = "game") {
  sql.exec(
    `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
    VALUES (?,'t',1000,4600,'America/Los_Angeles','1970-01-01','00:00','Red','manual','final',0,0)`,
    id,
  );
}
function analysis(sql: SqlStorage, id = job, level = "own") {
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
    VALUES (?1,'t',?2,'fixture',?3,'game','owner','complete',0,0,1000,4600,'t',json_array('name','red'),'Blue','Red',?4,'{}','{}',1,?5)`,
    id,
    level === "own" ? "game" : null,
    level,
    level === "own" ? "home" : null,
    JSON.stringify({ replay: { parts: 2, mapped: true } }),
  );
  sql.exec(
    `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
    VALUES (?1,?1,'cut','rink',1,5,2,99,2000000000)`,
    id,
  );
  sql.exec(
    `INSERT INTO hone_reads(clip,side,metric,observed,confidence,at)
    VALUES (?,'home','touch',1,1,2)`,
    id,
  );
  sql.exec(
    "INSERT INTO hone_numbers(job,person_id,number,goalie) VALUES (?,'p',12,0)",
    id,
  );
}
const seeded = () =>
  db((sql) => {
    game(sql);
    analysis(sql);
  });
async function running() {
  await seeded();
  await db((sql, ctx) =>
    ctx.storage.transactionSync(() => {
      const now = Math.floor(Date.now() / 1000);
      const quote = holdBudget(
        sql,
        {
          teamId: "t",
          jobId: job,
          fixtureId: "fixture",
          level: "own",
          minutes: 60,
          feeds: 1,
          downloads: 0,
        },
        now,
        {
          teamId: "t",
          month: budgetMonth(now),
          verified: true,
          fixedMicros: 0,
          subscriptionMicros: 0,
          perGameMicros: 10000,
          perDownloadMicros: 2000,
          perFeedHourMicros: 400000,
          perIngestMicros: 5000,
          perAttemptMicros: 75000,
          footageMinutes: 600,
          downloads: 20,
          downloadMinutes: 600,
        },
      );
      sql.exec("DELETE FROM hone_clips");
      sql.exec(
        "UPDATE hone_jobs SET active=0,state='running',coverage=NULL,created=?,quote=?",
        now,
        JSON.stringify(quote),
      );
    }),
  );
}
const receipt = () =>
  db((sql) => sql.exec("SELECT * FROM hone_budget_jobs").one());
const files = (prefix: string) =>
  ["0.mp4", "0.json", "1.mp4", "1.json", "index.json"].map(
    (name) => prefix + name,
  );
const keys = (id = job, ourGame = true) => [
  ...files(archivePrefix(guildId, "t", id, ourGame)),
  cachePath(guildId, "t", id),
  clipPath(guildId, "t", id, "cut"),
];
async function put(paths: string[]) {
  for (const path of paths) await bucket().put(path, "private");
}
async function listed() {
  return (await bucket().list()).objects.map((o) => o.key).sort();
}
function partialBucket() {
  const film = bucket();
  return {
    list: film.list.bind(film),
    delete: vi.fn(async (batch: string[]) => {
      await film.delete(batch.slice(0, 1));
      throw new Error("interrupted");
    }),
  } as unknown as R2Bucket;
}
function withdraw(film = bucket(), id = job) {
  return db(async (_, ctx) => {
    const pending: Promise<unknown>[] = [];
    const result = await videoOperation(
      {
        ctx: {
          storage: ctx.storage,
          waitUntil: (work: Promise<unknown>) => pending.push(work),
        } as unknown as DurableObjectState,
        core: {} as Core,
        env: { HONE_FILM: film } as Env,
        access: () => actor,
        schedule: async () => {
          await ctx.storage.setAlarm(Date.now() + 100);
        },
      },
      { action: "withdraw", id },
    );
    await Promise.all(pending);
    return result;
  });
}

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
beforeEach(async () => {
  await db((sql, ctx) => {
    ctx.storage.kv.put("guild-id", guildId);
    sql.exec("INSERT INTO teams(id,name) VALUES ('t','Blue'),('u','White')");
    sql.exec("INSERT INTO people(id,name) VALUES ('p','Skater')");
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t',1,1,1)",
    );
  });
});
afterEach(() => expect(outbound).not.toHaveBeenCalled());

describe("private replay cleanup", () => {
  it("upgrades a team-0057 database and finds an earlier withdrawal without touching a retained game", async () => {
    await seeded();
    await put([...keys(), ...keys(second)]);
    await db(async (sql, ctx) => {
      for (const { name } of sql
        .exec<{ name: string }>(
          "SELECT name FROM sqlite_schema WHERE type='trigger' AND name LIKE 'hone_cleanup_%'",
        )
        .toArray())
        sql.exec(`DROP TRIGGER ${name}`);
      sql.exec("DROP TABLE hone_replay_cleanup");
      sql.exec("DELETE FROM _migrations WHERE name='team-0058-replay-cleanup'");
      sql.exec("DELETE FROM hone_clips");
      sql.exec("DELETE FROM hone_numbers");
      sql.exec("UPDATE hone_jobs SET state='withdrawn',active=0,coverage=NULL");
      analysis(sql, second);
      expect(replayCleanupWake(sql)).toBeUndefined();
      await ctx.storage.deleteAlarm();
    });
    await evictDurableObject(workshop());
    expect(await alarm()).not.toBeNull();
    await db((sql) => {
      expect(
        sql
          .exec(
            "SELECT module FROM _migrations WHERE name='team-0058-replay-cleanup'",
          )
          .one(),
      ).toEqual({ module: "team" });
      expect(
        sql.exec("SELECT target FROM hone_replay_cleanup").toArray(),
      ).toEqual([{ target: job }]);
    });
    await runDurableObjectAlarm(workshop());
    expect(await listed()).toEqual(keys(second).sort());
    await evictDurableObject(workshop());
    expect(await wake()).toBeUndefined();
  });

  it("retries a partial withdrawal across eviction without keeping evidence", async () => {
    await seeded();
    await put(keys());
    const partial = partialBucket();
    expect(await withdraw(partial)).toEqual({ ok: true });
    expect(partial.delete).toHaveBeenCalled();
    expect(await listed()).toHaveLength(keys().length - 1);
    await db((sql) => {
      expect(
        replayLocation(sql, actor, `game-${job}`, () => undefined),
      ).toBeUndefined();
      for (const table of ["hone_clips", "hone_reads", "hone_numbers"])
        expect(sql.exec(`SELECT * FROM ${table}`).toArray()).toEqual([]);
      expect(
        sql.exec("SELECT state,active,coverage FROM hone_jobs").one(),
      ).toEqual({ state: "withdrawn", active: 0, coverage: null });
    });
    await evictDurableObject(workshop());
    await withdraw();
    expect(await listed()).toEqual([]);
    expect(await wake()).toBeUndefined();
    expect(
      await db((sql) =>
        sql
          .exec("SELECT * FROM team_audit WHERE subject='film-withdrawal'")
          .toArray(),
      ),
    ).toHaveLength(1);
  });

  it.each([
    ["failed", true],
    ["uncertain", true],
    ["failed", false],
    ["uncertain", false],
  ] as const)(
    "withdraws replay-only film after %s (recovery index %s) without touching a new analysis or the charge",
    async (state, master) => {
      await running();
      const result = await workshop().honeLifecycle(ticket, {
        action: "failed",
        uncertain: state === "uncertain",
        usage: emptyUsage(),
        archive: master
          ? { parts: 2, mapped: false, master: true }
          : { parts: 2, mapped: true },
      });
      expect(result).toEqual({ state, archived: true });
      const original = await receipt();
      expect(original.actual === null).toBe(state === "uncertain");
      await db((sql) => {
        analysis(sql, second);
        const access = replayLocation(
          sql,
          actor,
          `game-${job}`,
          () => undefined,
        );
        expect(access?.prefix).toBe(own);
        expect(!!access?.master).toBe(master);
      });
      const before = [...keys(), `${own}master.json`, ...keys(second)];
      await put(before);
      await drain();
      expect(await listed()).toEqual(before.sort());
      await withdraw(partialBucket());
      expect(await wake()).toBeGreaterThan(Date.now());
      expect(await listed()).toHaveLength(before.length - 1);
      await evictDurableObject(workshop());
      await withdraw();
      expect(await wake()).toBeUndefined();
      expect(await receipt()).toEqual(original);
      await db((sql) => {
        expect(
          sql
            .exec("SELECT state,active,coverage FROM hone_jobs WHERE id=?", job)
            .one(),
        ).toEqual({ state, active: 0, coverage: null });
        expect(sql.exec("SELECT job FROM hone_numbers").toArray()).toEqual([
          { job: second },
        ]);
        expect(sql.exec("SELECT job FROM hone_clips").toArray()).toEqual([
          { job: second },
        ]);
        expect(
          sql
            .exec("SELECT * FROM team_audit WHERE subject='film-withdrawal'")
            .toArray(),
        ).toHaveLength(1);
        expect(
          replayLocation(sql, actor, `game-${job}`, () => undefined),
        ).toBeUndefined();
        expect(
          replayLocation(sql, actor, `game-${second}`, () => undefined),
        ).toBeDefined();
      });
      expect(await listed()).toEqual(keys(second).sort());
    },
  );

  it.each([true, false])(
    "clears an unpublished interrupted transfer by alarm, uncertain %s",
    async (uncertain) => {
      await running();
      await put([...keys(), `${own}master.json`]);
      const failure = {
        action: "failed",
        uncertain,
        usage: emptyUsage(),
      } as const;
      const result = { state: uncertain ? "uncertain" : "failed" };
      expect(await workshop().honeLifecycle(ticket, failure)).toEqual(result);
      const original = await receipt();
      expect(await wake()).toBe(0);
      expect(await alarm()).not.toBeNull();
      await evictDurableObject(workshop());
      expect(await workshop().honeLifecycle(ticket, failure)).toEqual(result);
      expect(await runDurableObjectAlarm(workshop())).toBe(true);
      expect(await wake()).toBeUndefined();
      expect(await listed()).toEqual([]);
      expect(await receipt()).toEqual(original);
    },
  );

  it("keeps an in-flight cleanup exclusive when an alarm and a second click overlap", async () => {
    await seeded();
    await put(keys());
    const film = bucket();
    await db(async (sql, ctx) => {
      const pending: Promise<unknown>[] = [];
      let release = () => {};
      const listing = new Promise<void>((resume) => {
        release = resume;
      });
      const slow: Pick<R2Bucket, "list" | "delete"> = {
        list: async (options) => {
          await listing;
          return film.list(options);
        },
        delete: film.delete.bind(film),
      };
      const task = {
        ctx: {
          storage: ctx.storage,
          waitUntil: (work: Promise<unknown>) => pending.push(work),
        } as unknown as DurableObjectState,
        core: {} as Core,
        access: () => actor,
        schedule: async () => {},
        env: { HONE_FILM: slow } as Env,
      };
      const body = { action: "withdraw", id: job };
      await videoOperation(task, body);
      await videoOperation(task, body);
      pending.push(drainReplayCleanup(ctx.storage, slow, guildId));
      const attempts = sql
        .exec("SELECT attempts FROM hone_replay_cleanup")
        .one().attempts;
      release();
      await Promise.all(pending);
      expect(attempts).toBe(1);
    });
    expect(await listed()).toEqual([]);
    expect(await wake()).toBeUndefined();
  });

  it("finishes by alarm after eviction with Teams off and no second withdrawal", async () => {
    await seeded();
    await put(keys());
    const film = bucket();
    await withdraw({
      list: film.list.bind(film),
      delete: async () => {
        throw new Error("lost reply");
      },
    } as unknown as R2Bucket);
    const next = await wake();
    expect(next).toBeGreaterThan(Date.now());
    await db(async (_, ctx) => {
      ctx.storage.kv.put("modules", { team: { on: false, at: 0, by: "test" } });
      // Lose even the previous alarm to exercise the startup recovery.
      await ctx.storage.deleteAlarm();
    });
    await evictDurableObject(workshop());
    expect(await alarm()).toBe(next);
    vi.setSystemTime(next ?? 0);
    expect(await runDurableObjectAlarm(workshop())).toBe(true);
    expect(await listed()).toEqual([]);
    expect(await wake()).toBeUndefined();
  });

  it("keeps a paused server's remaining deletes scheduled after a failed verification", async () => {
    await seeded();
    await put(keys());
    const film = bucket();
    const unreachable = {
      list: film.list.bind(film),
      delete: vi.fn(async () => {}),
    } as unknown as R2Bucket;
    await withdraw(unreachable);
    expect(unreachable.delete).toHaveBeenCalled();
    expect(await listed()).toHaveLength(keys().length);
    const due = await wake();
    if (!due) throw new Error("Missing cleanup wake");
    await db((_, ctx) => ctx.storage.kv.put("suspended", Date.now()));
    expect(await runDurableObjectAlarm(workshop())).toBe(true);
    expect(await alarm()).toEqual(due);
    vi.setSystemTime(due);
    await evictDurableObject(workshop());
    expect(await runDurableObjectAlarm(workshop())).toBe(true);
    expect(await listed()).toEqual([]);
    expect(await wake()).toBeUndefined();
    expect(await alarm()).toBeNull();
  });

  it("keeps another team's film, another server and neighboring job IDs outside a scouting withdrawal", async () => {
    const keep = [
      ...files(archivePrefix(guildId, "u", job, false)),
      ...files(archivePrefix("100000000000000003", "t", job, false)),
      ...files(archivePrefix(guildId, "t", `${job}a`, false)),
      ...files(own),
      cachePath(guildId, "u", job),
      clipPath(guildId, "u", job, "cut"),
    ];
    await db((sql) => {
      analysis(sql, job, "medium");
      analysis(sql, second, "deep");
    });
    await put([...keys(job, false), ...keys(second, false), ...keep]);
    await withdraw(bucket(), second);
    expect(await wake()).toBeUndefined();
    expect(await listed()).toEqual(keep.sort());
  });

  it("requires a new empty listing after every page and recovers a lost delete acknowledgement", async () => {
    await seeded();
    await put(keys());
    await db((sql) => {
      sql.exec("DELETE FROM hone_jobs");
    });
    const film = bucket();
    let pages = 0;
    await drain({
      list: (options) => film.list({ ...options, limit: 2 }),
      delete: async (batch) => {
        await film.delete(batch);
        if (++pages === 2) throw new Error("lost acknowledgement");
      },
    });
    expect(pages).toBe(2);
    expect(await listed()).toHaveLength(keys().length - 4);
    const due = await wake();
    if (!due) throw new Error("Missing retry");
    await evictDurableObject(workshop());
    vi.setSystemTime(due);
    await drain();
    expect(await wake()).toBeUndefined();
    expect(await listed()).toEqual([]);
  });

  it("verifies a full mapped archive and its recovery index in bounded R2 pages", async () => {
    await seeded();
    await db((sql) => {
      sql.exec("DELETE FROM games");
    });
    const all = new Set([
      ...keysForReplay(own, { parts: replayPartLimit, mapped: true }),
      ...keysForReplay(own, {
        parts: replayPartLimit,
        mapped: false,
        master: true,
      }),
      // The longest record there is: its head, 240 minutes twice, four files.
      ...Array.from({ length: 485 }, (_, n) => `${own}record/${n}`),
    ]);
    expect(all.has(`${own}sightings.json`)).toBe(true);
    expect(all.has(`${own}highlights.json`)).toBe(true);
    expect(all.has(`${own}puck.json`)).toBe(true);
    expect(all.has(`${own}stills.json`)).toBe(true);
    expect(all.has(`${own}stills.bin`)).toBe(true);
    expect(all.size).toBe(2 * replayPartLimit + 7 + 485);
    const sizes: number[] = [];
    let verified = false;
    await drain({
      list: async ({ prefix = "", limit = 1000 } = {}) => {
        const found = Array.from(all).filter((key) => key.startsWith(prefix));
        if (prefix === own && !found.length) verified = true;
        return {
          objects: found.slice(0, limit).map((key) => ({ key }) as R2Object),
          delimitedPrefixes: [],
          ...(found.length > limit
            ? { truncated: true as const, cursor: "next" }
            : { truncated: false as const }),
        };
      },
      delete: async (batch) => {
        const items = Array.isArray(batch) ? batch : [batch];
        sizes.push(items.length);
        for (const item of items) all.delete(item);
      },
    });
    expect(verified).toBe(true);
    expect(all.size).toBe(0);
    expect(sizes).toEqual([500, 500, 500, 500, 500, 40]);
    expect(await wake()).toBeUndefined();
  });

  it.each(["games", "hone_jobs"])(
    "leaves no object of a game's record once its %s row is gone",
    async (table) => {
      await seeded();
      const record = [
        "head.json",
        "places-0123456789ab/0.gz",
        "movement-0123456789ab/239.gz",
      ].map((name) => `${own}record/${name}`);
      await put([...keys(), ...record]);
      await db((sql) => {
        sql.exec(`DELETE FROM ${table}`);
      });
      await drain();
      expect(await listed()).toEqual([]);
    },
  );

  it("continues short R2 pages on the next wake without treating progress as a failure", async () => {
    await seeded();
    // One file more than a single wake takes away.
    await put([...keys(), `${own}master.json`, `${own}highlights.json`]);
    await db((sql) => {
      sql.exec("DELETE FROM hone_jobs");
    });
    const film = bucket();
    const oneAtATime = {
      list: (options?: R2ListOptions) => film.list({ ...options, limit: 1 }),
      delete: film.delete.bind(film),
    };
    const now = Date.now();
    vi.setSystemTime(now);
    await drain(oneAtATime);
    expect(await listed()).toHaveLength(3);
    expect(await wake()).toBe(now + 100);
    vi.setSystemTime(now + 100);
    await evictDurableObject(workshop());
    await drain(oneAtATime);
    expect(await listed()).toEqual([]);
    expect(await wake()).toBeUndefined();
  });

  it("rejects foreign objects in a listing and retries the exact original scope", async () => {
    await seeded();
    const foreign = archivePrefix(guildId, "u", job, true);
    await put([...keys(), ...files(foreign)]);
    await db((sql) => {
      sql.exec("DELETE FROM games");
    });
    const film = bucket();
    const remove = vi.fn(film.delete.bind(film));
    await drain({ list: () => film.list({ prefix: foreign }), delete: remove });
    expect(remove).not.toHaveBeenCalled();
    const due = await wake();
    if (!due) throw new Error("Missing retry");
    vi.setSystemTime(due);
    await drain();
    expect(await listed()).toEqual(files(foreign).sort());
    expect(await wake()).toBeUndefined();
  });

  it("never lists a malformed job key or a reused live job after deletion", async () => {
    await seeded();
    await put(keys());
    await db((sql) => {
      analysis(sql, "../foreign");
      sql.exec("DELETE FROM hone_jobs");
      analysis(sql);
    });
    const film = bucket();
    const list = vi.fn(film.list.bind(film));
    await drain({ list, delete: film.delete.bind(film) });
    expect(list).not.toHaveBeenCalled();
    expect(await listed()).toEqual(keys().sort());
    expect(await wake()).toBeUndefined();
  });

  it("stops a stale lease before it can delete a newly uploaded copy of a recording", async () => {
    const report = scrimmageFixture(date);
    const marker = `${history(report)}index.json`;
    const film = bucket();
    await film.put(marker, "old");
    await db(async (sql, ctx) => {
      insert(sql, report);
      sql.exec("DELETE FROM hone_scrimmages");
      const remove = vi.fn(film.delete.bind(film));
      let stalled = true;
      await drainReplayCleanup(
        ctx.storage,
        {
          list: async (options) => {
            const original = await film.list(options);
            if (stalled) {
              stalled = false;
              const next = replayCleanupWake(sql);
              if (!next) throw new Error("Missing lease");
              vi.setSystemTime(next);
              await drainReplayCleanup(ctx.storage, film, guildId);
              await film.put(marker, "new");
            }
            return original;
          },
          delete: remove,
        },
        guildId,
      );
      expect(remove).not.toHaveBeenCalled();
    });
    expect(await (await film.get(marker))?.text()).toBe("new");
    expect(await wake()).toBeUndefined();
  });

  it.each(["job", "game"])(
    "deletes only the archived objects for a deleted %s even with a damaged receipt",
    async (target) => {
      await seeded();
      await put([...keys(), `${own}1023.json`]);
      await db((sql) => {
        sql.exec("UPDATE hone_jobs SET coverage='broken'");
        sql.exec(
          target === "job" ? "DELETE FROM hone_jobs" : "DELETE FROM games",
        );
      });
      await evictDurableObject(workshop());
      await drain();
      expect(await listed()).toEqual([]);
      expect(await wake()).toBeUndefined();
    },
  );

  it.each([true, false])(
    "schedules cleanup on explicit game deletion, upload tombstone %s",
    async (uploaded) => {
      await seeded();
      await put(keys());
      if (uploaded)
        await db((sql) => {
          sql.exec("UPDATE games SET game_ref='upload:game'");
        });
      const payload = {
        requestId: crypto.randomUUID(),
        action: "game-delete",
        id: "game",
      };
      expect(await workshop().submitTeam(admin, payload)).toMatchObject({
        result: { saved: true },
      });
      expect(await workshop().submitTeam(admin, payload)).toMatchObject({
        result: { saved: true },
      });
      expect(await alarm()).not.toBeNull();
      await db((sql) => {
        expect(sql.exec("SELECT * FROM hone_jobs").toArray()).toEqual([]);
        expect(
          sql
            .exec("SELECT * FROM games WHERE archived_at IS NOT NULL")
            .toArray(),
        ).toHaveLength(Number(uploaded));
      });
      await runDurableObjectAlarm(workshop());
      expect(await listed()).toEqual([]);
      expect(await wake()).toBeUndefined();
    },
  );

  it("retains corrected, temporarily hidden, archived and reparented game film", async () => {
    await seeded();
    await put(keys());
    await db((sql) => {
      const view = () =>
        replayLocation(sql, actor, `game-${job}`, () => undefined);
      expect(view()?.prefix).toBe(own);
      for (const change of [
        "starts_at=1100",
        "ends_at=4800",
        "status='cancelled'",
        "archived_at=1",
        "opponent='Green'",
      ]) {
        sql.exec(`UPDATE games SET ${change}`);
        expect(view()).toBeUndefined();
        expect(replayCleanupWake(sql)).toBeUndefined();
        sql.exec(
          "UPDATE games SET starts_at=1000,ends_at=4600,status='final',archived_at=NULL,opponent='Red'",
        );
        expect(view()?.prefix).toBe(own);
      }
      game(sql, "survivor");
      runGameMerged(sql, "game", "survivor", actor.now);
      sql.exec("DELETE FROM games WHERE id='game'");
      expect(view()?.prefix).toBe(own);
      expect(replayCleanupWake(sql)).toBeUndefined();
    });
    await drain();
    expect(await listed()).toEqual(keys().sort());
  });

  it("rolls back a refused delete including its cleanup and keeps the original permission", async () => {
    await seeded();
    await put(keys());
    await db((sql, ctx) => {
      expect(() =>
        ctx.storage.transactionSync(() => {
          sql.exec("DELETE FROM games");
          expect(replayCleanupWake(sql)).toBe(0);
          throw new Error("refused");
        }),
      ).toThrow("refused");
      expect(replayCleanupWake(sql)).toBeUndefined();
      expect(
        replayLocation(sql, actor, `game-${job}`, () => undefined)?.prefix,
      ).toBe(own);
    });
    await drain();
    expect(await listed()).toEqual(keys().sort());
  });

  it.each(["update", "replace", "upsert"])(
    "uses the previous exact source clock on report %s",
    async (mode) => {
      const old = scrimmageFixture(date);
      old.video.rink.start = 1.01 + 0.22;
      old.video.follow.start = 0.1 + 0.2;
      const replacement = structuredClone(old);
      replacement.video.rink.start += 0.25;
      const keep = [
        ...files(history(replacement)),
        ...files(history(old, "u")),
      ];
      await put([...files(history(old)), ...keep]);
      await db((sql) => {
        insert(sql, old);
        insert(sql, old, "u");
        if (mode === "update")
          sql.exec(
            "UPDATE hone_scrimmages SET report=? WHERE team_id='t'",
            JSON.stringify(replacement),
          );
        if (mode === "replace") insert(sql, replacement);
        if (mode === "upsert")
          sql.exec(
            `INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)
        ON CONFLICT(team_id,local_date) DO UPDATE SET report=excluded.report`,
            date,
            JSON.stringify(replacement),
          );
        const queue = sql.exec("SELECT * FROM hone_replay_cleanup").toArray();
        expect(queue).toHaveLength(1);
        expect(JSON.stringify(queue)).not.toMatch(
          /skater|opponent|Practice ice|https?|goals|shirt|person/i,
        );
        expect(
          replayLocation(sql, actor, `scrimmage-${date}`, () => undefined)
            ?.prefix,
        ).toBe(history(replacement));
      });
      await evictDurableObject(workshop());
      expect(await alarm()).not.toBeNull();
      expect(await runDurableObjectAlarm(workshop())).toBe(true);
      expect(await listed()).toEqual(keep.sort());
      expect(await wake()).toBeUndefined();
    },
  );

  it("keeps the same source through metadata corrections and a delete followed by reimport", async () => {
    const old = scrimmageFixture(date);
    await put(files(history(old)));
    await db((sql) => {
      insert(sql, old);
      sql.exec(
        "UPDATE hone_scrimmages SET revision=revision+1, report=json_set(report,'$.offensive',21)",
      );
      expect(replayCleanupWake(sql)).toBeUndefined();
      sql.exec("DELETE FROM hone_scrimmages");
      insert(sql, old);
    });
    await drain();
    expect(await listed()).toEqual(files(history(old)).sort());
    expect(await wake()).toBeUndefined();
  });

  it("does not copy malformed report fields into the deletion outbox", async () => {
    await db((sql) => {
      const old = scrimmageFixture(date);
      old.video.rink.id = "https://invalid.example/old";
      insert(sql, old);
      sql.exec(
        `UPDATE hone_scrimmages SET report=json_set(report,
          '$.video.rink.id','test-video2',
          '$.video.follow.start',json_object('name','Private skater'))`,
      );
      sql.exec("DELETE FROM hone_scrimmages");
      expect(sql.exec("SELECT * FROM hone_replay_cleanup").toArray()).toEqual(
        [],
      );
    });
  });

  it("rechecks a history grant restored during a pending R2 lookup", async () => {
    const old = scrimmageFixture(date);
    const film = bucket();
    await put(files(history(old)));
    await db(async (sql, ctx) => {
      insert(sql, old);
      sql.exec("DELETE FROM hone_scrimmages");
      const remove = vi.fn(film.delete.bind(film));
      await drainReplayCleanup(
        ctx.storage,
        {
          list: async (options) => {
            const page = await film.list(options);
            insert(sql, old);
            return page;
          },
          delete: remove,
        },
        guildId,
      );
      expect(remove).not.toHaveBeenCalled();
    });
    expect(await listed()).toEqual(files(history(old)).sort());
    expect(await wake()).toBeUndefined();
  });

  it("does not acknowledge a later removal of the same recording with an older empty listing", async () => {
    const report = scrimmageFixture(date);
    const film = bucket();
    await db(async (sql, ctx) => {
      insert(sql, report);
      sql.exec("DELETE FROM hone_scrimmages");
      let first = true;
      await drainReplayCleanup(
        ctx.storage,
        {
          list: async (options) => {
            const page = await film.list(options);
            if (first) {
              first = false;
              insert(sql, report);
              await film.put(`${history(report)}index.json`, "replacement");
              sql.exec("DELETE FROM hone_scrimmages");
            }
            return page;
          },
          delete: film.delete.bind(film),
        },
        guildId,
      );
    });
    await evictDurableObject(workshop());
    await drain();
    expect(await listed()).toEqual([]);
    expect(await wake()).toBeUndefined();
  });

  it("continues a bounded team deletion through later alarms and leaves the other team's history", async () => {
    const reports = [
      "2026-10-25",
      "2026-11-01",
      "2026-11-08",
      "2026-11-15",
      "2026-12-06",
      date,
    ].map(scrimmageFixture);
    await seeded();
    await db((sql) => {
      analysis(sql, second, "medium");
      for (const report of reports) {
        insert(sql, report);
        insert(sql, report, "u");
      }
    });
    const keep = reports.map((report) => `${history(report, "u")}index.json`);
    await put([
      ...keys(),
      ...keys(second, false),
      ...reports.map((report) => `${history(report)}index.json`),
      ...keep,
    ]);
    expect(
      await workshop().profileMutation(admin, {
        action: "team-delete",
        id: "t",
        requestId: crypto.randomUUID(),
      }),
    ).toMatchObject({ saved: true });
    expect(await alarm()).not.toBeNull();
    expect(
      await db((sql) =>
        sql.exec("SELECT * FROM hone_replay_cleanup").toArray(),
      ),
    ).toHaveLength(8);
    await db((_, ctx) => ctx.storage.kv.put("suspended", Date.now()));
    for (let n = 0; n < 4; n++) {
      await evictDurableObject(workshop());
      expect(await runDurableObjectAlarm(workshop())).toBe(true);
      expect(
        await db((sql) =>
          sql.exec("SELECT * FROM hone_replay_cleanup").toArray(),
        ),
      ).toHaveLength(6 - 2 * n);
    }
    expect(await wake()).toBeUndefined();
    expect(await alarm()).toBeNull();
    expect(await listed()).toEqual(keep.sort());
  });
});
