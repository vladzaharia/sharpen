import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { Temporal } from "@js-temporal/polyfill";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import type { FilmAt, Piece } from "../src/team/coaching/film-store";
import type { Dispatch } from "../src/team/coaching/jobs";
import type { SaveOrder } from "../src/team/coaching/save-work";
import {
  forReview,
  mayHaveFilm,
  monthLimit,
  readSaved,
  savedFilm,
  yearRest,
} from "../src/team/coaching/saver";
import talks from "./fixtures/save/talks.json" with { type: "json" };
import { expectLogs, outbound } from "./setup";

const real = env as unknown as Env;
const saver = () => real.HONE_SAVER.getByName("installation");
const runner = () => real.HONE_RUNNERS.getByName("saver");
const coordinator = () => real.HONE_COORDINATOR.getByName("installation");
const at = (local: string) =>
  Temporal.PlainDateTime.from(local).toZonedDateTime("America/Los_Angeles")
    .epochMilliseconds / 1000;
const time = (local: string) => vi.setSystemTime(at(local) * 1000);

type Row = {
  id: number;
  sheet: number;
  start: string;
  end: string;
  teams: [number, number];
};
/** Three half hours: 8, 8:30 and 9 PM. */
const game: Row = {
  id: 1,
  sheet: 1,
  start: "2027-01-05T20:00:00",
  end: "2027-01-05T21:15:00",
  teams: [13913, 13914],
};
/** Shares the half hour of 9 PM. */
const after: Row = {
  id: 2,
  sheet: 1,
  start: "2027-01-05T21:15:00",
  end: "2027-01-05T22:30:00",
  teams: [13895, 13654],
};
/** The listed team of another league. */
const other: Row = {
  id: 3,
  sheet: 2,
  start: "2027-01-05T19:00:00",
  end: "2027-01-05T20:15:00",
  teams: [13594, 13412],
};
const leagues: Record<number, number> = { 13594: 3238, 13412: 3238 };
const film = ({ sheet, start }: Row): FilmAt => ({ sheet, start: at(start) });
const nameOf = ({ sheet, start }: FilmAt) => `${sheet}-${start}`;

type Half = {
  sheet: number;
  at: number;
  state: string;
  minutes?: number;
  error?: string;
};
type Offered = Piece & { film: FilmAt };

