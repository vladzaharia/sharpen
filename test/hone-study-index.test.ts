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
import type { Env } from "../src/env";
import { markForgotten } from "../src/team/coaching/forgotten";
import { observationSource } from "../src/team/coaching/observations";
import type { NumberRow } from "../src/team/coaching/record/carry";
import {
  type Head,
  headKey,
  type PartName,
  type PathRow,
  recordKey,
  type Shift,
  unpackPart,
} from "../src/team/coaching/record/form";
import { writeNumbers } from "../src/team/coaching/record/numbers";
import {
  manifestBytes,
  mapBytes,
  type ReplayManifest,
  type ReplaySpot,
  type ReplayTick,
} from "../src/team/coaching/replay-format";
import { highlightBytes } from "../src/team/coaching/replay-highlights";
import type { ReplayPlay } from "../src/team/coaching/replay-plays";
import { printKey } from "../src/team/coaching/replay-print";
import {
  archivePrefix,
  gameReplays,
  historyPrefix,
  replayLocation,
} from "../src/team/coaching/replays";
import type { ScrimmageReport } from "../src/team/coaching/scrimmage-types";
import { coachingPanel } from "../src/team/coaching/service";
import { drainStudies } from "../src/team/coaching/study-index";
import { kitChoices, updateKits } from "../src/team/coaching/study-library";
import type {
  MotionAccumulator,
  StudyMotion,
} from "../src/team/coaching/study-motion";
import {
  refreshScrimmageReviews,
  studyAlarm,
  studyWake,
} from "../src/team/coaching/study-store";
import { inventory } from "../src/team/coaching/study-version";
import { honeView } from "../src/team/coaching/view";
import { editGame } from "../src/team/games";
import { teamModule } from "../src/team/module";
import madeUp from "./fixtures/record/made-up.json";
import { admin, guildId, workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

const migration = "team-0061-replay-learning";
// The Workers pool's fake clock keeps alarms independent of wall time.
const now = Date.parse("2030-01-01T12:00:00Z");
const start = Date.parse("2026-12-06T17:00:00-08:00") / 1000;
const gameEnd = (start + 3600) * 1000;
const report = scrimmageFixture("2026-12-13");
const history = historyPrefix(guildId, "t", report);
const own = archivePrefix(guildId, "t", "job", true);
const film = () => (env as Env).HONE_FILM;
// Asked for once, right after the first maps.
const head = "record/head.json";
const db = <T>(run: (storage: DurableObjectStorage) => T | Promise<T>) =>
  runInDurableObject(workshop(), (_, ctx) => run(ctx.storage));
const wake = () => db(({ sql }) => studyWake(sql));
const alarm = () => db((storage) => storage.getAlarm());
const allowed = () => true;
const drain = (bucket: Pick<R2Bucket, "get">, at = now) =>
  db((storage) => drainStudies(storage, bucket, guildId, allowed, at));

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
beforeEach(() => {
  vi.setSystemTime(now);
});
afterEach(() => expect(outbound).not.toHaveBeenCalled());

function setup() {
  return db(({ sql, kv }) => {
    kv.put("guild-id", guildId);
    sql.exec(`INSERT INTO teams(id,name) VALUES ('t','Blue'),('u','White');
      INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted)
      VALUES ('t',1,1,1),('u',1,1,0)`);
  });
}

function insertHistory(
  sql: SqlStorage,
  data: ScrimmageReport = report,
  team = "t",
) {
  sql.exec(
    "INSERT OR REPLACE INTO hone_scrimmages(team_id,local_date,report) VALUES(?,?,?)",
    team,
    data.date,
    JSON.stringify(data),
  );
}

function manifest(count = 1, seconds = 3600): ReplayManifest {
  return {
    version: 1,
    seconds,
    lens: [0, 18, 0],
    parts: Array.from({ length: count }, (_, i) => ({
      start: i * 2,
      seconds: 2,
    })),
  };
}

function insertJob(
  sql: SqlStorage,
  index = manifest(),
  id = "job",
  kind = "game",
) {
  sql.exec(
    `INSERT INTO games(id,team_id,kind,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
     VALUES (?1,'t',?2,?3,?3+3600,'America/Los_Angeles','2026-12-06','17:00','Red','manual','final',?3,?3)`,
    id,
    kind,
    start,
  );
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
     home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
     VALUES (?1,'t',?1,?1,'own',?2,'operator','complete',?3,?3,?3,?3+3600,
     't',json_array('name','red'),'Blue','Red','home','{}','{}',1,?4)`,
    id,
    kind,
    start,
    JSON.stringify({
      complete: false,
      replay: { parts: index.parts.length, mapped: !!index.lens },
    }),
  );
  if (kind === "scrimmage") return;
  // What was read on our side tells what we wear.
  sql.exec(
    `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
     VALUES (?1,?1,'cut','rink',1,5,3,95,?2)`,
    id,
    now / 1000 + 86400,
  );
  sql.exec(
    `INSERT INTO hone_reads(clip,side,metric,observed,confidence,at,jersey_points)
     VALUES (?,'home','touch',1,0.95,3,'{"color":9}')`,
    id,
  );
}

function study(sql: SqlStorage) {
  return sql
    .exec<{
      id: number;
      team_id: string;
      source: string;
      status: string;
      cursor: number;
      due: number;
      lease: number;
      attempts: number;
      manifest: string | null;
      progress: string | null;
      lessons: string | null;
      motion: string | null;
    }>("SELECT * FROM hone_studies WHERE team_id='t'")
    .one();
}
const current = () => db(({ sql }) => study(sql));
const unpublished = { status: "queued", motion: null, lessons: null };
const empty = { jerseys: [], pairs: [] };
const highlight = { kind: "pass", before: 0, at: 0.8, after: 1.8 };
const noLessons = { plays: [], highlights: [] };

function readings(seconds: number): ReplayTick[] {
  return Array.from({ length: seconds * 5 }, () => [
    0,
    18,
    56,
    90,
    [
      [1, 900, 730, 40, 70, 0, 0, 2, 9, 1, 0, 0, 1, 1, 0],
      [2, 1300, 720, 40, 70, 70, 60, 2, 9, 1, 0, 0, 1, 1, 8],
    ],
  ]);
}
function together(seconds: number, at: number) {
  return {
    jerseys: [0, 8].map((number) => ({ number, color: 9, seconds, at })),
    pairs: [{ a: 0, b: 8, color: 9, seconds, at }],
  };
}
/** A game keeps the colors in it beside our own rows. */
const ours = (rows: StudyMotion): StudyMotion => ({ colors: [9], ...rows });
async function put(key: string, value: unknown) {
  await film().put(key, JSON.stringify(value));
}
async function store(prefix: string, index: ReplayManifest) {
  await put(`${prefix}index.json`, index);
  if (index.lens)
    for (const [i, part] of index.parts.entries())
      if (!part.plain) await put(`${prefix}${i}.json`, readings(part.seconds));
}
// Interleave a real local R2 read with a change to the same Workshop.
function observe(onRead?: (key: string) => void | Promise<void>) {
  const keys: string[] = [];
  return {
    keys,
    async get(key: string) {
      keys.push(key);
      const body = await film().get(key);
      await onRead?.(key);
      return body;
    },
  };
}

it("backfills an enabled 0060 Workshop, schedules one replay per alarm and recovers the part cursor after eviction", async () => {
  const at = teamModule.migrations.findIndex((m) => m.name === migration);
  expect(at).toBeGreaterThan(0);
  const undo = useTeamModule({
    ...teamModule,
    migrations: teamModule.migrations.slice(0, at),
  });
  const index = manifest(9);
  try {
    await setup();
    await db(async (storage) => {
      const { sql } = storage;
      insertJob(sql, index);
      insertJob(sql, index, "unused");
      sql.exec(
        "UPDATE hone_jobs SET state='running',active=0 WHERE id='unused'",
      );
      insertHistory(sql);
      insertHistory(sql, report, "u");
      expect(studyWake(sql)).toBeUndefined();
      await storage.deleteAlarm();
    });
  } finally {
    undo();
  }
  await store(own, index);
  await store(history, manifest(1, report.endsAt - report.startsAt));
  await evictDurableObject(workshop());
  expect(await wake()).toBe(gameEnd);
  expect(await alarm()).toBe(now + 250);
  await db(({ sql }) => {
    expect(
      sql.exec("SELECT module FROM _migrations WHERE name=?", migration).one(),
    ).toEqual({ module: "team" });
    expect(
      sql
        .exec(
          "SELECT source FROM hone_studies WHERE team_id='t' ORDER BY source",
        )
        .toArray(),
    ).toEqual([{ source: "game-job" }, { source: `scrimmage-${report.date}` }]);
  });
  vi.setSystemTime(now + 250);
  expect(await runDurableObjectAlarm(workshop())).toBe(true);
  const rows = () =>
    db(({ sql }) =>
      sql
        .exec(
          "SELECT team_id,source,status,cursor,lease FROM hone_studies ORDER BY team_id,source",
        )
        .toArray(),
    );
  expect(await rows()).toMatchObject([
    { team_id: "t", source: "game-job", status: "queued", cursor: 8, lease: 1 },
    { team_id: "t", status: "queued", cursor: 0, lease: 0 },
    { team_id: "u", status: "queued", cursor: 0, lease: 0 },
  ]);
  expect(await wake()).toBe(report.endsAt * 1000);
  await db((storage) => storage.deleteAlarm());
  await evictDurableObject(workshop());
  expect(await alarm()).toBe(now + 500);
  vi.setSystemTime(now + 500);
  expect(await runDurableObjectAlarm(workshop())).toBe(true);
  expect(await rows()).toMatchObject([
    { status: "queued", cursor: 8 },
    { status: "ready", cursor: 1 },
    { status: "queued", lease: 0 },
  ]);
  expect(await alarm()).toBe(now + 750);
  vi.setSystemTime(now + 750);
  expect(await runDurableObjectAlarm(workshop())).toBe(true);
  expect(await rows()).toMatchObject([
    { status: "ready", cursor: 9, lease: 2 },
    { status: "ready", cursor: 1, lease: 1 },
    { status: "queued", lease: 0 },
  ]);
  expect(await wake()).toBeUndefined();
  const motion = await db(
    ({ sql }) =>
      sql
        .exec<{ motion: string }>(
          "SELECT motion FROM hone_studies WHERE source='game-job'",
        )
        .one().motion,
  );
  expect(JSON.parse(motion)).toEqual(ours(together(17.8, 8.9)));
});

it("keeps a captain's sweater choice when a later reading names our color otherwise", async () => {
  const numbers = [0, 8, 12, 17];
  const film = scrimmageFixture(report.date);
  const [first] = film.skaters as [(typeof film.skaters)[number]];
  film.skaters = numbers.map((number) => ({ ...first, number }));
  // Ten two-second parts; every skater of ours stays a different while. The
  // other side has a 0 of its own.
  const read = async (ours: number, theirs: number) => {
    await store(history, manifest(10, 430));
    for (let part = 0; part < 10; part++) {
      const skaters = numbers
        .filter((_, i) => part < 10 - i * 2)
        .map((number, i) => [
          i + 1,
          300 * i,
          700,
          40,
          70,
          0,
          0,
          2,
          ours,
          1,
          0,
          0,
          1,
          1,
          number,
        ]);
      await put(
        `${history}${part}.json`,
        Array.from({ length: 10 }, () => [
          0,
          18,
          56,
          90,
          [
            ...skaters,
            [9, 1600, 700, 40, 70, 0, 0, 2, theirs, 1, 0, 0, 1, 1, 0],
          ],
        ]),
      );
    }
  };
  const settle = async (at: number) => {
    for (let i = 0; i < 8; i++)
      await drain((env as Env).HONE_FILM, at + i * 1000);
    return JSON.parse((await current()).motion ?? "null") as StudyMotion;
  };
  const chosen = () =>
    db(({ sql }) =>
      sql
        .exec("SELECT number,color FROM hone_scrimmage_colors ORDER BY number")
        .toArray(),
    );
  await setup();
  await db(({ sql }) => {
    insertHistory(sql, film);
    sql.exec("INSERT INTO people(id,name) VALUES('t-a','A'),('t-b','B')");
    sql.exec(
      "INSERT INTO hone_scrimmage_links VALUES('t',?1,0,'t-a'),('t',?1,8,'t-b')",
      film.date,
    );
  });
  await read(9, 1);
  const at = film.endsAt * 1000;
  expect((await settle(at)).jerseys).toContainEqual(
    expect.objectContaining({ number: 0, color: 9 }),
  );
  await db(({ sql }) =>
    sql.exec(
      "INSERT INTO hone_scrimmage_colors VALUES('t',?1,0,9),('t',?1,8,11)",
      film.date,
    ),
  );
  await read(14, 11);
  expect((await settle(at + 100 * 86400000)).jerseys).toContainEqual(
    expect.objectContaining({ number: 0, color: 14 }),
  );
  // A choice whose color the film still has stands.
  expect(await chosen()).toEqual([
    { number: 0, color: 14 },
    { number: 8, color: 11 },
  ]);
});

describe("Replay grants and clocks", () => {
  beforeEach(setup);

  it("ignores scouts, inactive and incomplete jobs, master copies, inherited archives and malformed receipts", async () => {
    const files = observe();
    await db(({ sql }) => {
      const rejected = [
        "level='medium',game_id=NULL,our_side=NULL",
        "level='deep',game_id=NULL,our_side=NULL",
        "game_id=NULL",
        "kind='practice'",
        "active=0",
        "state='reserved'",
        "state='running'",
        "state='withdrawn'",
        "state='cancelled'",
        "state='uncertain'",
        "state='failed'",
        `state='failed',active=0,coverage=json_set(coverage,'$.replayOnly',json('true'))`,
        "ends_at=starts_at",
        "ends_at=starts_at-1",
        "ends_at=NULL",
        "request='broken'",
        "coverage='broken'",
        "coverage=NULL",
        "coverage='{}'",
        `request='{"previous":{"id":"old"}}'`,
        `request='{"replayParent":"other"}'`,
        ...['"1"', "true", "0", "1.5", "1025"].map(
          (v) => `coverage=json_set(coverage,'$.replay.parts',json('${v}'))`,
        ),
        `coverage=json_set(coverage,'$.replay.mapped',1)`,
        `coverage=json_set(coverage,'$.replay.master',json('true'))`,
        `coverage=json_set(coverage,'$.replay.master',0)`,
      ];
      for (const [i, change] of rejected.entries()) {
        const id = `bad-${i}`;
        insertJob(sql, manifest(), id);
        sql.exec(`UPDATE hone_jobs SET ${change} WHERE id=?`, id);
        expect(studyWake(sql), change).toBeUndefined();
      }
      expect(sql.exec("SELECT source FROM hone_studies").toArray()).toEqual([]);
    });
    await drain(files);
    expect(files.keys).toEqual([]);
  });

  it.each(["game", "playoff", "scrimmage"])(
    "consumes a newly completed %s exactly at its end and reads metadata only",
    async (kind) => {
      const index = manifest(3);
      index.parts[1] = { start: 2, seconds: 2, plain: true };
      await db(({ sql }) => {
        insertJob(sql, index, "job", kind);
        sql.exec("UPDATE hone_jobs SET state='running',active=0");
        expect(studyWake(sql)).toBeUndefined();
        sql.exec("UPDATE hone_jobs SET state='complete',active=1");
      });
      await store(own, index);
      await put(`${own}highlights.json`, [highlight]);
      const files = observe();
      expect(await wake()).toBe(gameEnd);
      await drain(files, gameEnd - 1);
      expect(files.keys).toEqual([]);
      await drain(files, gameEnd);
      expect(files.keys).toEqual(
        ["index.json", "0.json", head, "2.json", "highlights.json"].map(
          (key) => own + key,
        ),
      );
      const row = await current();
      expect(row).toMatchObject({
        status: "ready",
        cursor: 3,
        progress: null,
        lease: 1,
      });
      const rows = together(3.6, 0.9);
      expect(JSON.parse(row.motion ?? "null")).toEqual(
        kind === "scrimmage" ? rows : ours(rows),
      );
      expect(JSON.parse(row.lessons ?? "null")).toEqual({
        plays: [],
        highlights: [highlight],
      });
      await db(({ sql }) => {
        for (const table of [
          "hone_numbers",
          ...(kind === "scrimmage" ? ["hone_reads"] : []),
          "hone_scrimmage_links",
          "hone_focus",
          "hone_game_focus",
          "lineup_ratings",
          "lineup_pairs",
        ])
          expect(sql.exec(`SELECT * FROM ${table}`).toArray()).toEqual([]);
      });
    },
  );

  it("never starts for an unknown guild, denied alarm, archived team or disabled grant", async () => {
    const files = observe();
    await db(async (storage) => {
      const { sql } = storage;
      insertHistory(sql);
      await drainStudies(storage, files, null, allowed, now);
      await drainStudies(storage, files, guildId, () => false, now);
      for (const change of [
        "UPDATE team_hone SET enabled=0",
        "UPDATE team_hone SET plus_enabled=0",
        "UPDATE team_hone SET plus_granted=0",
        "UPDATE teams SET archived_at=123",
        "INSERT INTO server_hone(id,enabled) VALUES(1,0)",
        "DELETE FROM team_hone",
      ]) {
        sql.exec(change);
        expect(studyWake(sql), change).toBeUndefined();
        await drainStudies(storage, files, guildId, allowed, now);
        sql.exec(`DELETE FROM server_hone;
          UPDATE teams SET archived_at=NULL;
          INSERT OR REPLACE INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t',1,1,1)`);
        expect(studyWake(sql)).toBe(report.endsAt * 1000);
      }
      expect(study(sql).lease).toBe(0);
    });
    expect(files.keys).toEqual([]);
  });

  it("schedules dormant history only when an administrator enables the exact granted team", async () => {
    await db(async (storage) => {
      const { sql } = storage;
      sql.exec(
        "DELETE FROM team_hone; INSERT INTO team_hone(team_id,plus_granted) VALUES('t',1)",
      );
      insertHistory(sql, report, "u");
      insertHistory(sql);
      storage.kv.put("settings", {
        ...storage.kv.get<Record<string, unknown>>("settings"),
        managerRoleIds: ["100000000000000039"],
      });
      await storage.deleteAlarm();
    });
    const enable = (
      teamId: string,
      permissions: string,
      roles: string[] = [],
    ) =>
      workshop().submitTeam(
        { ...admin, permissions, roles },
        {
          action: "hone-plus",
          teamId,
          enabled: true,
          requestId: crypto.randomUUID(),
        },
      );
    expect(await enable("u", "8")).toHaveProperty("error");
    expect(await enable("t", "0")).toHaveProperty("error");
    expect(await enable("t", "0", ["100000000000000039"])).toHaveProperty(
      "error",
    );
    expect(await wake()).toBeUndefined();
    expect(await alarm()).toBeNull();
    expect(await enable("t", "8")).toMatchObject({ result: { saved: true } });
    expect(await wake()).toBe(report.endsAt * 1000);
    expect(await alarm()).toBe(now + 250);
    await store(history, manifest(1, report.endsAt - report.startsAt));
    vi.setSystemTime(now + 250);
    expect(await runDurableObjectAlarm(workshop())).toBe(true);
    expect(await current()).toMatchObject({ status: "ready" });
    expect(await wake()).toBeUndefined();
    expect(
      await db(({ sql }) =>
        sql
          .exec("SELECT status,lease FROM hone_studies WHERE team_id='u'")
          .one(),
      ),
    ).toEqual({ status: "queued", lease: 0 });
  });

  it.each(["paused", "disabled", "broken"])(
    "keeps an already scheduled alarm from indexing when the Workshop is %s",
    async (reason) => {
      await db(async (storage) => {
        insertHistory(storage.sql);
        if (reason === "paused") storage.kv.put("suspended", now);
        if (reason === "disabled")
          storage.kv.put("modules", {
            team: { on: false, at: now, by: "admin" },
          });
        if (reason === "broken") storage.kv.put("module-broken:team", "test");
        await storage.setAlarm(now + 250);
      });
      await store(history, manifest(1, report.endsAt - report.startsAt));
      vi.setSystemTime(now + 250);
      expect(await runDurableObjectAlarm(workshop())).toBe(true);
      expect(await current()).toMatchObject({ ...unpublished, lease: 0 });
      await db(({ kv }) => {
        for (const key of ["suspended", "modules", "module-broken:team"])
          kv.delete(key);
      });
      await evictDurableObject(workshop());
      expect(await alarm()).toBe(now + 500);
      vi.setSystemTime(now + 500);
      expect(await runDurableObjectAlarm(workshop())).toBe(true);
      expect(await current()).toMatchObject({ status: "ready" });
    },
  );
});

