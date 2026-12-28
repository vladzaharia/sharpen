import {
  env as bound,
  reset,
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asksVersion } from "../../src/team/coaching/asks";
import { filmProtocol } from "../../src/team/coaching/budget-pricing";
import config from "../cloudflare.config.ts?raw";
import { doors } from "../src/doors";
import type { Env, Learned } from "../src/index";
import type { LessonsOrder } from "../src/orders";

const env = bound as unknown as Env;
const HOUR = 3_600_000;
// 2 AM where the machine stands. Far ahead, so that no alarm goes off by itself.
const NOW = Date.parse("2036-01-10T10:00:00Z");
const KEY = "test-only-lab-key-of-at-least-32-characters";
const MINI = "m".repeat(43);
const PACKAGE = "a".repeat(64);
const EXAM = 18;

let told: Record<string, unknown>[];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  told = [];
  vi.spyOn(console, "log").mockImplementation((line) => {
    if (`${line}`.startsWith("{")) told.push(JSON.parse(line));
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  await reset();
});

const lab = () => env.HONE_LAB.getByName("lab");
const bytesOf = (text: string) => new TextEncoder().encode(text);
async function sha(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Buffer.from(digest).toString("hex");
}
const inBucket = async (prefix = "") =>
  (await env.FILMS.list({ prefix })).objects.map(({ key }) => key);
const rows = (table: string) =>
  runInDurableObject(lab(), (_, state) =>
    state.storage.sql.exec(`SELECT * FROM ${table}`).toArray(),
  );

async function call(
  path: string,
  body: unknown,
  method = "POST",
  // biome-ignore lint/suspicious/noExplicitAny: answers are read field by field.
): Promise<any> {
  const reply = await SELF.fetch(`https://lab.test/${path}`, {
    method,
    body: body instanceof Uint8Array ? body : JSON.stringify(body),
    headers: { Authorization: `Bearer ${KEY}` },
  });
  return { status: reply.status, ...(await reply.json<object>()) };
}
const FILM = bytesOf("film of a drawn game");
async function saved(number: number, day = "2026-12-10") {
  const { film } = await call("begin", {
    game: {
      calendar: "kraken",
      game: number,
      type: "g",
      sheet: 1,
      start: `${day}T20:00:00`,
      end: `${day}T21:15:00`,
      home: { id: 11, name: "Shoresy's Six", division: 3216 },
      away: { id: 12, name: "Hanson Bros", division: 3216 },
      purpose: "training",
    },
  });
  const { file } = await call("file", {
    film,
    kind: "film",
    place: "bucket",
    bytes: FILM.length,
    sha256: await sha(FILM),
  });
  const { status: _, ...part } = await call(
    `part/${film}/${file}/1`,
    FILM,
    "PUT",
  );
  const done = await call("finish", { film, file, parts: [part] });
  expect(done.status).toBe(200);
  return film as string;
}

