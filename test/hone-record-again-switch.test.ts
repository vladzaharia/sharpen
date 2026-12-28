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
import type { Env } from "../src/env";
import {
  type AdviceMoment,
  adviceReads,
  saveAdvice,
} from "../src/team/coaching/advice";
import { forgetFilm } from "../src/team/coaching/forget";
import { forgetOtherSide } from "../src/team/coaching/forgotten";
import {
  type Again,
  type AgainStep,
  closedAgain,
  firstStep,
  reserveAgain,
  type Stopped,
  switchFilm,
  transferAgain,
  transferSkeletons,
} from "../src/team/coaching/record/again-switch";
import type { BodyFile } from "../src/team/coaching/record/body";
import {
  type Head,
  headKey,
  readHead,
  recordKey,
  unpackPart,
} from "../src/team/coaching/record/form";
import type { CountedFor } from "../src/team/coaching/record/grant";
import { holdsAgain, madeIn, madeOf } from "../src/team/coaching/record/making";
import {
  fixesOf,
  numbersOf,
  putFix,
  putTap,
  tapsOfFilm,
} from "../src/team/coaching/record/numbers";
import { keysForRecord } from "../src/team/coaching/record/store";
import { drainReplayCleanup } from "../src/team/coaching/replay-cleanup";
import type { ReplayManifest } from "../src/team/coaching/replay-format";
import { keyOf } from "../src/team/coaching/resources";
import { teamModule } from "../src/team/module";
import { bytes, gz } from "./fixtures/record/bodies";
import fixture from "./fixtures/record/body.json";
import {
  bea,
  drawn,
  film,
  fix,
  head as madeUp,
  now,
  type Path,
  reads,
  seed,
  tap,
  three,
} from "./fixtures/record/readings";
import { guildId, workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now * 1000);
});
afterEach(() => {
  vi.useRealTimers();
  expect(outbound).not.toHaveBeenCalled();
});

const bucket = () => (env as Env).HONE_FILM;
const db = <T>(fn: (sql: SqlStorage, ctx: DurableObjectState) => T) =>
  runInDurableObject(workshop(), (_, ctx) => fn(ctx.storage.sql, ctx));
const prefix = `replays/${keyOf(guildId, "t")}/${film}/`;
const day = 86_400_000;

type Which = 1 | 2 | 3 | 4 | 5;
/**
 * Who is on which path. In the second reading Ann and Bea have each other's ids; in the fourth only Bea is left; in
 * the fifth Ann is seen three tenths later.
 */
const ways: Record<Which, Path[]> = {
  1: three(),
  2: three([2, 1, 3]),
  3: three(),
  4: [{ id: 2, way: bea }],
  5: three().map((one, n) => (n ? one : { ...one, first: 3 })),
};
const numbers = {
  1: [reads(1, 9), reads(2, 17)],
  2: [reads(2, 9), reads(1, 17)],
  3: [reads(1, 9), reads(2, 17)],
  4: [reads(2, 17)],
  5: [reads(1, 9), reads(2, 17)],
};
/** What each reading shows once Ann is corrected to 22. */
const worn = {
  1: { 1: 22, 2: 17 },
  2: { 1: 17, 2: 22 },
  3: { 1: 22, 2: 17 },
  4: { 2: 17 },
  5: { 1: 22, 2: 17 },
};
/** A reading's makes begin with its digit. */
function headOf(which: Which, body = true, counted = false): Head {
  const parts = Object.entries({
    places: 2,
    movement: 2,
    paths: 1,
    shifts: 1,
    ...(body && { body: 2 }),
    ...(counted && { clock: 1, puck: 2, tally: 1, answers: 1 }),
  });
  const make = (n: number) => `${which}${n}`.padEnd(12, "0");
  const names = parts.map(([name]) => name);
  const from: Record<string, string[]> = {
    ...{ paths: ["places"], shifts: ["places", "paths"] },
    body: ["places", "paths"],
    ...{ clock: ["places", "paths"], puck: ["paths"] },
    answers: ["places", "paths", "shifts", "clock", "puck"],
  };
  return {
    ...madeUp,
    parts: Object.fromEntries(
      parts.map(([name, files], n) => [
        name,
        {
          ...{ make: make(n), of: { code: "made-up-1" }, files },
          from: Object.fromEntries(
            (from[name] ?? []).map((on) => [on, make(names.indexOf(on))]),
          ),
        },
      ]),
    ) as unknown as Head["parts"],
  };
}
/** What the camera saw: its first angle is the reading's digit. */
const map = (which: Which) =>
  Array.from({ length: 5 }, (_, i) => [
    ...[which, 0, 60, 1],
    [[7, 100, 700, 40, 60, null, null, 2, 1, +!!i, 0, 0, +!!i, +(i < 4), 9]],
    i * 200_000,
  ]);