describe("Recording revisions", () => {
  beforeEach(setup);

  it.each(["broken", '{"upgrade":true}'])(
    "rejects quote %s at completion, during indexing and on access to a previously indexed replay",
    async (quote) => {
      const viewer = {
        teamId: "t",
        guildId,
        now: now / 1000,
        userId: admin.id,
        admin: false,
        review: false,
        staff: false,
      };
      const files = observe();
      await store(own, manifest());
      await db(async (storage) => {
        const { sql } = storage;
        insertJob(sql);
        const complete = (value: string) => {
          sql.exec(
            "UPDATE hone_jobs SET state='running',active=0,quote=?",
            value,
          );
          sql.exec("UPDATE hone_jobs SET state='complete',active=1");
        };
        // A quote is normally fixed at admission. Even a damaged legacy
        // receipt must not authorize new reads or expose an old marker.
        complete(quote);
        expect(studyWake(sql)).toBeUndefined();
        complete("{}");
        expect(studyWake(sql)).toBe(gameEnd);
        sql.exec("UPDATE hone_jobs SET quote=?", quote);
        await drainStudies(storage, files, guildId, allowed, now);
        expect(files.keys).toEqual([]);
        expect(
          sql
            .exec("SELECT source FROM hone_studies WHERE status='ready'")
            .toArray(),
        ).toEqual([]);
        complete("{}");
        await drainStudies(storage, film(), guildId, allowed, now);
        expect(study(sql).status).toBe("ready");
        expect(gameReplays(sql, viewer)).toMatchObject([{ id: "game-job" }]);
        expect(gameReplays(sql, { ...viewer, admin: true })).toEqual([]);
        expect(gameReplays(sql, { ...viewer, review: true })).toEqual([]);
        sql.exec("UPDATE hone_jobs SET quote=?", quote);
        expect(gameReplays(sql, viewer)).toEqual([]);
        expect(
          sql
            .exec("SELECT source FROM hone_studies WHERE source='game-job'")
            .toArray(),
        ).toEqual([]);
        expect(
          replayLocation(sql, viewer, "game-job", () => undefined),
        ).toBeUndefined();
        sql.exec(
          "UPDATE hone_jobs SET state='withdrawn',active=0,coverage=NULL",
        );
        expect(sql.exec("SELECT source FROM hone_studies").toArray()).toEqual(
          [],
        );
      });
    },
  );

  it.each(["withdraw", "replace", "cancel", "pause", "revoke"])(
    "rejects an in-flight completion on %s after the final R2 read",
    async (change) => {
      await store(own, manifest());
      await put(`${own}highlights.json`, [highlight]);
      await db(async (storage) => {
        const { sql } = storage;
        insertJob(sql);
        const original = study(sql).id;
        let on = true;
        const files = observe((key) => {
          if (key !== `${own}highlights.json`) return;
          switch (change) {
            case "withdraw":
              sql.exec(
                "UPDATE hone_jobs SET state='withdrawn',active=0,coverage=NULL",
              );
              break;
            case "replace":
              sql.exec("UPDATE hone_jobs SET request='{\"revision\":2}'");
              break;
            case "cancel":
              sql.exec("UPDATE games SET status='cancelled'");
              break;
            case "pause":
              on = false;
              break;
            case "revoke":
              sql.exec("UPDATE team_hone SET plus_granted=0");
              break;
          }
        });
        await drainStudies(storage, files, guildId, () => on, now);
        expect(files.keys).toContain(`${own}highlights.json`);
        if (change === "withdraw") {
          expect(sql.exec("SELECT source FROM hone_studies").toArray()).toEqual(
            [],
          );
          return;
        }
        const row = study(sql);
        expect(row).toMatchObject({
          ...unpublished,
          progress: null,
          cursor: 0,
          attempts: 0,
        });
        if (change === "replace") {
          expect(row.id).not.toBe(original);
          expect(row.lease).toBe(0);
        }
        if (change === "revoke") expect(studyWake(sql)).toBeUndefined();
      });
    },
  );

  it.each(["update", "reinsert", "restore"])(
    "does not apply old lessons to the same date after a report %s",
    async (op) => {
      const next = structuredClone(report);
      if (op !== "restore") next.video.rink.start += 0.25;
      const prefix = historyPrefix(guildId, "t", next);
      expect(prefix === history).toBe(op === "restore");
      const index = manifest(1, report.endsAt - report.startsAt);
      await store(history, index);
      if (op !== "restore") await store(prefix, index);
      await put(`${history}highlights.json`, [highlight]);
      await db(async (storage) => {
        const { sql } = storage;
        insertHistory(sql);
        const id = study(sql).id;
        const files = observe((key) => {
          if (key !== `${history}plays.json`) return;
          if (op === "update")
            sql.exec(
              "UPDATE hone_scrimmages SET report=?",
              JSON.stringify(next),
            );
          else insertHistory(sql, next);
        });
        await drainStudies(storage, files, guildId, allowed, now);
        expect(files.keys).toContain(`${history}plays.json`);
        expect(study(sql).id).not.toBe(id);
        expect(study(sql)).toMatchObject({
          ...unpublished,
          lease: 0,
          cursor: 0,
        });
      });
      if (op === "restore") await film().delete(`${prefix}highlights.json`);
      const fresh = observe();
      await drain(fresh);
      expect(fresh.keys).toEqual(
        ["index.json", "0.json", head, "plays.json", "highlights.json"].map(
          (name) => prefix + name,
        ),
      );
      const ready = await current();
      expect(ready.status).toBe("ready");
      expect(JSON.parse(ready.lessons ?? "null")).toEqual(noLessons);
      await db(({ sql }) => {
        sql.exec(
          "UPDATE hone_scrimmages SET report=json_set(report,'$.opponent','New name'),revision=revision+1",
        );
        expect(study(sql)).toEqual(ready);
        sql.exec("DELETE FROM hone_scrimmages");
        expect(sql.exec("SELECT source FROM hone_studies").toArray()).toEqual(
          [],
        );
      });
    },
  );
});

