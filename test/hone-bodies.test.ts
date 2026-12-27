import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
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
import { bodyCosts, budgetMonth, holdBody } from "../src/team/coaching/budget";
import { computeMicrosPerSecond } from "../src/team/coaching/budget-pricing";
import { forgetFilm } from "../src/team/coaching/forget";
import {
  type BodyJob,
  type BodyUpdate,
  bodyPaths,
  bodyRunner,
  deliverBodies,
} from "../src/team/coaching/record/bodies";
import type { NumberRow } from "../src/team/coaching/record/carry";
import {
  type Head,
  headKey,
  type PathRow,
  recordKey,
  type Shift,
  unpackPart,
} from "../src/team/coaching/record/form";
import { writeNumbers } from "../src/team/coaching/record/numbers";
import { lateWait, withBody } from "../src/team/coaching/record/store";
import type { ReplayManifest } from "../src/team/coaching/replay-format";
import { keyOf } from "../src/team/coaching/resources";
import { teamModule } from "../src/team/module";
import {
  aside,
  gz,
  keep,
  keys,
  made,
  madeBody,
  minutes,
} from "./fixtures/record/bodies";
import madeUp from "./fixtures/record/made-up.json";
import { guildId, userId, workshop } from "./helpers";
import { outbound } from "./setup";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const now = Date.UTC(2030, 0, 15, 20) / 1000;
const start = now - 2 * 86400;
const real = env as Env;
const film = "game-first";
const prefix = `replays/${keyOf(guildId, "t")}/${film}/`;
const head = withBody(made, madeBody) as Head;
const rows = madeUp.numbers as unknown as NumberRow[];
const policy = {
  HONE_PROCESSING: "on",
  HONE_LIVEBARN_EMAIL: "test-only@example.invalid",
  HONE_LIVEBARN_PASSWORD: "test-only-password",
  HONE_OPENAI_API_KEY: "test-only-openai",
  HONE_BODY_TEAMS: `${guildId}:t`,
};
/** Twenty seconds a piece. The third is from a flat camera and has no map. */
const replay: ReplayManifest = {
  version: 1,
  seconds: 70,
  lens: [0, 0, 0],
  parts: [
    { start: 0, seconds: 20 },
    { start: 20, seconds: 20 },
    { start: 40, seconds: 10, plain: true },
    { start: 50, seconds: 20 },
  ],
};

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const db = <T>(fn: (sql: SqlStorage, ctx: DurableObjectState) => T) =>
  runInDurableObject(workshop(), (_, ctx) => fn(ctx.storage.sql, ctx));
const seconds = () => Math.floor(Date.now() / 1000);
const later = (by: number) => vi.setSystemTime(Date.now() + by * 1000);

async function review(id: string, at = start) {
  const drawn = {
    paths: (await unpackPart(
      "paths",
      aside("paths", "0").buffer as ArrayBuffer,
      made,
    )) as PathRow[],
    shifts: (await unpackPart(
      "shifts",
      aside("shifts", "0").buffer as ArrayBuffer,
      made,
    )) as Shift[],
  };
  await db((sql) => {
    sql.exec(
      `INSERT INTO games(id,team_id,kind,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
        VALUES (?1,'t','game',?2,?2+3600,'America/Los_Angeles','2030-01-13','12:00','Wolves','manual','final',0,0)`,
      ...[id, at],
    );
    sql.exec(
      `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
        home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
        VALUES (?1,'t',?1,?1,'own','game',?2,'complete',?3,?3,?3,?3+3600,'t',json_array('name','wolves'),'Ours','Wolves',
          'home','{}','{}',1,'{"complete":false,"replay":{"parts":4,"mapped":true}}')`,
      ...[id, userId, at],
    );
    for (const [person, number] of [
      ["t-a", 9],
      ["t-b", 17],
      ["t-c", 22],
    ] as const)
      sql.exec(
        "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES (?,?,?,0)",
        ...[id, number, person],
      );
    sql.exec(
      "UPDATE hone_studies SET home_color=1,away_color=6 WHERE team_id='t' AND source='game-'||?",
      id,
    );
    expect(writeNumbers(sql, "t", `game-${id}`, rows, drawn)).toBe(true);
  });
}

