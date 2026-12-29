import {
  createExecutionContext,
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
import worker from "../src/index";
import { sha256Hex } from "../src/sha256";
import { bodyCosts, budgetMonth, holdBody } from "../src/team/coaching/budget";
import {
  computeMicrosPerSecond,
  filmProtocol,
} from "../src/team/coaching/budget-pricing";
import { forgetFilm } from "../src/team/coaching/forget";
import type { Choosing } from "../src/team/coaching/places/choose";
import type { Answer, Message } from "../src/team/coaching/places/lease";
import {
  awaitOldBodies,
  type BodyJob,
  type BodyUpdate,
  bodyLimit,
  bodyRunner,
  deliverBodies,
  dropStale,
  holdsStale,
  staleWake,
} from "../src/team/coaching/record/bodies";
import type { NumberRow } from "../src/team/coaching/record/carry";
import { changeNumber } from "../src/team/coaching/record/fixes";
import {
  type Head,
  headKey,
  type PathRow,
  partBytes,
  recordKey,
  type Shift,
  unpackPart,
} from "../src/team/coaching/record/form";
import {
  closedIn,
  outdateBodies,
  writeNumbers,
} from "../src/team/coaching/record/numbers";
import { keepRink } from "../src/team/coaching/record/rinks";
import {
  bodyBytes,
  lateWait,
  withBody,
} from "../src/team/coaching/record/store";
import { versionsNow } from "../src/team/coaching/record/versions";
import {
  mapBytes,
  movieBytes,
  type ReplayManifest,
  replayPartLimit,
} from "../src/team/coaching/replay-format";
import { keyOf } from "../src/team/coaching/resources";
import type { HoneRunner } from "../src/team/coaching/runner";
import { kitChoices, updateKits } from "../src/team/coaching/study-library";
import { liveWeights } from "../src/team/coaching/weights";
import { teamModule } from "../src/team/module";
import calls from "./fixtures/bodies/calls.json" with { type: "json" };
import said from "./fixtures/places-report.json";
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
  shut: string;
};
const row = (of = film) =>
  db(
    (sql) =>
      sql
        .exec<Row>(
          "SELECT state,tries,next_at,run,shut FROM hone_bodies WHERE film=?",
          of,
        )
        .toArray()[0],
  );
const costs = () => db((sql) => bodyCosts(sql, "t", budgetMonth(seconds())));
/** What the Workshop's alarm does. */
const tick = (over: Partial<typeof policy> = {}) =>
  runInDurableObject(workshop(), async (_, { storage }) => {
    outdateBodies(storage.sql, seconds());
    await dropStale(storage, real.HONE_FILM, guildId);
    await deliverBodies({
      storage,
      env: { ...real, ...policy, ...over },
      league: { guildId },
    } as unknown as Core);
  });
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
    weights: undefined as R2Bucket | undefined,
    /** Which start of the container's program this is. */
    program: 0,
    /** What the program was given since then. */
    holds: new Set<string>(),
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
  /** The program in the container begins anew and knows nothing. */
  const restart = () => {
    host.program++;
    host.left = undefined;
    host.holds.clear();
  };
  /** What the program answers, wherever it runs. */
  const reply = async (method: string, path: string, body: string) => {
    host.traffic.push(`${method} ${path}`);
    if (path === "/status")
      return (
        host.status?.() ??
        Response.json(
          !host.left
            ? { state: "empty" }
            : host.left.length
              ? { state: "film", next: host.left[0] }
              : { state: "done", body: host.body },
          { headers: { [calls.program]: String(host.program) } },
        )
      );
    if (path === "/bodies") {
      const post = JSON.parse(body);
      // As the real one: without the whole record there is no job.
      for (const [part, { files }] of Object.entries<{ files: number }>({
        paths: post.head.parts.paths,
        places: post.head.parts.places,
      }))
        for (let n = 0; n < files; n++)
          expect(host.holds).toContain(`/record/${part}/${n}`);
      host.posts.push(post);
      host.left = post.pieces.map(({ n }: { n: number }) => n);
    }
    if (method === "PUT") host.holds.add(path);
    if (path.startsWith("/film/")) host.left?.shift();
    const file = host.files[path.split("/")[3] as string];
    if (path.startsWith("/record/body/"))
      return new Response(file ?? null, { status: file ? 200 : 404 });
    return new Response(null, { status: 204 });
  };
  const container = {
    running: false,
    start: vi.fn((_options: ContainerStartupOptions) => {
      container.running = true;
      restart();
    }),
    destroy: vi.fn(async () => {
      container.running = false;
    }),
    setInactivityTimeout: vi.fn(async () => {}),
    getTcpPort: () => ({
      async fetch(url: string, init: RequestInit) {
        const path = new URL(url).pathname;
        host.auth.add(new Headers(init.headers).get("Authorization"));
        return reply(
          init.method ?? "GET",
          path,
          await new Response(init.body).text(),
        );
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
          HONE_WEIGHTS: host.weights,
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
        own?: true;
        job: BodyJob;
        end?: { why: string };
        late?: number;
      }>("body"),
    }));
  const step = async () => {
    await dress();
    const { alarm } = await work();
    if (alarm !== null && alarm > Date.now()) vi.setSystemTime(alarm);
    await mini.turn();
    return mini.beside(runDurableObjectAlarm(stub));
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
  const mini = own({ reply, restart });
  return { stub, host, container, mini, restart, dress, work, step, go };
}
const key = "k".repeat(43);
/** Our machine: its courier at the real doors, and the film program beside it. It is there once it is turned on. */
function own({
  reply,
  restart,
}: {
  reply(method: string, path: string, body: string): Promise<Response>;
  restart(): void;
}) {
  const it = {
    on: false,
    courier: 3,
    paused: false,
    lease: undefined as { n: number; hash: string } | undefined,
    stub: undefined as DurableObjectStub<HoneRunner> | undefined,
    leases: 0,
    say: async (message: Message): Promise<Answer> =>
      it.lease && it.stub
        ? it.stub.lease(it.lease.n, it.lease.hash, message)
        : { status: 410 },
    turn: async () => {
      if (!it.on || it.lease) return;
      const body = JSON.stringify({
        ...{
          protocol: filmProtocol,
          state: "free",
          package: real.HONE_PACKAGE,
        },
        report: { ...(said.good[0] as object), courier: it.courier },
      });
      const answer = await worker.fetch(
        new Request("https://sharpen.here/api/film/work", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Length": String(body.length),
          },
          body,
        }),
        {
          ...real,
          HONE_OWN_KEY_HASH: sha256Hex(new TextEncoder().encode(key)),
        },
        createExecutionContext(),
      );
      if (answer.status !== 200) return;
      const { lease, pass } = await answer.json<{
        lease: string;
        pass: string;
      }>();
      const [id = "", n] = lease.split(".");
      it.leases++;
      it.stub = real.HONE_RUNNERS.get(
        real.HONE_RUNNERS.idFromString(id),
      ) as unknown as DurableObjectStub<HoneRunner>;
      it.lease = {
        n: Number(n),
        hash: sha256Hex(new TextEncoder().encode(pass)),
      };
      restart();
      await it.say({
        ...{ do: "begin", walls: true, program: "d".repeat(32) },
        package: real.HONE_PACKAGE ?? "",
      });
    },
    /** Whether it is paused, said without waiting for a call. */
    tell: () => it.say({ do: "calls", have: ["none"], paused: it.paused }),
    /** It goes silent: what the runner still asks of it ends by its time. */
    dies: () => {
      it.on = false;
      it.lease = undefined;
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
      vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
        const limit = new AbortController();
        setTimeout(() => limit.abort(new Error("Late")), 20);
        return limit.signal;
      });
    },
    /** Answers what the runner asks until this is over. */
    beside: async <T>(work: Promise<T>) => {
      if (!it.lease) return work;
      let over = false;
      const pump = (async () => {
        while (!over) {
          const { status, json } = await it.say({
            ...{ do: "calls", have: [], paused: it.paused },
          });
          if (status === 410) {
            it.lease = undefined;
            return;
          }
          const { calls = [] } = (json ?? {}) as {
            calls?: {
              id: string;
              method: string;
              path: string;
              length: number;
            }[];
          };
          await Promise.all(
            calls.map(async ({ id, method, path, length }) => {
              const given = length
                ? await new Response(
                    (await it.say({ do: "body", id })).body as ReadableStream,
                  ).text()
                : "";
              const answer = await reply(method, path, given);
              const bytes = new Uint8Array(await answer.arrayBuffer());
              const piece = {
                ...{ k: 0, of: 1, size: bytes.length, status: answer.status },
                type: answer.headers.get("Content-Type") ?? "",
                headers: {},
              };
              await it.say({ do: "piece", id, piece });
              await it.say({
                ...{ do: "landed", id, piece, held: { mark: "mark", bytes } },
              });
            }),
          );
        }
      })();
      const done = await work;
      over = true;
      await it.tell();
      await pump;
      return done;
    },
  };
  return it;
}
/** An hour after the review the Workshop begins the try. */
async function begun(files?: Record<string, Uint8Array>) {
  const m = await machine(files);
  later(3600);
  await tick();
  return m;
}
/** As a film we recorded on a sheet of the building, which is what a place of our own may have. */
const recorded = (more: object = {}) =>
  db((sql) =>
    sql.exec(
      "UPDATE hone_jobs SET request=?",
      JSON.stringify({
        recording: { venue: "Sno-King Renton", surface: "Large Ice" },
        ...more,
      }),
    ),
  );