describe("Bounded reads and leases", () => {
  beforeEach(setup);

  it("coalesces duplicate calls and resumes at map eight after eviction without exposing a partial study", async () => {
    const index = manifest(10);
    await db(({ sql }) => insertJob(sql, index));
    await store(own, index);
    const files = observe();
    await db((storage) =>
      Promise.all([
        drainStudies(storage, files, guildId, allowed, now),
        drainStudies(storage, files, guildId, allowed, now),
      ]),
    );
    const first = await current();
    expect(first).toMatchObject({
      ...unpublished,
      lease: 1,
      cursor: 8,
      due: now + 250,
    });
    expect(first.manifest).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(first.progress ?? "null")).toMatchObject({ next: 8 });
    expect(files.keys).toEqual([
      `${own}index.json`,
      ...["0.json", "1.json", head].map((name) => own + name),
      ...Array.from({ length: 6 }, (_, i) => `${own}${i + 2}.json`),
    ]);
    await evictDurableObject(workshop());
    const remaining = observe();
    await drain(remaining, now + 249);
    expect(remaining.keys).toEqual([]);
    await drain(remaining, now + 250);
    await drain(remaining, now + 100000);
    expect(remaining.keys).toEqual(
      ["index.json", "8.json", "9.json", head, "highlights.json"].map(
        (p) => own + p,
      ),
    );
    const row = await current();
    expect(row).toMatchObject({
      status: "ready",
      cursor: 10,
      progress: null,
      lease: 2,
      manifest: first.manifest,
    });
    expect(JSON.parse(row.motion ?? "null")).toEqual(ours(together(19.8, 9.9)));
    expect(await wake()).toBeUndefined();
  });

  it("cannot overwrite a later lease after the previous reader stalled on highlights", async () => {
    await db(({ sql }) => insertJob(sql));
    await store(own, manifest());
    await put(`${own}highlights.json`, [highlight]);
    const latest = { ...highlight, kind: "save" };
    const retry = observe();
    const premature = observe();
    let leaseEnd: number | undefined;
    await db(async (storage) => {
      const stalled = observe(async (key) => {
        if (key !== `${own}highlights.json`) return;
        leaseEnd = studyWake(storage.sql);
        if (!leaseEnd) return;
        await drainStudies(storage, premature, guildId, allowed, leaseEnd - 1);
        await put(key, [latest]);
        await drainStudies(storage, retry, guildId, allowed, leaseEnd);
      });
      await drainStudies(storage, stalled, guildId, allowed, now);
    });
    expect(leaseEnd).toBe(now + 90000);
    expect(premature.keys).toEqual([]);
    expect(retry.keys).toEqual([
      `${own}index.json`,
      `${own}0.json`,
      own + head,
      `${own}highlights.json`,
    ]);
    const row = await current();
    expect(row).toMatchObject({ status: "ready", lease: 2, attempts: 0 });
    expect(JSON.parse(row.lessons ?? "null")).toEqual({
      plays: [],
      highlights: [latest],
    });
  });

  it("refuses a changed manifest on resume and can still finish the original recording", async () => {
    const index = manifest(9);
    await db(({ sql }) => insertJob(sql, index));
    await store(own, index);
    await drain(film());
    const first = await current();
    await put(`${own}index.json`, { ...index, lens: [1, 18, 0] });
    const changed = observe();
    await drain(changed, first.due);
    expect(changed.keys).toEqual([`${own}index.json`]);
    const retry = await current();
    expect(retry).toMatchObject({
      ...unpublished,
      cursor: 8,
      attempts: 1,
      progress: first.progress,
      manifest: first.manifest,
    });
    await put(`${own}index.json`, index);
    await drain(film(), retry.due);
    const done = await current();
    expect(done).toMatchObject({ status: "ready", attempts: 0, cursor: 9 });
    expect(JSON.parse(done.motion ?? "null")).toEqual(
      ours(together(17.8, 8.9)),
    );
  });

  it("stops before another pair of maps when permission disappears mid-batch", async () => {
    const index = manifest(9);
    await store(own, index);
    await db(async (storage) => {
      const { sql } = storage;
      insertJob(sql, index);
      const files = observe((key) => {
        if (key === `${own}0.json`) sql.exec("UPDATE team_hone SET enabled=0");
      });
      await drainStudies(storage, files, guildId, allowed, now);
      expect(files.keys).toEqual([
        `${own}index.json`,
        `${own}0.json`,
        `${own}1.json`,
        own + head,
      ]);
      expect(study(sql)).toMatchObject({
        ...unpublished,
        progress: null,
        cursor: 0,
        attempts: 0,
      });
      expect(studyWake(sql)).toBeUndefined();
    });
  });

  it("resumes a bounded checkpoint after storage outages longer than the malformed-file retry window", async () => {
    const index = manifest(9);
    await db(({ sql }) => insertJob(sql, index));
    await store(own, index);
    await drain(film());
    const checkpoint = await current();
    expect(checkpoint.cursor).toBe(8);
    let due = checkpoint.due;
    const offline = {
      async get() {
        throw new Error("temporary storage failure");
      },
    };
    for (let i = 1; i <= 6; i++) {
      await drain(offline, due);
      due += Math.min(3600000, 10000 * 4 ** (i - 1));
      const pending = await current();
      expect(pending).toMatchObject({
        ...unpublished,
        attempts: i,
        progress: checkpoint.progress,
        cursor: 8,
        status: "queued",
        due,
      });
      if (i === 4) await evictDurableObject(workshop());
    }
    const reads = observe();
    await drain(reads, due);
    expect(reads.keys).toEqual([
      `${own}index.json`,
      `${own}8.json`,
      own + head,
      `${own}highlights.json`,
    ]);
    const row = await current();
    expect(row).toMatchObject({
      status: "ready",
      cursor: 9,
      attempts: 0,
      progress: null,
    });
    expect(JSON.parse(row.motion ?? "null")).toEqual(ours(together(17.8, 8.9)));
  });

  it("stops paying for an unreachable metadata source after a day of storage retries", async () => {
    const index = manifest(1);
    await db(({ sql }) => insertJob(sql, index));
    const offline = {
      async get() {
        throw new Error("temporary storage failure");
      },
    };
    let calls = 0,
      due = now;
    while (calls < 35) {
      await drain(offline, due);
      calls++;
      const next = await wake();
      if (next === undefined) break;
      expect(next).toBeGreaterThan(due);
      due = next;
    }
    expect(calls).toBe(29);
    expect(due - now).toBeGreaterThan(23 * 3600000);
    expect(due - now).toBeLessThan(24 * 3600000);
    expect(await current()).toMatchObject({
      ...unpublished,
      status: "skipped",
      progress: null,
      attempts: 29,
    });
    expect(await wake()).toBeUndefined();
  });

  it("bounds retries for a missing final map and discards the checkpoint without publishing a partial result", async () => {
    const index = manifest(9);
    await db(({ sql }) => insertJob(sql, index));
    await store(own, index);
    await film().delete(`${own}8.json`);
    await drain(film());
    let due = now + 250;
    for (let i = 1; i <= 5; i++) {
      const reads = observe();
      expect(await wake()).toBe(due);
      await drain(reads, due - 1);
      expect(reads.keys).toEqual([]);
      await drain(reads, due);
      expect(reads.keys).toEqual([`${own}index.json`, `${own}8.json`]);
      const row = await current();
      expect(row).toMatchObject({
        ...unpublished,
        attempts: i,
        cursor: 8,
        status: i === 5 ? "skipped" : "queued",
      });
      if (i < 5) expect(row.progress).not.toBeNull();
      else expect(row.progress).toBeNull();
      due += 10000 * 4 ** (i - 1);
    }
    await evictDurableObject(workshop());
    const attempts = observe();
    await drain(attempts, due);
    expect(attempts.keys).toEqual([]);
    expect(await wake()).toBeUndefined();
  });
});