/** The rink's calendar, the store, the container and LiveBarn's balance, all made up. */
function world() {
  const w = {
    rows: [game] as Row[],
    silent: false,
    /** The film the store says nothing about, and the one whose `begin` gets no answer. */
    lookFails: "",
    beginFails: "",
    // The store.
    saved: new Set<string>(),
    kept: new Map<string, Map<number, Piece>>(),
    leftOut: new Set<string>(),
    refuse: undefined as
      | ((film: FilmAt, piece?: Piece) => string | undefined)
      | undefined,
    uploads: new Map<string, { film: FilmAt; piece: Piece; bytes: number }>(),
    partFails: 0,
    /** The store finds that the pieces do not join. */
    apart: false,
    // LiveBarn.
    balance: 10_000,
    bought: [] as string[],
    missing: new Set<number>(),
    signIn: undefined as string | undefined,
    signIns: 0,
    /** What happens to the container at a purchase. */
    dies: undefined as "before" | "after" | undefined,
    oldImage: false,
    bytes: 3000,
    // The container.
    job: undefined as
      | {
          order: SaveOrder;
          halves: Half[];
          state: string;
          error?: string;
          key?: string;
          pieces: Offered[];
          stop?: boolean;
          asked: number;
        }
      | undefined,
    program: 0,
    words: [] as string[],
    /** Every call that leaves the runner; the answer of this one is lost. */
    calls: 0,
    lose: 0,
    evict: 0,
  };
  const lost = () => {
    if (++w.calls === w.lose) throw new Error("The answer was lost");
  };
  const container = {
    running: false,
    start: vi.fn(() => {
      container.running = true;
      w.program++;
      w.job = undefined;
    }),
    destroy: vi.fn(async () => {
      container.running = false;
    }),
    setInactivityTimeout: vi.fn(async () => {}),
    getTcpPort: () => ({
      async fetch(url: string, init: RequestInit) {
        const reply = await answer(new URL(url).pathname, init);
        lost();
        return reply;
      },
    }),
  };
  const finish = (error?: string) => {
    const { job } = w;
    if (!job) return;
    for (const half of job.halves) {
      if (half.state === "offered") half.state = "lost";
      if (half.state === "claim") half.state = "due";
    }
    job.state = error ? "failed" : "complete";
    job.error = error;
    job.key = undefined;
  };
  const advance = () => {
    const { job } = w;
    if (job?.state !== "saving" || job.key) return;
    if (!job.asked) {
      job.asked = 1;
      w.signIns++;
      if (w.signIn) return finish(w.signIn);
    }
    if (job.stop) return finish();
    for (const half of job.halves) {
      if (half.state !== "due") continue;
      if (w.missing.has(half.at)) {
        half.state = "skipped";
        half.error = "unavailable";
        continue;
      }
      half.state = "claim";
      job.key = `claim-${w.program}-${job.asked++}`;
      return;
    }
    finish();
  };
  const answer = async (path: string, init: RequestInit) => {
    const { job } = w;
    const headers = { "X-Hone-Program": String(w.program) };
    const body = init.body
      ? JSON.parse(await new Response(init.body).text())
      : {};
    if (path === "/status") {
      advance();
      const claims = job?.halves.some(({ state }) => state === "claim");
      return Response.json(
        job
          ? {
              state: job.state,
              halves: job.halves,
              ...(job.error && { error: job.error }),
              ...(job.key && { key: job.key }),
              ...(claims && { remaining: w.balance }),
              ...(job.pieces.length && { pieces: job.pieces }),
            }
          : { state: "empty" },
        { headers },
      );
    }
    if (path === "/save") {
      if (w.oldImage) return new Response(null, { status: 404 });
      if (!job)
        w.job = {
          order: body.halves,
          halves: body.halves.map(({ sheet, at }: Half) => ({
            sheet,
            at,
            state: "due",
          })),
          state: "saving",
          pieces: [],
          asked: 0,
        };
      return new Response(null, { status: 202 });
    }
    if (path === "/save/word") {
      w.words.push(body.word);
      if (!job) return new Response(null, { status: 409 });
      if (body.word === "stop") {
        job.stop = true;
        const claimed = job.halves.find(({ state }) => state === "claim");
        if (claimed) finish();
        return new Response(null, { status: 204 });
      }
      if (body.key !== job.key) return new Response(null, { status: 409 });
      job.key = undefined;
      const half = job.halves.find(({ state }) =>
        ["claim", "offered"].includes(state),
      ) as Half;
      if (body.word === "skip") half.state = "skipped";
      if (body.word === "stored") {
        half.state = "stored";
        job.pieces = [];
      }
      if (body.word === "drop") {
        job.pieces = [];
        finish("dropped");
      }
      if (body.word === "buy") {
        if (w.dies === "before") {
          container.running = false;
          return new Response(null, { status: 204 });
        }
        w.balance -= 30;
        w.bought.push(`${half.sheet}-${half.at}`);
        if (w.dies === "after") {
          container.running = false;
          return new Response(null, { status: 204 });
        }
        half.state = "offered";
        half.minutes = 30;
        job.key = `store-${w.program}-${job.asked++}`;
        const order = job.order.find(
          (h) => h.sheet === half.sheet && h.at === half.at,
        );
        job.pieces = (order?.films ?? []).map(({ start, from, to }) => ({
          film: { sheet: half.sheet, start },
          at: half.at,
          offset: Math.max(0, half.at - from),
          length: Math.min(to, half.at + 1800) - Math.max(from, half.at),
          bytes: w.bytes,
          sha256: "a".repeat(64),
        }));
      }
      return new Response(null, { status: 204 });
    }
    const [from = 0, to = 0] = (
      new Headers(init.headers).get("Range")?.slice(6) ?? ""
    )
      .split("-")
      .map(Number);
    return new Response(new Uint8Array(to - from + 1), { status: 206 });
  };
  const store = {
    async begin(film: FilmAt) {
      const name = nameOf(film);
      if (w.beginFails === name) throw new Error("The store is silent");
      if (w.leftOut.has(name))
        return { state: "refused" as const, why: "left_out" };
      const why = w.refuse?.(film);
      if (why) return { state: "refused" as const, why };
      if (w.saved.has(name)) return { state: "saved" as const };
      if (!w.kept.has(name)) w.kept.set(name, new Map());
      return { state: "open" as const };
    },
    async piece(film: FilmAt, piece: Piece) {
      const name = nameOf(film);
      if (w.leftOut.has(name)) {
        w.kept.delete(name);
        return { state: "refused" as const, why: "left_out" };
      }
      const why = w.refuse?.(film, piece);
      if (why) return { state: "refused" as const, why };
      if (w.kept.get(name)?.has(piece.at)) return { state: "have" as const };
      const token = `${name}-${piece.at}`;
      w.uploads.set(token, { film, piece, bytes: 0 });
      return { state: "upload" as const, token };
    },
    async part(token: string, number: number, body: ReadableStream) {
      const { byteLength } = await new Response(body).arrayBuffer();
      if (w.partFails-- > 0) throw new Error("The bucket is away");
      const upload = w.uploads.get(token);
      if (upload) upload.bytes += byteLength;
      return `etag-${number}`;
    },
    async finish(token: string) {
      const upload = w.uploads.get(token);
      if (!upload) return { state: "refused" as const, why: "replaced" };
      w.kept.get(nameOf(upload.film))?.set(upload.piece.at, upload.piece);
      return { state: "have" as const };
    },
    async done(film: FilmAt) {
      if (w.apart) return { state: "refused" as const, why: "apart" };
      w.saved.add(nameOf(film));
      return { state: "saved" as const };
    },
    async look(film: FilmAt) {
      const name = nameOf(film);
      if (w.lookFails === name) throw new Error("The store is silent");
      const pieces = [...(w.kept.get(name)?.values() ?? [])];
      return {
        state: w.saved.has(name)
          ? ("saved" as const)
          : pieces.length
            ? ("saving" as const)
            : ("no" as const),
        pieces,
      };
    },
  };
  outbound.mockImplementation(async (input) => {
    if (w.silent) return new Response(null, { status: 503 });
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith("/leagues"))
      return Response.json({
        meta: { page: { total: 1 } },
        data: [
          {
            type: "leagues",
            id: "4000",
            attributes: {
              name: "Division 10A Spring",
              start_date: "2027-01-10T00:00:00",
            },
          },
        ],
      });
    const low = url.searchParams.get("filter[start__gte]") ?? "";
    const high = url.searchParams.get("filter[start__lte]") ?? "";
    const rows = w.rows.filter(({ start }) => start >= low && start <= high);
    return Response.json({
      meta: { page: { total: rows.length } },
      data: rows.map(({ id, sheet, start, end, teams: [home, away] }) => ({
        type: "events",
        id: String(id),
        attributes: {
          event_type_id: "g",
          resource_id: sheet,
          start,
          end,
          hteam_id: home,
          vteam_id: away,
          league_id: null,
        },
      })),
      included: [...new Set(rows.flatMap(({ teams }) => teams))].map((id) => ({
        type: "teams",
        id: String(id),
        attributes: { league_id: leagues[id] ?? 3239 },
      })),
    });
  });
  const access = {
    HONE_PROCESSING: "on",
    HONE_LIVEBARN_EMAIL: "someone@example.com",
    HONE_LIVEBARN_PASSWORD: "made-up",
  };
  /** The same object, whose answers can be lost once it has done its work. */
  const losing = <T extends object>(target: T): T =>
    new Proxy(target, {
      get: (from, key) => {
        const value = Reflect.get(from, key);
        return typeof value === "function"
          ? async (...args: unknown[]) => {
              const reply = await Reflect.apply(value, from, args);
              lost();
              return reply;
            }
          : value;
      },
    });
  const dress = async () => {
    await runInDurableObject(saver(), (instance) => {
      Object.assign(instance, {
        env: { ...real, ...access, HONE_STORE: store },
      });
    });
    await runInDurableObject(runner(), (instance, { storage, id }) => {
      Object.assign(instance, {
        ctx: { storage, id, container },
        env: {
          ...real,
          ...access,
          HONE_STORE: losing(store),
          HONE_SAVER: { getByName: () => losing(saver()) },
          HONE_COORDINATOR: { getByName: () => losing(coordinator()) },
        },
      });
    });
  };
  const working = () =>
    runInDurableObject(
      runner(),
      (_, { storage }) => storage.kv.get<{ stage: string }>("save") ?? null,
    );
  const step = async () => {
    if (w.evict && w.calls >= w.evict) {
      w.evict = 0;
      await evictDurableObject(runner());
      await evictDurableObject(saver());
    }
    await dress();
    const alarm = await runInDurableObject(runner(), (_, { storage }) =>
      storage.getAlarm(),
    );
    if (alarm !== null && alarm > Date.now()) vi.setSystemTime(alarm);
    await runDurableObjectAlarm(runner());
  };
  /** Until the runner has nothing left, or `there` holds. */
  const go = async (there: () => boolean = () => false) => {
    for (let n = 0; n < 200; n++) {
      if (there() || !(await working())) return;
      await step();
    }
    throw new Error("It goes on for ever");
  };
  const wake = async (local?: string) => {
    if (local) time(local);
    await dress();
    await saver().wake();
  };
  /** One hourly wake and the whole run it begins. */
  const night = async (local: string) => {
    await wake(local);
    await go();
  };
  const sql = <T extends Record<string, SqlStorageValue>>(query: string) =>
    runInDurableObject(saver(), (_, { storage }) =>
      storage.sql.exec<T>(query).toArray(),
    );
  const states = async () =>
    (
      await sql<{ state: string }>("SELECT state FROM films ORDER BY start")
    ).map(({ state }) => state);
  return {
    w,
    container,
    dress,
    working,
    step,
    go,
    wake,
    night,
    sql,
    states,
    month: () => saver().month(),
  };
}
type World = ReturnType<typeof world>;
const once = ({ w }: World) =>
  expect(w.bought.toSorted()).toEqual([...new Set(w.bought)].toSorted());
