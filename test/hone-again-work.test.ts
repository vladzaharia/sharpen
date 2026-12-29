import {
  createExecutionContext,
  env,
  evictDurableObject,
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
import worker from "../src/index";
import { sha256Hex } from "../src/sha256";
import { emptyUsage, filmProtocol } from "../src/team/coaching/budget-pricing";
import { saveEvidence } from "../src/team/coaching/evidence";
import type { Choosing } from "../src/team/coaching/places/choose";
import {
  type Answer,
  Leases,
  type Message,
} from "../src/team/coaching/places/lease";
import {
  type AgainEnd,
  type AgainJob,
  againRunner,
  deliverAgain,
} from "../src/team/coaching/record/again";
import { AgainWork } from "../src/team/coaching/record/again-work";
import type { BodyFile } from "../src/team/coaching/record/body";
import {
  type Head,
  headKey,
  readHead,
  recordKey,
  unpackPart,
} from "../src/team/coaching/record/form";
import { madeIn, madeOf } from "../src/team/coaching/record/making";
import {
  fixesOf,
  numbersOf,
  tapsOfFilm,
} from "../src/team/coaching/record/numbers";
import { keepRink, keptRink } from "../src/team/coaching/record/rinks";
import { keysForRecord } from "../src/team/coaching/record/store";
import { drainReplayCleanup } from "../src/team/coaching/replay-cleanup";
import type { ReplayManifest } from "../src/team/coaching/replay-format";
import { keyOf } from "../src/team/coaching/resources";
import { HoneRunner } from "../src/team/coaching/runner";
import type { ReviewedClip } from "../src/team/coaching/video-api";
import { honeView } from "../src/team/coaching/view";
import { hideLeaguePlayer } from "../src/team/league/hidden";
import { leagueSources, stageKey } from "../src/team/league/source";
import { teamModule } from "../src/team/module";
import manifest from "../video/weights.json";
import dressedPage from "./fixtures/khl/g53470_game_53470_scoresheet_complete.html?raw";
import summaryPage from "./fixtures/khl/g53470_game_53470_summary.html?raw";
import statsPage from "./fixtures/khl/g53470_game_53470_team_stats.html?raw";
import said from "./fixtures/places-report.json";
import orders from "./fixtures/record/again-orders.json";
import { bytes, gz } from "./fixtures/record/bodies";
import fixture from "./fixtures/record/body.json";
import {
  drawn,
  film,
  fix,
  head as madeUp,
  now,
  reads,
  seed,
  tap,
  three,
} from "./fixtures/record/readings";
import { guildId, workshop } from "./helpers";
import { admitted } from "./hone-admitted-fixture";
import { player, plays, press } from "./hone-ratings-fixture";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

const real = env as Env;
const second = 1000;
const minute = 60 * second;
const day = 24 * 60 * minute;
/** One o'clock at night in Seattle, and seven. */
const one = Date.UTC(2030, 0, 16, 9);
const seven = one + 6 * 60 * minute;
const prefix = `replays/${keyOf(guildId, "t")}/${film}/`;
const policy = {
  HONE_PROCESSING: "on",
  HONE_OPENAI_API_KEY: "test-only-openai",
};
const key = "k".repeat(43);
const never = new Promise<never>(() => {});

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

type Which = 1 | 2;
/** In the second reading Ann and Bea have each other's paths. */
const ways = { 1: three(), 2: three([2, 1, 3]) };
const numbers = {
  1: [reads(1, 9), reads(2, 17)],
  2: [reads(2, 9), reads(1, 17)],
};
/** What each reading shows once Ann is corrected to 22. */
const worn = { 1: { 1: 22, 2: 17 }, 2: { 1: 17, 2: 22 } };

/** A reading's makes begin with its digit. The first was made before the parts had numbers of their own. */
function headOf(which: Which): Head {
  const files = { places: 2, movement: 2, paths: 1, shifts: 1, body: 2 };
  const names = Object.keys(files);
  const make = (name: string) =>
    `${which}${names.indexOf(name)}`.padEnd(12, "0");
  const from: Record<string, string[]> = {
    ...{ paths: ["places"], shifts: ["places", "paths"] },
    body: ["places", "paths"],
  };
  const { versions, ...rest } = madeUp;
  return {
    ...rest,
    ...(which === 2 && { versions }),
    parts: Object.fromEntries(
      Object.entries(files).map(([name, files]) => [
        name,
        {
          ...{ make: make(name), of: { code: "made-up-1" }, files },
          from: Object.fromEntries(
            (from[name] ?? []).map((on) => [on, make(on)]),
          ),
        },
      ]),
    ) as unknown as Head["parts"],
  };
}
const map = (which: Which) =>
  Array.from({ length: 5 }, (_, i) => [
    ...[which, 0, 60, 1],
    [[7, 100, 700, 40, 60, null, null, 2, 1, +!!i, 0, 0, +!!i, +(i < 4), 9]],
    i * 200_000,
  ]);
/** The files the program gives for one reading. */
async function program(which: Which) {
  const { places, paths, shifts } = drawn(ways[which]);
  const file = (await unpackPart(
    "body",
    bytes(fixture.good).buffer as ArrayBuffer,
    fixture.head as unknown as Head,
  )) as BodyFile;
  const row = file.rows.find((r) => r.id === 2);
  if (!row) throw new Error("No skeleton");
  const files: Record<string, unknown> = {
    ...{ "/record/map/0": map(which), "/record/map/1": map(which) },
    ...{ "/record/paths/0": paths[0], "/record/shifts/0": shifts[0] },
    ...{ "/record/places/0": places[0], "/record/places/1": places[1] },
    ...{ "/record/movement/0": [], "/record/movement/1": [] },
    "/record/body/0": { v: 1, rows: [1, 2, 3].map((id) => ({ ...row, id })) },
    "/record/body/1": { v: 1, rows: [] },
  };
  return new Map(
    await Promise.all(
      Object.entries(files).map(
        async ([path, value]) => [path, await gz(value)] as const,
      ),
    ),
  );
}

const bucket = () => real.HONE_FILM;
const db = <T>(fn: (sql: SqlStorage, ctx: DurableObjectState) => T) =>
  runInDurableObject(workshop(), (_, ctx) => fn(ctx.storage.sql, ctx));
const coordinator = () => real.HONE_COORDINATOR.getByName("installation");
const listed = async (prefix: string) =>
  (await bucket().list({ prefix })).objects.map((o) => o.key).sort();
const row = () =>
  db(
    (sql) =>
      sql
        .exec<{
          state: string;
          tries: number;
          next_at: number;
          run: string | null;
        }>("SELECT state,tries,next_at,run FROM hone_again")
        .toArray()[0],
  );

/** The film's game is one of the league's, and this server read the pages of its score sheet. */
const inLeague = (dressed = dressedPage, stats = true) =>
  db((sql, { storage }) => {
    const source = leagueSources().find((s) => s.sheet);
    if (!source?.sheet) throw new Error("Missing a source with sheets");
    const game = "53470";
    let staged: object = {};
    for (const [page, body] of [
      ["summary", summaryPage],
      ["scoresheet", dressed],
      ["team-stats", statsPage],
    ] as const) {
      if (page === "team-stats" && !stats) continue;
      const sides = { home: "", away: "" };
      for (const team of source.sheet.compose(game, staged).teams)
        sides[team.side] = team.leagueTeamRef ?? "";
      staged = source.sheet.stage({
        ...{ staged, page, body, round: "final", sides },
      }).staged as object;
    }
    // Pages from before the end of 2026 do not say that somebody is left out.
    storage.kv.put(
      stageKey(source.id, "l", game) ?? "",
      JSON.parse(
        JSON.stringify(staged, (key, value) =>
          key === "leftOut" ? undefined : value,
        ),
      ),
    );
    sql.exec("UPDATE team_league_links SET provider=?", source.id);
    sql.exec(
      "UPDATE games SET provider=?,league_ref='l',season_ref='s',game_ref=?",
      ...[source.id, game],
    );
    return source.id;
  });

/** A play of Ann's that she can put a thumb on. */
const play: ReviewedClip = {
  ...{ id: "play", at: 200, start: 196, end: 205, score: 86, angle: "rink" },
  reads: [
    {
      ...{ metric: "press2", at: 200, observed: false, confidence: 0.97 },
      ...{ side: "home", sideConfidence: 0.95 },
      ...{ number: 9, numberConfidence: 0.99, unit: [9, 17] },
    },
  ],
};
/** A film of three seconds with its first reading, on the evening before the night. */
async function store() {
  await workshop().bootstrap(guildId);
  const job = await admitted("game");
  // As a camera cuts them: at whole pictures, not at whole seconds.
  const index: ReplayManifest = {
    ...{ version: 1, seconds: 2.702711, lens: [0, 0, 0] },
    parts: [
      { start: 0, seconds: 1.001011 },
      { start: 1.001011, seconds: 1.001 },
      { start: 2.002011, seconds: 0.7007 },
    ],
  };
  const put = (name: string, data: string) =>
    bucket().put(`${prefix}${name}`, data);
  await put("index.json", JSON.stringify(index));
  await put("highlights.json", "[]");
  for (const n of [0, 1, 2]) {
    await put(`${n}.mp4`, `film ${n}`);
    await put(`${n}.json`, JSON.stringify(map(1)));
  }
  const head = headOf(1);
  const files = await program(1);
  for (const [part, { make, files: of }] of Object.entries(head.parts))
    for (let n = 0; n < of; n++)
      await bucket().put(
        recordKey(prefix, part as "places", make, n, of),
        files.get(`/record/${part}/${n}`) as Uint8Array,
      );
  await bucket().put(headKey(prefix), JSON.stringify(head));
  await db((sql) => {
    seed(sql);
    saveEvidence(
      sql,
      {
        ...{ job: "first", maxClips: 40, side: "home", seconds: 3600 },
        skatersOnly: false,
      },
      {
        coverage: {
          ...{ complete: false, mode: "full", seconds: 3600 },
          ...{ sampledFrames: 18000, intervals: [{ start: 0, end: 3600 }] },
        },
        ...{ reviewed: 1, clips: [play], usage: emptyUsage() },
      },
      now,
    );
    sql.exec("DELETE FROM hone_replay_cleanup");
    sql.exec("UPDATE hone_bodies SET state='done'");
    sql.exec(
      `UPDATE hone_jobs SET request=?,
        coverage='{"complete":true,"replay":{"parts":3,"mapped":true,"record":true}}'`,
      job.request,
    );
  });
}
/** Which reading a page gets, all of it: its maps, its record and its numbers. */
async function stands(): Promise<Which> {
  const { made, shown } = await db((sql) => ({
    made: madeOf(sql, "t", film),
    shown: Object.fromEntries(
      (numbersOf(sql, "t", film) ?? []).map((r) => [r[0], r[1]]),
    ),
  }));
  const at = madeIn({ prefix, made });
  const read = async (key: string) => {
    const file = await bucket().get(key);
    if (!file) throw new Error(`Lost ${key.slice(prefix.length)}`);
    return file.arrayBuffer();
  };
  const head = readHead(await read(headKey(at)));
  for (const key of keysForRecord(at, head)) await read(key);
  const which = Number(head.parts.places?.make[0]) as Which;
  const index: ReplayManifest = JSON.parse(
    new TextDecoder().decode(await read(`${at}index.json`)),
  );
  for (const [n, part] of index.parts.entries())
    if (!part.plain)
      expect(
        JSON.parse(
          new TextDecoder().decode(await read(`${at}${n}.json`)),
        )[0][0],
      ).toBe(which);
  expect(shown).toEqual(worn[which]);
  return which;
}

/** Our machine: its courier, and the film program on it. */
function machine() {
  const it = {
    on: true,
    paused: false,
    lease: undefined as { n: number; hash: string } | undefined,
    stub: undefined as DurableObjectStub<HoneRunner> | undefined,
    files: new Map<string, Uint8Array>(),
    /** How often a file is still lost on its way. */
    lost: {} as Record<string, number>,
    /** What it was handed, by its path. */
    pieces: {} as Record<string, string>,
    ran: [] as Record<string, unknown>[],
    /** What `/status` adds, before and after the order. */
    empty: { again: true, sheets: true } as object,
    ends: undefined as object | undefined,
    refuses: undefined as string | undefined,
    looks: 0,
    asked: [] as string[],
    say: async (message: Message): Promise<Answer> =>
      it.lease && it.stub
        ? it.stub.lease(it.lease.n, it.lease.hash, message)
        : { status: 410 },
    /** Asks for work at the real door, as it does every half minute without any. */
    turn: async () => {
      if (!it.on || it.lease) return;
      const body = JSON.stringify({
        protocol: filmProtocol,
        state: it.paused ? "paused" : "free",
        package: real.HONE_PACKAGE,
        report: said.good[0],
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
      it.stub = real.HONE_RUNNERS.get(
        real.HONE_RUNNERS.idFromString(id),
      ) as unknown as DurableObjectStub<HoneRunner>;
      it.lease = {
        n: Number(n),
        hash: sha256Hex(new TextEncoder().encode(pass)),
      };
      await it.say({
        ...{ do: "begin", walls: true, program: "d".repeat(32) },
        package: real.HONE_PACKAGE ?? "",
      });
    },
    reply: (method: string, path: string, body: string) => {
      it.asked.push(`${method} ${path}`);
      if (method === "PUT") {
        it.pieces[path] = body;
        return new Response(null, { status: 204 });
      }
      if (path === "/run") {
        if (it.refuses)
          return Response.json({ error: it.refuses }, { status: 400 });
        it.ran.push(JSON.parse(body));
        return new Response(null, { status: 202 });
      }
      if (path === "/status") {
        if (!it.ran.length)
          return Response.json({
            ...{ state: "empty", protocol: filmProtocol, asks: 1 },
            ...it.empty,
          });
        if (it.looks++ < 1) return Response.json({ state: "running" });
        return Response.json(
          it.ends ?? {
            ...{ state: "complete", record: headOf(2), numbers: numbers[2] },
            maps: [0, 1],
          },
        );
      }
      if (it.lost[path]) {
        it.lost[path] -= 1;
        return new Response(null, { status: 503 });
      }
      const file = it.files.get(path);
      return new Response(file ?? null, { status: file ? 200 : 404 });
    },
    /** Answers what the runner asks until this is over. */
    beside: async <T>(work: Promise<T>) => {
      if (!it.on || !it.lease) return work;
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
              const body = length
                ? await new Response(
                    (await it.say({ do: "body", id })).body as ReadableStream,
                  ).text()
                : "";
              const answer = it.reply(method, path, body);
              const bytes = new Uint8Array(await answer.arrayBuffer());
              const piece = {
                ...{ k: 0, of: 1, size: bytes.length, status: answer.status },
                type: answer.headers.get("Content-Type") ?? "",
                headers: {},
              };
              await it.say({ do: "piece", id, piece });
              const held = { mark: "mark", bytes };
              await it.say({ do: "landed", id, piece, held });
            }),
          );
        }
      })();
      const done = await work;
      over = true;
      await it.say({ do: "calls", have: ["none"], paused: it.paused });
      await pump;
      return done;
    },
  };
  return it;
}