function teachingPlay(at: number): ReplayPlay {
  return {
    start: 0,
    end: 6,
    title: "First pass",
    focus: "Look up",
    cue: "Scan early",
    counter: "Cover the wall",
    limit: "Sampled play",
    rep: "Find an outlet",
    drill: 1,
    count: 2,
    steps: [0, at, 5].map((seconds) => ({
      seconds,
      title: "Freeze",
      read: "Check pressure",
      action: "Pass",
      marks: [{ x: 900, y: 700, name: "Private marker" }],
    })),
  };
}

describe("Historical clocks and teaching metadata", () => {
  beforeEach(setup);
  const seconds = report.endsAt - report.startsAt;

  it("keeps only the original index and teaching fields for covered middle stops, never markers or identities", async () => {
    await db(({ sql }) => insertHistory(sql));
    const index = manifest(2, seconds);
    index.parts[1] = { start: 4, seconds: 2 };
    await store(history, index);
    await put(`${history}plays.json`, [teachingPlay(2), teachingPlay(4)]);
    await put(`${history}highlights.json`, [highlight]);
    const files = observe();
    const due = report.endsAt * 1000;
    expect(await wake()).toBe(due);
    await drain(files, due - 1);
    expect(files.keys).toEqual([]);
    await drain(files, due);
    expect(files.keys).toEqual(
      [
        "index.json",
        "0.json",
        "1.json",
        head,
        "plays.json",
        "highlights.json",
      ].map((name) => history + name),
    );
    const row = await current();
    expect(row).toMatchObject({ status: "ready", progress: null });
    expect(JSON.parse(row.lessons ?? "null")).toEqual({
      plays: [
        {
          index: 1,
          step: 1,
          at: 4,
          start: 0,
          end: 6,
          title: "First pass",
          scene: {
            focus: "Look up",
            read: "Check pressure",
            limit: "Sampled play",
          },
          cue: "Scan early",
          rep: "Find an outlet",
          drill: 1,
          count: 2,
        },
      ],
      highlights: [highlight],
    });
    expect(JSON.parse(row.motion ?? "null")).toEqual(together(3.6, 0.9));
    await db(({ sql }) => {
      for (const table of [
        "hone_scrimmage_links",
        "hone_scrimmage_colors",
        "hone_numbers",
        "game_film",
      ])
        expect(sql.exec(`SELECT * FROM ${table}`).toArray()).toEqual([]);
    });
  });

  it("keeps valid lessons independent of camera maps and drops malformed optional content", async () => {
    const flat = manifest(3, seconds);
    delete flat.lens;
    await store(history, flat);
    await db(({ sql }) => insertHistory(sql));
    const files = observe();
    await put(`${history}plays.json`, [teachingPlay(3)]);
    await put(`${history}highlights.json`, [
      { ...highlight, personId: "not public" },
    ]);
    await drain(files);
    expect(files.keys).toEqual([
      `${history}index.json`,
      `${history}plays.json`,
      `${history}highlights.json`,
    ]);
    const row = await current();
    expect(row).toMatchObject({ status: "ready", cursor: 3 });
    expect(JSON.parse(row.motion ?? "null")).toEqual(empty);
    expect(JSON.parse(row.lessons ?? "null")).toMatchObject({
      plays: [{ index: 0, at: 3 }],
      highlights: [],
    });
    await db(({ sql }) => insertHistory(sql));
    await put(`${history}plays.json`, [
      { ...teachingPlay(3), cue: "https://invalid.example/" },
    ]);
    await put(`${history}highlights.json`, [highlight]);
    await drain(film());
    expect(JSON.parse((await current()).lessons ?? "null")).toEqual({
      plays: [],
      highlights: [highlight],
    });
  });

  it("retries an interrupted annotation body instead of publishing an empty lesson", async () => {
    await db(({ sql }) => insertJob(sql));
    await store(own, manifest());
    await put(`${own}highlights.json`, [highlight]);
    const interrupted = {
      async get(key: string) {
        const file = await film().get(key);
        if (key === `${own}highlights.json`) await file?.body.cancel();
        return file;
      },
    };
    let due = now;
    for (let attempts = 1; attempts <= 5; attempts++) {
      await drain(interrupted, due);
      const pending = await current();
      expect(pending).toMatchObject({ ...unpublished, attempts });
      expect(pending.due).toBeGreaterThan(due);
      due = pending.due;
    }
    await drain(film(), due);
    const ready = await current();
    expect(ready).toMatchObject({ status: "ready", attempts: 0 });
    expect(JSON.parse(ready.lessons ?? "null")).toEqual({
      plays: [],
      highlights: [highlight],
    });
  });

  it("withholds motion and valid cues when the grant is revoked during a malformed annotation read", async () => {
    await store(history, manifest(3, seconds));
    await put(`${history}plays.json`, [teachingPlay(3)]);
    await film().put(`${history}highlights.json`, "[");
    await db(async (storage) => {
      const { sql } = storage;
      insertHistory(sql);
      const files = observe((key) => {
        if (key === `${history}highlights.json`)
          sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t'");
      });
      await drainStudies(storage, files, guildId, allowed, now);
      expect(files.keys).toContain(`${history}highlights.json`);
      expect(study(sql)).toMatchObject({ ...unpublished, attempts: 0 });
      expect(studyWake(sql)).toBeUndefined();
    });
  });

  it("treats missing optional files as empty, including on an unmapped own game", async () => {
    const index = manifest();
    delete index.lens;
    await db(({ sql }) => insertJob(sql, index));
    await store(own, index);
    const files = observe();
    await drain(files);
    expect(files.keys).toEqual([`${own}index.json`, `${own}highlights.json`]);
    const row = await current();
    expect(row.status).toBe("ready");
    expect(JSON.parse(row.motion ?? "null")).toEqual({ colors: [], ...empty });
    expect(JSON.parse(row.lessons ?? "null")).toEqual(noLessons);
  });

  it("never requests objects for incomplete, reversed or nonnumeric historical clocks", async () => {
    const files = observe();
    await db(async (storage) => {
      const { sql } = storage;
      for (const bad of [
        { startsAt: report.endsAt },
        { endsAt: report.startsAt - 1 },
        { endsAt: String(report.endsAt) },
        { startsAt: null },
        { video: undefined },
        { video: { ...report.video, follow: { id: "../other", start: 0 } } },
        { video: { ...report.video, rink: { id: "fake", start: null } } },
      ]) {
        sql.exec(
          "INSERT OR REPLACE INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
          report.date,
          JSON.stringify({ ...report, ...bad }),
        );
        await drainStudies(storage, files, guildId, allowed, now);
        expect(files.keys).toEqual([]);
        expect(
          sql
            .exec("SELECT source FROM hone_studies WHERE status='ready'")
            .toArray(),
        ).toEqual([]);
      }
    });
  });
});