const NIGHT = "2027-01-06T00:07:00";
const NEXT = "2027-01-07T00:07:00";
const debits = async (m: World) =>
  (await m.sql<{ minutes: number }>("SELECT minutes FROM debits")).reduce(
    (sum, { minutes }) => sum + minutes,
    0,
  );

let m: World;
beforeEach(() => {
  m = world();
});

describe("saving listed film", () => {
  it("buys an ended game at night, once each half hour", async () => {
    await m.night("2027-01-05T22:07:00");
    expect(m.w.signIns).toBe(0);
    await m.night(NIGHT);
    expect(m.w.bought).toEqual(
      ["20:00", "20:30", "21:00"].map((t) => `1-${at(`2027-01-05T${t}:00`)}`),
    );
    expect(await m.states()).toEqual(["saved"]);
    expect(await m.month()).toMatchObject({
      month: "2027-01",
      saved: 1,
      failed: 0,
      minutes: 90,
      limit: 3600,
      last: null,
      unlisted: ["Division 10A Spring"],
    });
    expect(m.container.running).toBe(false);
    // The place is free, and nothing is bought again.
    await expect(
      coordinator().enterBody("bodies", Date.now() + 60_000),
    ).resolves.toBe(true);
    await m.night("2027-01-06T01:07:00");
    expect(m.w.bought).toHaveLength(3);
    expect(m.w.signIns).toBe(1);
  });

  it("cuts two games from the half hour they share, and pays for it once", async () => {
    m.w.rows = [game, after];
    await m.night("2027-01-06T01:07:00");
    expect(await m.states()).toEqual(["saved", "saved"]);
    expect(m.w.bought).toHaveLength(5);
    once(m);
  });

  it("moves a piece in parts", async () => {
    m.w.bytes = 64 * 1024 * 1024 + 5;
    m.w.rows = [
      { ...game, start: "2027-01-05T20:00:00", end: "2027-01-05T20:30:00" },
    ];
    await m.night(NIGHT);
    expect([...m.w.uploads.values()].map(({ bytes }) => bytes)).toEqual([
      m.w.bytes,
    ]);
    expect(await m.states()).toEqual(["saved"]);
  });

  it("does nothing in the preview, where no film is processed", async () => {
    time(NIGHT);
    await saver().wake();
    expect(outbound).not.toHaveBeenCalled();
  });

  it("wakes by the clock's trigger", async () => {
    const { default: worker } = await import("../src/index");
    const wake = vi.fn(async () => {});
    await worker.scheduled(
      {} as ScheduledController,
      { HONE_SAVER: { getByName: () => ({ wake }) } } as unknown as Env,
    );
    expect(wake).toHaveBeenCalledOnce();
  });
});