/** The night around one runner, which may die at every call it makes. */
async function night() {
  const mini = machine();
  mini.files = await program(2);
  vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
    const limit = new AbortController();
    // Of its machine a runner hears nothing more: its calls end by their time.
    if (!mini.on) setTimeout(() => limit.abort(new Error("Late")), 20);
    return limit.signal;
  });
  const bought = vi.spyOn(
    HoneRunner.prototype as unknown as { buyInstead(): unknown },
    "buyInstead",
  );
  const used = new Set<string>();
  const container = vi.fn();
  const deaths = new Map<string, number>();
  const h = {
    mini,
    used,
    /** What the bucket of networks holds, a byte each. */
    networks: new Set<string>(),
    container,
    bought,
    deaths,
    kills: false,
    twice: false,
    /** The film store answers nobody. */
    out: false,
    /** The film program that this release has. */
    package: real.HONE_PACKAGE,
    stub: undefined as unknown as DurableObjectStub<HoneRunner>,
    job: undefined as unknown as AgainJob,
    /** The Workshop's alarm. */
    tick: () =>
      db((_, { storage }) =>
        deliverAgain({
          ...{ storage, league: { guildId } },
          env: { ...real, ...policy },
        } as unknown as Core),
      ),
    begin: async (at = one) => {
      vi.setSystemTime(at);
      await mini.turn();
      await h.tick();
      const found = await row();
      if (!found?.run) throw new Error("No film was begun");
      h.job = JSON.parse(found.run);
      h.stub = againRunner(real, h.job) as DurableObjectStub<HoneRunner>;
      await h.live();
    },
    /** A runner as it is after a start: nothing but its storage. */
    live: () =>
      runInDurableObject(h.stub, (instance, ctx) => {
        let dead = false;
        let die = () => {};
        const death = new Promise<"died">((done) => {
          die = () => {
            dead = true;
            done("died");
          };
        });
        const call = async <T>(
          name: string,
          fn: () => Promise<T>,
        ): Promise<T> => {
          if (dead) return never;
          const at = `${ctx.storage.kv.get<{ stage: string }>("again")?.stage} ${name}`;
          const before = deaths.get(at) ?? 0;
          if (h.kills && before < 2) {
            deaths.set(at, before + 1);
            // Once before it, and once when only its answer is lost.
            if (before) await fn();
            die();
            return never;
          }
          const answer = await fn();
          return dead ? never : answer;
        };
        const short = (key: unknown) =>
          String(key).replace(prefix, "").replaceAll(h.job.made, "made");
        const file = new Proxy(bucket(), {
          get: (target, name) => {
            const method = Reflect.get(target, name);
            return typeof method !== "function"
              ? method
              : (...args: unknown[]) =>
                  call(`${String(name)} ${short(args[0])}`, async () => {
                    if (h.out) throw new Error("No answer");
                    return method.apply(target, args);
                  });
          },
        });
        const far = <T extends object>(name: string, there: T, twice = false) =>
          new Proxy(there, {
            get:
              (target, method) =>
              (...args: unknown[]) =>
                call(
                  `${name} ${String(method)} ${(args[1] as { action?: string })?.action ?? ""}`,
                  async () => {
                    const say = () =>
                      (target as Record<string, CallableFunction>)[
                        String(method)
                      ]?.(...args);
                    const { action = "" } = (args[1] ?? {}) as {
                      action?: string;
                    };
                    // The Workshop reads the files itself there.
                    if (h.out && ["closed", "switch"].includes(action))
                      throw new Error("No answer");
                    if (twice && h.twice) await say();
                    return say();
                  },
                ),
          });
        const its = {
          HONE_FILM: file,
          HONE_WEIGHTS: {
            get: async (key: string) =>
              h.networks.has(key)
                ? { size: 1, body: new Response("x").body }
                : null,
          },
          HONE_PACKAGE: h.package,
          WORKSHOPS: {
            getByName: (id: string) =>
              far("workshop", real.WORKSHOPS.getByName(id), true),
          },
          HONE_COORDINATOR: {
            getByName: () => far("coordinator", coordinator(), true),
          },
        };
        const seen = new Proxy(its, {
          get: (target, name) => {
            used.add(String(name));
            return Reflect.get(target, name);
          },
        }) as unknown as Env;
        const leases = new Leases({
          ...{ id: ctx.id.toString(), storage: ctx.storage, film: file },
          settled: async () => {},
          ended: () => void ctx.storage.setAlarm(Date.now()),
        });
        const ask = leases.ask.bind(leases);
        Object.assign(leases, {
          ask: (...args: Parameters<Leases["ask"]>) =>
            call(`${args[2]?.method ?? "GET"} ${args[1]}`, () => ask(...args)),
        });
        const its_ctx = {
          ...{ id: ctx.id, storage: ctx.storage },
          get container() {
            return container();
          },
        } as unknown as DurableObjectState;
        Object.assign(instance, {
          leases,
          death,
          nightly: new AgainWork(() => ({ ctx: its_ctx, env: seen, leases })),
        });
      }),
    stage: () =>
      runInDurableObject(
        h.stub,
        (_, { storage }) =>
          storage.kv.get<{ stage: string }>("again")?.stage ?? "forgotten",
      ),
    /** The runner's next alarm. */
    step: async () => {
      await mini.turn();
      const at = await runInDurableObject(h.stub, (_, { storage }) =>
        storage.getAlarm(),
      );
      if (at === null) throw new Error("Nothing wakes it");
      if (at > Date.now()) vi.setSystemTime(at);
      const end = await mini.beside(
        runInDurableObject(h.stub, (instance) =>
          Promise.race([
            instance.alarm(),
            (instance as unknown as { death: Promise<"died"> }).death,
          ]),
        ),
      );
      if (end === "died") await h.live();
      return end;
    },
    until: async (stage: string, each?: () => Promise<void>) => {
      for (let n = 0; (await h.stage()) !== stage; n++) {
        if (n > 600) throw new Error(`Never at ${stage}`);
        await h.step();
        await each?.();
      }
    },
    /** A day later nothing is left that no reading has. */
    dayAfter: async () => {
      vi.setSystemTime(Date.now() + day + minute);
      for (let n = 0; n < 9; n++)
        await db((_, { storage }) =>
          drainReplayCleanup(storage, bucket(), guildId),
        );
    },
  };
  return h;
}