describe("Replay study rechecks", () => {
  beforeEach(setup);
  const seconds = report.endsAt - report.startsAt;
  const metadata = [
    "index.json",
    "0.json",
    head,
    "plays.json",
    "highlights.json",
  ].map((name) => history + name);
  const next = () => db(({ sql }) => studyAlarm(sql));
  const reset = { ...unpublished, cursor: 0, progress: null, attempts: 0 };

  async function step(at: number) {
    await drain(film(), at);
    return current();
  }

  async function daily(after: number) {
    expect(await wake()).toBeUndefined();
    const at = await next();
    expect(at).toBe(after + 86_400_000);
    expect.assert(at !== undefined);
    return at;
  }

  const teamNote = {
    kind: "wide",
    at: 0.6,
    read: "Skaters split into separate lanes.",
  };
  const observations = `${history}observations.json`;
  async function notes() {
    const snapshot = await inventory(film(), history, allowed);
    expect.assert(snapshot);
    return {
      version: 1,
      source: observationSource(history, snapshot.fingerprint),
      team: [teamNote],
      positions: [],
    };
  }
  it("binds a coaching update to this recording without retiring saved lessons or pairs", async () => {
    await db(({ sql }) => insertHistory(sql));
    await store(history, manifest(1, seconds));
    await put(`${history}plays.json`, [teachingPlay(1)]);
    const first = await step(now);
    const data = await notes();
    await put(observations, data);
    await db(async (storage) => {
      storage.sql.exec(
        "DELETE FROM _migrations WHERE name='team-0064-scrimmage-observations'",
      );
      await storage.deleteAlarm();
    });
    await evictDurableObject(workshop());
    expect(await next()).toBe(1);
    const report = vi.spyOn(console, "log").mockImplementation(() => {});
    const updated = await step(now + 500);
    expect(updated).toMatchObject({
      id: first.id,
      motion: first.motion,
      status: "ready",
    });
    expect(JSON.parse(updated.lessons ?? "null")).toMatchObject({
      ...JSON.parse(first.lessons ?? "null"),
      observations: { team: [teamNote] },
    });
    const due = await daily(now + 500);
    const get = vi.spyOn(film(), "get");
    expect((await step(due)).lessons).toEqual(updated.lessons);
    expect(get).not.toHaveBeenCalled();
    get.mockRestore();
    const at = await daily(due);
    await film().delete(observations);
    const withdrawn = await step(at);
    expect(withdrawn.id).toBe(first.id);
    expect(JSON.parse(withdrawn.lessons ?? "null")).toEqual(
      JSON.parse(first.lessons ?? "null"),
    );
    const messages = report.mock.calls.map(([message]) => message);
    report.mockRestore();
    expect(messages).toEqual(
      [1, 0].map((teamReads) =>
        JSON.stringify({
          event: "scrimmage_observations_updated",
          teamReads,
          positions: 0,
        }),
      ),
    );
  });

  it("publishes notes on first use and ignores a copy left on replacement footage", async () => {
    await db(({ sql }) => insertHistory(sql));
    await store(history, manifest(1, seconds));
    await put(observations, await notes());
    const published = await step(now);
    expect(JSON.parse(published.lessons ?? "null").observations.team).toEqual([
      teamNote,
    ]);
    await put(`${history}highlights.json`, [highlight]);
    const queued = await step(await daily(now));
    const rebuilt = await step(queued.due);
    expect(rebuilt.status).toBe("ready");
    expect(JSON.parse(rebuilt.lessons ?? "null")).not.toHaveProperty(
      "observations",
    );
  });

  it.each(["role", "replacement", "lease"] as const)(
    "drops an in-flight coaching file after a %s change",
    async (change) => {
      await db(({ sql }) => insertHistory(sql));
      await store(history, manifest(1, seconds));
      const first = await step(now);
      const data = await notes();
      await put(observations, data);
      const at = await daily(now);
      const bucket = film();
      await db(async (storage) => {
        const files = observe(async (key) => {
          if (key !== observations) return;
          if (change === "role")
            storage.sql.exec("UPDATE team_hone SET plus_granted=0");
          if (change === "lease")
            storage.sql.exec("UPDATE hone_studies SET lease=lease+1");
          if (change === "replacement")
            await put(observations, { ...data, team: [] });
        });
        await drainStudies(
          storage,
          { ...files, list: bucket.list.bind(bucket) },
          guildId,
          allowed,
          at,
        );
        expect(files.keys).toContain(observations);
      });
      expect((await current()).lessons).toBe(first.lessons);
    },
  );

  it("upgrades existing scrimmage film in place across leases, without losing a pinned example or changing shared ice", async () => {
    await db(({ sql }) => insertHistory(sql));
    await store(history, manifest(9, seconds));
    await put(`${history}plays.json`, [teachingPlay(3)]);
    for (let part = 0; part < 2; part++) {
      const ticks = readings(2);
      for (const [j, tick] of ticks.entries()) {
        const spot = tick[4]?.[0];
        if (spot) spot[6] = Math.min(315, (part * 10 + j) * 19);
      }
      await put(`${history}${part}.json`, ticks);
    }
    const ready = await step((await step(now)).due);
    const motion = JSON.parse(ready.motion ?? "null");
    expect(motion.routes).toEqual([
      expect.objectContaining({ number: 0, color: 9, move: "wide", shift: 1 }),
    ]);
    const upgrade = "team-0063-scrimmage-reviews";
    await db(async (storage) => {
      const { sql } = storage;
      sql.exec(
        "UPDATE hone_studies SET motion=json_remove(motion,'$.routes'), lessons=json_remove(lessons,'$.plays[0].scene')",
      );
      sql.exec("DELETE FROM _migrations WHERE name=?", upgrade);
      await storage.deleteAlarm();
    });
    await evictDurableObject(workshop());
    expect(await next()).toBe(1);
    expect(await alarm()).toBe(now + 250);
    expect(
      await db(({ sql }) =>
        sql.exec("SELECT module FROM _migrations WHERE name=?", upgrade).one(),
      ),
    ).toEqual({ module: "team" });
    vi.setSystemTime(now + 250);
    expect(await runDurableObjectAlarm(workshop())).toBe(true);
    const during = await current();
    expect(during).toMatchObject({ status: "ready", cursor: 8, id: ready.id });
    expect(during.progress).not.toBeNull();
    expect(during.lessons).toContain("Scan early");
    expect(during.motion).not.toContain("routes");
    await evictDurableObject(workshop());
    const resume = await next();
    expect.assert(resume !== undefined);
    const complete = await step(resume);
    expect(complete).toMatchObject({
      status: "ready",
      cursor: 9,
      id: ready.id,
      progress: null,
    });
    expect(JSON.parse(complete.motion ?? "null")).toEqual(motion);
    expect(complete.lessons).toEqual(ready.lessons);
    await daily(resume);
  });

  it.each(["grant", "lease", "inventory"])(
    "discards a pending review update if the %s changes before the final read",
    async (change) => {
      await db(({ sql }) => insertHistory(sql));
      await store(history, manifest(1, seconds));
      await put(`${history}plays.json`, [teachingPlay(1)]);
      await step(now);
      await db(({ sql }) => {
        sql.exec(
          "UPDATE hone_studies SET lessons=json_remove(lessons,'$.plays[0].scene')",
        );
        refreshScrimmageReviews(sql);
      });
      const before = await current();
      const bucket = film();
      await db(async (storage) => {
        const files = observe(async (key) => {
          if (key !== `${history}plays.json`) return;
          if (change === "inventory")
            await put(key, [{ ...teachingPlay(1), title: "Corrected play" }]);
          else
            storage.sql.exec(
              change === "grant"
                ? "UPDATE team_hone SET plus_granted=0"
                : "UPDATE hone_studies SET lease=lease+1",
            );
        });
        await drainStudies(
          storage,
          { ...files, list: bucket.list.bind(bucket) },
          guildId,
          allowed,
          now + 500,
        );
        expect(files.keys).toContain(`${history}plays.json`);
      });
      const after = await current();
      if (change === "inventory") {
        expect(after).toMatchObject(reset);
        expect(after.id).not.toBe(before.id);
      } else {
        expect(after).toMatchObject({
          id: before.id,
          lessons: before.lessons,
          progress: before.progress,
          motion: before.motion,
        });
        if (change === "grant") expect(await next()).toBeUndefined();
      }
    },
  );

  async function rebuildNine(previousId: number, at: number) {
    const fresh = await step(at);
    expect(fresh).toMatchObject(reset);
    expect(fresh.id).not.toBe(previousId);
    expect(await next()).toBe(fresh.due);
    expect(await wake()).toBe(fresh.due);
    const resumed = await step(fresh.due);
    expect(resumed).toMatchObject({ ...unpublished, id: fresh.id, cursor: 8 });
    expect(await wake()).toBe(resumed.due);
    const ready = await step(resumed.due);
    expect(ready).toMatchObject({
      id: fresh.id,
      status: "ready",
      cursor: 9,
      progress: null,
      attempts: 0,
    });
    await daily(resumed.due);
    return ready;
  }

  async function skip(at: number) {
    for (let attempts = 1; attempts <= 5; attempts++) {
      const row = await step(at);
      expect(row).toMatchObject({
        ...unpublished,
        attempts,
        status: attempts === 5 ? "skipped" : "queued",
      });
      if (attempts < 5) {
        expect(row.due).toBeGreaterThan(at);
        expect(await next()).toBe(row.due);
        at = row.due;
      }
    }
    expect((await current()).progress).toBeNull();
    return daily(at);
  }

  it.each(["between batches", "during the final batch"])(
    "starts over when an already counted map changes %s without a manifest edit",
    async (when) => {
      await db(({ sql }) => insertHistory(sql));
      await store(history, manifest(9, seconds));
      const partial = await step(now);
      expect(partial).toMatchObject({ ...unpublished, cursor: 8 });
      expect(JSON.parse(partial.progress ?? "null")).toMatchObject({ next: 8 });
      await evictDurableObject(workshop());

      // Same byte length and part clock. Neither jersey now qualifies in part zero.
      const corrected = readings(2);
      for (const tick of corrected)
        for (const spot of tick[4] ?? []) spot[7] = 1;
      const replace = () => put(`${history}0.json`, corrected);
      if (when === "between batches") await replace();
      else {
        // Freeze the actual listing, then replace the old map before publication.
        const bucket = film();
        const list = bucket.list.bind(bucket);
        vi.spyOn(bucket, "list").mockImplementationOnce(async (options) => {
          const page = await list(options);
          await replace();
          return page;
        });
      }
      const ready = await rebuildNine(partial.id, partial.due);
      expect(ready.manifest).toBe(partial.manifest);
      expect(JSON.parse(ready.motion ?? "null")).toEqual(together(15.8, 9.9));
    },
  );

  it("checks only the granted archive and preserves the edition on unchanged metadata", async () => {
    await db(({ sql }) => insertHistory(sql));
    await store(history, manifest(1, seconds));
    await film().put(`${history}0.mp4`, "first");
    const bucket = film();
    const get = vi.spyOn(bucket, "get");
    const list = vi.spyOn(bucket, "list");
    const ready = await step(now);
    expect(ready.status).toBe("ready");
    expect(get.mock.calls.map(([key]) => key)).toEqual(metadata);
    expect(list.mock.calls.map(([options]) => options?.prefix)).toEqual([
      history,
      history,
    ]);
    const due = await daily(now);
    get.mockClear();
    list.mockClear();
    await film().put(`${history}0.mp4`, "replacement");
    await put(`${own}highlights.json`, [highlight]);
    await put(`${history}unrelated.json`, []);
    expect(await step(due - 1)).toEqual(ready);
    expect(list).not.toHaveBeenCalled();
    const checked = await step(due);
    expect(checked).toMatchObject({
      id: ready.id,
      status: "ready",
      motion: ready.motion,
      lessons: ready.lessons,
    });
    expect(list).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ prefix: history }),
    );
    expect(get).not.toHaveBeenCalled();
    const again = await daily(due);
    list.mockClear();
    await put(`${history}highlights.json`, [highlight]);
    await db(({ sql }) => {
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t'");
    });
    expect(await next()).toBeUndefined();
    expect(await step(again)).toEqual(checked);
    expect(list).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it.each([
    ["plays.json", "malformed"],
    ["highlights.json", "malformed"],
    ["plays.json", "oversized"],
    ["highlights.json", "oversized"],
  ] as const)(
    "keeps motion and the other annotations when %s is %s, then picks up the repair through inventory",
    async (name, issue) => {
      await db(({ sql }) => insertHistory(sql));
      await store(history, manifest(3, seconds));
      const annotations = {
        "plays.json": [teachingPlay(3)],
        "highlights.json": [highlight],
      };
      const badPlays = name === "plays.json";
      const limit = badPlays ? manifestBytes : highlightBytes;
      const other = badPlays ? "highlights.json" : "plays.json";
      await put(history + other, annotations[other]);
      await film().put(
        history + name,
        issue === "malformed"
          ? "["
          : JSON.stringify(annotations[name]).padEnd(limit + 1),
      );
      const first = await step(now);
      expect(first).toMatchObject({ status: "ready", cursor: 3, attempts: 0 });
      expect(JSON.parse(first.motion ?? "null")).toEqual(together(5.8, 2.9));
      const cue = { index: 0, at: 3, cue: "Scan early", drill: 1, count: 2 };
      expect(JSON.parse(first.lessons ?? "null")).toMatchObject({
        plays: badPlays ? [] : [cue],
        highlights: badPlays ? [highlight] : [],
      });

      const due = await daily(now);
      await put(history + name, annotations[name]);
      const fresh = await step(due);
      expect(fresh).toMatchObject(reset);
      expect(fresh.id).not.toBe(first.id);
      const repaired = await step(fresh.due);
      expect(repaired).toMatchObject({
        id: fresh.id,
        status: "ready",
        manifest: first.manifest,
        motion: first.motion,
      });
      expect(JSON.parse(repaired.lessons ?? "null")).toMatchObject({
        plays: [cue],
        highlights: [highlight],
      });
    },
  );

  it("reindexes a corrected highlight without reviving the saved focus when the original pass returns", async () => {
    await db(({ sql }) => {
      insertHistory(sql);
      sql.exec(`INSERT INTO people(id,name) VALUES ('p','Player');
        INSERT INTO profiles(discord_id,person_id,roles) VALUES('viewer','p','[]');
        INSERT INTO team_players(team_id,person_id,added_by,added_at) VALUES('t','p','test',0)`);
    });
    const player = {
      teamId: "t",
      guildId,
      now: now / 1000,
      userId: "viewer",
      personId: "p",
      admin: false,
      review: false,
      staff: false,
    };
    const learning = () => db(({ sql }) => honeView(sql, player).learning);
    await store(history, manifest(1, seconds));
    await put(`${history}highlights.json`, [highlight]);
    const ready = await step(now);
    expect(ready.status).toBe("ready");
    const guide = await learning();
    const pass = guide?.cards.find((c) => c.kind === "pass");
    expect.assert(pass && guide?.version);
    await db((storage) => {
      coachingPanel(storage, player, {
        action: "focus",
        requestId: crypto.randomUUID(),
        version: guide.version,
        id: pass.id,
      });
    });
    expect((await learning())?.personal?.id).toBe(pass.id);

    const bucket = film();
    const get = vi.spyOn(bucket, "get");
    const list = vi.spyOn(bucket, "list");
    let previous = ready;
    let at = now;
    for (const kind of ["shot", "pass"]) {
      const due = await daily(at);
      player.now = Math.floor(due / 1000);
      const updated = { ...highlight, kind };
      await put(`${history}highlights.json`, [updated]);
      get.mockClear();
      list.mockClear();
      const fresh = await step(due);
      expect(list).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ prefix: history }),
      );
      expect(get).not.toHaveBeenCalled();
      expect(fresh).toMatchObject(reset);
      expect(fresh.id).not.toBe(previous.id);
      expect((await learning())?.personal).toBeUndefined();
      expect(await wake()).toBe(fresh.due);
      at = fresh.due;
      previous = await step(at);
      expect(previous).toMatchObject({
        id: fresh.id,
        status: "ready",
        cursor: 1,
        manifest: ready.manifest,
        motion: ready.motion,
      });
      expect(JSON.parse(previous.lessons ?? "null")).toEqual({
        plays: [],
        highlights: [updated],
      });
      expect(get.mock.calls.map(([key]) => key)).toEqual(metadata);
      const currentGuide = await learning();
      expect(currentGuide?.cards).toMatchObject([
        { kind, source: "highlight" },
      ]);
      expect(currentGuide?.cards[0]?.id).not.toBe(pass.id);
      expect(currentGuide?.personal).toBeUndefined();
    }
  });

  it("recovers a skipped archive from part zero after its missing final map is repaired", async () => {
    await db(({ sql }) => insertHistory(sql));
    await store(history, manifest(9, seconds));
    await film().delete(`${history}8.json`);
    const partial = await step(now);
    expect(partial).toMatchObject({ ...unpublished, cursor: 8 });
    const due = await skip(partial.due);
    await evictDurableObject(workshop());
    expect(await next()).toBe(due);
    await put(`${history}8.json`, readings(2));
    expect(await step(due - 1)).toMatchObject({
      status: "skipped",
      id: partial.id,
    });
    const ready = await rebuildNine(partial.id, due);
    expect(JSON.parse(ready.motion ?? "null")).toEqual(together(17.8, 8.9));
  });

  it("rechecks a skipped game after editGame restores the original opponent", async () => {
    const edit = (opponent: string, at: number) =>
      db(({ sql }) => {
        editGame(
          sql,
          {
            actorId: admin.id,
            access: { manager: false },
            rank: () => "captain",
          },
          Math.floor(at / 1000),
          "job",
          { opponent },
        );
      });
    await db(({ sql }) => insertJob(sql));
    await store(own, manifest());
    await put(`${own}highlights.json`, [highlight]);
    await edit("White", now);
    const bucket = film();
    const get = vi.spyOn(bucket, "get");
    const list = vi.spyOn(bucket, "list");
    const blocked = await skip(now);
    expect(await step(blocked)).toMatchObject({
      status: "skipped",
      motion: null,
      lessons: null,
    });
    const due = await daily(blocked);
    expect(get).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
    await edit("Red", due - 1000);
    await evictDurableObject(workshop());
    const fresh = await step(due);
    expect(fresh).toMatchObject(reset);
    expect(await wake()).toBe(fresh.due);
    const ready = await step(fresh.due);
    expect(ready).toMatchObject({
      id: fresh.id,
      status: "ready",
      cursor: 1,
      attempts: 0,
    });
    expect(JSON.parse(ready.motion ?? "null")).toEqual(
      ours(together(1.8, 0.9)),
    );
    expect(JSON.parse(ready.lessons ?? "null")).toEqual({
      plays: [],
      highlights: [highlight],
    });
    expect(await wake()).toBeUndefined();
  });
});