describe("a half hour is never bought twice", () => {
  // Every answer to the runner is lost in turn: of the container, the saver, the store and the coordinator.
  it.each(Array.from({ length: 48 }, (_, n) => n + 1))(
    "when answer %i is lost",
    async (n) => {
      m.w.lose = n;
      await m.night(NIGHT);
      await m.night(NEXT);
      once(m);
      expect(m.w.bought).toHaveLength(3);
      expect(await debits(m)).toBe(90);
      expect(await m.states()).toEqual(["saved"]);
    },
  );
  it.each(Array.from({ length: 16 }, (_, n) => 3 * n + 1))(
    "when both objects begin anew after call %i",
    async (n) => {
      // An object is not evicted while a limit of time it began still runs.
      vi.spyOn(AbortSignal, "timeout").mockImplementation(
        () => new AbortController().signal,
      );
      m.w.evict = n;
      await m.night(NIGHT);
      once(m);
      expect(await debits(m)).toBe(90);
      expect(await m.states()).toEqual(["saved"]);
    },
  );

  it("when several wakes and a second run come at once", async () => {
    time(NIGHT);
    await m.dress();
    await Promise.all([saver().wake(), saver().wake(), saver().wake()]);
    await m.go(() => m.w.bought.length === 1);
    await m.dress();
    await Promise.all([saver().wake(), saver().wake()]);
    await expect(
      runner().startSave({
        run: "second",
        until: Date.now() + 1000,
        order: [],
      }),
    ).resolves.toBe(false);
    await expect(
      saver().claim("second", 99, "key", 1, at("2027-01-05T20:30:00"), 9000),
    ).resolves.toBe("stop");
    await m.go();
    once(m);
    expect(m.w.signIns).toBe(1);
    expect(await m.states()).toEqual(["saved"]);
  });

  it("when a late release of an older snapshot arrives", async () => {
    await m.wake(NIGHT);
    await m.go(() => m.w.words.length === 1);
    const [half] = await m.sql<{ run: string; at: number }>(
      "SELECT run, at FROM halves",
    );
    if (!half) throw new Error("No half hour");
    await saver().heard(half.run, 1, [{ sheet: 1, at: half.at, state: "due" }]);
    expect(await m.sql("SELECT state FROM halves")).toEqual([
      { state: "claimed" },
    ]);
  });

  it("when the container dies before the charge: the balance frees it", async () => {
    m.w.dies = "before";
    await m.night(NIGHT);
    expect(await m.sql("SELECT state FROM halves")).toEqual([
      { state: "claimed" },
    ]);
    m.w.dies = undefined;
    await m.night(NEXT);
    expect(await m.states()).toEqual(["saved"]);
    expect(await debits(m)).toBe(90);
    once(m);
  });

  it("when nobody can tell yet: a claim is not judged within the hour", async () => {
    m.w.dies = "before";
    await m.night(NIGHT);
    const [half] = await m.sql<{ at: number }>("SELECT at FROM halves");
    // Another run asks minutes later.
    await runInDurableObject(saver(), (_, { storage }) => {
      storage.kv.put("run", {
        id: "next",
        until: Date.now() / 1000 + 6 * 3600,
        seq: 0,
        order: [
          {
            sheet: 1,
            venue: 1,
            surface: 1,
            at: half?.at,
            films: [
              { start: at(game.start), from: at(game.start), to: at(game.end) },
            ],
          },
        ],
      });
    });
    await expect(
      saver().claim("next", 1, "k", 1, half?.at ?? 0, m.w.balance),
    ).resolves.toBe("stop");
  });
});

describe("a half hour that was paid for and lost", () => {
  it("is paid once more, and then the film is given up by name", async () => {
    m.w.dies = "after";
    await m.night(NIGHT);
    expect(m.w.bought).toHaveLength(1);
    await m.night(NEXT);
    // The balance told the first one, the second is still open.
    expect(m.w.bought).toHaveLength(2);
    await m.night("2027-01-08T00:07:00");
    // Another half hour of the same film can only be reached once this one is judged.
    m.w.dies = undefined;
    await m.night("2027-01-09T00:07:00");
    await m.night("2027-01-10T00:07:00");
    expect(
      Math.max(
        ...m.w.bought.map(
          (key) => m.w.bought.filter((other) => other === key).length,
        ),
      ),
    ).toBe(2);
    expect(await m.states()).toEqual(["failed"]);
    expect(await m.month()).toMatchObject({
      failed: 1,
      last: { start: at(game.start) },
    });
  });

  it("is saved the next night when only one was lost", async () => {
    m.w.dies = "after";
    await m.night(NIGHT);
    m.w.dies = undefined;
    await m.night(NEXT);
    expect(await m.states()).toEqual(["saved"]);
    expect(await debits(m)).toBe(120);
    expect(m.w.bought).toHaveLength(4);
  });

  it("counts when a piece is shorter than its half hour", async () => {
    let short = true;
    m.w.refuse = (_, piece) => (piece && short ? "short" : undefined);
    await m.night(NIGHT);
    expect(m.w.words).toEqual(["buy", "drop"]);
    expect(await m.sql("SELECT state FROM halves")).toEqual([
      { state: "lost" },
    ]);
    expect((await m.month()).last?.why).toBe("short");
    short = false;
    await m.night(NEXT);
    expect(await m.states()).toEqual(["saved"]);
    expect(await debits(m)).toBe(120);
  });

  it("is not paid again over 90 minutes a month", async () => {
    await m.wake("2027-01-05T22:07:00");
    await runInDurableObject(saver(), (_, { storage }) => {
      const add = (half: number, time: number) =>
        storage.sql.exec(
          "INSERT INTO debits VALUES(9,?,?,'2027-01',30)",
          half,
          time,
        );
      for (const half of [1, 2, 3]) {
        add(half, 1);
        add(half, 2);
      }
      storage.sql.exec(
        "INSERT INTO debits VALUES(1,?,1,'2027-01',30)",
        at(game.start),
      );
    });
    await m.night(NIGHT);
    expect(m.w.bought).toEqual([]);
    expect(await m.states()).toEqual(["failed"]);
  });
});