type Night = Awaited<ReturnType<typeof night>>;

let log: string[] = [];
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: now * second });
  log = [];
  vi.spyOn(console, "log").mockImplementation((line) => {
    log.push(String(line));
  });
  await store();
  expect(await stands()).toBe(1);
});
afterEach(() => {
  expect(outbound).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Every table of the server, and what it holds. */
const tables = () =>
  db((sql) =>
    Object.fromEntries(
      sql
        .exec<{ name: string }>(
          "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'",
        )
        .toArray()
        .map(({ name }) => [
          name,
          JSON.stringify(sql.exec(`SELECT * FROM "${name}"`).toArray()),
        ]),
    ),
  );
const kept = () =>
  runInDurableObject(coordinator(), (_, { storage }) =>
    Object.fromEntries(storage.kv.list()),
  );
const changed = (
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): string[] =>
  Object.keys({ ...a, ...b })
    .filter((name) => JSON.stringify(a[name]) !== JSON.stringify(b[name]))
    .sort();
/** The next night's first second. */
const tomorrow = (one + day) / second;

describe("a night with one film", () => {
  it("puts the new record in the old one's place and leaves nothing behind", async () => {
    const h = await night();
    h.twice = true;
    await h.begin();
    await againRunner(real, h.job).startAgain(h.job);
    await h.until("gone");
    expect(await stands()).toBe(2);
    expect(await row()).toMatchObject({ state: "rests", tries: 0, run: null });
    expect(h.mini.ran).toEqual([
      expect.objectContaining({
        ...{ recordOnly: true, openaiMicros: 0, downloads: 0, maxClips: 0 },
        again: { make: h.job.made, scouting: false },
        saved: orders.game.night.saved,
      }),
    ]);
    expect(h.mini.pieces).toEqual({
      "/input/0": "film 0",
      "/input/1": "film 1",
      "/input/2": "film 2",
    });
    expect((await kept()).night).toBeUndefined();
    expect(await listed("lease/")).toEqual([]);
    // Told again after the end, it changes nothing.
    await againRunner(real, h.job).startAgain(h.job);
    expect(await h.stage()).toBe("gone");
    await h.until("forgotten");
    await runInDurableObject(h.stub, async (_, { storage }) => {
      expect([...storage.kv.list()]).toEqual([]);
      expect(await storage.getAlarm()).toBeNull();
    });
    // The film is not due again.
    vi.setSystemTime(one + day);
    await h.tick();
    expect(await row()).toMatchObject({ state: "rests" });
    await h.dayAfter();
    expect(await stands()).toBe(2);
    const old = headOf(1).parts;
    expect(
      (await listed(prefix)).filter((key) =>
        Object.values(old).some(({ make }) => key.includes(make)),
      ),
    ).toEqual([]);
  });

  // `video/tests/test_again.py` puts the same file through the program's own rules.
  it.each([
    ["game", "game"],
    ["scrimmage", "scrimmage"],
    ["playoff", "playoff"],
    ["league", "game"],
    ["stick-puck", "stick-puck"],
    ["drop-in", "drop-in"],
  ] as const)(
    // video/tests/test_again.py reads the same pairs, and compares what the search makes of them.
    "orders the film of a %s in the words that the film program takes",
    async (order, kind) => {
      const h = await night();
      const job = await admitted(kind);
      if (order === "league") await inLeague();
      await db((sql) =>
        sql.exec(
          "UPDATE hone_jobs SET request=?,starts_at=?,kind=?",
          ...[job.request, job.starts_at, job.kind],
        ),
      );
      await h.begin();
      await h.until("film");
      while (!h.mini.ran.length) await h.step();
      const [ran] = h.mini.ran;
      expect(ran?.again).toEqual({ make: h.job.made, scouting: false });
      const again = { make: "0123456789ab", scouting: false };
      const both = { first: job.first, night: { ...ran, again } };
      expect(JSON.parse(JSON.stringify(both))).toEqual(orders[order]);
    },
  );

  const edited = (page: string) => {
    expect(page).not.toBe(dressedPage);
    return page;
  };
  it.each<[string, (h: Awaited<ReturnType<typeof night>>) => Promise<unknown>]>(
    [
      [
        "one team's is missing",
        () =>
          inLeague(
            edited(
              dressedPage.replace(
                /(&nbsp;&nbsp;)Player (1[89]|2\d|3\d)\b[^<]*</gi,
                "$1.<",
              ),
            ),
          ),
      ],
      [
        "only the statistics have somebody's number",
        () =>
          inLeague(
            edited(
              dressedPage.replace(
                />3<\/div><\/td>(\s*<td[^>]*>&nbsp;&nbsp;)Player 2</,
                ">3</div></td>$1.<",
              ),
            ),
          ),
      ],
      ["the statistics were never read", () => inLeague(dressedPage, false)],
      [
        "somebody on them is shown to nobody",
        async () => {
          const provider = await inLeague();
          await db((sql) => {
            sql.exec(
              "INSERT INTO league_players(provider,league_ref,player_ref,name,seen_at) VALUES(?,'l','x','Player 2',1)",
              provider,
            );
            hideLeaguePlayer(sql, {
              ...{ provider, leagueRef: "l", playerRef: "x" },
            });
          });
        },
      ],
      [
        "the film program does not know them",
        async (h) => {
          await inLeague();
          h.mini.empty = { again: true };
        },
      ],
    ],
  )("orders the film without the sheets when %s", async (_, change) => {
    const h = await night();
    await h.begin();
    await h.until("film");
    // As late as this: nothing of them is kept from the start of the night.
    await change(h);
    while (!h.mini.ran.length) await h.step();
    expect(h.mini.ran[0]).not.toHaveProperty("sheets");
    await h.until("gone");
    expect(await stands()).toBe(2);
  });

  it("takes the kept map of the film's sheet and keeps the one it drew", async () => {
    const sheet = orders.game.night.recording;
    const h = await night();
    await keepRink(bucket(), sheet, "kept");
    h.mini.empty = { again: true, sheets: true, rink: true };
    h.mini.ends = {
      ...{ state: "complete", record: headOf(2), numbers: numbers[2] },
      ...{ maps: [0, 1], rink: "drawn" },
    };
    await h.begin();
    await h.until("gone");
    expect(h.mini.ran[0]?.rink).toBe("kept");
    expect(await keptRink(bucket(), sheet)).toBe("drawn");
    expect(await stands()).toBe(2);
  });

  it("orders the film without the map of a program that takes none", async () => {
    const h = await night();
    await keepRink(bucket(), orders.game.night.recording, "kept");
    await h.begin();
    await h.until("film");
    while (!h.mini.ran.length) await h.step();
    expect(h.mini.ran[0]).not.toHaveProperty("rink");
  });

  it("keeps the list of networks it was ordered with when the store switches", async () => {
    const h = await night();
    const keeps = (c: string) =>
      runInDurableObject(coordinator(), (_, { storage }) =>
        storage.kv.put("networks", {
          v: 1,
          count: null,
          networks: [
            {
              part: "puck-judge",
              floor: manifest["puck-judge"].live,
              net: { sha256: c.repeat(64), bytes: 1 },
              since: 1,
              settled: true,
            },
          ],
        }),
      );
    for (const c of ["a", "b"]) h.networks.add(c.repeat(64));
    await keeps("a");
    await h.begin();
    await keeps("b");
    await h.until("film");
    while (!h.mini.ran.length) await h.step();
    const sent = Object.keys(h.mini.pieces).filter((p) =>
      p.startsWith("/weights/"),
    );
    expect(sent).toContain(`/weights/${"a".repeat(64)}`);
    expect(sent).not.toContain(`/weights/${"b".repeat(64)}`);
    await runInDurableObject(coordinator(), (_, { storage }) =>
      storage.kv.delete("networks"),
    );
  });

  it.each(["its own", "left out of the last try"])(
    "counts a network %s when the film is done",
    async (which) => {
      const h = await night();
      const judge = {
        part: "puck-judge" as const,
        floor: manifest["puck-judge"].live,
        net: { sha256: "a".repeat(64), bytes: 1 },
        since: 1,
        settled: true,
      };
      await runInDurableObject(coordinator(), (_, { storage }) =>
        storage.kv.put("networks", { v: 1, count: null, networks: [judge] }),
      );
      await h.begin();
      // Its own is refused: the bucket has none. Left out, it is not even asked for.
      if (which !== "its own")
        await runInDurableObject(h.stub, (_, { storage }) => {
          const work = storage.kv.get<{ job: AgainJob }>("again");
          if (!work) throw new Error("No work");
          work.job.nets = [];
          work.job.doubted = [judge];
          storage.kv.put("again", work);
        });
      await h.until("forgotten");
      await runInDurableObject(coordinator(), (_, { storage }) => {
        expect(storage.kv.get("networks-failed")).toEqual([
          { part: "puck-judge", sha256: judge.net.sha256, inRow: 1 },
        ]);
        return storage.deleteAll();
      });
    },
  );

  it("buys nothing, spends nothing and tells nobody", async () => {
    const h = await night();
    const before = { server: await tables(), coordinator: await kept() };
    await h.begin();
    await h.until("forgotten");
    // No secret of a shop, a model or a film service, and no container.
    expect([...h.used].sort()).toEqual([
      "HONE_COORDINATOR",
      "HONE_FILM",
      "HONE_PACKAGE",
      "HONE_WEIGHTS",
      "WORKSHOPS",
    ]);
    expect(h.container).not.toHaveBeenCalled();
    expect(h.bought).not.toHaveBeenCalled();
    // No question to a model, no download and no place in the budget.
    const asked = new Set(
      h.mini.asked.map((path) => path.replace(/\d+$/, "n")),
    );
    expect(
      [...asked].filter((path) => !path.startsWith("GET /record/")).sort(),
    ).toEqual(["GET /status", "POST /run", "PUT /input/n"]);
    expect(changed(before.server, await tables())).toMatchInlineSnapshot(`
      [
        "games",
        "hone_again",
        "hone_bodies",
        "hone_number_fixes",
        "hone_path_films",
        "hone_paths",
        "hone_replay_cleanup",
        "hone_studies",
        "hone_taps",
      ]
    `);
    expect(changed(before.coordinator, await kept())).toMatchInlineSnapshot(`
      [
        "heard",
        "machine",
        "newest",
      ]
    `);
    expect(log.filter((line) => line.includes("film_again"))).toEqual([
      '{"event":"film_again_ended","code":"new"}',
    ]);
  });

  it("keeps a thumb, a correction and an answer on the right play and person", async () => {
    const who = { ...player, now: one / second };
    const [its = ""] = await db((sql) => plays(sql, who));
    const pressed = await db((sql) => press(sql, who, its, { verdict: "up" }));
    expect(pressed).toMatchObject({ rating: { verdict: "up" } });
    const words = () =>
      db((sql) => ({
        ...{ fixes: fixesOf(sql, "t", film), taps: tapsOfFilm(sql, "t", film) },
        thumbs: sql.exec("SELECT * FROM hone_ratings").toArray(),
        mine: honeView(sql, who).rate?.mine,
        plays: plays(sql, who),
      }));
    const before = await words();
    expect(before).toMatchObject({ fixes: [fix()], taps: [tap()] });
    expect(before.thumbs).toHaveLength(1);
    expect(before.thumbs[0]).toMatchObject({ person_id: "t-a", second: 200 });
    expect(Object.keys(before.mine ?? {})).toEqual([its]);
    const h = await night();
    await h.begin();
    await h.until("forgotten");
    // Ann is on another path now, and all three are still hers. `stands` has looked at her number.
    expect(await stands()).toBe(2);
    expect(await words()).toEqual({
      ...before,
      fixes: [fix({ path: 2 })],
      taps: [tap({ path: 2 })],
    });
  });

  it("dies before and after every call and still switches once", async () => {
    const h = await night();
    h.kills = true;
    await h.begin();
    let last: Which = 1;
    let switches = 0;
    await h.until("forgotten", async () => {
      const which = await stands();
      expect(which).toBeGreaterThanOrEqual(last);
      switches += +(which !== last);
      last = which;
    });
    expect({ last, switches }).toEqual({ last: 2, switches: 1 });
    expect(await row()).toMatchObject({ state: "rests", tries: 0 });
    // It died twice at each: at every file, every word and every call. Skeletons that were to go are not looked for
    // again: no head names them, and all are written anew.
    expect([...h.deaths].filter(([, times]) => times !== 2)).toEqual([
      [expect.stringMatching(/^bodies delete made\/record\/body-/), 1],
    ]);
    expect(h.deaths.size).toBeGreaterThan(40);
    expect(Date.now()).toBeLessThan(seven);
    expect((await kept()).night).toBeUndefined();
    await h.dayAfter();
    expect(await listed("lease/")).toEqual([]);
    expect(await stands()).toBe(2);
  });
});

describe("a night that is cut off", () => {
  const game = () =>
    coordinator().enter("game", false, Date.now() + 90 * minute);
  const cuts: Record<string, (h: Night) => unknown> = {
    "a new game arrives": async () => expect(await game()).toBe(true),
    "the machine is paused": async (h) => {
      h.mini.paused = true;
      await h.mini.say({ do: "calls", have: ["none"], paused: true });
    },
    "the machine is off": (h) => {
      h.mini.on = false;
    },
    "the night is over": () => vi.setSystemTime(seven),
    "the word is games only": () =>
      coordinator().setStopWord("games", "all", "100000000000000900"),
  };
  for (const [name, cut] of Object.entries(cuts))
    for (const stage of ["film", "take", "close", "bodies", "switch"])
      it(`${name} at ${stage}`, async () => {
        const h = await night();
        const files = await listed(prefix);
        await h.begin();
        await h.until(stage);
        if (stage === "film") await h.step();
        await cut(h);
        await h.until("forgotten");
        // The last step needs no machine, only the night.
        const done = stage === "switch" && name !== "the night is over";
        expect(await stands()).toBe(done ? 2 : 1);
        expect(await row()).toMatchObject(
          done
            ? { state: "rests" }
            : {
                ...{ state: "waiting", next_at: tomorrow, run: null },
                // A film may take its machine down each night: that one counts.
                tries: +(name === "the machine is off"),
              },
        );
        expect((await kept()).night).toBeUndefined();
        await h.dayAfter();
        expect(await stands()).toBe(done ? 2 : 1);
        expect(await listed("lease/")).toEqual([]);
        if (!done) expect(await listed(prefix)).toEqual(files);
      });

  it.each([
    ...["again_long", "again_scouting", "again_broken", "again_flat"],
    ...[
      "again_shape",
      "again_anew",
      "invalid_job",
      "invalid_options",
      "no_record",
    ],
  ])("rests for good after %s", async (error) => {
    const h = await night();
    h.mini.ends = { state: "failed", error };
    await h.begin();
    await h.until("forgotten");
    expect(await row()).toMatchObject({ state: "rests", tries: 0 });
    expect(await stands()).toBe(1);
  });

  it.each([
    ["once", 1, 2],
    ["twice", 2, 1],
  ])(
    "asks once more for what is counted when it was lost %s",
    async (_, times, reading) => {
      const h = await night();
      const files = await listed(prefix);
      const counted = "/record/tally/0";
      // Both sides are ours, so it is known who is counted.
      await db((sql) => {
        sql.exec("UPDATE hone_jobs SET kind='scrimmage'");
        sql.exec("UPDATE games SET opponent=''");
      });
      const { parts, ...head } = headOf(2);
      const tally = { ...parts.shifts, make: "2".repeat(12), from: {} };
      h.mini.ends = {
        ...{
          state: "complete",
          record: { ...head, parts: { ...parts, tally } },
        },
        ...{ numbers: numbers[2], maps: [0, 1] },
      };
      h.mini.files.set(
        counted,
        await gz({ list: 1, keys: [], rows: [], bins: [] }),
      );
      h.mini.lost[counted] = times;
      await h.begin();
      await h.until("forgotten");
      expect(
        h.mini.asked.filter((ask) => ask === `GET ${counted}`),
      ).toHaveLength(2);
      expect(await stands()).toBe(reading);
      if (reading === 2) return;
      expect(await row()).toMatchObject({ state: "rests", tries: 0 });
      await h.dayAfter();
      expect(await listed(prefix)).toEqual(files);
    },
  );

  it.each(["film", "take", "close", "bodies", "switch"])(
    "does not count against the film when the store is out at %s",
    async (stage) => {
      const h = await night();
      const files = await listed(prefix);
      await h.begin();
      await h.until(stage);
      h.out = true;
      const ended = () =>
        runInDurableObject(
          h.stub,
          (_, { storage }) => storage.kv.get<{ end?: AgainEnd }>("again")?.end,
        );
      while (!(await ended())) await h.step();
      expect(await ended()).toBe("stopped");
      h.out = false;
      await h.until("forgotten");
      expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
      expect(await stands()).toBe(1);
      await h.dayAfter();
      expect(await listed(prefix)).toEqual(files);
    },
  );

  it("rests a film that took its machine down on three nights", async () => {
    const h = await night();
    for (const tries of [1, 2, 3]) {
      await h.begin(one + (tries - 1) * day);
      await h.until("film");
      while (!h.mini.ran.length) await h.step();
      // It is back at once, and asks for work as if nothing had been.
      h.mini.lease = undefined;
      h.mini.ran = [];
      await h.mini.turn();
      await h.until("forgotten");
      expect(await row()).toMatchObject({
        ...{ state: tries < 3 ? "waiting" : "rests", tries },
      });
    }
  });

  it("counts the third time a film is given back as busy as a failed try", async () => {
    const h = await night();
    for (const [at, tries] of [0, 0, 1].entries()) {
      await h.begin(one + at * day);
      await h.until("film");
      while (!h.mini.ran.length) await h.step();
      await h.mini.say({ do: "end", why: "busy" });
      h.mini.lease = undefined;
      h.mini.ran = [];
      await h.until("forgotten");
      expect(await row()).toMatchObject({ state: "waiting", tries });
    }
  });

  it("counts a busy return in a store that ran the night's table before", async () => {
    const h = await night();
    await h.begin(one);
    await h.until("film");
    while (!h.mini.ran.length) await h.step();
    expect(await row()).toMatchObject({ state: "running" });
    await db((sql) => {
      sql.exec("ALTER TABLE hone_again DROP COLUMN busy");
      sql.exec(
        "DELETE FROM _migrations WHERE name='team-0125-hone-again-busy'",
      );
    });
    await evictDurableObject(workshop());
    await h.mini.say({ do: "end", why: "busy" });
    h.mini.lease = undefined;
    h.mini.ran = [];
    await h.until("forgotten");
    expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
    expect(
      await db((sql) => sql.exec("SELECT busy FROM hone_again").toArray()),
    ).toEqual([{ busy: 1 }]);
  });

  it.each<[string, (mini: Night["mini"]) => void, number]>([
    [
      "the film did not work out",
      (mini) => {
        mini.ends = { state: "failed", error: "video_failed" };
      },
      1,
    ],
    [
      "the program was being closed",
      (mini) => {
        mini.ends = { state: "failed", error: "stopped" };
      },
      0,
    ],
    [
      "the program knows nothing of it",
      (mini) => {
        mini.empty = {};
      },
      1,
    ],
    [
      "the program refuses the order",
      (mini) => {
        mini.refuses = "busy";
      },
      1,
    ],
    [
      "its answer is no record",
      (mini) => {
        mini.ends = { state: "complete", record: {}, numbers: [], maps: [] };
      },
      1,
    ],
    [
      "a file of its record is missing",
      (mini) => mini.files.delete("/record/places/1"),
      1,
    ],
  ])("waits for another night when %s", async (_, break_, tries) => {
    const h = await night();
    const files = await listed(prefix);
    break_(h.mini);
    await h.begin();
    await h.until("forgotten");
    expect(await row()).toMatchObject({
      ...{ state: "waiting", tries, next_at: tomorrow },
    });
    expect(await stands()).toBe(1);
    await h.dayAfter();
    expect(await listed(prefix)).toEqual(files);
    expect(await listed("lease/")).toEqual([]);
  });
});

describe("a new game goes first", () => {
  const job = {
    request: { recording: { venue: "Rink", surface: "1" }, feeds: [] },
    ...{ startsAt: 0, endsAt: 75 * 60 },
  } as unknown as Parameters<Choosing["choose"]>[1];
  /** What a new game hears at the coordinator: whether it may begin, and where. */
  const arrives = async () => {
    const token = real.HONE_RUNNERS.newUniqueId().toString();
    const until = Date.now() + 360 * minute;
    return {
      enters: await coordinator().enter(token, false, until),
      place: await coordinator().choose(token, job, until),
    };
  };
  const states: Record<string, (h: Night) => unknown> = {
    "is reading": () => {},
    "was paused": (h) => {
      h.mini.paused = true;
    },
    "has gone": (h) => {
      h.mini.on = false;
      vi.setSystemTime(Date.now() + 4 * minute);
    },
  };
  for (const [name, change] of Object.entries(states))
    it(`starts as in a night without a film while the machine ${name}`, async () => {
      const h = await night();
      vi.setSystemTime(one);
      // First without: the machine asks for work and gets none.
      await h.mini.turn();
      await change(h);
      await h.mini.turn();
      const without = await arrives();
      await runInDurableObject(coordinator(), (_, { storage: { kv } }) => {
        for (const [name] of [...kv.list()]) kv.delete(name);
      });
      Object.assign(h.mini, { on: true, paused: false });
      await h.begin();
      await h.until("film");
      while (!h.mini.ran.length) await h.step();
      await change(h);
      if (h.mini.paused)
        await h.mini.say({ do: "calls", have: ["none"], paused: true });
      expect(await arrives()).toEqual(without);
      expect(without.enters).toBe(true);
      expect(without.place.place).toBe(
        name === "is reading" ? "own" : "container",
      );
      // The machine's next word finds its lease gone, and nothing of the film runs on.
      if (name === "is reading")
        expect(
          await h.mini.say({ do: "calls", have: [], paused: false }),
        ).toMatchObject({ status: 410 });
      await h.until("forgotten");
      expect(await row()).toMatchObject({ state: "waiting", tries: 0 });
    });

  it("goes elsewhere at once when the machine has the program of the release before", async () => {
    const h = await night();
    await h.begin();
    while (!h.mini.ran.length) await h.step();
    h.package = "f".repeat(64);
    await h.live();
    expect((await arrives()).place.place).toBe("container");
  });

  it("keeps the film out while anything works, waits or is unsure", async () => {
    const h = await night();
    vi.setSystemTime(one);
    const enter = (token = "night") => coordinator().enterNight(token, seven);
    // The machine was never heard.
    expect(await enter()).toBe(false);
    await h.mini.turn();
    const { mini } = h;
    const until = one + 90 * minute;
    expect(await coordinator().enterBody("body", until)).toBe(true);
    expect(await enter()).toBe(false);
    await coordinator().leaveBody("body");
    expect(await coordinator().enter("game", false, until)).toBe(true);
    expect(await enter()).toBe(false);
    await coordinator().leave("game", Date.now());
    expect(await enter()).toBe(true);
    expect(await enter()).toBe(true);
    expect(await enter("another")).toBe(false);
    await coordinator().leaveNight("another");
    expect(await enter("another")).toBe(false);
    await coordinator().leaveNight("night");
    mini.paused = true;
    await mini.turn();
    expect(await enter()).toBe(false);
    mini.paused = false;
    await mini.turn();
    await coordinator().setStopWord("games", "all", "100000000000000900");
    expect(await enter()).toBe(false);
    await coordinator().setStopWord("all", "games", "100000000000000900");
    await mini.turn();
    expect(await enter()).toBe(true);
    // Of a runner that is gone the place is free after five minutes.
    vi.setSystemTime(one + 5 * minute);
    await mini.turn();
    expect(await enter("another")).toBe(true);
    // No night is longer than seven hours.
    await coordinator().leaveNight("another");
    expect(await coordinator().enterNight("long", one + 9 * 60 * minute)).toBe(
      false,
    );
  });

  it("calls a machine that reads neither silent nor failing", async () => {
    const h = await night();
    await h.begin();
    await h.until("film");
    h.mini.looks = -60;
    while (Date.now() < one + 6 * minute) await h.step();
    const { last, failures } = await coordinator().machine();
    expect(Date.now() - (last?.at ?? 0)).toBeLessThan(minute);
    expect(failures).toEqual([]);
    // It started again and asks for work: its lease was the night's, and nobody is told.
    h.mini.lease = undefined;
    await h.mini.turn();
    expect((await coordinator().machine()).failures).toEqual([]);
    await h.until("forgotten");
    // Perhaps the film took it down.
    expect(await row()).toMatchObject({ state: "waiting", tries: 1 });
  });
});