describe("Required replay metadata", () => {
  beforeEach(setup);
  it.each([
    ["missing manifest", "index.json", null],
    ["invalid JSON", "index.json", "{"],
    [
      "oversized manifest",
      "index.json",
      JSON.stringify(manifest()).padEnd(manifestBytes + 1),
    ],
    ["wrong game length", "index.json", JSON.stringify(manifest(1, 3599))],
    ["wrong part count", "index.json", JSON.stringify(manifest(2))],
    [
      "missing lens",
      "index.json",
      JSON.stringify({ ...manifest(), lens: undefined }),
    ],
    [
      "out-of-bounds span",
      "index.json",
      JSON.stringify({
        ...manifest(),
        parts: [{ start: 3599, seconds: 2 }],
      }),
    ],
    ["invalid map JSON", "0.json", "["],
    ["invalid map", "0.json", JSON.stringify(readings(2).slice(1))],
    [
      "oversized map",
      "0.json",
      JSON.stringify(readings(2)).padEnd(mapBytes + 1),
    ],
  ] as const)(
    "retries without publishing or reading lessons on %s",
    async (_, file, content) => {
      await db(({ sql }) => insertJob(sql));
      await store(own, manifest());
      if (content === null) await film().delete(own + file);
      else await film().put(own + file, content);
      const files = observe();
      await drain(files);
      expect(files.keys).toEqual(
        file === "index.json" ? [own + file] : [`${own}index.json`, own + file],
      );
      expect(await current()).toMatchObject({
        ...unpublished,
        attempts: 1,
        progress: null,
        cursor: 0,
      });
      expect(await wake()).toBe(now + 10000);
    },
  );
});

describe("Publication with a scrimmage assignment", () => {
  beforeEach(setup);
  const revision = () =>
    db(
      ({ sql }) =>
        sql
          .exec<{ revision: number }>(
            "SELECT gameday_revision revision FROM games WHERE id='job'",
          )
          .one().revision,
    );
  // At 5 Hz the final exposure is 0.2 seconds before the end of the file.
  const paired = {
    ...manifest(),
    parts: [
      { start: 0, seconds: 10 },
      { start: 10, seconds: 10.2 },
    ],
  };
  function assign(sql: SqlStorage, index: ReplayManifest = paired) {
    insertJob(sql, index, "job", "scrimmage");
    sql.exec(`INSERT INTO people(id,name) VALUES ('p','First'),('q','Second');
      UPDATE hone_jobs SET request='{"assignment":{"numbers":[
        {"number":0,"color":9,"goalie":false},{"number":8,"color":9,"goalie":false}]}}';
      INSERT INTO hone_numbers(job,person_id,number,goalie,color)
        VALUES('job','p',0,0,9),('job','q',8,0,9)`);
  }

  it("checkpoints whole map pairs at five seconds and resumes the same run after eviction", async () => {
    const index = {
      ...paired,
      parts: [0, 6, 12, 18, 24].map((start) => ({ start, seconds: 6 })),
    };
    await db(({ sql }) => assign(sql, index));
    const before = await revision();
    await store(own, index);
    let clock = now;
    const files = observe((key) => {
      if (key === `${own}0.json`) clock = now + 4999;
      if (key === `${own}2.json`) clock = now + 5000;
    });
    await db((storage) =>
      drainStudies(storage, files, guildId, allowed, now, () => clock),
    );
    expect(files.keys).toEqual(
      ["index.json", "0.json", "1.json", head, "2.json", "3.json"].map(
        (p) => own + p,
      ),
    );
    const partial = await current();
    expect(partial).toMatchObject({
      ...unpublished,
      cursor: 4,
      attempts: 0,
      due: clock + 250,
    });
    expect(JSON.parse(partial.progress ?? "null")).toMatchObject({ next: 4 });
    // The first four parts already contain more than 20 seconds together.
    expect(await revision()).toBe(before);
    await evictDurableObject(workshop());
    // A slow manifest must still allow progress on the first pair of a lease.
    clock = partial.due;
    const rest = observe((key) => {
      if (key === `${own}index.json`) clock += 5500;
    });
    await drain(rest, partial.due - 1);
    expect(rest.keys).toEqual([]);
    await db((storage) =>
      drainStudies(storage, rest, guildId, allowed, partial.due, () => clock),
    );
    expect(rest.keys).toEqual([
      `${own}index.json`,
      `${own}4.json`,
      own + head,
      `${own}highlights.json`,
    ]);
    const row = await current();
    expect(row).toMatchObject({
      status: "ready",
      cursor: 5,
      attempts: 0,
      progress: null,
      manifest: partial.manifest,
    });
    expect(JSON.parse(row.motion ?? "null")).toEqual(together(29.8, 14.9));
    expect(await revision()).toBe(before + 1);
  });

  it("backs off from a late missing map without checkpointing its successful neighbor", async () => {
    await db(({ sql }) => assign(sql));
    await store(own, paired);
    await film().delete(`${own}1.json`);
    const before = await revision();
    let clock = now;
    const files = observe((key) => {
      if (key === `${own}1.json`) clock = now + 7000;
    });
    await db((storage) =>
      drainStudies(storage, files, guildId, allowed, now, () => clock),
    );
    expect(await current()).toMatchObject({
      ...unpublished,
      attempts: 1,
      cursor: 0,
      progress: null,
      due: clock + 10000,
    });
    expect(await revision()).toBe(before);
    await put(`${own}1.json`, readings(10.2));
    await drain(film(), clock + 10000);
    const row = await current();
    expect(row).toMatchObject({ status: "ready", attempts: 0 });
    expect(JSON.parse(row.motion ?? "null")).toEqual(together(20, 10));
    expect(await revision()).toBe(before + 1);
  });

  it.each(["injected", "live", "frozen"])(
    "selects upcoming drafts at the last R2 response with the %s clock",
    async (mode) => {
      const at = gameEnd + 86400000;
      vi.setSystemTime(at);
      await db(({ sql }) => {
        assign(sql);
        for (const delay of [6, 7]) {
          sql.exec(
            `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,source,created_at,updated_at)
             VALUES (?1,'t',?2,?2+3600,'America/Los_Angeles','2026-12-07','18:00','manual',0,0)`,
            `draft-${delay}`,
            at / 1000 + delay,
          );
          sql.exec(
            "INSERT INTO rosters(game_id,input_hash,updated_at) VALUES(?,'original',0)",
            `draft-${delay}`,
          );
        }
      });
      await store(own, paired);
      await put(`${own}highlights.json`, [highlight]);
      let clock = at;
      const files = observe((key) => {
        if (key !== `${own}highlights.json`) return;
        // The response falls between the two exact start seconds.
        clock = at + 6750;
        if (mode !== "injected") vi.setSystemTime(clock);
      });
      await db((storage) => {
        if (mode === "live")
          return drainStudies(storage, files, guildId, allowed);
        if (mode === "frozen")
          return drainStudies(storage, files, guildId, allowed, at);
        return drainStudies(storage, files, guildId, allowed, at, () => clock);
      });
      const row = await current();
      expect(row.status).toBe("ready");
      expect(JSON.parse(row.motion ?? "null")).toEqual(together(20, 10));
      expect(JSON.parse(row.lessons ?? "null")).toEqual({
        plays: [],
        highlights: [highlight],
      });
      const refreshed = await db(({ sql }) =>
        sql
          .exec(
            "SELECT game_id FROM rosters WHERE input_hash!='original' ORDER BY game_id",
          )
          .toArray(),
      );
      expect(refreshed).toEqual(
        mode === "frozen"
          ? [{ game_id: "draft-6" }, { game_id: "draft-7" }]
          : [{ game_id: "draft-7" }],
      );
    },
  );

  it("keeps a pair with 19.8 measured seconds for study without refreshing drafts", async () => {
    const short = { ...paired, parts: [{ start: 0, seconds: 20 }] };
    await db(({ sql }) => assign(sql, short));
    await store(own, short);
    const before = await revision();
    await drain(film());
    const row = await current();
    expect(row.status).toBe("ready");
    expect(JSON.parse(row.motion ?? "null")).toEqual(together(19.8, 9.9));
    expect(await revision()).toBe(before);
  });

  it.each(["color", "number"])(
    "does not use a different %s to qualify a short assigned pair",
    async (mismatch) => {
      const index = {
        ...paired,
        parts: [...paired.parts, { start: 22, seconds: 20 }],
      };
      await db(({ sql }) => assign(sql, index));
      await put(`${own}index.json`, index);
      for (const [i, part] of paired.parts.entries()) {
        const ticks = readings(part.seconds);
        for (const tick of ticks)
          for (const spot of tick[4] ?? []) {
            if (mismatch === "color") spot[8] = 11;
            else if (spot[14] === 8) spot[14] = 18;
          }
        await put(`${own}${i}.json`, ticks);
      }
      await put(`${own}2.json`, readings(20));
      const before = await revision();
      await drain(film());
      const row = await current();
      expect(row.status).toBe("ready");
      expect(JSON.parse(row.motion ?? "null")).toMatchObject({
        pairs: [
          { a: 0, b: 8, color: 9, seconds: 19.8, at: 31.9 },
          {
            a: 0,
            b: mismatch === "number" ? 18 : 8,
            color: mismatch === "color" ? 11 : 9,
            seconds: 20,
            at: 10,
          },
        ],
      });
      expect(await revision()).toBe(before);
    },
  );

  it("publishes lessons and long solo runs without refreshing drafts when there is no measured pair", async () => {
    const solo = {
      ...paired,
      parts: [0, 12, 24, 36].map((start) => ({ start, seconds: 12 })),
    };
    await db(({ sql }) => assign(sql, solo));
    await put(`${own}index.json`, solo);
    for (const [i, part] of solo.parts.entries()) {
      const ticks = readings(part.seconds);
      for (const tick of ticks) tick[4]?.splice(i < 2 ? 1 : 0, 1);
      await put(`${own}${i}.json`, ticks);
    }
    await put(`${own}highlights.json`, [highlight]);
    const before = await revision();
    await drain(film());
    const row = await current();
    expect(row.status).toBe("ready");
    expect(JSON.parse(row.motion ?? "null")).toEqual({
      jerseys: [
        { number: 0, color: 9, seconds: 23.8, at: 11.9 },
        { number: 8, color: 9, seconds: 23.8, at: 35.9 },
      ],
      pairs: [],
    });
    expect(JSON.parse(row.lessons ?? "null")).toEqual({
      plays: [],
      highlights: [highlight],
    });
    expect(await revision()).toBe(before);
  });

  it("rolls publication back with a failed lineup refresh and retries both exactly once", async () => {
    await db(({ sql }) => {
      assign(sql);
      sql.exec(`CREATE TRIGGER reject_refresh BEFORE UPDATE OF gameday_revision ON games
        BEGIN SELECT RAISE(ABORT, 'simulated refresh failure'); END`);
    });
    await store(own, paired);
    const before = await revision();
    await drain(film());
    const failed = await current();
    expect(failed).toMatchObject({ ...unpublished, cursor: 0, attempts: 1 });
    expect(await revision()).toBe(before);
    await db(({ sql }) => {
      sql.exec("DROP TRIGGER reject_refresh");
    });
    await evictDurableObject(workshop());
    await drain(film(), failed.due);
    await drain(film(), failed.due);
    expect(await current()).toMatchObject({
      status: "ready",
      lease: 2,
      attempts: 0,
    });
    expect(await revision()).toBe(before + 1);
  });

  it("a dispute during a read leaves the study anonymous and cannot refresh a lineup", async () => {
    await db(({ sql }) => assign(sql));
    await store(own, paired);
    const before = await revision();
    await db(async (storage) => {
      const files = observe((key) => {
        if (key === `${own}0.json`)
          storage.sql.exec(
            "UPDATE hone_numbers SET disputed=1 WHERE person_id='p'",
          );
      });
      await drainStudies(storage, files, guildId, allowed, now);
      expect(
        storage.sql
          .exec(
            "SELECT person_id,disputed FROM hone_numbers ORDER BY person_id",
          )
          .toArray(),
      ).toEqual([
        { person_id: "p", disputed: 1 },
        { person_id: "q", disputed: 0 },
      ]);
    });
    const row = await current();
    expect(row.status).toBe("ready");
    expect(JSON.parse(row.motion ?? "null")).toEqual(together(20, 10));
    expect(await revision()).toBe(before);
  });
});