type Said = {
  method: string;
  path: string;
  status: number;
  headers?: Record<string, string>;
  body?: Record<string, unknown>;
  range?: string;
  answer?: { state: string; error?: string; halves?: object[] };
};
describe("the talk with the container", () => {
  // The film program's own test holds its real server to the same file.
  it.each(Object.entries(talks) as [string, Said[]][])(
    "goes word for word as written down: %s",
    async (_, talk) => {
      let n = 0;
      let read = false;
      const container = {
        running: false,
        start: () => {
          container.running = true;
        },
        destroy: async () => {
          container.running = false;
        },
        setInactivityTimeout: async () => {},
        getTcpPort: () => ({
          async fetch(url: string, init: RequestInit) {
            const { pathname, search } = new URL(url);
            const path = pathname + search;
            // The runner may read one status more than once.
            if (path !== "/status" && read && talk[n]?.path === "/status") n++;
            const step = talk[n];
            if (!step) throw new Error("The talk is over");
            const range = new Headers(init.headers).get("Range");
            expect({
              method: init.method ?? "GET",
              path,
              ...(init.body && { body: JSON.parse(String(init.body)) }),
              ...(range && { range }),
            }).toEqual({
              method: step.method,
              path: step.path,
              ...(step.body && { body: step.body }),
              ...(step.range && { range: step.range }),
            });
            read = path === "/status";
            if (!read || talk[n + 1]?.path === "/status") n++;
            const { headers } = step;
            return step.answer
              ? Response.json(step.answer, { headers })
              : new Response(step.range ? new Uint8Array(3000) : null, {
                  status: step.status,
                  headers,
                });
          },
        }),
      };
      const words = talk
        .map(({ body }) => body)
        .filter(
          (body) =>
            body?.word === "stop" || String(body?.key).startsWith("claim"),
        );
      const said = {
        isRun: async () => true,
        heard: vi.fn(
          async (_run: string, _seq: number, _halves: object[]) => {},
        ),
        claim: vi.fn(async (_run: string, _seq: number, key: string) => {
          const next = words.shift();
          if (next?.key) expect(key).toBe(next.key);
          return next?.word;
        }),
        stored: vi.fn(async () => {}),
        ended: vi.fn(async () => {}),
      };
      const says = (word: string) =>
        talk.some(({ body }) => body?.word === word);
      const dropped = says("drop");
      const order = talk.find(({ path }) => path === "/save")?.body
        ?.halves as SaveOrder;
      time(NIGHT);
      await runner().startSave({
        run: "talk",
        until: Date.now() + 3600_000,
        order,
      });
      for (let step = 0; step < 60; step++) {
        const wait = await runInDurableObject(
          runner(),
          (instance, { storage, id }) => {
            Object.assign(instance, {
              ctx: { storage, id, container },
              env: {
                ...real,
                HONE_LIVEBARN_EMAIL: "someone@example.com",
                HONE_LIVEBARN_PASSWORD: "made-up",
                HONE_SAVER: { getByName: () => said },
                HONE_STORE: {
                  piece: async () =>
                    dropped
                      ? { state: "refused", why: "short" }
                      : { state: "upload", token: "t" },
                  part: async (
                    _t: string,
                    _n: number,
                    body: ReadableStream,
                  ) => {
                    await new Response(body).arrayBuffer();
                    return "etag";
                  },
                  finish: async () => ({ state: "have" }),
                },
              },
            });
            return storage.getAlarm();
          },
        );
        if (wait === null) break;
        if (wait > Date.now()) vi.setSystemTime(wait);
        await runDurableObjectAlarm(runner());
      }
      expect([n, read]).toEqual([talk.length - 1, true]);
      expect(words).toEqual([]);
      const [half] = order;
      expect(said.stored.mock.calls).toEqual(
        says("stored")
          ? [["talk", half?.sheet, half?.at, [half?.films[0]?.start], []]]
          : [],
      );
      // Every change of the half hours, in order, with its minutes and its error.
      const changes = talk
        .flatMap(({ answer }) => (answer?.halves ? [answer.halves] : []))
        .filter(
          (halves, i, all) =>
            JSON.stringify(halves) !== JSON.stringify(all[i - 1]),
        );
      const heard = said.heard.mock.calls;
      expect(heard.map(([run, , halves]) => [run, halves])).toEqual(
        changes.map((halves) => ["talk", halves]),
      );
      const turns = heard.map(([, seq]) => seq);
      expect(turns).toEqual([...new Set(turns)].sort((a, b) => a - b));
      expect(said.ended).toHaveBeenCalledWith(
        "talk",
        expect.any(Number),
        changes.at(-1),
        { yielded: false, error: dropped ? "short" : undefined },
      );
    },
  );
});

describe("the limits", () => {
  const spend = (minutes: number) =>
    runInDurableObject(saver(), (_, { storage }) =>
      storage.sql.exec("INSERT INTO debits VALUES(9,1,1,'2027-01',?)", minutes),
    );
  it("stops at the month's minutes, and gives the last ones to our league", async () => {
    m.w.rows = [other, game];
    await spend(monthLimit - 90);
    await m.night(NIGHT);
    expect(m.w.bought.every((key) => key.startsWith("1-"))).toBe(true);
    expect(await m.month()).toMatchObject({ saved: 1, minutes: monthLimit });
    await m.night(NEXT);
    expect(m.w.bought).toHaveLength(3);
    expect((await m.month()).last?.why).toBe("month_full");
  });

  it("leaves the year's rest to the reviews", async () => {
    m.w.balance = yearRest + 30;
    await m.night(NIGHT);
    expect(m.w.bought).toHaveLength(1);
    expect(m.w.balance).toBe(yearRest);
    expect((await m.month()).last?.why).toBe("year_low");
  });
});