const at = (path: string, init: RequestInit = {}, key = MINI) =>
  SELF.fetch(`https://lab.test/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, ...init.headers },
  });
const ask = (more: object = {}, key = MINI) =>
  at(
    "work",
    {
      method: "POST",
      body: JSON.stringify({
        protocol: filmProtocol,
        state: "free",
        package: PACKAGE,
        ...more,
      }),
    },
    key,
  );

type Call = { id: string; method: string; path: string; length: number };
/** A film program as the store sees it. */
class Program {
  given: Uint8Array[] = [];
  heads: Record<string, string>[] = [];
  order?: LessonsOrder;
  status: object = { state: "running", step: "tracks", done: 1, of: 9 };
  files: Record<string, Uint8Array> = {
    "numbers.tar": bytesOf("numbers of a drawn game"),
    "puck.tar": bytesOf("puck of a drawn game"),
  };
  async finish() {
    const files = [];
    for (const [name, bytes] of Object.entries(this.files))
      files.push({ name, bytes: bytes.length, sha256: await sha(bytes) });
    this.status = { state: "complete", files };
  }
  answer(
    { method, path, headers }: Call & { headers?: Record<string, string> },
    body: Uint8Array,
  ): [number, Uint8Array] {
    const json = (status: number, value: object): [number, Uint8Array] => [
      status,
      bytesOf(JSON.stringify(value)),
    ];
    if (path === "/status")
      return json(
        200,
        this.order
          ? this.status
          : { state: "empty", protocol: filmProtocol, asks: asksVersion },
      );
    if (method === "PUT" && path === "/give/0") {
      this.given.push(body);
      this.heads.push(headers ?? {});
      return [204, new Uint8Array()];
    }
    if (path === "/run") {
      this.order = JSON.parse(new TextDecoder().decode(body));
      return json(202, {});
    }
    const made = /^\/made\/(.+)$/.exec(path)?.[1];
    const bytes = made && this.files[made];
    return bytes ? [200, bytes] : [404, new Uint8Array()];
  }
}

/** The courier between them: it takes a lease and carries the calls. */
class Courier {
  private pending?: Promise<Response>;
  constructor(
    readonly handed: { lease: string; pass: string; until: number },
    readonly program: Program,
  ) {}
  get runner() {
    const id = this.handed.lease.split(".")[0] as string;
    return env.LAB_RUNNERS.get(env.LAB_RUNNERS.idFromString(id));
  }
  door(path: string, init?: RequestInit) {
    return at(`leases/${this.handed.lease}/${path}`, init, this.handed.pass);
  }
  begin() {
    return this.door("begin", {
      method: "POST",
      body: JSON.stringify({
        protocol: filmProtocol,
        asks: asksVersion,
        package: PACKAGE,
        program: "program-1",
        walls: true,
      }),
    });
  }
  end(why: string) {
    return this.door("end", { method: "POST", body: JSON.stringify({ why }) });
  }
  /** One step of the store's side, its calls answered meanwhile. */
  async turn() {
    const step = runDurableObjectAlarm(this.runner).then(() => null);
    for (;;) {
      this.pending ??= this.door("calls?have=", {
        headers: { "X-State": "working" },
      });
      const reply = await Promise.race([step, this.pending]);
      if (!reply) return;
      this.pending = undefined;
      if (reply.status !== 200) {
        await step;
        return;
      }
      const { calls } = await reply.json<{ calls: Call[] }>();
      for (const one of calls) {
        const body = one.length
          ? await (await this.door(`calls/${one.id}`)).bytes()
          : new Uint8Array();
        const [status, answer] = this.program.answer(one, body);
        const put = await this.door(`calls/${one.id}?piece=1&of=1`, {
          method: "PUT",
          body: answer,
          headers: {
            "Content-Length": String(answer.length),
            "X-Status": String(status),
          },
        });
        expect(put.status).toBe(204);
      }
    }
  }
  async until(done: () => boolean | Promise<boolean>) {
    for (let n = 0; n < 60; n++) {
      if (await done()) return;
      await this.turn();
    }
    throw new Error("It did not come to that");
  }
  /** The store is cut off where it stands, and what waited there is asked anew. */
  async restart() {
    const waiting = this.pending?.catch(() => {});
    this.pending = undefined;
    for (const one of [lab(), this.runner])
      await runInDurableObject(one, (_, state) => {
        state.abort("A restart");
      }).catch(() => {});
    await waiting;
  }
  /** The store has heard the end. */
  over() {
    return this.until(async () =>
      (await rows("readings")).every(({ runner }) => runner === null),
    );
  }
}
async function taken(program = new Program()) {
  const reply = await ask();
  expect(reply.status).toBe(200);
  return new Courier(await reply.json(), program);
}
async function begun(program = new Program()) {
  const courier = await taken(program);
  expect((await courier.begin()).status).toBe(200);
  return courier;
}
async function idle() {
  const reply = await ask();
  expect(reply.status).toBe(204);
  expect(reply.headers.get("X-Package")).toBe(PACKAGE);
}
async function fail() {
  const courier = await begun();
  courier.program.status = { state: "failed", error: "no_ice" };
  await courier.over();
}
const learned = () =>
  (
    exports as unknown as { Learning: { now(): Promise<Learned> } }
  ).Learning.now();

describe("the doors of the machine at home", () => {
  it("answer nobody without its key, and nothing else with it", async () => {
    await saved(1);
    for (const key of [KEY, "m".repeat(42), "m".repeat(31), PACKAGE])
      expect((await ask({}, key)).status).toBe(404);
    expect(await rows("readings")).toEqual([]);
    const status = await at("status", { method: "POST", body: "{}" });
    expect(status.status).toBe(401);
  });

  it("are shut to everybody while no key is set", async () => {
    await saved(1);
    const courier = await begun();
    const { lease, pass } = courier.handed;
    for (const hash of [undefined, "", "m"])
      for (const [path, key] of [
        ["work", MINI],
        [`leases/${lease}/calls?have=`, pass],
      ]) {
        const reply = await doors(
          new Request(`https://lab.test/${path}`, {
            method: path === "work" ? "POST" : "GET",
            headers: { Authorization: `Bearer ${key}`, "X-State": "working" },
            ...(path === "work" && { body: "{}" }),
          }),
          { ...env, LAB_MINI_KEY_HASH: hash },
        );
        expect(reply.status).toBe(404);
      }
  });

  it("open a lease only with its own pass", async () => {
    await saved(1);
    const courier = await taken();
    const other = new Courier({ ...courier.handed, pass: MINI }, new Program());
    expect((await other.begin()).status).toBe(404);
    expect((await courier.begin()).status).toBe(200);
  });
});