/** The same, with our machine there. */
async function beside(files?: Record<string, Uint8Array>) {
  const m = await machine(files);
  await recorded();
  m.mini.on = true;
  later(3600);
  await m.mini.turn();
  await tick();
  return m;
}
/** The month's room is taken by others. */
const full = () =>
  db((sql) =>
    holdBody(sql, { teamId: "t", run: "others", micros: 20_000_000 }, now),
  );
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
    // Held once the container is about to start, and not before.
    expect((await costs()).held).toBe(0);
    await m.go(at("film"));
    expect((await costs()).held).toBe(3 * 3600 * computeMicrosPerSecond);
    await m.go();
    expect(await stored()).toEqual(head);
    expect(record).toEqual(made);
    expect(await others()).toEqual(before);
    expect(await bodies()).toEqual(
      [0, 1].map((n) => recordKey(prefix, "body", madeBody.make, n, 2)),
    );
    expect(await row()).toMatchObject({ state: "done", tries: 0, shut: "[]" });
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

  const drawn = { ...made.rink, id: "found-0123456789ab" };
  const sheet = { venue: "Sno-King Renton", surface: "Large Ice" };

  const map = JSON.stringify({ sheet_id: drawn.id, version: drawn.version });
  /** A film of a sheet whose map was drawn from a film and is kept. */
  async function mapped(view?: number[]) {
    // Kept under the names the building's directory uses, which are what an order asks for.
    await keepRink(real.HONE_FILM, { ...sheet, surface: "Rink #1" }, map);
    await db((sql) =>
      sql.exec(
        "UPDATE hone_jobs SET request=?",
        JSON.stringify({ recording: sheet }),
      ),
    );
    const m = await begun();
    await real.HONE_FILM.put(
      `${prefix}index.json`,
      JSON.stringify({ ...replay, view }),
    );
    await real.HONE_FILM.put(
      headKey(prefix),
      JSON.stringify({ ...(await stored()), rink: drawn }),
    );
    return m;
  }

  it("hand the program a picture's own span and the map drawn from its film", async () => {
    const m = await mapped([180, 45]);
    await m.go();
    expect(m.host.posts[0]).toMatchObject({ view: [180, 45], rink: map });
  });

  // Only the picture four times as wide as high was measured with such a map.
  it("are not ordered of a film twice as wide as high on a map drawn from a film", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const m = await mapped();
    await m.go();
    expect(m.container.start).not.toHaveBeenCalled();
    expect(await row()).toMatchObject({ state: "without", tries: 1 });
    expect(await costs()).toEqual({ held: 0, spent: 0 });
  });

  it("try again when the kept map cannot be read", async () => {
    const m = await mapped([180, 45]);
    let lost = false;
    const bucket = real.HONE_FILM;
    m.host.film = {
      put: bucket.put.bind(bucket),
      list: bucket.list.bind(bucket),
      delete: bucket.delete.bind(bucket),
      async get(key: string) {
        if (key.startsWith("rinks/") && !lost) {
          lost = true;
          throw new Error("The store did not answer");
        }
        return bucket.get(key);
      },
    } as unknown as R2Bucket;
    await m.go();
    expect(lost).toBe(true);
    expect(await row()).toMatchObject({ state: "done" });
    expect(m.host.posts[0]).toMatchObject({ rink: map });
  });

  // It is built with its maps: one drawn from a film must be the one that is kept for the sheet.
  it.each([
    [
      "of a picture the replay has no lens for",
      "index.json",
      {
        version: 1,
        seconds: 20,
        parts: [{ start: 0, seconds: 20 }],
      },
    ],
    [
      "of a rink that was mapped from the film",
      "record/head.json",
      { ...made, rink: { ...made.rink, id: "found-0123456789ab" } },
    ],
  ])("are not ordered %s", async (_, file, content) => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const m = await begun();
    const key = file === "index.json" ? `${prefix}${file}` : headKey(prefix);
    await real.HONE_FILM.put(key, JSON.stringify(content));
    await m.go();
    later(86400);
    await tick();
    await m.go();
    expect(m.container.start).not.toHaveBeenCalled();
    expect(await row()).toMatchObject({ state: "without", tries: 1 });
    expect(await costs()).toEqual({ held: 0, spent: 0 });
    expect(log.mock.calls).toEqual([
      ['{"event":"film_bodies_left","code":"uncut"}'],
    ]);
  });

  it("ask the container only what its own side knows, within its limits", async () => {
    const m = await begun();
    await m.go();
    const paths = Object.values(calls.paths).map(
      (path) =>
        new RegExp(`^${path.replace(/\{\w+\}/g, "(paths|places|\\d+)")}$`),
    );
    for (const call of m.host.traffic) {
      const path = call.split(" ")[1] ?? "";
      expect(paths.some((known) => known.test(path))).toBe(true);
    }
    const [post] = m.host.posts;
    expect(Object.keys(post ?? {}).sort()).toEqual([...calls.order].sort());
    const [piece] = (post?.pieces ?? []) as object[];
    expect(Object.keys(piece ?? {}).sort()).toEqual([...calls.piece].sort());
    expect(calls.limits).toMatchObject({
      filmBytes: movieBytes,
      mapBytes,
      pieces: replayPartLimit,
      recordBytes: {
        paths: partBytes("paths").packed,
        places: partBytes("places").packed,
      },
      fileBytes: partBytes("body").packed,
      gameBytes: bodyBytes,
    });
    // The longest words the container names: the network's hash.
    const of = Object.fromEntries(
      calls.made.of.map((k) => [k, "a".repeat(64)]),
    );
    const head = await stored();
    expect(withBody(head as Head, { ...madeBody, of })).toBeDefined();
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

  describe("whose container's program begins anew", () => {
    const [network] = liveWeights("bodies");
    const weights = {
      get: async () => ({
        size: network?.bytes,
        body: new Response("x").body,
      }),
    } as unknown as R2Bucket;
    const handed = (m: Awaited<ReturnType<typeof begun>>) =>
      m.host.traffic.filter((t) => t.startsWith("PUT /weights/"));

    const moments: Record<
      string,
      (m: Awaited<ReturnType<typeof begun>>, body: { stage: string }) => boolean
    > = {
      "with the network": (m) => handed(m).length === 1,
      "with the record": (m) => m.host.posts.length === 1,
      "in the middle of the film": (m) =>
        m.host.traffic.includes("PUT /film/1"),
      "with the files made": (m) => m.host.left?.length === 0,
      "before a file is taken from it": (_, body) => body.stage === "take",
    };
    it.each(Object.keys(moments))(
      "go on from the record, %s, and are paid once",
      async (when) => {
        const m = await begun();
        m.host.weights = weights;
        const first = (await m.work()).body;
        await m.go((body) => moments[when]?.(m, body) ?? false);
        m.restart();
        const { held } = await costs();
        await m.go(at("name"));
        const last = (await m.work()).body;
        expect(last?.token).toBe(first?.token);
        expect(last?.job.run).toBe(first?.job.run);
        // Its own network, and no other, once for each program.
        expect(handed(m)).toEqual(
          Array(2).fill(`PUT /weights/${network?.sha256}`),
        );
        expect((await costs()).held).toBe(held);
        await m.go();
        expect(m.container.start).toHaveBeenCalledOnce();
        expect(await stored()).toEqual(head);
        expect(await bodies()).toHaveLength(2);
        expect(await row()).toMatchObject({ state: "done", tries: 0 });
        expect((await costs()).held).toBe(0);
      },
    );

    it("begin three times in one try, and that try counts once", async () => {
      const m = await begun();
      for (let n = 1; n <= 3; n++) {
        await m.go(() => m.host.posts.length === n);
        m.restart();
      }
      await m.go(ended);
      expect(m.host.posts).toHaveLength(3);
      expect(m.container.start).toHaveBeenCalledOnce();
      expect(await row()).toMatchObject({ state: "waiting", tries: 1 });
      const { held, spent } = await costs();
      expect(held).toBe(0);
      expect(spent).toBeGreaterThan(0);
      await nothing();
    });

    it("have no more time for it", async () => {
      const m = await begun();
      const until = async () =>
        ((await m.work()).body as { until?: number } | undefined)?.until;
      await m.go(() => m.host.posts.length === 1);
      const before = await until();
      later(3600);
      m.restart();
      await m.go(() => m.host.posts.length === 2);
      expect(await until()).toBe(before);
    });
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
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await full();
    const m = await begun();
    await m.go();
    expect(m.container.start).not.toHaveBeenCalled();
    const waits = await row();
    expect(waits).toMatchObject({ state: "waiting", tries: 0 });
    expect(waits?.next_at).toBeGreaterThanOrEqual(now + 3600 + 86400);
    expect((await costs()).spent).toBe(0);
    expect(log.mock.calls).toEqual([
      ['{"event":"film_bodies_wait","code":"room"}'],
    ]);
    vi.setSystemTime(Date.UTC(2030, 1, 2));
    await tick();
    await m.go();
    expect(await row()).toMatchObject({ state: "done", tries: 0 });
  });

  it("begins nothing for a team that turned Hone+ off, or without a processor", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    later(3600);
    await tick({ HONE_PROCESSING: "" });
    expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
    // Also with credits that were granted to it.
    await db((sql) => sql.exec("UPDATE team_hone SET plus_enabled=0"));
    later(86400);
    await tick();
    expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
    expect(log.mock.calls).toEqual([
      ['{"event":"film_bodies_wait","code":"off"}'],
      ['{"event":"film_bodies_wait","code":"plan"}'],
    ]);
  });

  it("passes over a broken receipt where the games from before are queued", async () => {
    await review("second", start + 3600);
    const films = await db((sql) => {
      sql.exec("UPDATE hone_jobs SET coverage='{' WHERE id='first'");
      sql.exec(
        `UPDATE hone_jobs SET coverage='{"replay":{"record":true}}' WHERE id='second'`,
      );
      sql.exec("DELETE FROM hone_bodies");
      awaitOldBodies(sql);
      return sql.exec("SELECT film FROM hone_bodies").toArray();
    });
    expect(films).toEqual([{ film: "game-second" }]);
  });

  it("holds the room once, and frees it when the runner died and the film went", async () => {
    const m = await begun();
    let lost = 0;
    m.host.after = ({ action }) => {
      if (action === "hold" && lost++ < 2) throw new Error("Lost");
    };
    const held = 3 * 3600 * computeMicrosPerSecond;
    await m.go(() => lost === 2);
    expect(m.container.start).not.toHaveBeenCalled();
    expect((await costs()).held).toBe(held);
    await db((sql) => sql.exec("DELETE FROM hone_path_films"));
    await tick();
    expect((await costs()).held).toBe(held);
    later(6 * 3600);
    await tick();
    expect(await costs()).toEqual({ held: 0, spent: 0 });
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

  it.each([
    ["four times as wide as high", [180, 45], versionsNow().skeletons],
    ["twice as wide as high", undefined, undefined],
  ])(
    "says of a film %s that its skeletons were tried, when it is left without",
    async (_, view, tried) => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      const m = await begun();
      await real.HONE_FILM.put(
        `${prefix}index.json`,
        JSON.stringify({ ...replay, view }),
      );
      for (let n = 1; n <= 3; n++) {
        await m.go(at("film"));
        await m.step();
        m.container.running = false;
        await m.go(ended);
        // Not while another try may come.
        expect((await stored()).versions?.skeletons).toBe(
          n < 3 ? undefined : tried,
        );
        await m.go();
        later(3600);
        await tick();
      }
      expect(await row()).toMatchObject({ state: "without", tries: 3 });
    },
  );

  it.each([
    ["none of them had a container", [false, false, false]],
    ["only the last had one", [false, false, true]],
  ])("does not say that skeletons were tried when %s", async (_, paid) => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const m = await begun();
    for (const had of paid) {
      // Without a piece that has a map a try ends before its container.
      const parts = had
        ? replay.parts
        : replay.parts.map((p) => ({ ...p, plain: true }));
      await real.HONE_FILM.put(
        `${prefix}index.json`,
        JSON.stringify({ ...replay, parts, view: [180, 45] }),
      );
      if (had) {
        await m.go(at("film"));
        later(1);
        await m.step();
        m.container.running = false;
      }
      await m.go(ended);
      await m.go();
      later(3600);
      await tick();
    }
    expect(await row()).toMatchObject({ state: "without", tries: 3 });
    expect((await stored()).versions?.skeletons).toBeUndefined();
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

  it("keeps the place it came back to when its leaving arrives late", async () => {
    const said = Date.now();
    await coordinator().enter("review-1", false, until());
    later(20);
    await coordinator().enter("review-1", false, until());
    const held = () =>
      runInDurableObject(coordinator(), (_, { storage }) =>
        Object.keys(storage.kv.get<object>("leases") ?? {}),
      );
    await coordinator().leave("review-1", said + 1000);
    expect(await held()).toEqual(["review-1"]);
    await coordinator().leave("review-1", Date.now());
    expect(await held()).toEqual([]);
  });

  it("gets its place as soon as their container has ended", async () => {
    await coordinator().enter("review-1", false, until());
    const m = await begun();
    await m.go((body) => body.stage === "film" && !!m.host.posts.length);
    await expect(coordinator().enter("review-2", false, until())).resolves.toBe(
      true,
    );
    expect(m.container.running).toBe(false);
    await m.go(ended);
    // Its container was paid for.
    expect(await row()).toMatchObject({ state: "waiting", tries: 1 });
    await nothing();
    await m.go();
    later(900);
    await tick();
    await m.go();
    // This time none began.
    expect(await row()).toMatchObject({ state: "waiting", tries: 1 });
    expect(m.container.start).toHaveBeenCalledOnce();
    await coordinator().release("review-1", null, true);
    later(900);
    await tick();
    await m.go();
    expect(await row()).toMatchObject({ state: "done", tries: 1 });
    expect(await stored()).toEqual(head);
  });

  it("ends them six times at most", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await coordinator().enter("review-1", false, until());
    const m = await begun();
    for (let n = 1; n <= 6; n++) {
      await m.go((body) => body.stage === "film" && !!m.host.posts.length);
      await coordinator().enter(`evening-${n}`, false, until());
      await m.go(ended);
      expect(await row()).toMatchObject({
        state: n < 6 ? "waiting" : "without",
        tries: n,
      });
      await coordinator().release(`evening-${n}`, null, true);
      m.host.posts = [];
      await m.go();
      later(900);
      await tick();
    }
    expect((await m.work()).body).toBeUndefined();
    expect(m.container.start).toHaveBeenCalledTimes(6);
    expect(log.mock.calls).toEqual([
      ['{"event":"film_bodies_left","code":"busy"}'],
    ]);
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
    expect(await row()).toMatchObject({ state: "waiting", tries: 1 });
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

describe("on a place of our own", () => {
  const free = { held: 0, spent: 0 };
  /** Until the program there has its order. */
  const ordered = (m: Awaited<ReturnType<typeof begun>>) =>
    m.go(() => m.host.posts.length > 0);
  const paid = async () => {
    const { held, spent } = await costs();
    expect(held).toBe(0);
    expect(spent).toBeGreaterThan(0);
  };

  it("are made for nothing, and no container starts", async () => {
    const m = await beside();
    await m.go((body) => body.stage === "take");
    expect(await costs()).toEqual(free);
    await m.go();
    expect(m.container.start).not.toHaveBeenCalled();
    expect(m.mini.leases).toBe(1);
    expect(await stored()).toEqual(head);
    expect(await bodies()).toHaveLength(2);
    expect(await row()).toMatchObject({ state: "done", tries: 0 });
    expect(await costs()).toEqual(free);
    expect(await m.work()).toEqual({ alarm: null, body: undefined });
    await expect(
      coordinator().enterBody("another", Date.now() + 60_000),
    ).resolves.toBe(true);
  });

  it("are made there again when another part is read anew", async () => {
    const m = await beside();
    await m.go();
    await db((sql) =>
      sql.exec("UPDATE hone_bodies SET state='waiting',next_at=?", seconds()),
    );
    await m.mini.turn();
    await tick();
    await m.go();
    expect(m.mini.leases).toBe(2);
    expect(m.container.start).not.toHaveBeenCalled();
    expect(await row()).toMatchObject({ state: "done" });
  });

  it("get the network of the release with its form for the chip", async () => {
    const [network] = liveWeights("bodies");
    const m = await beside();
    m.host.weights = {
      get: async (sha: string) => ({
        size: sha === network?.sha256 ? network.bytes : network?.form?.bytes,
        body: new Response("x").body,
      }),
    } as unknown as R2Bucket;
    await m.go();
    expect(m.host.traffic.filter((t) => t.startsWith("PUT /weights/"))).toEqual(
      [network?.sha256, network?.form?.sha256].map(
        (file) => `PUT /weights/${file}`,
      ),
    );
  });

  it.each([
    ["it is not there", { on: false }],
    ["its courier hands over no record", { courier: 2 }],
  ])("are the container's when %s", async (_, state) => {
    const m = await machine();
    await recorded();
    Object.assign(m.mini, { on: true, ...state });
    later(3600);
    await m.mini.turn();
    await tick();
    await m.go();
    expect(m.mini.leases).toBe(0);
    expect(m.container.start).toHaveBeenCalledOnce();
    expect(await row()).toMatchObject({ state: "done", tries: 0 });
    await paid();
  });

  it("are the container's when somebody uploaded the film", async () => {
    const m = await machine();
    await recorded({ feeds: ["one"] });
    m.mini.on = true;
    later(3600);
    await m.mini.turn();
    await tick();
    await m.go();
    expect(m.mini.leases).toBe(0);
    expect(m.container.start).toHaveBeenCalledOnce();
  });

  it.each(["film", "take"])(
    "go to the container when it falls silent at the step %s, with one result",
    async (stage) => {
      const m = await beside();
      await ordered(m);
      await m.go(at(stage));
      const first = (await m.work()).body?.token;
      m.mini.dies();
      await m.go((body) => body.token !== first);
      await m.go();
      expect(m.container.start).toHaveBeenCalledOnce();
      expect(m.mini.leases).toBe(1);
      expect(await stored()).toEqual(head);
      expect(await bodies()).toHaveLength(2);
      expect(await row()).toMatchObject({ state: "done", tries: 0 });
      await paid();
    },
  );

  it("wait while our machine is paused for a minute, and go on there", async () => {
    const m = await beside();
    await ordered(m);
    m.mini.paused = true;
    await m.mini.tell();
    const since = Date.now();
    for (let n = 0; n < 5; n++) await m.step();
    expect(Date.now() - since).toBeGreaterThanOrEqual(60_000);
    m.mini.paused = false;
    await m.mini.tell();
    await m.go();
    expect(m.container.start).not.toHaveBeenCalled();
    expect(m.mini.leases).toBe(1);
    expect(await row()).toMatchObject({ state: "done", tries: 0 });
    expect(await costs()).toEqual(free);
  });

  it("go at once when somebody is left out while our machine is paused", async () => {
    const m = await beside();
    await ordered(m);
    m.mini.paused = true;
    await m.mini.tell();
    for (let n = 0; n < 3; n++) await m.step();
    expect((await m.work()).body?.end).toBeUndefined();
    await db((sql) =>
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('t-a',1)"),
    );
    const since = Date.now();
    await m.go(({ end }) => !!end);
    expect((await m.work()).body?.end).toMatchObject({ why: "changed" });
    expect(Date.now() - since).toBeLessThanOrEqual(45_000);
    await m.go();
    expect(m.container.start).not.toHaveBeenCalled();
    expect(await bodies()).toEqual([]);
    expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
  });

  it("go to the container once when the pause lasts as long as a review allows", async () => {
    const m = await beside();
    await ordered(m);
    m.mini.paused = true;
    await m.mini.tell();
    const since = Date.now();
    await m.go((body) => !body.own);
    expect(Date.now() - since).toBeGreaterThanOrEqual(15 * 60_000);
    expect(Date.now() - since).toBeLessThan(16 * 60_000);
    await m.go();
    expect(m.container.start).toHaveBeenCalledOnce();
    expect(m.mini.leases).toBe(1);
    expect(await bodies()).toHaveLength(2);
    expect(await row()).toMatchObject({ state: "done", tries: 0 });
    await paid();
  });

  it("go to the container when its program fails, and that counts no try", async () => {
    const m = await beside();
    await ordered(m);
    const own = vi.fn(() => Response.json({ state: "failed" }));
    m.host.status = own;
    await m.go((body) => !body.own);
    m.host.status = undefined;
    await m.go();
    expect(own).toHaveBeenCalledOnce();
    expect(m.container.start).toHaveBeenCalledOnce();
    expect(await row()).toMatchObject({ state: "done", tries: 0 });
  });

  it("need no room in the month", async () => {
    await full();
    const before = await costs();
    const m = await beside();
    await m.go();
    expect(m.container.start).not.toHaveBeenCalled();
    expect(await row()).toMatchObject({ state: "done", tries: 0 });
    expect(await costs()).toEqual(before);
  });

  it("wait for a day without room when it falls silent, and never start a container", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    await full();
    const m = await beside();
    await ordered(m);
    m.mini.dies();
    await m.go(ended);
    expect(m.container.start).not.toHaveBeenCalled();
    const waits = await row();
    expect(waits).toMatchObject({ state: "waiting", tries: 0 });
    expect(waits?.next_at).toBeGreaterThan(seconds() + 86000);
    expect((await costs()).spent).toBe(0);
    await m.go();
    await nothing();
  });

  it("give way to a review, which gets the place, and are due again", async () => {
    const m = await beside();
    await ordered(m);
    const until = Date.now() + 6 * 3600_000;
    const token = real.HONE_RUNNERS.newUniqueId().toString();
    await expect(coordinator().enter(token, false, until)).resolves.toBe(true);
    const job = {
      request: { recording: "recording", feeds: [] },
      ...{ startsAt: 0, endsAt: 75 * 60 },
    } as unknown as Parameters<Choosing["choose"]>[1];
    expect(await coordinator().choose(token, job, until)).toMatchObject({
      place: "own",
    });
    await m.go(ended);
    expect(m.container.start).not.toHaveBeenCalled();
    expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
    expect(await costs()).toEqual(free);
    await nothing();
  });

  it("say nothing of an earlier try's place to a review that comes before theirs is open", async () => {
    const m = await beside();
    await m.go();
    later(3600);
    await db((sql) =>
      sql.exec("UPDATE hone_bodies SET state='waiting',next_at=?", seconds()),
    );
    await m.mini.turn();
    await tick();
    await m.go(at("open"));
    // Its courier is named the runner, which has no lease for it yet.
    await m.mini.turn();
    expect(m.mini.leases).toBe(1);
    await expect(m.stub.yieldBody()).resolves.toBeUndefined();
  });

  it("keep nothing when somebody is forgotten in the middle", async () => {
    const m = await beside();
    await ordered(m);
    await db((sql) => forgetFilm(sql, "t-a", now));
    await m.go(ended);
    await nothing();
    expect(m.container.start).not.toHaveBeenCalled();
    expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
    expect(await costs()).toEqual(free);
  });

  it("go on there after a restart at any step", async () => {
    const m = await beside();
    let restarts = 0;
    while ((await m.work()).body) {
      await evictDurableObject(m.stub);
      await m.step();
      if (++restarts > 60) throw new Error("It goes on for ever");
    }
    expect(restarts).toBeGreaterThan(6);
    expect(m.mini.leases).toBe(1);
    expect(m.container.start).not.toHaveBeenCalled();
    expect(await stored()).toEqual(head);
    expect(await row()).toMatchObject({ state: "done", tries: 0 });
    expect(await costs()).toEqual(free);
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
      // Its container was paid for.
      expect(await row()).toMatchObject({ state: "waiting", tries: 1 });
      await m.go();
      later(3600);
      await tick();
      expect((await m.work()).body).toBeUndefined();
      expect(await db(holdsStale)).toBe(false);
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

  it("ends the container within a minute while it makes the files", async () => {
    const m = await begun();
    m.host.status = () => Response.json({ state: "working" });
    await m.go(at("film"));
    for (let n = 0; n < 4; n++) await m.step();
    expect(m.container.running).toBe(true);
    const asked = m.host.updates.length;
    const since = Date.now();
    await forget();
    while (m.container.running) await m.step();
    expect(Date.now() - since).toBeLessThan(60_000);
    // Not at every look at the container.
    expect(m.host.updates.length - asked).toBeLessThanOrEqual(2);
    await m.go(ended);
    await nothing();
    expect(await row()).toMatchObject({ state: "waiting", tries: 1 });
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
    expect(await row()).toMatchObject({ state: "waiting", tries: 1 });
  });

  it("names nothing when the film is deleted just before the head is written", async () => {
    const m = await begun();
    await m.go(at("name"));
    const put = vi.fn(async (...args: Parameters<R2Bucket["put"]>) => {
      await db((sql) => sql.exec("DELETE FROM hone_path_films"));
      const files = (await real.HONE_FILM.list({ prefix })).objects;
      await real.HONE_FILM.delete(files.map((o) => o.key));
      return real.HONE_FILM.put(...args);
    });
    m.host.film = { ...bound(), put } as unknown as R2Bucket;
    await m.step();
    expect(put.mock.calls.map(([key]) => key)).toEqual([headKey(prefix)]);
    m.host.film = real.HONE_FILM;
    await m.go();
    expect((await real.HONE_FILM.list({ prefix })).objects).toEqual([]);
    expect(await row()).toBeUndefined();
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

describe("somebody who is left out once they are done", () => {
  const done = async () => {
    const m = await begun();
    await m.go();
    expect(await row()).toMatchObject({ state: "done" });
    return m;
  };
  const leaveOut = () =>
    db((sql) =>
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('t-a',1)"),
    );
  const ways: Record<string, () => Promise<unknown>> = {
    "is forgotten": () => db((sql) => forgetFilm(sql, "t-a", seconds())),
    "is left out": leaveOut,
    // Number 9 of the other team, in their color.
    "is of the other team": () =>
      db((sql) =>
        sql.exec(
          `INSERT INTO hone_forgotten(team_id,film,number,color,at) VALUES('t',?,?,-1,1)`,
          film,
          rows.find((r) => r[2] === 6 && r[1] !== null)?.[1],
        ),
      ),
  };

  it.each(Object.keys(ways))(
    "goes from the files, and they are made without them, when somebody %s",
    async (way) => {
      const m = await done();
      await ways[way]?.();
      await tick();
      await nothing();
      expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
      expect((await m.work()).body).toBeUndefined();
      later(3600);
      await tick();
      const { shut } = (await row()) as Row;
      const closed = (await m.work()).body?.job.closed;
      expect(closed?.length).toBeGreaterThan(0);
      expect(JSON.parse(shut)).toEqual(closed);
    },
  );

  it("holds the proof of a removal until the files are gone", async () => {
    await done();
    await ways["is forgotten"]?.();
    expect(await db(holdsStale)).toBe(true);
    const drop = (bucket: R2Bucket) =>
      runInDurableObject(workshop(), (_, { storage }) =>
        dropStale(storage, bucket, guildId),
      );
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    await drop({
      ...bound(),
      list: () => Promise.reject(new Error(prefix)),
      get: () => Promise.reject(new Error(prefix)),
    } as unknown as R2Bucket);
    expect(said.mock.calls).toEqual([['{"event":"film_bodies_not_removed"}']]);
    expect(await db(holdsStale)).toBe(true);
    await drop(real.HONE_FILM);
    // Not before its time.
    expect(await db(holdsStale)).toBe(true);
    later(300);
    await drop(real.HONE_FILM);
    expect(await db(holdsStale)).toBe(false);
    await nothing();
  });

  /** Pauses the server and sets its next alarm; returns when that is. */
  const pause = () =>
    runInDurableObject(workshop(), async (instance, { storage }) => {
      storage.kv.put("suspended", { at: 1 });
      await (instance as unknown as { schedule(): Promise<void> }).schedule();
      return storage.getAlarm();
    });

  it("goes also in a server that is paused, by its own alarm", async () => {
    await done();
    await ways["is forgotten"]?.();
    expect(await pause()).toBeLessThanOrEqual(Date.now() + 100);
    await runDurableObjectAlarm(workshop());
    await nothing();
    expect(await db(holdsStale)).toBe(false);
  });

  it("is found by the alarm, whatever closed the path", async () => {
    await done();
    await leaveOut();
    await pause();
    // Nothing is compared each time the next alarm is set.
    expect(await db(holdsStale)).toBe(false);
    await db((_, { storage }) => storage.setAlarm(Date.now()));
    await runDurableObjectAlarm(workshop());
    await nothing();
  });

  const captain = {
    ...{ teamId: "t", guildId, userId: "coach", personId: "t-c", now },
    ...{ staff: true, admin: false, review: false },
  };
  const changes: Record<string, () => Promise<unknown>> = {
    "a mark for the other team": () =>
      workshop().platformForgetOther("t", "first", 4, "100000000000000900"),
    "a number put right": () =>
      runInDurableObject(workshop(), (_, { storage }) =>
        changeNumber(storage, real.HONE_FILM, () => captain, film, {
          ...{ path: 9, at: 31, was: 22, number: 17 },
        }),
      ),
    "another color": () =>
      db((sql) => {
        sql.exec(
          "UPDATE hone_studies SET status='ready',motion=? WHERE source=?",
          JSON.stringify({
            jerseys: [1, 6].map((color) => ({
              ...{ number: 9, color, seconds: 90, at: 45 },
            })),
            pairs: [],
          }),
          film,
        );
        const [{ id, version } = {}] = kitChoices(sql, captain);
        updateKits(sql, captain, { id, version, home: 6, away: 1 });
      }),
  };
  it.each(Object.keys(changes))("is compared at once after %s", async (way) => {
    await done();
    // The mark itself is compared by its own change. The others find what nobody compared yet.
    if (way !== "a mark for the other team") await leaveOut();
    expect(await db(holdsStale)).toBe(false);
    await changes[way]?.();
    expect(await db(holdsStale)).toBe(true);
    expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
  });

  it("holds the proof also where the film cannot be compared", async () => {
    await done();
    await db((sql) => sql.exec("UPDATE hone_bodies SET shut='no list'"));
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    await ways["is forgotten"]?.();
    expect(said.mock.calls).toEqual([["hone-film-bodies-compare-failed"]]);
    expect(await db(holdsStale)).toBe(true);
    await tick();
    await nothing();
    expect(await db(holdsStale)).toBe(false);
    // They are made anew, without them.
    later(3600);
    await tick();
    const { state, shut } = (await row()) as Row;
    expect(state).toBe("running");
    expect(JSON.parse(shut)).toContain(1);
  });

  it("goes from five films in one alarm, and a removal waits for the rest", async () => {
    await db((sql) => {
      sql.exec("DELETE FROM hone_bodies");
      for (let n = 0; n < 7; n++) {
        sql.exec(
          "INSERT INTO hone_path_films(team_id,film,recording,parts) VALUES('t',?,'{}','[]')",
          `game-${n}`,
        );
        sql.exec(
          "INSERT INTO hone_bodies(team_id,film,state,next_at,stale) VALUES('t',?,'waiting',?,1)",
          ...[`game-${n}`, seconds()],
        );
      }
      sql.exec(
        "INSERT INTO person_removals(id,operator,at,count,step,ids) VALUES('one','100000000000000900',0,0,'proof','[]')",
      );
    });
    const left = () =>
      db((sql, { storage }) => ({
        films: sql.exec("SELECT 1 FROM hone_bodies WHERE stale=1").toArray()
          .length,
        step: sql.exec("SELECT step FROM person_removals").one().step,
        waits: storage.kv.get("removal-wait:one"),
      }));
    await pause();
    await runDurableObjectAlarm(workshop());
    // No proof was tried: a failed one waits an hour.
    expect(await left()).toEqual({ films: 2, step: "proof", waits: undefined });
    expect(
      await db((_, { storage }) => storage.getAlarm()),
    ).toBeLessThanOrEqual(Date.now() + 100);
    await runDurableObjectAlarm(workshop());
    expect(await left()).toEqual({ films: 0, step: "done", waits: undefined });
  });

  it("is no part of a server whose team part could not be installed", async () => {
    await db((sql, { storage }) => {
      sql.exec("DROP TABLE hone_bodies");
      storage.kv.put("module-broken:team", "team-0107-hone-bodies");
      // The rest of the alarm asks Discord for the members.
      storage.kv.put("suspended", { at: 1 });
    });
    await expect(
      runInDurableObject(workshop(), (instance) => instance.alarm()),
    ).resolves.toBeUndefined();
  });

  it("goes in a paused server also where the start of a try was lost", async () => {
    await done();
    const sent = seconds() + 300;
    await db((sql) =>
      sql.exec("UPDATE hone_bodies SET state='running',next_at=?", sent),
    );
    await ways["is forgotten"]?.();
    const ends = (sent + bodyLimit) * 1000;
    expect(await db(staleWake)).toEqual([ends]);
    await pause();
    vi.setSystemTime(ends - 1000);
    await runDurableObjectAlarm(workshop());
    // It may still be at work.
    expect(await row()).toMatchObject({ state: "running" });
    await expect(bodies()).resolves.toHaveLength(2);
    expect(await pause()).toBeLessThanOrEqual(ends);
    vi.setSystemTime(ends);
    await runDurableObjectAlarm(workshop());
    expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
    await nothing();
    expect(await db(holdsStale)).toBe(false);
  });

  it("costs nothing to let back in", async () => {
    await leaveOut();
    const { rows: all } = JSON.parse(
      await new Response(
        new Blob([(await minutes())["0"] as Uint8Array<ArrayBuffer>])
          .stream()
          .pipeThrough(new DecompressionStream("gzip")),
      ).text(),
    ) as { rows: { id: number }[] };
    const closed = await db((sql) => closedIn(sql, "t", film));
    const m = await begun({
      ...(await minutes()),
      "0": await gz({
        v: 1,
        rows: all.filter(({ id }) => !closed?.includes(id)),
      }),
    });
    await m.go();
    expect(await row()).toMatchObject({ state: "done" });
    await db((sql) => sql.exec("DELETE FROM lineup_excluded"));
    await tick();
    expect(await row()).toMatchObject({ state: "done" });
    await expect(bodies()).resolves.toHaveLength(2);
  });
});

describe("Skeletons of a film that was read a second time", () => {
  const word = "0123456789ab";
  const again = `${prefix}${word}/`;
  /** The first reading's record and maps are gone, so nothing can take them for the ones that stand. */
  beforeEach(async () => {
    const { objects } = await real.HONE_FILM.list({ prefix });
    await keep(again);
    await real.HONE_FILM.put(`${again}index.json`, JSON.stringify(replay));
    for (const n of [0, 1, 3])
      await real.HONE_FILM.put(`${again}${n}.json`, `map ${n}`);
    await real.HONE_FILM.delete(
      objects.map(({ key }) => key).filter((key) => !key.endsWith(".mp4")),
    );
    await db((sql) =>
      sql.exec("UPDATE hone_path_films SET made=? WHERE film=?", word, film),
    );
  });

  it("are made from its own maps and record, and lie beside them", async () => {
    const m = await begun();
    await m.go();
    expect(await row()).toMatchObject({ state: "done" });
    expect(m.host.traffic.filter((t) => t.startsWith("PUT /film"))).toEqual([
      "PUT /film/0",
      "PUT /film/1",
      "PUT /film/3",
    ]);
    const files = (await keys(again)).filter((key) => key.includes("/body-"));
    expect(files).toHaveLength(2);
    expect(
      await (await real.HONE_FILM.get(headKey(again)))?.json<Head>(),
    ).toHaveProperty("parts.body");
    expect(await keys(prefix)).toEqual([]);
  });

  it("go from its own folder when somebody is forgotten", async () => {
    await (await begun()).go();
    await db((sql) => forgetFilm(sql, "t-a", seconds()));
    await tick();
    expect((await keys(again)).filter((key) => key.includes("/body-"))).toEqual(
      [],
    );
    expect(
      await (await real.HONE_FILM.get(headKey(again)))?.json<Head>(),
    ).not.toHaveProperty("parts.body");
  });

  it("stay marked when it takes the place while the first one's go", async () => {
    await db((sql) => {
      sql.exec("UPDATE hone_path_films SET made=NULL WHERE film=?", film);
      sql.exec("UPDATE hone_bodies SET stale=1 WHERE film=?", film);
    });
    const list = real.HONE_FILM.list.bind(real.HONE_FILM);
    await runInDurableObject(workshop(), (_, { storage }) =>
      dropStale(
        storage,
        {
          get: real.HONE_FILM.get.bind(real.HONE_FILM),
          async list(options?: R2ListOptions) {
            storage.sql.exec(
              "UPDATE hone_path_films SET made=? WHERE film=?",
              word,
              film,
            );
            return list(options);
          },
        } as unknown as R2Bucket,
        guildId,
      ),
    );
    expect(await db(holdsStale)).toBe(true);
  });
});