describe("Feet and digits of a study", () => {
  beforeEach(setup);
  // The drawn film: path 1 is read as 9 from 6 to 20 seconds and as 17 from 50, path 2 as 10 from 2 to 30.
  // Nobody is linked from one part to the next, so each part costs one look.
  const drawn = madeUp.head as unknown as Head;
  const read = madeUp.numbers as unknown as NumberRow[];
  const raw = (gz: string) =>
    Uint8Array.from(atob(gz), (c) => c.charCodeAt(0)).buffer;
  const part = (name: PartName) =>
    unpackPart(name, raw(madeUp.files[name as "paths"][0]), drawn);
  const index = {
    ...manifest(),
    parts: [0, 20, 40].map((start) => ({ start, seconds: 20 })),
  };
  /** Two skaters side by side: digits and feet as this map tells them itself. */
  const looks = (
    digits: (number | null)[],
    feet: number | null,
    paths: number[],
  ): ReplayTick[] =>
    Array.from({ length: 100 }, (_, i): ReplayTick => {
      const [prior, next] = [+(i > 0), +(i < 99)];
      const spots = paths.map(
        (id, n): ReplaySpot => [
          ...([id, 500 * n, 700, 40, 60, feet, feet, 2, 1] as const),
          ...([prior, 0, 0, prior, next, digits[n] ?? null] as const),
        ],
      );
      return [0, 18, 56, 90, spots];
    });
  async function keepFilm(
    digits: (number | null)[],
    feet: number | null,
    paths = [1, 2],
  ) {
    await db(({ sql }) => {
      insertJob(sql, index);
      sql.exec(`UPDATE hone_reads SET jersey_points='{"color":1}'`);
    });
    await put(`${own}index.json`, index);
    for (const n of index.parts.keys())
      await put(`${own}${n}.json`, looks(digits, feet, paths));
  }
  async function storeRecord() {
    await put(headKey(own), drawn);
    for (const name of ["places", "paths"] as const)
      for (const [n, gz] of Object.entries(madeUp.files[name])) {
        const { make, files } = drawn.parts[name] ?? { make: "", files: 0 };
        await film().put(recordKey(own, name, make, +n, files), raw(gz));
      }
  }
  async function storeRows(rows = read) {
    const record = {
      paths: (await part("paths")) as PathRow[],
      shifts: (await part("shifts")) as Shift[],
    };
    await db(({ sql }) =>
      expect(writeNumbers(sql, "t", "game-job", rows, record)).toBe(true),
    );
  }
  async function counted() {
    await drain(film());
    const row = await current();
    expect(row.status).toBe("ready");
    const { jerseys, pairs } = JSON.parse(row.motion ?? "null") as StudyMotion;
    return [
      Object.fromEntries(jerseys.map((j) => [j.number, j.seconds])),
      pairs.map((p) => [p.a, p.b, p.seconds]),
    ];
  }

  it("come from the record and its rows in a new film", async () => {
    await keepFilm([null, null], null);
    await storeRecord();
    await storeRows();
    expect(await counted()).toEqual([
      { 9: 13.8, 10: 27.8, 17: 9.8 },
      [[9, 10, 13.8]],
    ]);
  });

  it("are none in a new film without a record", async () => {
    await keepFilm([null, null], null);
    await storeRows();
    expect(await counted()).toEqual([{}, []]);
  });

  it("are an old map's own before its rows, without somebody forgotten", async () => {
    await keepFilm([9, 10], 100);
    await db(({ sql }) =>
      markForgotten(
        sql,
        { team_id: "t", film: "game-job", number: 9, color: 1 },
        0,
      ),
    );
    expect(await counted()).toEqual([{ 10: 59.4 }, []]);
  });

  it("are none while the record of its rows is missing", async () => {
    await keepFilm([9, 10], 100);
    await storeRows();
    expect(await counted()).toEqual([{}, []]);
  });

  // Paths 1 and 2 are on our side. Of the other side's own numbers the color stays, for the choice of ours.
  it.each([
    ["not in the color of the other side", 2, 6, [1]],
    ["in the color of their side", 3, 6, [1, 6]],
  ])("are those of a path %s", async (_, path, color, colors) => {
    await keepFilm([null, null], null, [1, path]);
    await storeRecord();
    await storeRows([
      ...read.filter((r) => r[0] === 1),
      [path, 10, color, 40, 94, 20, 300],
    ]);
    expect((await counted())[0]).toEqual({ 9: 13.8, 17: 9.8 });
    expect(JSON.parse((await current()).motion ?? "null")).toMatchObject({
      colors,
    });
  });
});