describe("a reading", () => {
  it("goes to the machine, and what it made lies beside the film", async () => {
    const film = await saved(1);
    const courier = await begun();
    const { program } = courier;
    await courier.until(() => !!program.order);
    expect(Buffer.concat(program.given)).toEqual(Buffer.from(FILM));
    expect(program.heads).toEqual([
      {
        "X-Hone-Object": await sha(FILM),
        "X-Hone-At": "0",
        "X-Hone-Last": "1",
      },
    ]);
    expect(program.order).toMatchObject({
      level: "own",
      kind: "game",
      recordOnly: true,
      endsAt: 4500,
      whole: { file: 0, bytes: FILM.length, sha256: await sha(FILM) },
      keep: ["numbers", "puck"],
    });
    // Nobody is named in an order, also no team.
    expect(JSON.stringify(program.order)).not.toMatch(/Shoresy|Hanson/);
    // It says something at least every six minutes.
    for (let n = 1; n <= 6; n++) {
      vi.setSystemTime(NOW + (n * HOUR) / 12);
      await courier.turn();
    }
    await program.finish();
    await courier.over();
    const kept = (await rows("files")).filter(({ kind }) => kind === "kept");
    expect(kept).toMatchObject([
      { name: "numbers.tar", film_id: film },
      { name: "puck.tar", film_id: film },
    ]);
    for (const { id, name } of kept) {
      const object = await env.FILMS.get(`${film}/${id}`);
      expect(await object?.bytes()).toEqual(program.files[`${name}`]);
    }
    // Nothing of the way there is left.
    expect((await inBucket()).length).toBe(3);
    expect(told).toEqual([
      { event: "lessons_kept", game: "1", minutes: 30, mb: 0 },
    ]);
    // Read once is read.
    await idle();
    expect(await rows("log")).toMatchObject([
      { action: "open", reason: "train", film_id: film },
    ]);
    expect((await courier.begin()).status).toBe(410);
  });

  it("begins with what teaches, the oldest first, and one at a time", async () => {
    const exam = await saved(EXAM, "2026-12-01");
    const later = await saved(2, "2026-12-09");
    const first = await saved(1, "2026-12-08");
    for (const film of [first, later, exam]) {
      const courier = await begun();
      const open = (await rows("readings")).filter(({ runner }) => runner);
      expect(open).toMatchObject([{ film_id: film }]);
      await courier.program.finish();
      await courier.over();
    }
    await idle();
    expect((await rows("log")).map(({ reason }) => reason)).toEqual([
      "train",
      "train",
      "test",
    ]);
  });

  it("is offered again to a question that is repeated, and never twice", async () => {
    await saved(1);
    await saved(2);
    const [one, two] = [await taken(), await taken()];
    expect(two.handed.lease).toBe(one.handed.lease);
    expect((await one.begin()).status).toBe(404);
    expect((await two.begin()).status).toBe(200);
    expect(await rows("readings")).toHaveLength(1);
    const both = await Promise.all([ask(), ask()]);
    expect(both.map(({ status }) => status)).toEqual([204, 204]);
    expect(await rows("readings")).toHaveLength(1);
  });

  it("goes on after a restart of the store in the middle", async () => {
    await saved(1);
    const courier = await begun();
    await courier.until(() => courier.program.given.length === 1);
    await courier.restart();
    await courier.until(() => !!courier.program.order);
    await courier.program.finish();
    await courier.turn();
    await courier.turn();
    await courier.restart();
    await courier.over();
    expect(courier.program.given).toHaveLength(1);
    expect((await inBucket()).length).toBe(3);
    expect(await rows("readings")).toMatchObject([{ tries: 0, read_at: NOW }]);
  });

  it("counts its end once, however often it is told", async () => {
    await saved(1);
    const courier = await begun();
    await courier.program.finish();
    await courier.over();
    const id = courier.runner.id.toString();
    await lab().over(id, { end: "failed", why: "program" });
    await lab().over(id, { end: "done", files: [] });
    expect(await rows("readings")).toMatchObject([{ tries: 0, read_at: NOW }]);
    expect(told).toHaveLength(1);
    expect((await inBucket()).length).toBe(3);
  });

  it("keeps no file whose hash is another", async () => {
    const film = await saved(1);
    const courier = await begun();
    await courier.program.finish();
    courier.program.files["puck.tar"] = bytesOf("PUCK of a drawn game");
    await courier.over();
    expect(told).toMatchObject([{ event: "lessons_failed", game: "1" }]);
    expect((await rows("files")).map(({ kind }) => kind)).toEqual(["film"]);
    expect(await inBucket(film)).toHaveLength(1);
  });

  it("rests after three failed tries, until there is another film program", async () => {
    await saved(1);
    for (let n = 0; n < 3; n++) await fail();
    await idle();
    expect(told).toEqual(
      Array(3).fill({ event: "lessons_failed", game: "1", why: "no_ice" }),
    );
    expect(await rows("nights")).toMatchObject([{ idle_why: "resting" }]);
    // Nothing can be done about it, so nothing is said to be stuck.
    expect(await learned()).toMatchObject({ stuck: null, why: "resting" });
    await runInDurableObject(lab(), (_, state) => {
      state.storage.sql.exec(`UPDATE readings SET package = 'older'`);
    });
    await taken();
  });

  it("is not the film's fault when the machine is wanted, and comes twice a night", async () => {
    await saved(1);
    for (let n = 0; n < 2; n++) {
      const courier = await begun();
      await courier.end("busy");
      await courier.over();
    }
    await idle();
    expect(await rows("readings")).toMatchObject([{ tries: 0, cuts: 2 }]);
    vi.setSystemTime(NOW + 24 * HOUR);
    await taken();
  });

  it("fails when the machine is not heard any more", async () => {
    await saved(1);
    const courier = await begun();
    vi.setSystemTime(NOW + HOUR / 4);
    await courier.over();
    expect(told).toEqual([
      { event: "lessons_failed", game: "1", why: "silent" },
    ]);
    expect((await courier.begin()).status).toBe(410);
    await taken();
  });

  it("ends when its film is taken out, and leaves nothing", async () => {
    const film = await saved(1);
    const courier = await begun();
    await courier.until(() => !!courier.program.order);
    await courier.program.finish();
    await courier.turn();
    await courier.turn();
    expect((await inBucket(film)).length).toBeGreaterThan(1);
    await call("remove", { film, reason: "team_asked" });
    expect(
      (
        await courier.door("calls?have=", {
          headers: { "X-State": "working" },
        })
      ).status,
    ).toBe(410);
    await courier.over();
    expect(await inBucket()).toEqual([]);
    expect((await rows("files")).filter(({ kind }) => kind === "kept")).toEqual(
      [],
    );
    await idle();
  });

  it("is of league film alone, each for its own side", async () => {
    const film = await saved(1);
    for (const purpose of ["scouting", "test"]) {
      await runInDurableObject(lab(), (_, state) => {
        state.storage.sql.exec(
          `UPDATE films SET purpose = ? WHERE id = ?`,
          purpose,
          film,
        );
      });
      await idle();
    }
    expect(await rows("readings")).toEqual([]);
  });
});

