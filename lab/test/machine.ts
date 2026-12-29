import {
  env as bound,
  reset,
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { asksVersion } from "../../src/team/coaching/asks";
import { filmProtocol } from "../../src/team/coaching/budget-pricing";
import type { Learned as AppLearned } from "../../src/team/coaching/places/machine";
import type { Env, Learned } from "../src/index";
import type { LessonsOrder } from "../src/orders";

// A machine of our own as the store sees it: a courier, and a film program that makes drawn files.

export const env = bound as unknown as Env;
export const HOUR = 3_600_000;
// 2 AM where the machine stands. Far ahead, so that no alarm goes off by itself.
export const NOW = Date.parse("2036-01-10T10:00:00Z");
export const KEY = "test-only-lab-key-of-at-least-32-characters";
export const MINI = "m".repeat(43);
export const PACKAGE = "a".repeat(64);
export const EXAM = 18;

export let told: Record<string, unknown>[];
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

export const lab = () => env.HONE_LAB.getByName("lab");
export const bytesOf = (text: string) => new TextEncoder().encode(text);
export async function sha(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Buffer.from(digest).toString("hex");
}
export const inBucket = async (prefix = "") =>
  (await env.FILMS.list({ prefix })).objects.map(({ key }) => key);
export const rows = (table: string) =>
  runInDurableObject(lab(), (_, state) =>
    state.storage.sql.exec(`SELECT * FROM ${table}`).toArray(),
  );

export async function call(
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
export const FILM = bytesOf("film of a drawn game");
export async function saved(number: number, day = "2026-12-10", sheet = 1) {
  const { film } = await call("begin", {
    game: {
      calendar: "kraken",
      game: number,
      type: "g",
      sheet,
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

export const at = (path: string, init: RequestInit = {}, key = MINI) =>
  SELF.fetch(`https://lab.test/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, ...init.headers },
  });
export const ask = (more: object = {}, key = MINI) =>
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
export class Program {
  /** Into so many pieces it breaks a file. */
  pieces = 1;
  given: Uint8Array[] = [];
  heads: Record<string, string>[] = [];
  order?: LessonsOrder;
  status: object = { state: "running", step: "tracks", done: 1, of: 9 };
  files: Record<string, Uint8Array> = {
    "numbers-0.tar": bytesOf("numbers of a drawn game"),
    "puck.npz": bytesOf("puck of a drawn game"),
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
export class Courier {
  private pending?: Promise<Response>;
  /** The store is cut off when it has the first piece of this. */
  cutAt?: string;
  private cutOff = false;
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
    const step = runDurableObjectAlarm(this.runner).then(
      () => null,
      (error) => {
        if (!this.cutOff) throw error;
        return null;
      },
    );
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
        const of = one.path.startsWith("/made/") ? this.program.pieces : 1;
        const size = Math.ceil(answer.length / of);
        for (let k = 1; k <= of; k++) {
          const piece = answer.slice((k - 1) * size, k * size);
          const put = await this.door(`calls/${one.id}?piece=${k}&of=${of}`, {
            method: "PUT",
            body: piece,
            headers: {
              "Content-Length": String(piece.length),
              "X-Status": String(status),
            },
          });
          expect(put.status).toBe(204);
          if (one.path === this.cutAt) {
            this.cutAt = undefined;
            this.cutOff = true;
            await this.restart();
            await step;
            this.cutOff = false;
            return;
          }
        }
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
export async function taken(program = new Program()) {
  const reply = await ask();
  expect(reply.status).toBe(200);
  return new Courier(await reply.json(), program);
}
export async function begun(program = new Program()) {
  const courier = await taken(program);
  expect((await courier.begin()).status).toBe(200);
  return courier;
}
export async function idle() {
  const reply = await ask();
  expect(reply.status).toBe(204);
  expect(reply.headers.get("X-Package")).toBe(PACKAGE);
}
export async function fail() {
  const courier = await begun();
  courier.program.status = { state: "failed", error: "no_ice" };
  await courier.over();
}
/** As the app knows it: a word of the store that the app lacks does not compile. */
export const learned = (): Promise<AppLearned> =>
  (
    exports as unknown as { Learning: { now(): Promise<Learned> } }
  ).Learning.now();