/** Everybody's skeleton, from one that is in form. */
async function skeletons() {
  const file = (await unpackPart(
    "body",
    bytes(fixture.good).buffer as ArrayBuffer,
    fixture.head as unknown as Head,
  )) as BodyFile;
  const row = file.rows.find((r) => r.id === 2);
  if (!row) throw new Error("No skeleton");
  return [
    { v: 1, rows: [1, 2, 3].map((id) => ({ ...row, id })) },
    { v: 1, rows: [] },
  ];
}
/** The program's answers for one reading. */
async function program(which: Which, body = true, counted = false) {
  const { places, paths, shifts } = drawn(ways[which]);
  const files: Record<string, Uint8Array> = {
    "/record/map/0": await gz(map(which)),
    "/record/map/1": await gz(map(which)),
    "/record/paths/0": await gz(paths[0]),
    "/record/shifts/0": await gz(shifts[0]),
  };
  for (const n of [0, 1]) {
    files[`/record/places/${n}`] = await gz(places[n]);
    files[`/record/movement/${n}`] = await gz([]);
  }
  if (body)
    for (const [n, one] of (await skeletons()).entries())
      files[`/record/body/${n}`] = await gz(one);
  if (counted)
    Object.assign(files, {
      "/record/clock/0": await gz({ periods: [], stops: [] }),
      "/record/puck/0": await gz({ runs: [], who: [], bends: [] }),
      "/record/puck/1": await gz({ runs: [], who: [], bends: [] }),
      "/record/tally/0": await gz({ list: 1, keys: [], rows: [], bins: [] }),
      "/record/answers/0": await gz([]),
    });
  return async (path: string) =>
    new Response(files[path] ?? null, { status: files[path] ? 200 : 404 });
}

/** A film of three seconds with its first reading, and a flat second in the middle of the third map. */
async function store(body = true, counted = false) {
  const index: ReplayManifest = {
    ...{ version: 1, seconds: 3, lens: [0, 0, 0] },
    parts: [0, 1, 2].map((start) => ({ start, seconds: 1 })),
  };
  const put = (name: string, data: string | Uint8Array) =>
    bucket().put(`${prefix}${name}`, data);
  await put("index.json", JSON.stringify(index));
  await put("highlights.json", "[]");
  for (const n of [0, 1, 2]) {
    await put(`${n}.mp4`, "film");
    await put(`${n}.json`, JSON.stringify(map(1)));
  }
  const head = headOf(1, body, counted);
  const ask = await program(1, body, counted);
  for (const [part, made] of Object.entries(head.parts))
    for (let n = 0; n < made.files; n++)
      await bucket().put(
        recordKey(prefix, part as "places", made.make, n, made.files),
        await (await ask(`/record/${part}/${n}`)).arrayBuffer(),
      );
  await bucket().put(headKey(prefix), JSON.stringify(head));
  await db((sql) => {
    seed(sql);
    sql.exec("DELETE FROM hone_replay_cleanup");
    if (body) sql.exec("UPDATE hone_bodies SET state='done'");
  });
}
const keys = async () =>
  (await bucket().list({ prefix })).objects.map((o) => o.key).sort();
const film0 = ["0.mp4", "1.mp4", "2.mp4", "highlights.json", "index.json"].map(
  (name) => prefix + name,
);