beforeEach(async () => {
  vi.setSystemTime(now * 1000);
  // As in the tests of the runner: a platform timeout would outlive the mocked container.
  vi.spyOn(AbortSignal, "timeout").mockImplementation(
    () => new AbortController().signal,
  );
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (instance, { storage: { sql } }) => {
    Object.assign(instance, { env: { ...real, ...policy } });
    seedTeam(sql, "t");
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t',1,1,1)",
    );
  });
  await review("first");
  await keep(prefix);
  await real.HONE_FILM.put(`${prefix}index.json`, JSON.stringify(replay));
  for (const n of [0, 1, 2, 3]) {
    await real.HONE_FILM.put(`${prefix}${n}.mp4`, `movie ${n}`);
    if (n !== 2) await real.HONE_FILM.put(`${prefix}${n}.json`, `map ${n}`);
  }
});
afterEach(() => {
  expect(outbound).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

type Row = {
  state: string;
  tries: number;
  next_at: number;
  run: string;
  cut: string;
};
const row = (of = film) =>
  db(
    (sql) =>
      sql
        .exec<Row>(
          "SELECT state,tries,next_at,run,cut FROM hone_bodies WHERE film=?",
          of,
        )
        .toArray()[0],
  );
const costs = () => db((sql) => bodyCosts(sql, "t", budgetMonth(seconds())));
/** What the Workshop does each time it wakes. */
const tick = (over: Partial<typeof policy> = {}) =>
  runInDurableObject(workshop(), (_, { storage }) =>
    deliverBodies({
      storage,
      env: { ...real, ...policy, ...over },
      league: { guildId },
    } as unknown as Core),
  );
const stored = async () =>
  (await (await real.HONE_FILM.get(headKey(prefix)))?.json<Head>()) as Head;
const bodies = async () =>
  (await keys(prefix)).filter((key) => key.includes("/body-"));
const nothing = async () => {
  await expect(bodies()).resolves.toEqual([]);
  expect((await stored()).parts.body).toBeUndefined();
};
/** Every other file of the film, with the mark of its bytes. */
const others = async () =>
  (await real.HONE_FILM.list({ prefix })).objects
    .filter((o) => !o.key.includes("/body-") && !o.key.endsWith("head.json"))
    .map((o) => [o.key, o.etag]);
const coordinator = () => real.HONE_COORDINATOR.getByName("installation");

/** The runner with a made-up container that asks for its pieces in turn. */
async function machine(files?: Record<string, Uint8Array>, of = film) {
  const stub = bodyRunner(real, { guildId, teamId: "t", film: of });
  const host = {
    files: files ?? (await minutes()),
    film: real.HONE_FILM,
    traffic: [] as string[],
    auth: new Set<string | null>(),
    posts: [] as Record<string, unknown>[],
    left: undefined as number[] | undefined,
    status: undefined as (() => Response) | undefined,
    body: madeBody,
    updates: [] as BodyUpdate[],
    /** Runs before the Workshop is asked. */
    before: undefined as ((update: BodyUpdate) => unknown) | undefined,
    /** The Workshop takes the word, and its answer is lost. */
    after: undefined as ((update: BodyUpdate) => unknown) | undefined,
  };
  const container = {
    running: false,
    start: vi.fn((_options: ContainerStartupOptions) => {
      container.running = true;
      host.left = undefined;
    }),
    destroy: vi.fn(async () => {
      container.running = false;
    }),
    setInactivityTimeout: vi.fn(async () => {}),
    getTcpPort: () => ({
      async fetch(url: string, init: RequestInit) {
        const path = new URL(url).pathname;
        host.traffic.push(`${init.method ?? "GET"} ${path}`);
        host.auth.add(new Headers(init.headers).get("Authorization"));
        const body = await new Response(init.body).text();
        if (path === "/status")
          return (
            host.status?.() ??
            Response.json(
              !host.left
                ? { state: "empty" }
                : host.left.length
                  ? { state: "film", next: host.left[0] }
                  : { state: "done", body: host.body },
            )
          );
        if (path === "/bodies") {
          const post = JSON.parse(body);
          host.posts.push(post);
          host.left = post.pieces.map(({ n }: { n: number }) => n);
        }
        if (path.startsWith("/film/")) host.left?.shift();
        const file = host.files[path.split("/")[3] as string];
        if (path.startsWith("/record/body/"))
          return new Response(file ?? null, { status: file ? 200 : 404 });
        return new Response(null, { status: 204 });
      },
    }),
  };
  const dress = () =>
    runInDurableObject(stub, (instance, state) => {
      Object.assign(instance, {
        ctx: { storage: state.storage, id: state.id, container },
        env: {
          ...real,
          HONE_FILM: host.film,
          HONE_WEIGHTS: undefined,
          WORKSHOPS: {
            getByName: (guild: string) => ({
              async honeBodies(ticket: BodyJob, update: BodyUpdate) {
                host.updates.push(update);
                await host.before?.(update);
                const reply = await real.WORKSHOPS.getByName(guild).honeBodies(
                  ticket,
                  update,
                );
                await host.after?.(update);
                return reply;
              },
            }),
          },
        },
      });
    });
  const work = () =>
    runInDurableObject(stub, async (_, { storage }) => ({
      alarm: await storage.getAlarm(),
      body: storage.kv.get<{
        stage: string;
        token: string;
        job: BodyJob;
        end?: { why: string };
        late?: number;
      }>("body"),
    }));
  const step = async () => {
    await dress();
    const { alarm } = await work();
    if (alarm !== null && alarm > Date.now()) vi.setSystemTime(alarm);
    return runDurableObjectAlarm(stub);
  };
  /** Until `there` holds, or nothing is left to do. */
  const go = async (
    there: (
      body: NonNullable<Awaited<ReturnType<typeof work>>["body"]>,
    ) => boolean = () => false,
  ) => {
    for (let n = 0; n < 80; n++) {
      const { body } = await work();
      if (!body || there(body)) return body;
      await step();
    }
    throw new Error("It goes on for ever");
  };
  await dress();
  return { stub, host, container, dress, work, step, go };
}
/** An hour after the review the Workshop begins the try. */
async function begun(files?: Record<string, Uint8Array>) {
  const m = await machine(files);
  later(3600);
  await tick();
  return m;
}
const at = (stage: string) => (body: { stage: string }) => body.stage === stage;
const ended = (body: { late?: number }) => body.late !== undefined;

describe("the bodies of a film", () => {
  it("are made an hour after the review, and change no other byte", async () => {
    const before = await others();
    const record = await stored();
    const m = await machine();
    later(3599);
    await tick();
    expect((await m.work()).body).toBeUndefined();
    later(1);
    await tick();
    expect(await row()).toMatchObject({ state: "running", tries: 0 });
    expect((await costs()).held).toBe(3 * 3600 * computeMicrosPerSecond);
    await m.go();
    expect(await stored()).toEqual(head);
    expect(record).toEqual(made);
    expect(await others()).toEqual(before);
    expect(await bodies()).toEqual(
      [0, 1].map((n) => recordKey(prefix, "body", madeBody.make, n, 2)),
    );
    expect(await row()).toMatchObject({ state: "done", tries: 0, cut: "[]" });
    const { held, spent } = await costs();
    expect(held).toBe(0);
    expect(spent).toBeGreaterThan(0);
    expect(await m.work()).toEqual({ alarm: null, body: undefined });
    expect(m.container.running).toBe(false);
    // The place is free again.
    await expect(
      coordinator().enterBody("another", Date.now() + 60_000),
    ).resolves.toBe(true);
  });

  it("are made without a network, from the mapped pieces one by one", async () => {
    await db((sql) => forgetFilm(sql, "t-a", now));
    // Path 1 was somebody's who is forgotten.
    const { rows: all } = JSON.parse(
      await new Response(
        new Blob([(await minutes())["0"] as Uint8Array<ArrayBuffer>])
          .stream()
          .pipeThrough(new DecompressionStream("gzip")),
      ).text(),
    ) as { rows: { id: number }[] };
    const m = await begun({
      ...(await minutes()),
      "0": await gz({ v: 1, rows: all.filter(({ id }) => id !== 1) }),
    });
    await m.go();
    expect(await row()).toMatchObject({ state: "done" });
    expect(m.container.start).toHaveBeenCalledOnce();
    expect(m.container.start.mock.calls[0]?.[0]).toEqual({
      enableInternet: false,
      env: { HONE_RUN_TOKEN: expect.any(String) },
    });
    expect(m.host.auth.size).toBe(1);
    expect(m.host.posts).toHaveLength(1);
    expect(m.host.posts[0]).toMatchObject({
      closed: expect.arrayContaining([1]),
      pieces: [{ n: 0 }, { n: 1 }, { n: 3 }],
    });
    expect(Object.keys(m.host.posts[0] ?? {}).sort()).toEqual([
      "closed",
      "head",
      "lens",
      "pieces",
    ]);
    expect(m.host.traffic.filter((t) => t.startsWith("PUT /film"))).toEqual([
      "PUT /film/0",
      "PUT /film/1",
      "PUT /film/3",
    ]);
  });

  it("know a start that comes twice, or after its try", async () => {
    const m = await begun();
    const { body } = await m.work();
    const job = body?.job as BodyJob;
    await Promise.all([m.stub.startBody(job), m.stub.startBody(job)]);
    later(300);
    await tick();
    expect((await m.work()).body?.token).toBe(body?.token);
    await m.go();
    expect(m.container.start).toHaveBeenCalledOnce();
    await m.stub.startBody(job);
    await m.go();
    expect(m.container.start).toHaveBeenCalledOnce();
    expect(await stored()).toEqual(head);
    expect(await bodies()).toHaveLength(2);
    expect(await row()).toMatchObject({ state: "done", tries: 0 });
  });

  it("go on after a restart at any step", async () => {
    const m = await begun();
    let restarts = 0;
    while ((await m.work()).body) {
      await evictDurableObject(m.stub);
      await m.step();
      if (++restarts > 40) throw new Error("It goes on for ever");
    }
    expect(restarts).toBeGreaterThan(6);
    expect(m.container.start).toHaveBeenCalledOnce();
    expect(await stored()).toEqual(head);
    expect(await row()).toMatchObject({ state: "done", tries: 0 });
  });

  it("are done when only the last answers were lost", async () => {
    const m = await begun();
    let lost = 0;
    m.host.after = ({ action }) => {
      if (action === "done" && lost++ < 8) throw new Error("Lost");
    };
    await m.go();
    expect(lost).toBe(9);
    expect(await stored()).toEqual(head);
    expect(await row()).toMatchObject({ state: "done" });
  });
});

describe("the queue", () => {
  it("takes one game at a time, the newest first", async () => {
    await review("second", start + 86400);
    later(3600);
    await Promise.all([tick(), tick()]);
    expect(await row("game-second")).toMatchObject({ state: "running" });
    expect(await row()).toMatchObject({ state: "waiting" });
    // A game whose folder went: the try fails and the other one's turn comes.
    const m = await machine(undefined, "game-second");
    await m.go();
    expect(await row("game-second")).toMatchObject({
      state: "waiting",
      tries: 1,
    });
    await tick();
    expect(await row()).toMatchObject({ state: "running" });
  });

  it("waits a day, and counts no try, while the month has no room", async () => {
    await db((sql) =>
      holdBody(sql, { teamId: "t", run: "others", micros: 20 * 650_000 }, now),
    );
    const m = await begun();
    expect((await m.work()).body).toBeUndefined();
    expect(await row()).toEqual({
      ...{ state: "waiting", tries: 0, run: null, cut: "[]" },
      next_at: now + 3600 + 86400,
    });
    vi.setSystemTime(Date.UTC(2030, 1, 2));
    await tick();
    expect(await row()).toMatchObject({ state: "running" });
  });

  it("begins nothing for a team that turned Hone+ off, or without a processor", async () => {
    later(3600);
    await tick({ HONE_PROCESSING: "" });
    expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
    await db((sql) => sql.exec("UPDATE team_hone SET plus_enabled=0"));
    later(86400);
    await tick();
    expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
  });

  it("leaves a film without bodies after three tries, in one fixed word", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const m = await begun();
    for (let n = 1; n <= 3; n++) {
      await m.go(at("film"));
      await m.step();
      // The processor went: a deploy, or a failure.
      m.container.running = false;
      await m.go(ended);
      expect(await row()).toMatchObject({
        state: n < 3 ? "waiting" : "without",
        tries: n,
      });
      await m.go();
      later(3600);
      await tick();
    }
    expect((await m.work()).body).toBeUndefined();
    expect(m.container.start).toHaveBeenCalledTimes(3);
    expect(log.mock.calls).toEqual([
      ['{"event":"film_bodies_left","code":"failed"}'],
    ]);
    await nothing();
  });

  it("gives a try three hours", async () => {
    const m = await begun();
    m.host.status = () => Response.json({ state: "working" });
    await m.go(at("film"));
    later(3 * 3600);
    await m.step();
    expect((await m.work()).body?.end).toMatchObject({ why: "failed" });
    await m.go();
    expect(await costs()).toEqual({
      held: 0,
      spent: 3 * 3600 * computeMicrosPerSecond,
    });
  });
});

describe("a review beside them", () => {
  const until = () => Date.now() + 5 * 3600_000;

  it("gets its place as soon as their container has ended", async () => {
    await coordinator().enter("review-1", false, until());
    const m = await begun();
    await m.go((body) => body.stage === "film" && !!m.host.posts.length);
    await expect(coordinator().enter("review-2", false, until())).resolves.toBe(
      true,
    );
    expect(m.container.running).toBe(false);
    await m.go(ended);
    // It is no failure, and begins anew.
    expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
    await nothing();
    await m.go();
    later(900);
    await tick();
    await m.go();
    expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
    expect(m.container.start).toHaveBeenCalledOnce();
    await coordinator().release("review-1", null, true);
    later(900);
    await tick();
    await m.go();
    expect(await row()).toMatchObject({ state: "done", tries: 0 });
    expect(await stored()).toEqual(head);
  });

  it("ends them in the middle of a file", async () => {
    await coordinator().enter("review-1", false, until());
    const m = await begun();
    await m.go(at("take"));
    let entered: boolean | undefined;
    m.host.film = {
      ...bound(),
      put: async (...args: Parameters<R2Bucket["put"]>) => {
        entered ??= await coordinator().enter("review-2", false, until());
        return real.HONE_FILM.put(...args);
      },
    } as unknown as R2Bucket;
    await m.step();
    expect(entered).toBe(true);
    await m.go();
    await nothing();
    expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
  });

  it("lets bodies that are already taken go on", async () => {
    await coordinator().enter("review-1", false, until());
    const m = await begun();
    await m.go(at("name"));
    await coordinator().enter("review-2", false, until());
    expect(m.container.running).toBe(false);
    await m.go();
    expect(await row()).toMatchObject({ state: "done" });
  });

  it("asks again when their runner does not answer, for a minute at most", async () => {
    await coordinator().enter("review-1", false, until());
    const m = await begun();
    await m.go(at("film"));
    m.container.destroy.mockRejectedValue(new Error("Not now"));
    const enter = () => coordinator().enter("review-2", false, until());
    await expect(enter()).resolves.toBe(false);
    // It has its place: no other review gets in before it.
    await expect(coordinator().enter("review-3", false, until())).resolves.toBe(
      false,
    );
    await expect(enter()).resolves.toBe(false);
    later(61);
    await expect(enter()).resolves.toBe(true);
  });

  it("comes first: they take no place while one waits, nor a second one", async () => {
    const c = coordinator();
    // The runner's clock may be ahead of this one.
    const until = () => Date.now() + 3 * 3600_000 + 5000;
    await c.enter("review-1", true, until());
    // The one recording is taken: this one waits.
    await expect(c.enter("review-2", true, until())).resolves.toBe(false);
    await expect(c.enterBody("a", until())).resolves.toBe(false);
    await c.release("review-2", null, true);
    await expect(c.enterBody("a", until())).resolves.toBe(true);
    await expect(c.enterBody("a", until())).resolves.toBe(true);
    await expect(c.enterBody("b", until())).resolves.toBe(false);
    await c.leaveBody("b");
    await expect(c.enterBody("b", until())).resolves.toBe(false);
    await c.leaveBody("a");
    await expect(c.enterBody("b", until())).resolves.toBe(true);
  });
});

/** The store, as an object that can be changed. */
const bound = () => {
  const bucket = real.HONE_FILM;
  return {
    get: bucket.get.bind(bucket),
    put: bucket.put.bind(bucket),
    list: bucket.list.bind(bucket),
    delete: bucket.delete.bind(bucket),
  };
};

describe("a film that changes under them", () => {
  const forget = () => db((sql) => forgetFilm(sql, "t-a", now));

  it.each(["film", "take", "name", "done"])(
    "keeps nothing when somebody is forgotten at the step %s",
    async (stage) => {
      const m = await begun();
      await m.go(at(stage));
      await forget();
      await m.go(ended);
      await nothing();
      expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
      await m.go();
      later(3600);
      await tick();
      expect((await m.work()).body?.job.closed).toContain(1);
    },
  );

  it("keeps nothing when somebody is forgotten while the head is written", async () => {
    const m = await begun();
    await m.go(at("name"));
    m.host.film = {
      ...bound(),
      put: async (...args: Parameters<R2Bucket["put"]>) => {
        const put = await real.HONE_FILM.put(...args);
        await forget();
        return put;
      },
    } as unknown as R2Bucket;
    await m.step();
    // The Workshop has not said "done": nobody is shown these.
    expect((await stored()).parts.body).toEqual(madeBody);
    expect(await row()).toMatchObject({ state: "running" });
    m.host.film = real.HONE_FILM;
    await m.go(ended);
    await nothing();
  });

  it("leaves a new record alone", async () => {
    const m = await begun();
    await m.go(at("name"));
    const { shifts: _, clock: __, plays: ___, ...parts } = made.parts;
    const anew = JSON.stringify({ ...made, parts });
    await real.HONE_FILM.put(headKey(prefix), anew);
    await m.go();
    expect(JSON.stringify(await stored())).toBe(anew);
    await expect(bodies()).resolves.toEqual([]);
    expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
  });

  it("leaves nothing of a film that was deleted, also of a write that lands late", async () => {
    const m = await begun();
    await m.go(at("take"));
    const late: Parameters<R2Bucket["put"]>[] = [];
    m.host.film = {
      ...bound(),
      put: async (...args: Parameters<R2Bucket["put"]>) => {
        late.push(args);
        throw new Error("Took too long");
      },
    } as unknown as R2Bucket;
    await m.step();
    expect(late).toHaveLength(1);
    m.host.film = real.HONE_FILM;
    await m.go(at("name"));
    await m.step();
    // Not named before that write must have ended.
    expect((await m.work()).body?.stage).toBe("name");
    expect((await stored()).parts.body).toBeUndefined();
    await db((sql) => sql.exec("DELETE FROM hone_path_films"));
    const files = (await real.HONE_FILM.list({ prefix })).objects;
    await real.HONE_FILM.delete(files.map((o) => o.key));
    await m.go(ended);
    for (const args of late) await real.HONE_FILM.put(...args);
    await expect(bodies()).resolves.toHaveLength(1);
    const { alarm } = await m.work();
    expect((alarm ?? 0) - Date.now()).toBeGreaterThan(lateWait - 1000);
    await m.go();
    expect((await real.HONE_FILM.list({ prefix })).objects).toEqual([]);
    expect(await row()).toBeUndefined();
    // Its cost is known all the same.
    expect((await costs()).held).toBe(0);
  });

  it("stops with the server, at any step", async () => {
    const m = await begun();
    await m.go(at("done"));
    await m.stub.stopBody();
    await m.go();
    await nothing();
    expect(await m.work()).toEqual({ alarm: null, body: undefined });
  });

  it("refuses a closed path, and a file out of form", async () => {
    const m = await begun({ ...(await minutes()), "1": await gz({ v: 2 }) });
    await m.go();
    expect(await row()).toMatchObject({ state: "waiting", tries: 1 });
    await nothing();
    await forget();
    m.host.files = await minutes();
    later(3600);
    await tick();
    await m.go();
    expect(await row()).toMatchObject({ state: "waiting", tries: 2 });
    await nothing();
  });
});

describe("a team that is not the owner's", () => {
  const asking = () =>
    runInDurableObject(workshop(), (instance) => {
      Object.assign(instance, {
        env: { ...real, ...policy, HONE_BODY_TEAMS: "" },
      });
    });
  const yes = (person: string) =>
    db((sql) =>
      sql.exec("INSERT INTO hone_body_yes VALUES ('t',?,?)", person, now),
    );
  const open = () => db((sql) => bodyPaths(sql, true, "t", film)?.only);

  it("gets no bodies before somebody says yes", async () => {
    await asking();
    const m = await machine();
    later(3600);
    await tick({ HONE_BODY_TEAMS: "" });
    expect((await m.work()).body).toBeUndefined();
    expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
  });

  it("gets those of the people who said yes alone", async () => {
    await yes("t-a");
    // Path 1 is 9 and later 17, who said nothing.
    await expect(open()).resolves.not.toContain(1);
    await yes("t-b");
    await expect(open()).resolves.toContain(1);
    // Whose number 9 is, is not known without our color, and theirs is another's.
    const colors = (home: number, away: number) =>
      db((sql) =>
        sql.exec(
          "UPDATE hone_studies SET home_color=?,away_color=? WHERE source='game-first'",
          ...[home, away],
        ),
      );
    await colors(6, 1);
    await expect(open()).resolves.not.toContain(1);
    await colors(1, 6);
    // Two people noted on one sweater: one yes is not enough.
    const other = (sql: string) => db((on) => on.exec(sql));
    await other(
      "INSERT INTO hone_numbers(job,number,person_id,goalie,color) VALUES ('first',9,'t-d',0,1)",
    );
    await expect(open()).resolves.not.toContain(1);
    await other("DELETE FROM hone_numbers WHERE color=1");
    await asking();
    const m = await machine();
    later(3600);
    await tick({ HONE_BODY_TEAMS: "" });
    const only = (await m.work()).body?.job.only;
    expect(only).toContain(1);
    expect(only).not.toContain(2);
    // The made-up bodies hold path 2 as well: refused.
    await m.go();
    expect(m.host.posts[0]).toMatchObject({ only });
    expect(await row()).toMatchObject({ state: "waiting", tries: 1 });
    await nothing();
  });

  it("keeps nothing when a yes is taken back in the middle", async () => {
    await yes("t-a");
    await yes("t-b");
    await asking();
    const m = await machine();
    later(3600);
    await tick({ HONE_BODY_TEAMS: "" });
    await m.go(at("take"));
    await db((sql) =>
      sql.exec("DELETE FROM hone_body_yes WHERE person_id='t-b'"),
    );
    await m.go();
    await nothing();
  });
});