describe("what went wrong", () => {
  const taken = (row: Row) => {
    m.w.refuse = (it) =>
      nameOf(it) === nameOf(film(row)) ? "taken" : undefined;
  };
  it("says when it was first and last so, and how often", async () => {
    m.w.refuse = () => "taken";
    m.w.rows = [
      { ...game, start: "2027-01-30T20:00:00", end: "2027-01-30T21:15:00" },
    ];
    await m.night("2027-01-31T00:07:00");
    expect((await m.month()).last).toMatchObject({ why: "taken", times: 1 });
    await m.night("2027-02-01T00:07:00");
    await m.night("2027-02-02T00:07:00");
    expect(await m.month()).toMatchObject({
      month: "2027-02",
      last: {
        why: "taken",
        first: expect.closeTo(at("2027-01-31T00:07:00"), -3),
        last: expect.closeTo(at("2027-02-02T00:07:00"), -3),
        times: 3,
      },
    });
    m.w.refuse = undefined;
    await m.night("2027-02-03T00:07:00");
    expect(await m.states()).toEqual(["saved"]);
    expect((await m.month()).last).toBeNull();
  });

  it("names a place that was not free, until a run goes well", async () => {
    time(NIGHT);
    await coordinator().enter("review", true, Date.now() + 3600_000);
    await m.night(NIGHT);
    expect((await m.month()).last?.why).toBe("busy");
    await coordinator().release("review", 0, true);
    await m.night("2027-01-06T01:07:00");
    expect((await m.month()).last).toBeNull();
  });

  it("names a month that is full although a little is left", async () => {
    await runInDurableObject(saver(), (_, { storage }) =>
      storage.sql.exec(
        "INSERT INTO debits VALUES(9,1,1,'2027-01',?)",
        monthLimit - 60,
      ),
    );
    await m.night(NIGHT);
    expect(m.w.signIns).toBe(0);
    expect((await m.month()).last?.why).toBe("month_full");
  });

  it("has a film wait for its neighbour without a sign-in, but not until it is lost too", async () => {
    m.w.rows = [game, after];
    taken(game);
    await m.night("2027-01-06T01:07:00");
    // Nobody had asked the store about it yet. From now on it is asked before.
    expect(m.w.bought).toHaveLength(2);
    expect(m.w.signIns).toBe(1);
    await m.night("2027-01-07T01:07:00");
    expect(m.w.signIns).toBe(1);
    await m.night("2027-01-09T01:07:00");
    expect(await m.states()).toEqual(["wanted", "saved"]);
    expect(m.w.signIns).toBe(2);
    once(m);
  });

  it.each([
    ["on the first night", 6, false],
    ["while a review waits", 6, true],
    ["after three days", 9, false],
  ])(
    "buys nothing beside a neighbour the store is silent about, %s",
    async (_, day, waits) => {
      m.w.rows = [game, after];
      await m.wake("2027-01-05T23:37:00");
      if (waits) await saver().lookFor(1, at(game.start), at(game.end));
      await m.go();
      expect(m.w.bought).toEqual([]);
      m.w.lookFails = nameOf(film(after));
      await m.night(`2027-01-0${day}T01:07:00`);
      expect(m.w.signIns).toBe(0);
      expect((await m.month()).last?.why).toBe("store_silent");
      // The store speaks again, and the half hour they share is cut for both.
      m.w.lookFails = "";
      await m.night(`2027-01-1${day}T01:07:00`);
      expect(await m.states()).toEqual(["saved", "saved"]);
      expect(m.w.bought).toHaveLength(5);
      once(m);
    },
  );

  it.each(["lookFails", "beginFails"] as const)(
    "saves the others when the store says nothing about one film: %s",
    async (silent) => {
      m.w.rows = [game, other];
      m.w[silent] = nameOf(film(game));
      await m.night("2027-01-06T01:07:00");
      expect(await m.states()).toEqual(["saved", "wanted"]);
      expect(m.w.signIns).toBe(1);
      expect((await m.month()).last?.why).toBe("store_silent");
      // Known now: another hour asks before anybody signs in.
      m.w.beginFails = nameOf(film(game));
      await m.night("2027-01-06T02:07:00");
      expect(m.w.signIns).toBe(1);
      m.w.lookFails = "";
      m.w.beginFails = "";
      await m.night("2027-01-06T03:07:00");
      expect(await m.states()).toEqual(["saved", "saved"]);
      expect((await m.month()).last).toBeNull();
      once(m);
    },
  );

  it("does not wait for ever for a store that says nothing", async () => {
    await m.wake("2027-01-05T22:07:00");
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() =>
      AbortSignal.abort(),
    );
    await runInDurableObject(saver(), (instance) => {
      Object.assign(instance, {
        env: {
          ...(instance as unknown as { env: Env }).env,
          HONE_COORDINATOR: {
            getByName: () => ({ maySignIn: async () => true }),
          },
          HONE_STORE: { look: () => new Promise(() => {}) },
        },
      });
    });
    time(NIGHT);
    await saver().wake();
    expect((await m.month()).last?.why).toBe("store_silent");
    expect(m.w.signIns).toBe(0);
  });
});

describe("the hours", () => {
  it("waits for the night, and from day 25 no longer", async () => {
    await m.night("2027-01-06T12:07:00");
    expect(m.w.bought).toEqual([]);
    m.w.missing = new Set([at(game.start)]);
    await m.night("2027-01-30T19:07:00");
    expect(m.w.signIns).toBe(0);
    m.w.missing.clear();
    await m.night("2027-01-30T20:07:00");
    expect(await m.states()).toEqual(["saved"]);
  });

  it("asks again each night, and names a half stored film after seven days", async () => {
    m.w.missing = new Set([at(game.start)]);
    await m.night(NIGHT);
    expect(m.w.bought).toHaveLength(2);
    await m.night(NEXT);
    expect(m.w.bought).toHaveLength(2);
    expect(await m.states()).toEqual(["wanted"]);
    // Pieces that wait are dropped by the store after seven days.
    await m.night("2027-01-13T01:07:00");
    expect(await m.states()).toEqual(["failed"]);
    expect((await m.month()).last?.why).toBe("unavailable");
  });

  it("gives up a film that never began on day 28", async () => {
    m.w.missing = new Set(
      ["20:00", "20:30", "21:00"].map((t) => at(`2027-01-05T${t}:00`)),
    );
    await m.night(NIGHT);
    await m.night("2027-02-02T19:07:00");
    expect(await m.states()).toEqual(["wanted"]);
    await m.wake("2027-02-02T20:07:00");
    expect(await m.states()).toEqual(["failed"]);
    expect(m.w.bought).toEqual([]);
  });
});

describe("the calendar", () => {
  it("that is silent costs nothing, and the next wake asks again", async () => {
    m.w.silent = true;
    await m.night(NIGHT);
    expect(m.w.signIns).toBe(0);
    m.w.silent = false;
    await m.night("2027-01-06T01:07:00");
    expect(await m.states()).toEqual(["saved"]);
  });

  it("that moves a game afterwards does not have it bought again", async () => {
    await m.night(NIGHT);
    m.w.rows = [
      { ...game, start: "2027-01-05T19:00:00", end: "2027-01-05T20:15:00" },
    ];
    await m.night(NEXT);
    expect(m.w.bought).toHaveLength(3);
    expect((await m.states()).toSorted()).toEqual(["out", "saved"]);
    expect((await m.month()).last?.why).toBe("changed");
  });

  it("that moves a game before anything was bought is followed", async () => {
    await m.wake("2027-01-05T22:07:00");
    m.w.rows = [
      { ...game, start: "2027-01-05T19:00:00", end: "2027-01-05T20:15:00" },
    ];
    await m.night(NIGHT);
    expect(await m.states()).toEqual(["saved"]);
    expect(m.w.bought[0]).toBe(`1-${at("2027-01-05T19:00:00")}`);
  });
});