describe("the night", () => {
  it("is from 1 to 7, for the film program that is online", async () => {
    await saved(1);
    for (const [now, more] of [
      [NOW - 2 * HOUR, {}],
      [NOW + 5 * HOUR, {}],
      [NOW, { state: "busy" }],
      [NOW, { package: null }],
      [NOW, { package: "b".repeat(64) }],
    ] as const) {
      vi.setSystemTime(now);
      expect((await ask(more)).status).toBe(204);
    }
    expect(await rows("nights")).toEqual([]);
    // Too late for a whole reading.
    vi.setSystemTime(NOW + 4.5 * HOUR);
    await idle();
    expect(await rows("nights")).toMatchObject([{ idle_why: "no_time" }]);
  });

  it("is told in one line when it is over", async () => {
    await saved(1);
    const courier = await begun();
    vi.setSystemTime(NOW + 60_000);
    await courier.program.finish();
    await courier.over();
    await idle();
    told = [];
    vi.setSystemTime(NOW + 5 * HOUR);
    await runDurableObjectAlarm(lab());
    await runDurableObjectAlarm(lab());
    expect(told).toEqual([
      {
        event: "night_over",
        films: 1,
        turns: 0,
        minutes: 1,
        given_back: 0,
        idle_why: "no_film",
      },
    ]);
  });
});