/** Which reading a page gets, all of it: its maps, its record, its skeletons and its numbers. */
async function stands() {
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
  const index = JSON.parse(
    new TextDecoder().decode(await read(`${at}index.json`)),
  ) as ReplayManifest;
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
/** The paths whose skeletons are stored with the reading that stands. */
async function seen() {
  const made = await db((sql) => madeOf(sql, "t", film));
  const at = madeIn({ prefix, made });
  const head = readHead(
    await ((await bucket().get(headKey(at))) as R2ObjectBody).arrayBuffer(),
  );
  const { body } = head.parts;
  if (!body) return;
  const file = await bucket().get(recordKey(at, "body", body.make, 0, 2));
  const { rows } = (await unpackPart(
    "body",
    await (file as R2ObjectBody).arrayBuffer(),
    head,
  )) as BodyFile;
  return rows.map((row) => row.id);
}

/** What a runner keeps between two steps: only what the last whole step gave. */
type Run = {
  again: Again;
  which: Which;
  body: boolean;
  /** With the puck, and with what is counted of both sides. */
  counted?: boolean;
  at: AgainStep | number | "closed" | "switch";
  own?: CountedFor;
  took?: { revision: string; closed: number[] };
  end?: Awaited<ReturnType<typeof switchFilm>> | { done: true };
};
const folder = (n: number) => `${n}`.repeat(12);
const run = (which: Which = 2, made = folder(which), body = true): Run => ({
  again: { guildId, teamId: "t", film, made },
  ...{ which, body, at: firstStep },
});

type Calls = {
  bucket: R2Bucket;
  /** Around everything that is waited for besides the bucket. */
  call: <T>(name: string, work: () => Promise<T>) => Promise<T>;
};
const alive = (): Calls => ({ bucket: bucket(), call: (_, work) => work() });

/** One step, as the night's runner makes it. What it learns is kept only when the step has ended. */
async function next(it: Run, { bucket, call }: Calls = alive()) {
  const { again, which, body, counted, at } = it;
  const limit = new AbortController().signal;
  const ask = await program(which, body, counted);
  const fetch = (path: string) => call(path, () => ask(path));
  const head = headOf(which, body, counted);
  const ended = (stopped: Stopped) => {
    it.end = stopped;
  };
  if (at !== "switch") {
    const may = await call("reserve", () =>
      db((_, ctx) => reserveAgain(ctx.storage, again, Date.now())),
    );
    if ("refused" in may) return ended(may);
    if ("done" in may) {
      it.end = may;
      return;
    }
    it.own = may.own;
  }
  if (typeof at === "object") {
    const { body: _, ...parts } = head.parts;
    const got = await transferAgain(
      ...([bucket, fetch, { ...again, own: it.own }] as const),
      ...([{ head: { ...head, parts }, maps: [0, 1] }, at, limit] as const),
    );
    if (got === "refused") throw new Error("Refused");
    it.at = got === "done" ? "closed" : got;
  } else if (at === "closed") {
    const got = await call("closed", () =>
      db((_, ctx) => closedAgain(ctx.storage, bucket, again, numbers[which])),
    );
    if ("refused" in got) return ended(got);
    Object.assign(it, { took: got, at: 0 });
  } else if (typeof at === "number") {
    const closed = it.took?.closed ?? [];
    const got = await transferSkeletons(
      ...([bucket, fetch, again, head, closed, at, limit] as const),
    );
    if (got === "refused") throw new Error("Refused");
    it.at = got === "done" ? "switch" : got;
  } else {
    const took = { revision: "", closed: [], ...it.took, rows: numbers[which] };
    const got = await call("switch", () =>
      db((_, ctx) => switchFilm(ctx.storage, bucket, again, took, Date.now())),
    );
    if ("refused" in got && got.refused === "changed") it.at = "closed";
    else it.end = got;
  }
}
async function all(it: Run, before?: Run["at"]) {
  const there = JSON.stringify(before);
  for (let n = 0; n < 50 && !it.end && JSON.stringify(it.at) !== there; n++)
    await next(it);
  return it.end;
}
const drain = (film: Pick<R2Bucket, "list" | "delete"> = bucket()) =>
  db((_, ctx) => drainReplayCleanup(ctx.storage, film, guildId));
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

/** A program that is killed at every call once before it and once after it, before its answer was heard. */
class Killed extends Error {}
function mortal() {
  const deaths = new Map<string, number>();
  const call = async <T>(name: string, work: () => Promise<T>) => {
    const died = deaths.get(name) ?? 0;
    deaths.set(name, died + 1);
    if (!died) throw new Killed(name);
    const got = await work();
    if (died === 1) throw new Killed(name);
    return got;
  };
  const real = bucket();
  const film = {
    get: (key: string) => call(`get ${key}`, () => real.get(key)),
    head: (key: string) => call(`head ${key}`, () => real.head(key)),
    list: (options: R2ListOptions) =>
      call(`list ${options.prefix}`, () => real.list(options)),
    delete: (some: string | string[]) =>
      call(`delete ${some}`, () => real.delete(some)),
    put: (key: string, ...rest: [ArrayBuffer | string, R2PutOptions]) =>
      call(`put ${key}`, () => real.put(key, ...rest)),
  } as unknown as R2Bucket;
  return { deaths, calls: { bucket: film, call } satisfies Calls };
}

describe("a film that was read again", () => {
  it("has the new reading at once, whole, and the names at their people", async () => {
    await store();
    expect(await stands()).toBe(1);
    const it = run();
    await all(it, "switch");
    expect(await stands()).toBe(1);
    expect(await all(it)).toEqual({ ok: true, waiting: [] });
    expect(await stands()).toBe(2);
    expect(await seen()).toEqual([1, 2, 3]);
    const { fixes, taps } = await db((sql) => ({
      fixes: fixesOf(sql, "t", film),
      taps: tapsOfFilm(sql, "t", film),
    }));
    expect(fixes).toEqual([fix({ path: 2 })]);
    expect(taps).toEqual([tap({ path: 2 })]);
    const index = await bucket().get(`${prefix}${folder(2)}/index.json`);
    // The third piece has no new map, and no old one is shown for it.
    expect((await index?.json<ReplayManifest>())?.parts[2]).toEqual({
      ...{ start: 2, seconds: 1, plain: true },
    });
    const drawn = await bucket().get(`${prefix}${folder(2)}/0.json`);
    // Beside a record no map says a number.
    expect((await drawn?.json<ReturnType<typeof map>>())?.[0]?.[4]).toEqual([
      [7, 100, 700, 40, 60, null, null, 2, 1, 0, 0, 0, 0, 1, null],
    ]);
  });

  it("stands whole however often the run is killed, at every call and every write", async () => {
    await store();
    const { deaths, calls } = mortal();
    const it = run();
    let killed = 0;
    let before = 0;
    while (!it.end) {
      const { at } = it;
      try {
        await next(it, calls);
      } catch (error) {
        if (!(error instanceof Killed)) throw error;
        killed++;
        const which = await stands();
        // The last answer of all can be lost after the switch, and only that one.
        if (which === 2) expect(at).toBe("switch");
        else before++;
      }
      if (killed > 1000) throw new Error("It never ends");
    }
    expect(it.end).toEqual({ ok: true, waiting: [] });
    expect(await stands()).toBe(2);
    // Files are read a few at a time, so one death can stand for some of them.
    expect([...deaths.values()].every((n) => n >= 2)).toBe(true);
    expect(killed).toBeGreaterThan(50);
    expect(before).toBe(killed - 1);
    expect(deaths.has("switch")).toBe(true);
  });

  it.each([
    firstStep,
    { of: "record", at: 0 },
    "closed",
    0,
    "switch",
  ] satisfies Run["at"][])(
    "leaves nothing of a run that was killed for good at %j",
    async (at) => {
      await store();
      const was = await keys();
      const it = run();
      await all(it, at);
      if (at === firstStep)
        // Killed within the first step, after a file of it.
        await expect(
          next(it, {
            ...alive(),
            call: async (name, work) => {
              if (name.endsWith("map/1")) throw new Killed(name);
              return work();
            },
          }),
        ).rejects.toThrow(Killed);
      expect((await keys()).length).toBeGreaterThan(was.length);
      later(day);
      await drain();
      expect(await keys()).toEqual(was);
      expect(await stands()).toBe(1);
      // Its folder is given to nobody again, also when it is taken up after all.
      if (at === "switch") {
        await all(it);
        expect(it.end).toEqual({ refused: "late" });
        expect(await stands()).toBe(1);
      }
    },
  );

  it("counts what a captain and a player said during the run", async () => {
    await store();
    const it = run();
    await all(it, "switch");
    await db((sql) => {
      putFix(sql, "t", film, fix({ path: 2, number: 30, at: 6 }));
      putTap(sql, "t", film, tap({ person_id: "t-b", path: 2, answer: "not" }));
    });
    expect(await all(it)).toEqual({ ok: true, waiting: [] });
    const { shown, taps } = await db((sql) => ({
      shown: Object.fromEntries(
        (numbersOf(sql, "t", film) ?? []).map((r) => [r[0], r[1]]),
      ),
      taps: tapsOfFilm(sql, "t", film),
    }));
    expect(shown).toEqual({ 1: 30, 2: 22 });
    expect(taps).toHaveLength(2);
    expect(taps).toContainEqual(
      tap({ person_id: "t-b", path: 1, answer: "not" }),
    );
  });

  it("takes the skeletons again without somebody who was left out during the run", async () => {
    await store();
    const it = run();
    await all(it, "switch");
    // Bea, who wears 17.
    const leave = (sql: SqlStorage) =>
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('t-b',0)");
    await db(leave);
    await next(it);
    expect(it).toMatchObject({ at: "closed" });
    expect(it.end).toBeUndefined();
    expect(await db((sql) => madeOf(sql, "t", film))).toBeUndefined();
    expect(await all(it)).toEqual({ ok: true, waiting: [] });
    // In the new reading she is on path 1.
    expect(await seen()).toEqual([2, 3]);
    expect(
      await db((sql) => numbersOf(sql, "t", film)?.map((r) => r[0])),
    ).toEqual([2]);
  });

  it("stops for somebody who was forgotten during the run, and proves the removal only when the new files are gone", async () => {
    await store();
    const was = await keys();
    const it = run();
    await all(it, "switch");
    await db((sql) => forgetFilm(sql, "t-b", now));
    expect(await db(holdsAgain)).toBe(true);
    await all(it);
    expect(it.end).toEqual({ refused: "forgotten" });
    expect(await db((sql) => madeOf(sql, "t", film))).toBeUndefined();
    // No longer than a write that was given up can still take.
    later(10 * 60_000);
    await drain();
    expect(await db(holdsAgain)).toBe(false);
    expect(await keys()).toEqual(was);
  });

  it("does not stand for a film that was withdrawn during the run", async () => {
    await store();
    const it = run();
    await all(it, "switch");
    await db((sql) => {
      sql.exec("DELETE FROM hone_clips");
      sql.exec("UPDATE hone_jobs SET state='withdrawn',active=0");
    });
    await all(it);
    expect(it.end).toEqual({ refused: "gone" });
    later(10 * 60_000);
    await drain();
    await drain();
    expect(await keys()).toEqual([]);
  });

  it("looks again at a film that became another game's during the run", async () => {
    await store();
    const it = run();
    await all(it, "switch");
    await db((sql) => {
      sql.exec(
        `INSERT INTO games(id,team_id,kind,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
          SELECT 'other',team_id,kind,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,0,0 FROM games`,
      );
      sql.exec("UPDATE hone_jobs SET game_id='other'");
    });
    await next(it);
    expect(it).toMatchObject({ at: "closed" });
    expect(await stands()).toBe(1);
    expect(await all(it)).toEqual({ ok: true, waiting: [] });
    expect(await stands()).toBe(2);
  });

  it("keeps the old reading, untouched, when a correction finds no place", async () => {
    await store();
    const said = () =>
      db((sql) =>
        JSON.stringify([fixesOf(sql, "t", film), tapsOfFilm(sql, "t", film)]),
      );
    const before = await said();
    // Ann was corrected and said that it is her, and she is not in the new reading.
    const it = run(4);
    await all(it);
    expect(it.end).toMatchObject({ refused: "many" });
    expect(await said()).toBe(before);
    expect(await stands()).toBe(1);
  });

  it("switches once when the word is delivered twice, also at the same time", async () => {
    await store();
    const it = run();
    await all(it, "switch");
    const twice = { ...it };
    await Promise.all([next(it), next(twice)]);
    expect([it.end, twice.end]).toEqual([
      { ok: true, waiting: [] },
      { ok: true, waiting: [] },
    ]);
    expect(await stands()).toBe(2);
    // And a run that is taken up from its beginning finds that it is done.
    expect(await all(run())).toEqual({ done: true });
    later(day);
    await drain();
    expect(await stands()).toBe(2);
  });

  it("lets one of two runs win, and the other begins on what stands then", async () => {
    await store();
    const [one, two] = [run(2), run(3)];
    await all(one, "switch");
    await all(two, "switch");
    expect(await all(one)).toMatchObject({ ok: true });
    await next(two);
    expect(two).toMatchObject({ at: "closed" });
    expect(await stands()).toBe(2);
    expect(await all(two)).toMatchObject({ ok: true });
    expect(await stands()).toBe(3);
    later(day);
    await drain();
    await drain();
    expect(await stands()).toBe(3);
    expect(
      (await keys()).filter((key) => !key.startsWith(prefix + folder(3))),
    ).toEqual(film0);
  });

  it("waits for skeletons that are being made of the old reading", async () => {
    await store();
    const it = run();
    await all(it, "switch");
    await db((sql) =>
      sql.exec("UPDATE hone_bodies SET state='running',run='r'"),
    );
    await next(it);
    expect(it.end).toEqual({ refused: "busy" });
    expect(await stands()).toBe(1);
    await db((sql) => sql.exec("UPDATE hone_bodies SET state='done'"));
    it.end = undefined;
    expect(await all(it)).toEqual({ ok: true, waiting: [] });
    expect(
      await db((sql) =>
        sql.exec("SELECT state,run,stale,shut FROM hone_bodies").one(),
      ),
    ).toEqual({ state: "done", run: null, stale: 0, shut: "[]" });
  });

  it("orders no skeletons for a film that was given up without them", async () => {
    await store(false);
    await db((sql) =>
      sql.exec("UPDATE hone_bodies SET state='without',tries=3"),
    );
    expect(await all(run(2, folder(2), false))).toEqual({
      ok: true,
      waiting: [],
    });
    expect(await stands()).toBe(2);
    expect(
      await db((sql) => sql.exec("SELECT state,tries FROM hone_bodies").one()),
    ).toEqual({ state: "without", tries: 3 });
  });

  it("does not switch to a reading that lost a file", async () => {
    await store();
    const it = run();
    await all(it, "switch");
    await bucket().delete(`${prefix}${folder(2)}/1.json`);
    await next(it);
    expect(it.end).toEqual({ refused: "late" });
    expect(await stands()).toBe(1);
  });

  it.each(["body", "puck", "plays"] as const)(
    "keeps the old reading whole when the new one has no %s",
    async (part) => {
      await store();
      if (part !== "body") {
        const head = headOf(1);
        const made = { make: "1a".padEnd(12, "0"), of: { code: "made-up-1" } };
        const files = part === "puck" ? 2 : 1;
        head.parts[part] = { ...made, files, from: {} };
        await bucket().put(headKey(prefix), JSON.stringify(head));
        for (let n = 0; n < files; n++)
          await bucket().put(
            recordKey(prefix, part, made.make, n, files),
            "old",
          );
      }
      const was = await keys();
      const it = run(2, folder(2), part !== "body");
      expect(await all(it)).toEqual({ refused: "less" });
      expect(await stands()).toBe(1);
      expect(await seen()).toEqual([1, 2, 3]);
      later(day);
      await drain();
      expect(await keys()).toEqual(was);
    },
  );

  it("writes the new head after every file it stands for", async () => {
    await store();
    const own = `${prefix}${folder(2)}/`;
    const written: string[] = [];
    const real = bucket();
    const film = {
      get: (key: string) => real.get(key),
      head: (key: string) => real.head(key),
      list: (options: R2ListOptions) => real.list(options),
      delete: (some: string | string[]) => real.delete(some),
      put: (key: string, ...rest: [ArrayBuffer | string, R2PutOptions]) => {
        written.push(key.slice(own.length));
        return real.put(key, ...rest);
      },
    } as unknown as R2Bucket;
    const it = run();
    while (!it.end) await next(it, { ...alive(), bucket: film });
    expect(it.end).toEqual({ ok: true, waiting: [] });
    const heads = written.flatMap((key, n) =>
      key === "record/head.json" ? [n] : [],
    );
    // Once for the maps and the record, and once more with the skeletons.
    expect(heads).toHaveLength(2);
    const before = written.slice(0, heads[0]);
    expect(before).toEqual(
      expect.arrayContaining(["0.json", "1.json", "index.json"]),
    );
    expect(
      written.slice((heads[0] ?? 0) + 1, -1).every((k) => /body/.test(k)),
    ).toBe(true);
    expect(heads[1]).toBe(written.length - 1);
  });

  /** Ann's moment on path 1 and Bea's on path 2, both read as theirs. */
  const advise = (sql: SqlStorage, first = 200) => {
    sql.exec(
      "UPDATE hone_studies SET home_color=1,away_color=6 WHERE source=?",
      film,
    );
    sql.exec("UPDATE hone_numbers SET number=22 WHERE person_id='t-a'");
    const { paths, shifts } = drawn(ways[1]);
    const moment = (path: number, at: number): AdviceMoment => ({
      ...{ kind: "recovery", at, path, shift: path, says: 1, question: true },
      readers: [{ answer: "yes", confidence: 90 }],
      ...{ published: true, clip: { from: at / 10, to: at / 10 + 1 } },
    });
    saveAdvice(
      ...([sql, "first", [moment(1, first), moment(2, 300)]] as const),
      ...([
        { sides: madeUp.sides, paths: paths[0], shifts: shifts[0] },
        3600,
        now,
      ] as const),
    );
  };
  const advised = () =>
    db((sql) =>
      adviceReads(sql, "t", "first").map((r) => [r.at, r.person, r.jersey]),
    );

  it("keeps advice with the people it was for", async () => {
    await store();
    await db((sql) => advise(sql));
    const theirs = [
      [20, "t-a", 22],
      [30, "t-b", 17],
    ];
    expect(await advised()).toEqual(theirs);
    expect(await all(run())).toEqual({ ok: true, waiting: [] });
    expect(await advised()).toEqual(theirs);
    // And back, when it is read a third time.
    expect(await all(run(3))).toEqual({ ok: true, waiting: [] });
    expect(await advised()).toEqual(theirs);
  });

  it("keeps advice of somebody the new reading sees a little later", async () => {
    await store(false);
    await db((sql) => advise(sql, 0));
    const theirs = [
      [0, "t-a", 22],
      [30, "t-b", 17],
    ];
    expect(await advised()).toEqual(theirs);
    expect(await all(run(5, folder(5), false))).toEqual({
      ok: true,
      waiting: [],
    });
    // Its clip begins where it did.
    expect(await advised()).toEqual(theirs);
  });

  it("drops advice without exactly one place, with its clip, and switches all the same", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await store(false);
    await db((sql) => {
      advise(sql);
      sql.exec("DELETE FROM hone_number_fixes");
      sql.exec("DELETE FROM hone_taps");
    });
    // Ann is not in the new reading.
    expect(await all(run(4, folder(4), false))).toEqual({
      ok: true,
      waiting: [],
    });
    expect(await advised()).toEqual([[30, "t-b", 17]]);
    const { clips, gone } = await db((sql) => ({
      clips: sql.exec("SELECT source FROM hone_clips").toArray(),
      gone: sql
        .exec(
          "SELECT target FROM hone_replay_cleanup WHERE target LIKE 'first/%'",
        )
        .toArray(),
    }));
    expect(clips).toEqual([{ source: "advice-1" }]);
    expect(gone).toEqual([{ target: "first/advice-0" }]);
    // Counted once, not again with every later reading.
    expect(await all(run(3, folder(3), false))).toEqual({
      ...{ ok: true, waiting: [] },
    });
    expect(await advised()).toEqual([[30, "t-b", 17]]);
    const said = log.mock.calls.map(([line]) => JSON.parse(line as string));
    log.mockRestore();
    expect(said).toEqual([{ event: "film_again_advice", dropped: 1 }]);
  });

  it("begins again when somebody says the first thing of a film while it is switched", async () => {
    await store();
    await db((sql) => {
      sql.exec("DELETE FROM hone_number_fixes");
      sql.exec("DELETE FROM hone_taps");
    });
    const it = run();
    await all(it, "switch");
    const real = bucket();
    let said = false;
    const film0 = {
      get: async (key: string) => {
        // The old reading was let go by now.
        if (!said && key.startsWith(prefix + folder(2))) {
          said = true;
          await db((sql) => putFix(sql, "t", film, fix()));
        }
        return real.get(key);
      },
      head: (key: string) => real.head(key),
      list: (options: R2ListOptions) => real.list(options),
    } as unknown as R2Bucket;
    await next(it, { ...alive(), bucket: film0 });
    expect(it).toMatchObject({ at: "closed" });
    expect(await db((sql) => fixesOf(sql, "t", film))).toEqual([fix()]);
    expect(await all(it)).toEqual({ ok: true, waiting: [] });
    expect(await stands()).toBe(2);
    expect(await db((sql) => fixesOf(sql, "t", film))).toEqual([
      fix({ path: 2 }),
    ]);
  });

  /** The parts the new reading's head names. */
  const named = async () =>
    Object.keys(
      readHead(
        await (
          (await bucket().get(
            headKey(`${prefix}${folder(2)}/`),
          )) as R2ObjectBody
        ).arrayBuffer(),
      ).parts,
    );
  /** The team against itself: both sides are ours. */
  const scrimmage = (sql: SqlStorage) => {
    sql.exec("UPDATE hone_jobs SET kind='scrimmage'");
    sql.exec("UPDATE games SET opponent=''");
  };

  it("keeps what is counted of a scrimmage, where both sides are ours", async () => {
    await store(true, true);
    await db(scrimmage);
    const it = { ...run(), counted: true };
    await all(it, "closed");
    expect(it.own).toBe("both");
    expect(await named()).toEqual(expect.arrayContaining(["tally", "answers"]));
    expect(await all(it)).toEqual({ ok: true, waiting: [] });
  });

  it.each(["tally", "answers"] as const)(
    "keeps the old reading while the %s that was promised did not come",
    async (part) => {
      await store(true, true);
      await db(scrimmage);
      const it: Run = { ...run(), counted: true };
      const silent = async (path: string) =>
        path.startsWith(`/record/${part}/`)
          ? new Response(null, { status: 503 })
          : undefined;
      while (it.at !== "closed")
        await next(it, {
          ...alive(),
          call: async (name, work) =>
            ((await silent(name)) as Awaited<ReturnType<typeof work>>) ??
            work(),
        });
      expect(await named()).not.toContain(part);
      expect(await all(it)).toEqual({ refused: "less" });
      expect(await db((sql) => madeOf(sql, "t", film))).toBeUndefined();
      // The last step of the record once more fetches it.
      Object.assign(it, { at: { of: "record", at: 0 }, end: undefined });
      expect(await all(it)).toEqual({ ok: true, waiting: [] });
      expect(await named()).toContain(part);
    },
  );

  it("is not held back by figures of a side nobody knows", async () => {
    await store();
    const it = { ...run(), counted: true };
    expect(await all(it)).toEqual({ ok: true, waiting: [] });
    expect(it.own).toBeUndefined();
  });

  it("never stands with skeletons that were being taken again", async () => {
    await store();
    const it = run();
    await all(it, "switch");
    await db((sql) =>
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('t-b',0)"),
    );
    await next(it);
    await next(it);
    expect(it.took?.closed).toEqual([1]);
    // Killed at the first of them, and switched as if they were done.
    await expect(
      next(it, {
        ...alive(),
        call: async (name, work) => {
          if (name.includes("/body/")) throw new Killed(name);
          return work();
        },
      }),
    ).rejects.toThrow(Killed);
    const early = { ...it, at: "switch" as const };
    await next(early);
    expect(early.end).toEqual({ refused: "less" });
    expect(await db((sql) => madeOf(sql, "t", film))).toBeUndefined();
    expect(await all(it)).toEqual({ ok: true, waiting: [] });
    expect(await seen()).toEqual([2, 3]);
  });

  it("leaves nothing of a film that was withdrawn while a step was under way", async () => {
    await store();
    const it = run();
    await all(it, { of: "record", at: 0 });
    await db((sql) => {
      sql.exec("DELETE FROM hone_clips");
      sql.exec("UPDATE hone_jobs SET state='withdrawn',active=0");
    });
    await drain();
    // The step ends now, and nobody asks for another.
    await bucket().put(`${prefix}${folder(2)}/0.json`, "late");
    expect(await db(holdsAgain)).toBe(true);
    later(10 * 60_000);
    await drain();
    expect(await keys()).toEqual([]);
    expect(await db(holdsAgain)).toBe(false);
  });

  it("leaves nothing of a run when somebody of the other team is taken out of the film", async () => {
    // Without skeletons, nothing else would notice it.
    await store(false);
    const was = await keys();
    const it = run(2, folder(2), false);
    await all(it, "closed");
    await db((sql) =>
      forgetOtherSide(sql, { team_id: "t", film, number: 88 }, now),
    );
    expect(await db(holdsAgain)).toBe(true);
    later(10 * 60_000);
    await drain();
    expect(await keys()).toEqual(was);
  });
});