describe("the store and the container", () => {
  it("sends the same piece again while the container holds it", async () => {
    m.w.partFails = 3;
    await m.night(NIGHT);
    once(m);
    expect(await m.states()).toEqual(["saved"]);
  });

  it("waits for a store that does not take the film yet", async () => {
    m.w.refuse = () => "time";
    await m.night(NIGHT);
    expect(m.w.bought).toEqual([]);
    expect(await m.states()).toEqual(["wanted"]);
    m.w.refuse = undefined;
    await m.night(NEXT);
    expect(await m.states()).toEqual(["saved"]);
  });

  it("stops a film at a word it does not know", async () => {
    expectLogs("film_save_stopped");
    m.w.refuse = (_, piece) => (piece ? "something_new" : undefined);
    await m.night(NIGHT);
    expect(m.w.bought).toHaveLength(1);
    expect(await m.states()).toEqual(["failed"]);
    m.w.refuse = undefined;
    await m.night(NEXT);
    expect(m.w.bought).toHaveLength(1);
  });

  it("buys nothing again for a film whose half hours do not join", async () => {
    expectLogs("film_save_stopped");
    m.w.apart = true;
    await m.night(NIGHT);
    expect(await m.states()).toEqual(["failed"]);
    expect((await m.month()).last?.why).toBe("apart");
    await m.night(NEXT);
    expect(m.w.bought).toHaveLength(3);
    once(m);
  });

  it("stops the film of somebody who is left out, and goes on with the others", async () => {
    expectLogs("film_save_stopped");
    m.w.rows = [game, after];
    await m.wake("2027-01-06T01:07:00");
    await m.go(() => m.w.bought.length === 2);
    m.w.leftOut.add(nameOf(film(game)));
    await m.go();
    expect(await m.states()).toEqual(["out", "saved"]);
    // Nobody who reads the page learns that a person asked for it.
    expect((await m.month()).last?.why).toBe("not_saved");
    expect(m.w.kept.has(nameOf(film(game)))).toBe(false);
    once(m);
  });

  it("spends nothing with an image that does not know the job", async () => {
    m.w.oldImage = true;
    await m.night(NIGHT);
    expect([m.w.signIns, m.w.bought.length]).toEqual([0, 0]);
    expect((await m.month()).last?.why).toBe("old_image");
    m.w.oldImage = false;
    await m.night(NEXT);
    expect(await m.states()).toEqual(["saved"]);
  });

  it.each([
    ["sign_in_refused", ["livebarn_sign_in_refused"], false],
    ["sign_in_unanswered", [], true],
  ] as const)("ends after %s", async (word, logs, may) => {
    expectLogs(...logs);
    m.w.signIn = word;
    await m.night(NIGHT);
    expect(await coordinator().maySignIn()).toBe(may);
    expect((await m.month()).last?.why).toBe(word);
    await m.night("2027-01-06T01:07:00");
    expect(m.w.signIns).toBe(1);
  });
});

describe("a review that needs the place", () => {
  const deadline = () => Date.now() + 3600_000;
  it("has it after the half hour that is paid for, and the rest comes the next night", async () => {
    await m.wake(NIGHT);
    await m.go(() => m.w.bought.length === 1);
    await m.dress();
    await expect(coordinator().enter("review", true, deadline())).resolves.toBe(
      false,
    );
    await m.go();
    expect(m.w.bought).toHaveLength(1);
    expect(await m.sql("SELECT state FROM halves")).toEqual([
      { state: "stored" },
    ]);
    await expect(coordinator().enter("review", true, deadline())).resolves.toBe(
      true,
    );
    await coordinator().release("review", 0, true);
    await m.night(NEXT);
    expect(await m.states()).toEqual(["saved"]);
    once(m);
  });

  it("keeps it, and the saver asks again in an hour", async () => {
    time(NIGHT);
    await coordinator().enter("review", true, deadline());
    await m.night(NIGHT);
    expect(m.container.start).not.toHaveBeenCalled();
    await coordinator().release("review", 0, true);
    await m.night("2027-01-06T01:07:00");
    expect(await m.states()).toEqual(["saved"]);
  });

  it("shares with one that brings its own film, and bodies stay out", async () => {
    await m.wake(NIGHT);
    await m.go(() => m.w.bought.length === 1);
    await expect(
      coordinator().enterBody("bodies", Date.now() + 60_000),
    ).resolves.toBe(false);
    await expect(
      coordinator().enter("upload", false, deadline()),
    ).resolves.toBe(true);
    await m.go();
    expect(await m.states()).toEqual(["saved"]);
  });
});

describe("a review that the saver does not hold up", () => {
  it("leaves the run alone: one that has ended, or waits for another review", async () => {
    const later = () => Date.now() + 3600_000;
    const stops = () =>
      runInDurableObject(
        runner(),
        (_, { storage }) => storage.kv.get("save-stop") ?? false,
      );
    time(NIGHT);
    await coordinator().enter("ended", true, later());
    await coordinator().release("ended", 0, true);
    await m.wake(NIGHT);
    await m.go(() => m.w.bought.length === 1);
    await expect(coordinator().enter("ended", true, later())).resolves.toBe(
      false,
    );
    await expect(coordinator().enter("late", true, 1)).resolves.toBe(false);
    expect(await stops()).toBe(false);
    await coordinator().enter("review", true, later());
    expect(await stops()).toBe(true);
  });
});