describe("Our own rows of a game", () => {
  beforeEach(setup);
  const index = {
    ...manifest(),
    parts: Array.from({ length: 9 }, (_, i) => ({ start: i * 4, seconds: 4 })),
  };
  // Ours are 0 and 8 in color 9. The other team has an 8 too.
  const teams = { 4: [5, 8], 9: [0, 8] } as const;
  const time = { seconds: 35.8, at: 17.9 };
  const rows = (...worn: (keyof typeof teams)[]): StudyMotion => ({
    jerseys: worn.flatMap((color) =>
      teams[color].map((number) => ({ number, color, ...time })),
    ),
    pairs: worn.map((color) => {
      const [a, b] = teams[color];
      return { a, b, color, ...time };
    }),
  });
  const colors = [4, 9];
  const none = { colors, ...empty };
  const theirs: ReplaySpot[] = [
    [3, 500, 730, 40, 70, 200, 0, 2, 4, 1, 0, 0, 1, 1, 5],
    [4, 1700, 720, 40, 70, 270, 60, 2, 4, 1, 0, 0, 1, 1, 8],
  ];
  async function game(kind = "game") {
    await db(({ sql }) => {
      insertJob(sql, index, "job", kind);
      sql.exec(`INSERT INTO people(id,name) VALUES ('p','First'),('q','Second');
        INSERT INTO hone_numbers(job,person_id,number,goalie,color)
          VALUES ('job','p',0,0,0),('job','q',8,0,0)`);
    });
    await put(`${own}index.json`, index);
    for (const [i, part] of index.parts.entries())
      await put(
        `${own}${i}.json`,
        readings(part.seconds).map((tick) =>
          tick.with(4, [...(tick[4] ?? []), ...theirs]),
        ),
      );
  }
  const motion = async () => JSON.parse((await current()).motion ?? "null");
  const check = () =>
    db(
      ({ sql }) =>
        sql
          .exec<{ check_at: number | null }>(
            "SELECT check_at FROM hone_studies",
          )
          .one().check_at,
    );
  function choose(sql: SqlStorage, home: number | null, away: number | null) {
    const actor = {
      teamId: "t",
      guildId,
      userId: "coach",
      staff: true,
      admin: false,
      review: false,
      now: now / 1000,
    };
    const [row] = kitChoices(sql, actor);
    expect(row?.choices).toEqual(colors);
    updateKits(sql, actor, { ...row, home, away });
  }
  const chosen = (home: number | null, away: number | null) =>
    db(({ sql }) => choose(sql, home, away));
  /** Reads until nothing is due, and returns the maps read. */
  async function finish() {
    const files = observe();
    for (let i = 0; i < 6; i++) {
      const due = await db(({ sql }) => studyAlarm(sql));
      if (due === undefined)
        return files.keys.flatMap((key) =>
          /^\d+\.json$/.test(key.slice(own.length))
            ? [Number.parseInt(key.slice(own.length), 10)]
            : [],
        );
      await drain(files, Math.max(now, due));
    }
    throw new Error("It never ends");
  }
  const every = [...index.parts.keys()];

  it.each(["game", "playoff"])(
    "are all a new %s keeps, with the colors of both teams",
    async (kind) => {
      await game(kind);
      expect(await finish()).toEqual(every);
      expect(await motion()).toEqual({ colors, ...rows(9) });
      expect(await check()).toBeNull();
    },
  );

  it("stay whole when the colors are corrected after the other team's number was taken out", async () => {
    await game();
    await finish();
    await chosen(4, 9);
    await finish();
    expect(
      await workshop().platformForgetOther("t", "job", 8, "100000000000000900"),
    ).toEqual({ done: true });
    await chosen(9, 4);
    await finish();
    expect(await motion()).toEqual({ colors, ...rows(9) });
  });

  it("keep their numbers in the record through the other team's removal and a color correction", async () => {
    await game();
    await finish();
    const head = madeUp.head as unknown as Head;
    const open = (name: "paths" | "shifts") =>
      unpackPart(
        name,
        Uint8Array.from(atob(madeUp.files[name as "paths"][0]), (c) =>
          c.charCodeAt(0),
        ).buffer,
        head,
      );
    const record = {
      paths: (await open("paths")) as PathRow[],
      shifts: (await open("shifts")) as Shift[],
    };
    const rows = (madeUp.numbers as unknown as NumberRow[])
      .filter((row) => row[1] !== null)
      .map(
        (row, i) => [row[0], 8, i % 2 ? 4 : 9, ...row.slice(3)] as NumberRow,
      );
    const next = () =>
      db(({ sql }) =>
        expect(writeNumbers(sql, "t", "game-job", rows, record)).toBe(true),
      );
    const stored = () =>
      db(({ sql }) =>
        sql
          .exec(
            "SELECT path,first,number,color FROM hone_paths WHERE film='game-job' ORDER BY path,first",
          )
          .toArray(),
      );
    await chosen(4, 9);
    await next();
    const before = await stored();
    expect(before.map((row) => row.number)).toEqual(rows.map(() => 8));
    await workshop().platformForgetOther("t", "job", 8, "100000000000000900");
    await next();
    await chosen(9, 4);
    await finish();
    await next();
    expect(await stored()).toEqual(before);
  });

  it("are none until our color is known", async () => {
    await game();
    await db(({ sql }) => sql.exec("DELETE FROM hone_reads"));
    await finish();
    expect(await motion()).toEqual(none);
    await chosen(9, 4);
    expect(await finish()).toEqual(every);
    expect(await motion()).toEqual({ colors, ...rows(9) });
  });

  it("are both sides where the team plays itself", async () => {
    await game("scrimmage");
    await finish();
    expect(await motion()).toEqual(rows(4, 9));
  });

  it("are read once more after another choice, across a restart, and not again", async () => {
    await game();
    await finish();
    const first = await current();
    await chosen(9, 4);
    expect(await finish()).toEqual([]);
    expect(await current()).toEqual({
      ...first,
      home_color: 9,
      away_color: 4,
      revision: 1,
    });

    await chosen(4, 9);
    expect(await motion()).toEqual(none);
    await drain(film());
    expect(await current()).toMatchObject({ status: "ready", cursor: 8 });
    expect(await motion()).toEqual(none);
    await evictDurableObject(workshop());
    const early = observe();
    await drain(early, now + 249);
    expect(early.keys).toEqual([]);
    expect(await finish()).toEqual([8]);
    expect(await motion()).toEqual({ colors, ...rows(4) });
    expect(await current()).toMatchObject({
      id: first.id,
      status: "ready",
      progress: null,
      lessons: first.lessons,
      manifest: first.manifest,
    });
    await drain(early, now + 30 * 86_400_000);
    expect(early.keys).toEqual([]);
  });

  it("are of the last choice alone, back and forth", async () => {
    await game();
    await finish();
    await chosen(4, 9);
    await drain(film());
    await chosen(9, 4);
    expect(await motion()).toEqual(none);
    expect(await finish()).toEqual(every);
    expect(await motion()).toEqual({ colors, ...rows(9) });

    // Without a choice our color is the one read on our side, and none without that.
    await chosen(4, 9);
    await chosen(null, null);
    await finish();
    expect(await motion()).toEqual({ colors, ...rows(9) });
    await chosen(4, 9);
    await drain(film());
    await db(({ sql }) => sql.exec("DELETE FROM hone_reads"));
    await chosen(null, null);
    expect(await finish()).toEqual([]);
    expect(await motion()).toEqual(none);
  });

  it("are of a choice made while the last map is read", async () => {
    await game();
    await finish();
    await chosen(4, 9);
    await drain(film());
    let made = false;
    await db((storage) =>
      drainStudies(
        storage,
        observe((key) => {
          if (key !== `${own}8.json`) return;
          made = true;
          choose(storage.sql, 9, 4);
        }),
        guildId,
        allowed,
        now + 250,
      ),
    );
    expect(made).toBe(true);
    expect(await motion()).toEqual(none);
    expect(await finish()).toEqual(every);
    expect(await motion()).toEqual({ colors, ...rows(9) });
  });

  it.each(["index", "map", "recording"])(
    "are none, without another try, when the %s is gone by then",
    async (what) => {
      await game();
      await finish();
      await chosen(4, 9);
      if (what === "index") await film().delete(`${own}index.json`);
      if (what === "map") await film().delete(`${own}8.json`);
      if (what === "recording")
        await db(({ sql }) =>
          sql.exec("UPDATE games SET opponent='White' WHERE id='job'"),
        );
      await finish();
      expect(await motion()).toEqual(none);
      expect(await current()).toMatchObject({
        status: "ready",
        progress: null,
      });
      expect(await check()).toBeNull();
    },
  );

  it("wait for the storage, go on where they stopped and give up in the end", async () => {
    await game();
    await finish();
    const offline = {
      async get(): Promise<never> {
        throw new Error("temporary storage failure");
      },
    };
    await chosen(4, 9);
    await drain(film());
    await drain(offline, now + 250);
    expect(await check()).toBe(now + 10_250);
    expect(await finish()).toEqual([8]);
    expect(await motion()).toEqual({ colors, ...rows(4) });

    await chosen(9, 4);
    let tries = 0;
    for (;;) {
      const due = await db(({ sql }) => studyAlarm(sql));
      if (due === undefined) break;
      tries++;
      await drain(offline, Math.max(now, due));
    }
    expect(tries).toBe(29);
    expect(await motion()).toEqual(none);
    expect((await current()).progress).toBeNull();
  });

  /** Every sweater a checkpoint names, and the colors it kept. */
  async function checkpoint() {
    const { progress } = await current();
    const { live, jerseys, pairs, colors }: MotionAccumulator = JSON.parse(
      progress ?? "null",
    );
    const keys = ({ size, rows }: MotionAccumulator["pairs"]) => {
      expect(Object.keys(rows)).toHaveLength(size);
      return Object.keys(rows).map(Number);
    };
    return {
      colors,
      live: live.map((run) => run.key).sort((a, b) => a - b),
      jerseys: keys(jerseys),
      pairs: keys(pairs),
    };
  }
  function held(...worn: (keyof typeof teams)[]) {
    const keys = worn.flatMap((color) =>
      teams[color].map((number) => printKey(number, color)),
    );
    return {
      live: keys,
      jerseys: keys,
      pairs: worn.map((c) => printKey(teams[c][0], c) * 100 + teams[c][1]),
    };
  }
  /** Our color is not known, until what this returns is called. */
  const unread = () =>
    db(({ sql }) => {
      const read = sql.exec("SELECT * FROM hone_reads").one();
      sql.exec("DELETE FROM hone_reads");
      const names = Object.keys(read);
      return () =>
        db(({ sql }) =>
          sql.exec(
            `INSERT INTO hone_reads(${names}) VALUES(${names.map(() => "?")})`,
            ...Object.values(read),
          ),
        );
    });

  it("are all a checkpoint holds, in the first read and after a choice", async () => {
    await game();
    await drain(film());
    expect(await current()).toMatchObject({ status: "queued", cursor: 8 });
    expect(await checkpoint()).toEqual({ colors, ...held(9) });
    await evictDurableObject(workshop());
    expect(await finish()).toEqual([8]);
    expect(await motion()).toEqual({ colors, ...rows(9) });

    await chosen(4, 9);
    await drain(film());
    expect(await checkpoint()).toEqual({ colors, ...held(4) });
    expect(await finish()).toEqual([8]);
    expect(await motion()).toEqual({ colors, ...rows(4) });
  });

  it("keep the color of a team last seen many checkpoints ago", async () => {
    await game();
    for (const [i, part] of [...index.parts.entries()].slice(2))
      await put(`${own}${i}.json`, readings(part.seconds));
    for (const cursor of [2, 4, 6, 8]) {
      const due = await db(({ sql }) => studyAlarm(sql));
      const at = Math.max(now, due ?? 0);
      // Five seconds pass with the first two maps.
      await db((storage) =>
        drainStudies(storage, film(), guildId, allowed, at, () => at + 5000),
      );
      expect((await current()).cursor).toBe(cursor);
      expect(await checkpoint()).toEqual({ colors, ...held(9) });
    }
    await finish();
    expect(await motion()).toEqual({ colors, ...rows(9) });
  });

  it("leave a checkpoint as it is while our color is not known", async () => {
    await game();
    await unread();
    await drain(film());
    expect(await checkpoint()).toEqual(held(4, 9));
    await finish();
    expect(await motion()).toEqual(none);
  });

  it("are both sides in a checkpoint where the team plays itself", async () => {
    await game("scrimmage");
    await drain(film());
    expect(await checkpoint()).toEqual(held(4, 9));
    await finish();
    expect(await motion()).toEqual(rows(4, 9));
  });

  it("end right from a checkpoint that holds both sides", async () => {
    await game();
    const known = await unread();
    await drain(film());
    const { progress } = await current();
    await known();
    expect(await finish()).toEqual([8]);
    expect(await motion()).toEqual({ colors, ...rows(9) });

    await chosen(4, 9);
    await drain(film());
    await db(({ sql }) =>
      sql.exec("UPDATE hone_studies SET progress=?", progress),
    );
    expect(await finish()).toEqual([8]);
    expect(await motion()).toEqual({ colors, ...rows(4) });
  });

  it.each(["forgotten", "left out"])(
    "are without somebody %s, also from the middle of a read",
    async (how) => {
      await game();
      await finish();
      await chosen(4, 9);
      await chosen(9, 4);
      await drain(film());
      await db(({ sql }) => {
        if (how === "forgotten")
          markForgotten(
            sql,
            { team_id: "t", film: "game-job", number: 0, color: 9 },
            0,
          );
        else
          sql.exec(
            "INSERT INTO lineup_excluded(person_id,at,inherited) VALUES ('p',0,0)",
          );
      });
      const eight = {
        colors,
        jerseys: rows(9).jerseys.filter((j) => j.number === 8),
        pairs: [],
      };
      await finish();
      expect(await motion()).toEqual(eight);
      await chosen(4, 9);
      await chosen(9, 4);
      await finish();
      expect(await motion()).toEqual(eight);
    },
  );
});