describe("the files of the old reading", () => {
  async function switched() {
    await store();
    await all(run());
    expect(await stands()).toBe(2);
  }
  const first = async () =>
    (await keys()).filter((key) => !key.startsWith(prefix + folder(2)));

  it("stay a day for a page that was open, and go then", async () => {
    await switched();
    later(day - 1000);
    await drain();
    expect((await first()).length).toBeGreaterThan(film0.length);
    later(1000);
    await drain();
    expect(await first()).toEqual(film0);
    expect(await stands()).toBe(2);
    // The same again, and there is nothing left to do.
    await drain();
    expect(await stands()).toBe(2);
    expect(
      await db((sql) =>
        sql.exec("SELECT * FROM hone_replay_cleanup").toArray(),
      ),
    ).toEqual([]);
  });

  it("go also when that is killed at every call", async () => {
    await switched();
    later(day);
    const { calls, deaths } = mortal();
    for (let n = 0; n < 40; n++) {
      await drain(calls.bucket);
      expect(await stands()).toBe(2);
      later(3_600_000);
    }
    expect(deaths.size).toBeGreaterThan(2);
    expect(await first()).toEqual(film0);
  });

  it("go with the new ones when the film is withdrawn within the day", async () => {
    await switched();
    await db((sql) => sql.exec("DELETE FROM games"));
    await drain();
    expect(await keys()).toEqual([]);
    later(day);
    await drain();
    expect(
      await db((sql) =>
        sql.exec("SELECT * FROM hone_replay_cleanup").toArray(),
      ),
    ).toEqual([]);
  });

  it("go before a removal is proven when somebody is forgotten within the day", async () => {
    await switched();
    expect(await db(holdsAgain)).toBe(false);
    await db((sql) => forgetFilm(sql, "t-b", now));
    expect(await db(holdsAgain)).toBe(true);
    later(10 * 60_000);
    await drain();
    expect(await db(holdsAgain)).toBe(false);
    expect(await first()).toEqual(film0);
  });

  it("go at once with skeletons of somebody who was left out, and hold a removal until then", async () => {
    await store();
    // Nobody has compared the skeletons since.
    await db((sql) =>
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('t-b',0)"),
    );
    expect(await all(run())).toEqual({ ok: true, waiting: [] });
    expect(await db(holdsAgain)).toBe(true);
    await drain();
    expect(await db(holdsAgain)).toBe(false);
    expect(await first()).toEqual(film0);
  });

  it("are the second's when the film was read a third time", async () => {
    await switched();
    later(day);
    await drain();
    await all(run(3));
    expect(await stands()).toBe(3);
    later(day);
    await drain();
    expect(await stands()).toBe(3);
    expect(
      (await keys()).filter((key) => !key.startsWith(prefix + folder(3))),
    ).toEqual(film0);
  });
});
