import { env, runInDurableObject } from "cloudflare:test";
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
import {
  type AgainEnd,
  type AgainJob,
  againWake,
  commitAgain,
  deliverAgain,
  fitsNight,
  nightOf,
} from "../src/team/coaching/record/again";
import { orderAgain } from "../src/team/coaching/record/again-work";
import { headKey } from "../src/team/coaching/record/form";
import { versionsNow } from "../src/team/coaching/record/versions";
import type { ReplayManifest } from "../src/team/coaching/replay-format";
import { keyOf } from "../src/team/coaching/resources";
import { teamModule } from "../src/team/module";
import manifest from "../video/weights.json";
import { head } from "./fixtures/record/readings";
import { guildId, userId, workshop } from "./helpers";
import { admitted } from "./hone-admitted-fixture";
import { outbound } from "./setup";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const real = env as Env;
const hour = 3_600_000;
/** One o'clock at night in Seattle, in winter. */
const one = Date.UTC(2030, 0, 15, 9);
const day = 24 * hour;
const policy = {
  HONE_PROCESSING: "on",
  HONE_OPENAI_API_KEY: "test-only-openai",
};
const rink = { venue: "Sno-King Renton", surface: "Rink #1" };

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
let log: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: one });
  log = vi.spyOn(console, "log").mockImplementation(() => {});
  await workshop().bootstrap(guildId);
  await db((sql) => {
    seedTeam(sql, "t");
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t',1,1,1)",
    );
  });
});
afterEach(() => {
  expect(outbound).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const db = <T>(fn: (sql: SqlStorage, ctx: DurableObjectState) => T) =>
  runInDurableObject(workshop(), (_, ctx) => fn(ctx.storage.sql, ctx));
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
const film = (id: string) => `game-${id}`;
const folder = (id: string) => `replays/${keyOf(guildId, "t")}/${film(id)}/`;

const pieces = (seconds: number) =>
  Array.from({ length: Math.ceil(seconds / 20) }, (_, n) => ({
    start: n * 20,
    seconds: Math.min(20, seconds - n * 20),
  }));
/** A reviewed game whose film is stored. The later its day, the newer it is. */
async function game(
  id: string,
  {
    ago = 2,
    seconds = 75 * 60,
    request = {},
    index = {},
    versions,
    nets,
    replay = { parts: 3, mapped: true, record: true },
    level = "own",
  }: {
    ago?: number;
    seconds?: number;
    request?: object;
    index?: object;
    versions?: object;
    nets?: object;
    replay?: object | null;
    level?: string;
  } = {},
) {
  const starts = Math.floor((one - ago * day) / 1000);
  const said = {
    ...JSON.parse((await admitted("game")).request),
    ...request,
  };
  await db((sql) => {
    sql.exec(
      `INSERT INTO games(id,team_id,kind,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
        VALUES (?1,'t','game',?2,?2+3600,'America/Los_Angeles','2030-01-13','12:00','Wolves','manual','final',0,0)`,
      ...[id, starts],
    );
    sql.exec(
      `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
        home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
        VALUES (?1,'t',?1,?1,?6,'game',?2,'complete',?3,?3,?3,?3+3600,'t',json_array('name','wolves'),'Ours','Wolves',
          'home',?4,'{}',1,?5)`,
      ...[id, userId, starts, JSON.stringify(said)],
      ...[JSON.stringify({ complete: true, ...(replay && { replay }) }), level],
    );
    sql.exec(
      "INSERT OR IGNORE INTO hone_path_films(team_id,film,job,parts) VALUES ('t',?,?,'{}')",
      ...[film(id), id],
    );
  });
  const manifest = {
    ...{ version: 1, seconds, lens: [0, 0, 0] },
    parts: pieces(seconds),
    ...index,
  } as ReplayManifest;
  await real.HONE_FILM.put(`${folder(id)}index.json`, JSON.stringify(manifest));
  await real.HONE_FILM.put(
    headKey(folder(id)),
    JSON.stringify({ ...head, versions, nets }),
  );
}
type Row = {
  film: string;
  state: string;
  tries: number;
  next_at: number;
  run: string | null;
};
const rows = () =>
  db((sql) =>
    sql
      .exec<Row>("SELECT film,state,tries,next_at,run FROM hone_again")
      .toArray(),
  );
const row = async (id: string) =>
  (await rows()).find((r) => r.film === film(id));
const wake = () => db((sql) => againWake(sql)[0]);
/** What the Workshop's alarm does, and what the runners hear of it. */
async function tick(over: Partial<Env> = {}) {
  const started: AgainJob[] = [];
  const names: string[] = [];
  await runInDurableObject(workshop(), (_, { storage }) =>
    deliverAgain({
      storage,
      env: {
        ...real,
        ...policy,
        ...over,
        HONE_RUNNERS: {
          getByName: (name: string) => {
            names.push(name);
            return {
              startAgain: async (job: AgainJob) => {
                started.push(job);
              },
            };
          },
        },
      },
      league: { guildId },
    } as unknown as Core),
  );
  expect(names).toEqual(
    started.map((j) => `${keyOf(guildId, "t")}:again:${j.film}:${j.made}`),
  );
  return started;
}
const only = async (over?: Partial<Env>) => {
  const [job, ...more] = await tick(over);
  expect(more).toEqual([]);
  if (!job) throw new Error("Nothing began");
  return job;
};
const end = (job: AgainJob, why: AgainEnd) =>
  runInDurableObject(workshop(), (_, { storage }) =>
    commitAgain(storage, real.HONE_FILM, true, job, { action: "end", why }),
  );

describe("the hours of the night", () => {
  it.each([
    ["a winter night", [2030, 0, 15, 9], [2030, 0, 15, 15]],
    ["a summer night", [2030, 6, 15, 8], [2030, 6, 15, 14]],
    // Two o'clock is skipped, and has twice the hour before it.
    ["the night that is an hour short", [2030, 2, 10, 9], [2030, 2, 10, 14]],
    ["the night that is an hour long", [2030, 10, 3, 8], [2030, 10, 3, 15]],
  ] as const)("are one to seven on %s", (_, from, until) => {
    const night = {
      from: Date.UTC(...(from as [number, number, number, number])),
      until: Date.UTC(...(until as [number, number, number, number])),
    };
    for (const at of [night.from - 1, night.from, night.until - 1])
      expect(nightOf(at)).toEqual(night);
    expect(nightOf(night.until).from).toBeGreaterThan(night.until + 17 * hour);
  });

  it("hold a film that ends in them, and no other", () => {
    const { until } = nightOf(one);
    expect(fitsNight(3600, until - 0.65 * hour, until)).toBe(true);
    expect(fitsNight(3600, until - 0.65 * hour + 1, until)).toBe(false);
  });
});

describe("the films that are read again", () => {
  it("go one after the other, the newest first, each try under a name of its own", async () => {
    await game("old", { ago: 9 });
    await game("new", { ago: 1 });
    await game("mid", { ago: 5 });
    expect(await wake()).toBe(one);
    const names = new Set<string>();
    for (const id of ["new", "mid", "old"]) {
      const job = await only();
      expect(job).toMatchObject({
        ...{ guildId, teamId: "t", film: film(id), seconds: 4500, rink },
        ...{ until: one + 6 * hour, side: "home" },
      });
      expect(job.made).toMatch(/^[0-9a-f]{12}$/);
      names.add(job.made);
      expect(await row(id)).toMatchObject({ state: "running" });
      // Nothing else begins beside it.
      expect(await tick()).toEqual([]);
      expect(await wake()).toBe(Date.now() + 300_000);
      await end(job, "never");
      expect(await row(id)).toMatchObject({ state: "rests", run: null });
    }
    expect(names.size).toBe(3);
    expect(await tick()).toEqual([]);
    expect(await wake()).toBeUndefined();
  });

  it("begin once when two alarms come at the same time", async () => {
    await game("first");
    const began = await Promise.all([tick(), tick(), tick()]);
    expect(began.flat()).toHaveLength(1);
    expect((await rows()).map((r) => r.state)).toEqual(["running"]);
  });

  it("are started again under the same name while the runner is not heard of", async () => {
    await game("first");
    const job = await only();
    pass(299_000);
    expect(await tick()).toEqual([]);
    pass(1000);
    expect(await only()).toEqual(job);
    expect(await only().catch(() => null)).toBeNull();
  });

  it("wait outside the night, and do not begin when they cannot end in it", async () => {
    await game("first", { seconds: 3600 });
    for (const at of [one - 1, one + 6 * hour, one + 12 * hour]) {
      vi.setSystemTime(at);
      expect(await tick()).toEqual([]);
      expect(await rows()).toEqual([]);
      expect(await wake()).toBe(at < one ? one : one + day);
    }
    vi.setSystemTime(one + 5.35 * hour + 1);
    expect(await tick()).toEqual([]);
    expect(await row("first")).toMatchObject({
      ...{ state: "waiting", tries: 0, next_at: (one + day) / 1000 },
    });
    expect(await wake()).toBe(one + day);
    vi.setSystemTime(one + day);
    await only();
  });

  const before = { places: 1, puck: 1, answers: 1, skeletons: 1 };
  const givenUp = (id: string) =>
    db((sql) =>
      sql.exec(
        "INSERT INTO hone_bodies(team_id,film,state,tries,next_at) VALUES ('t',?,'without',3,0)",
        film(id),
      ),
    );
  const skeletons = (id: string) =>
    db((sql) =>
      sql
        .exec("SELECT state,tries FROM hone_bodies WHERE film=?", film(id))
        .one(),
    );

  it("send a film four times as wide as high to the job of its bodies alone", async () => {
    await game("wide", { index: { view: [180, 45] }, versions: before });
    await givenUp("wide");
    expect(await tick()).toEqual([]);
    expect(await skeletons("wide")).toEqual({ state: "waiting", tries: 0 });
    expect(await row("wide")).toMatchObject({ state: "rests" });
  });

  it.each([
    ["twice as wide as high", { versions: { ...versionsNow(), skeletons: 1 } }],
    [
      "four times as wide, with its skeletons of today",
      { index: { view: [180, 45] }, versions: versionsNow() },
    ],
  ])("leave the bodies of a film %s as they were", async (_, over) => {
    await game("first", over);
    await givenUp("first");
    expect(await tick()).toEqual([]);
    expect(await skeletons("first")).toEqual({ state: "without", tries: 3 });
    expect(await row("first")).toMatchObject({ state: "rests" });
  });

  it("give their place in a short rest of the night to a shorter one", async () => {
    await game("long", { ago: 1, seconds: 80 * 60 });
    await game("short", { ago: 3, seconds: 30 * 60 });
    vi.setSystemTime(one + 5.35 * hour);
    expect((await only()).film).toBe(film("short"));
  });

  it.each([
    ["without a replay", { replay: null }],
    ["without a record", { replay: { parts: 3, mapped: true } }],
    ["of scouting", { request: { recordOnly: true } }],
    ["of another kind of review", { level: "deep" }],
  ])("are never looked at %s", async (_, over) => {
    await game("first", over as object);
    expect(await wake()).toBeUndefined();
    expect(await tick()).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it.each([
    ["over ninety minutes", { seconds: 90 * 60 + 1 }],
    ["flat", { index: { lens: undefined } }],
    [
      "flat for a while",
      {
        index: {
          parts: pieces(4500).map((p, n) =>
            n === 9 ? { ...p, plain: true } : p,
          ),
        },
      },
    ],
    ["of a fixed view", { index: { view: [90, 50] } }],
    ["as new as they can be", { versions: versionsNow() }],
    ["that somebody uploaded", { request: { feeds: ["upload"] } }],
    ["without a recording", { request: { recording: undefined } }],
    [
      "of a rink nobody knows",
      {
        request: { recording: { venue: "Nowhere", surface: "Pond" } },
      },
    ],
  ])("rest until the next raise when they are %s", async (_, over) => {
    await game("first", over as object);
    expect(await tick()).toEqual([]);
    expect(await row("first")).toMatchObject({ state: "rests", tries: 0 });
    expect(await wake()).toBeUndefined();
    // The film code has another number.
    await db((sql) =>
      sql.exec(`UPDATE hone_again SET versions='{"places":0}'`),
    );
    expect(await wake()).toBe(one);
  });

  it("are taken at ninety minutes exactly", async () => {
    await game("first", { seconds: 90 * 60 });
    await only();
  });

  it("are looked at one an alarm while the store does not answer", async () => {
    for (const [n, id] of ["first", "second", "third"].entries())
      await game(id, { ago: 2 + n });
    const get = vi.fn(async () => {
      throw new Error("No answer");
    });
    expect(await tick({ HONE_FILM: { get } as unknown as R2Bucket })).toEqual(
      [],
    );
    expect((await rows()).map(({ film }) => film)).toEqual([film("first")]);
    // The others are due at once: nothing waits longer than its own store does.
    expect(await wake()).toBe(one);
  });

  it("rest when their files are not there, and wait ten minutes when the store does not answer", async () => {
    await game("first");
    const broken = {
      get: async () => {
        throw new Error("No answer");
      },
    } as unknown as R2Bucket;
    expect(await tick({ HONE_FILM: broken })).toEqual([]);
    expect(await row("first")).toMatchObject({
      ...{ state: "waiting", tries: 0, next_at: one / 1000 + 600 },
    });
    pass(600_000);
    await real.HONE_FILM.delete(`${folder("first")}index.json`);
    expect(await tick()).toEqual([]);
    expect(await row("first")).toMatchObject({ state: "rests" });
  });

  it.each([
    ["a review", "UPDATE hone_jobs SET state='reserved' WHERE id='other'"],
    ["one under way", "UPDATE hone_jobs SET state='running' WHERE id='other'"],
    [
      "the first skeletons of a film",
      "INSERT INTO hone_bodies(team_id,film,state,next_at) VALUES ('t','game-other','waiting',0)",
    ],
    [
      "skeletons under way",
      "INSERT INTO hone_bodies(team_id,film,state,next_at) VALUES ('t','game-other','running',0)",
    ],
  ])("wait for %s", async (_, busy) => {
    await game("first");
    await game("other", { ago: 6 });
    await db((sql) => {
      sql.exec("DELETE FROM hone_bodies");
      sql.exec(busy);
    });
    expect(await tick()).toEqual([]);
    expect(await rows()).toEqual([]);
    expect(await wake()).toBe(one + 600_000);
  });

  it("look once more after the files, when a review came meanwhile", async () => {
    await game("first");
    const slow = {
      get: async (key: string) => {
        const file = await real.HONE_FILM.get(key);
        await db((sql) =>
          sql.exec("UPDATE hone_jobs SET state='reserved',id='other'"),
        ).catch(() => {});
        await db((sql) => sql.exec("UPDATE hone_jobs SET state='reserved'"));
        return file;
      },
    } as unknown as R2Bucket;
    expect(await tick({ HONE_FILM: slow })).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it("wait for the next night while the team has no Hone+ or no film is read at all", async () => {
    await game("first");
    expect(await tick({ HONE_PROCESSING: "off" as "on" })).toEqual([]);
    expect(await wake()).toBe(one + day);
    vi.setSystemTime(one + day);
    await db((sql) => sql.exec("UPDATE team_hone SET plus_enabled=0"));
    expect(await tick()).toEqual([]);
    expect(await wake()).toBe(one + 2 * day);
  });
});

describe("films and the networks", () => {
  const released = manifest.numbers.live;
  const other = "a".repeat(64);
  const keeps = (sha256: string, since: number, settled: boolean) =>
    runInDurableObject(
      real.HONE_COORDINATOR.getByName("installation"),
      (_, { storage }) =>
        storage.kv.put("networks", {
          v: 1,
          count: null,
          networks: [
            {
              ...{ part: "numbers", floor: released, since, settled },
              net: {
                ...{ sha256, bytes: 5 },
                form: { sha256: "b".repeat(64), bytes: 4 },
              },
            },
          ],
        }),
    );

  it("are not due during a watch, and are after the way back", async () => {
    const versions = versionsNow();
    await game("watched", { versions, nets: { numbers: other } });
    await game("before", { ago: 5, versions, nets: { numbers: released } });
    await keeps(other, 0, false);
    expect(await tick()).toEqual([]);
    await keeps(released, Date.now(), true);
    const job = await only();
    expect(job.film).toBe(film("watched"));
    expect(job.nets?.map((n) => n.net.sha256)).toEqual([released]);
    // The order is the same however often it is sent, whatever the store says meanwhile.
    await keeps(other, Date.now() + 1, true);
    pass(300_000);
    expect(await only()).toEqual(job);
  });

  it.each([0, 1, 2])(
    "are due after a way back to a released network that failed %i times",
    async (times) => {
      const versions = versionsNow();
      const installation = real.HONE_COORDINATOR.getByName("installation");
      await keeps(released, 0, true);
      const floor = await installation.netsNow();
      for (let n = 0; n < times; n++)
        await installation.netsRan(`no${n}`, {
          nets: floor,
          said: { numbers: "failed" },
        });
      // Jobs run well afterwards, with the list as it is handed out now.
      await installation.netsRan("ok", {
        nets: await installation.netsNow(),
        said: { numbers: released },
      });
      await game("watched", { versions, nets: { numbers: other } });
      await keeps(other, 1, false);
      expect(await tick()).toEqual([]);
      await keeps(released, Date.now(), true);
      pass(day);
      expect((await only()).film).toBe(film("watched"));
      await runInDurableObject(installation, (_, { storage }) =>
        storage.deleteAll(),
      );
    },
  );

  it("are read with the released network once the operator says released only", async () => {
    await game("read", { versions: versionsNow(), nets: { numbers: other } });
    await keeps(other, 1, true);
    const coordinator = real.HONE_COORDINATOR.getByName("installation");
    await coordinator.setNetworksWord(
      "released",
      "itself",
      "100000000000000900",
    );
    expect((await only()).nets).toEqual([]);
    await runInDurableObject(coordinator, (_, { storage }) =>
      storage.deleteAll(),
    );
  });

  it("are read with the released network though they rested during a first watch", async () => {
    await game("watched", {
      versions: versionsNow(),
      nets: { numbers: other },
    });
    // A night looks at it, finds nothing due and lets it rest.
    await keeps(other, 1, false);
    expect(await tick()).toEqual([]);
    expect(await row("watched")).toMatchObject({ state: "rests" });
    const coordinator = real.HONE_COORDINATOR.getByName("installation");
    await coordinator.setNetworksWord(
      "released",
      "itself",
      "100000000000000900",
    );
    pass(day);
    expect((await only()).nets).toEqual([]);
    await runInDurableObject(coordinator, (_, { storage }) =>
      storage.deleteAll(),
    );
  });

  it("are due for a settled network other than theirs, but not where nothing asked it", async () => {
    const versions = versionsNow();
    await game("asked", { versions });
    await game("unasked", { ago: 1, versions, nets: { numbers: "nothing" } });
    await keeps(other, 1, true);
    expect((await only()).film).toBe(film("asked"));
  });
});

describe("a list that is not whole", () => {
  const other = "a".repeat(64);
  const installation = () =>
    real.HONE_COORDINATOR.getByName("installation") as DurableObjectStub;
  const keeps = (networks: object[], word = "itself") =>
    runInDurableObject(installation(), (_, { storage }) => {
      storage.kv.put("networks-word", word);
      storage.kv.put("networks", { v: 1, count: null, networks });
    });
  const judge = {
    part: "puck-judge" as const,
    floor: manifest["puck-judge"].live,
    net: { sha256: other, bytes: 5 },
    since: 1,
    settled: true,
  };
  afterEach(() =>
    runInDurableObject(installation(), (_, { storage }) => storage.deleteAll()),
  );
  const made = () =>
    game("made", {
      versions: versionsNow(),
      nets: { "puck-judge": other },
    });

  it("leaves a part it does not name as it was, but not under released", async () => {
    await made();
    await keeps([judge]);
    expect(await tick()).toEqual([]);
    await keeps([]);
    pass(day);
    await db((sql) => sql.exec("DELETE FROM hone_again"));
    expect(await tick()).toEqual([]);
    await keeps([judge], "released");
    pass(day);
    await db((sql) => sql.exec("DELETE FROM hone_again"));
    expect((await only()).film).toBe(film("made"));
  });

  it("never makes a film due for a part it leaves out", async () => {
    await made();
    await keeps([judge]);
    expect(await tick()).toEqual([]);
    await keeps([]);
    pass(day);
    await game("released", {
      versions: versionsNow(),
      nets: { "puck-judge": judge.floor },
    });
    expect(await tick()).toEqual([]);
  });

  it("starts no film for its network alone when there is no list", async () => {
    await made();
    await keeps([judge]);
    expect(await tick()).toEqual([]);
    pass(day);
    await db((sql) => sql.exec("DELETE FROM hone_again"));
    // What was held against last: another network than the film's.
    await db((_, { storage }) =>
      storage.kv.put("again-nets", {
        "puck-judge": { sha256: "c".repeat(64), since: 2 },
      }),
    );
    expect(
      await tick({
        HONE_COORDINATOR: {
          getByName: () => ({
            netsReleased: () => Promise.reject(new Error("down")),
          }),
        } as unknown as Env["HONE_COORDINATOR"],
      }),
    ).toEqual([]);
  });

  it("is left out of the third try, which remembers what it left out", async () => {
    await game("first");
    await keeps([judge]);
    for (let night = 1; night <= 2; night++) {
      const job = await only();
      expect(job.nets).toEqual([judge]);
      await end(job, "failed");
      vi.setSystemTime(one + night * day);
    }
    const last = await only();
    expect([last.nets, last.doubted]).toEqual([[], [judge]]);
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({ event: "film_networks_released" }),
    );
  });

  it("is remembered only while the film waits for another try", async () => {
    await game("first");
    await keeps([judge]);
    await end(await only(), "failed");
    expect((await row("first"))?.run).toBe(
      JSON.stringify({ had: [`puck-judge:${other}`] }),
    );
    vi.setSystemTime(one + day);
    await end(await only(), "never");
    expect(await row("first")).toMatchObject({ state: "rests", run: null });
  });

  it("stays in the third try when the earlier ones never had it", async () => {
    await game("first");
    for (let night = 1; night <= 2; night++) {
      await end(await only(), "failed");
      vi.setSystemTime(one + night * day);
    }
    // One still on trial does not begin the count of tries anew.
    const fresh = { ...judge, settled: false };
    await keeps([fresh]);
    const last = await only();
    expect([last.nets, last.doubted]).toEqual([[fresh], undefined]);
  });
});

describe("the end of a try", () => {
  it("rests after three nights that failed, until another raise", async () => {
    await game("first");
    for (let night = 1; night <= 3; night++) {
      await end(await only(), "failed");
      expect(await row("first")).toMatchObject({
        state: night < 3 ? "waiting" : "rests",
        tries: night,
      });
      // Not twice in one night.
      expect(await tick()).toEqual([]);
      vi.setSystemTime(one + night * day);
    }
    expect(await tick()).toEqual([]);
    await db((sql) =>
      sql.exec(`UPDATE hone_again SET versions='{"places":0}'`),
    );
    await end(await only(), "failed");
    expect(await row("first")).toMatchObject({ state: "waiting", tries: 1 });
  });

  it("is no failure when something else came first, however often", async () => {
    await game("first");
    for (let night = 1; night <= 5; night++) {
      await end(await only(), "stopped");
      expect(await row("first")).toMatchObject({
        ...{ state: "waiting", tries: 0, next_at: (one + night * day) / 1000 },
      });
      vi.setSystemTime(one + night * day);
    }
  });

  it("leaves the night to the other films", async () => {
    await game("first", { ago: 1 });
    await game("second", { ago: 2 });
    await end(await only(), "stopped");
    expect((await only()).film).toBe(film("second"));
  });

  it("is told by the try that runs alone, and once", async () => {
    await game("first");
    const old = await only();
    await end(old, "stopped");
    vi.setSystemTime(one + day);
    const now = await only();
    const before = await rows();
    for (const why of ["failed", "never", "gone"] as const)
      expect(await end(old, why)).toEqual({ over: true });
    expect(await rows()).toEqual(before);
    await end(now, "failed");
    await end(now, "failed");
    expect(await row("first")).toMatchObject({ tries: 1 });
  });

  it("says counts and fixed words, and nothing of a film or a person", async () => {
    await game("first");
    for (const [n, why] of (
      ["stopped", "failed", "never"] as const
    ).entries()) {
      vi.setSystemTime(one + n * day);
      await end(await only(), why);
    }
    expect(log.mock.calls).toEqual(
      ["stopped", "failed", "never"].map((code) => [
        JSON.stringify({ event: "film_again_ended", code }),
      ]),
    );
  });

  it("ends a try at its next word when the team has no Hone+ any more", async () => {
    await game("first");
    const job = await only();
    await db((sql) => sql.exec("UPDATE team_hone SET plus_enabled=0"));
    expect(
      await runInDurableObject(workshop(), (_, { storage }) =>
        commitAgain(storage, real.HONE_FILM, true, job, { action: "write" }),
      ),
    ).toEqual({ over: true });
    expect(await row("first")).toMatchObject({ state: "waiting", tries: 0 });
  });

  it("asks the film program for a record alone, with nothing to pay", async () => {
    await game("first");
    const order = orderAgain(await only(), [{ offset: 0, seconds: 4500 }]);
    expect(order).toMatchObject({
      ...{ recordOnly: true, downloads: 0, upgrade: false, openaiMicros: 0 },
      ...{ feeds: [], numbers: [], maxClips: 0, footageMinutes: 75 },
      recording: { ...rink, view: "pano" },
    });
    const starts = await db(
      (sql) =>
        sql.exec<{ at: number }>("SELECT starts_at at FROM hone_jobs").one().at,
    );
    expect(order.startsAt).toBe(starts);
    expect(order.endsAt).toBe(starts + 4500);
    expect(order.expectedSide).toMatch(/^(home|away)$/);
    expect(order).not.toHaveProperty("proxy");
    expect(JSON.stringify(order)).not.toMatch(/openai[^M]|livebarn|key|pass/i);
  });
});