describe("a review that looks for its film", () => {
  const job = (over: object = {}, recording: object = {}) =>
    ({
      guildId: "100",
      teamId: "t",
      startsAt: at(game.start),
      endsAt: at(game.end),
      quote: { downloads: 3 },
      request: {
        sessionId: "s",
        recording: {
          venue: "Kraken Community Iceplex",
          surface: "Rink 1",
          view: "pano",
          ...recording,
        },
      },
      ...over,
    }) as unknown as Dispatch;

  it("may have only what its own recording names", () => {
    expect(mayHaveFilm(job(), 1)).toBe(true);
    expect(mayHaveFilm(job(), 2)).toBe(false);
    expect(mayHaveFilm(job(), 77)).toBe(false);
    expect(mayHaveFilm(job({}, { surface: "Rink 2" }), 1)).toBe(false);
    expect(mayHaveFilm(job({}, { venue: "Elsewhere" }), 1)).toBe(false);
    expect(mayHaveFilm(job({}, { view: "auto" }), 1)).toBe(false);
    expect(mayHaveFilm(job({ quote: { downloads: 2 } }), 1)).toBe(false);
    expect(mayHaveFilm(job({ request: {} }), 1)).toBe(false);
  });

  it("asks nobody when it may not have it", async () => {
    const lookFor = vi.fn();
    const names = { getByName: () => ({ lookFor }) };
    await expect(
      savedFilm(
        { HONE_SAVER: names } as unknown as Env,
        job({ quote: { downloads: 2 } }),
      ),
    ).resolves.toEqual({ state: "no" });
    expect(lookFor).not.toHaveBeenCalled();
  });

  it("waits for it at any hour, and then has its pieces", async () => {
    m.w.rows = [
      {
        ...game,
        start: "2027-01-05T10:00:00",
        end: "2027-01-05T11:15:00",
      },
    ];
    const mine = job({
      startsAt: at("2027-01-05T10:00:00"),
      endsAt: at("2027-01-05T11:15:00"),
    });
    time("2027-01-05T11:20:00");
    await m.dress();
    await expect(savedFilm(real, mine)).resolves.toEqual({ state: "coming" });
    await m.night("2027-01-05T12:07:00");
    expect(m.w.bought).toEqual([]);
    await m.night("2027-01-05T14:07:00");
    const found = await savedFilm(real, mine);
    expect(found).toMatchObject({
      state: "stored",
      since: at("2027-01-05T10:00:00"),
      pieces: [{ offset: 0 }, { offset: 1800 }, { offset: 3600 }],
    });
  });

  it("does not wait for ever, nor for film that ends too early", async () => {
    time("2027-01-06T09:16:00");
    await m.dress();
    await expect(savedFilm(real, job())).resolves.toEqual({ state: "no" });
    await m.night("2027-01-07T00:07:00");
    await expect(
      saver().lookFor(1, at(game.start), at(game.end) + 61),
    ).resolves.toEqual({ state: "no" });
  });

  it("takes the joints the store takes, and no wider ones", async () => {
    await m.night(NIGHT);
    const pieces = m.w.kept.get(nameOf(film(game)));
    const put = (offsets: [number, number][]) => {
      for (const [n, [offset, length]] of offsets.entries()) {
        const half = at("2027-01-05T20:00:00") + n * 1800;
        const piece = pieces?.get(half);
        if (piece) pieces?.set(half, { ...piece, offset, length });
      }
    };
    const look = async () => (await savedFilm(real, job())).state;
    // A camera 6 s early: a first piece 6 s short, and every other one begun where it ended.
    put([
      [0, 1794],
      [1794, 1794],
      [3588, 900],
    ]);
    expect(await look()).toBe("stored");
    // 30 s filmed twice, then 30 s missing.
    put([
      [0, 1800],
      [1770, 1800],
      [3600, 900],
    ]);
    expect(await look()).toBe("stored");
    put([
      [0, 1800],
      [1830.1, 1770],
      [3600, 900],
    ]);
    expect(await look()).toBe("no");
    put([
      [0, 1800],
      [1769.9, 1830],
      [3600, 900],
    ]);
    expect(await look()).toBe("no");
  });

  it("takes only the pieces with a part of its own time, on its own clock", () => {
    const piece = (n: number, bytes = 1000) => ({
      at: 1800 * n,
      offset: 1800 * n + 0.0004,
      length: 1799,
      bytes,
      sha256: "a".repeat(64),
    });
    const stored = (pieces: Piece[]) => ({
      state: "stored" as const,
      film: { sheet: 1, start: 5 },
      since: at(game.start) - 1800,
      pieces,
    });
    const { request } = job();
    const mine = job({ request: { ...request, feeds: [] } });
    expect(
      forReview(stored([0, 1, 2, 3, 4].map((n) => piece(n))), mine),
    ).toEqual({
      film: { sheet: 1, start: 5 },
      quote: mine.quote,
      // The first ends before the review begins, the last begins after it ends.
      pieces: [1, 2, 3].map((n) => ({ ...piece(n), offset: 1800 * (n - 1) })),
    });
    const large = 3 * 1024 ** 3;
    expect(
      forReview(stored([1, 2, 3].map((n) => piece(n, large))), mine),
    ).toBeNull();
    expect(forReview(stored([piece(0)]), mine)).toBeNull();
  });

  it("asks the rule again before each piece it reads", async () => {
    const mine = job();
    const read = vi.fn(async () => new Response("film").body);
    const store = { HONE_STORE: { read } } as unknown as Env;
    const piece = { at: 1, offset: 0, length: 1, bytes: 4, sha256: "" };
    const film = (sheet: number) => ({
      film: { sheet, start: 5 },
      pieces: [piece],
      quote: mine.quote,
    });
    // The job's own quote has no download any more.
    const free = job({ quote: { ...mine.quote, downloads: 0 } });
    const body = await readSaved(store, free, film(1), piece);
    expect(await new Response(body).text()).toBe("film");
    expect(read).toHaveBeenCalledExactlyOnceWith({ sheet: 1, start: 5 }, 1);
    await expect(readSaved(store, free, film(2), piece)).rejects.toThrow(
      "not_allowed",
    );
    expect(read).toHaveBeenCalledOnce();
  });

  it("does not wait for film that cannot be bought", async () => {
    await m.wake("2027-01-05T21:20:00");
    const balance = (minutes: number) =>
      runInDurableObject(saver(), (_, { storage }) =>
        storage.kv.put("balance", minutes),
      );
    await balance(yearRest + 89);
    await expect(savedFilm(real, job())).resolves.toEqual({ state: "no" });
    await balance(yearRest + 90);
    await expect(savedFilm(real, job())).resolves.toEqual({ state: "coming" });
    await runInDurableObject(saver(), (_, { storage }) =>
      storage.sql.exec(
        "INSERT INTO halves VALUES(1,?,'stored','r','k',1,1)",
        at(game.start),
      ),
    );
    await expect(savedFilm(real, job())).resolves.toEqual({ state: "no" });
  });

  it("knows what LiveBarn last said is left, less what was bought", async () => {
    await m.night(NIGHT);
    await runInDurableObject(saver(), (_, { storage }) =>
      expect(storage.kv.get("balance")).toBe(m.w.balance),
    );
  });
});