describe("without a key for the machine at home", () => {
  it("goes out all the same", () => {
    // `cf deploy` refuses a secret that is named and was never set.
    expect(config).not.toMatch(/LAB_MINI_KEY_HASH: bindings/);
  });

  it("says so in the log once a day, and still answers the app", async () => {
    await runInDurableObject(lab(), (store) => {
      const its = store as unknown as { env: typeof env };
      its.env = { ...its.env, LAB_MINI_KEY_HASH: undefined };
      expect(store.learned().stuck).toBeNull();
      store.learned();
      expect(told).toEqual([{ event: "no_key" }]);
      vi.setSystemTime(NOW + 24 * HOUR);
      store.learned();
      expect(told).toHaveLength(2);
    });
  });

  it("says nothing of it when there is one", async () => {
    await learned();
    expect(told).toEqual([]);
  });
});

describe("what the app sees", () => {
  it("is numbers alone, and since when film waits", async () => {
    expect(await learned()).toEqual({
      night: null,
      exceptions: [],
      stuck: null,
    });
    await saved(1);
    await saved(2);
    expect((await learned()).stuck).toBe(NOW);
    const courier = await begun();
    vi.setSystemTime(NOW + 60_000);
    await courier.program.finish();
    await courier.over();
    expect(await learned()).toEqual({
      night: {
        until: NOW + 5 * HOUR,
        films: 1,
        gaveWay: 0,
        teaching: [],
      },
      exceptions: [],
      stuck: NOW + 60_000,
    });
  });
});
