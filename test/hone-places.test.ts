import {
  env as bindings,
  createExecutionContext,
  evictDurableObject,
  runInDurableObject,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import worker from "../src/index";
import { sha256Hex } from "../src/sha256";
import { HoneCoordinator } from "../src/team/coaching/coordinator";
import type { WorkState } from "../src/team/coaching/places/doors";
import {
  type Handed,
  type Holder,
  type Lease,
  Leases,
  type Message,
  type Place,
} from "../src/team/coaching/places/lease";
import { HoneRunner } from "../src/team/coaching/runner";
import { expectLogs } from "./setup";

type Example = {
  given: string;
  request: {
    host: string;
    method: string;
    path: string;
    headers: Record<string, string>;
    json?: object;
    text?: string;
  };
  answer: {
    status: number;
    headers: Record<string, string>;
    json?: object;
    text?: string;
  };
};
const env = bindings as unknown as Env;
const files = import.meta.glob<string>("./fixtures/places/*.json", {
  eager: true,
  query: "?raw",
  import: "default",
});
const read = (name: string) => files[`./fixtures/places/${name}.json`] ?? "";
const v = JSON.parse(read("values")) as Record<
  | "host"
  | "key"
  | "pass"
  | "lease"
  | "package"
  | "program"
  | "otherProgram"
  | "call"
  | "other"
  | "gone",
  string
> & { until: number };
const keyHash = sha256Hex(new TextEncoder().encode(v.key));
const minute = 60_000;
const job = {
  request: { recording: "recording", feeds: [] },
} as unknown as Parameters<Leases["open"]>[1];
const pass = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);

/** What the runner and the coordinator fill in, as small as it can be. */
const kept = new WeakMap<object, Leases>();
const hooks: {
  film?: Partial<R2Bucket>;
  settled?: () => Promise<unknown>;
  heard?: (message: Message) => void;
  work?: { package: string; runner?: string };
} = {};
const said: { state: WorkState; package: string | null }[] = [];
function leasesOf(runner: object): Leases {
  const found = kept.get(runner);
  if (found) return found;
  const { ctx } = runner as unknown as { ctx: DurableObjectState };
  const made = new Leases({
    id: ctx.id.toString(),
    storage: ctx.storage,
    film: {
      list: (options: R2ListOptions) => env.HONE_FILM.list(options),
      get: (key: string) => env.HONE_FILM.get(key),
      delete: (keys: string | string[]) =>
        (hooks.film?.delete ?? env.HONE_FILM.delete).call(env.HONE_FILM, keys),
    } as unknown as Holder["film"],
    settled: async () => hooks.settled?.(),
    ended: () => {},
  });
  kept.set(runner, made);
  return made;
}
const standIn = {
  runner: {
    hand(this: object) {
      return leasesOf(this).hand();
    },
    lease(this: object, n: number, hash: string, message: Message) {
      const answer = leasesOf(this).answer(n, hash, message);
      hooks.heard?.(message);
      return answer;
    },
  },
  coordinator: {
    work(state: (typeof said)[number]) {
      said.push(state);
      return hooks.work;
    },
  },
};
beforeEach(() => {
  Object.assign(HoneRunner.prototype, standIn.runner);
  Object.assign(HoneCoordinator.prototype, standIn.coordinator);
});
afterEach(() => {
  for (const name of ["hand", "lease"])
    Reflect.deleteProperty(HoneRunner.prototype, name);
  Reflect.deleteProperty(HoneCoordinator.prototype, "work");
  for (const name of Object.keys(hooks)) Reflect.deleteProperty(hooks, name);
  said.length = 0;
});

const send = (
  { host, method, path, headers, json, text }: Example["request"],
  film: Partial<R2Bucket> = env.HONE_FILM,
) =>
  worker.fetch(
    new Request(`https://${host}${path}`, {
      method,
      headers,
      ...((json || text !== undefined) && {
        body: json ? JSON.stringify(json) : text,
      }),
    }),
    { ...env, HONE_FILM: film, HONE_OWN_KEY_HASH: keyHash } as typeof env,
    createExecutionContext(),
  ) as Promise<Response>;
const stored = async () =>
  (await env.HONE_FILM.list({ prefix: "lease/" })).objects.map((o) => o.key);

function newRunner() {
  const id = env.HONE_RUNNERS.newUniqueId();
  const stub = () => env.HONE_RUNNERS.get(id);
  const inside = <T>(
    run: (leases: Leases, state: DurableObjectState) => T | Promise<T>,
  ) =>
    runInDurableObject(stub(), (runner, state) => run(leasesOf(runner), state));
  const open = (place: Place, deadline = Date.now() + 10 * 60 * minute) =>
    inside((leases) =>
      leases.open(place, job, { package: v.package, deadline }, () => {}),
    );
  const take = async (place: Place) => {
    await open(place);
    return (await inside((leases) => leases.hand())) as Handed;
  };
  const begin = async (place: Place) => {
    const handed = await take(place);
    expect((await ask(handed, "POST", "begin", begun)).status).toBe(200);
    return handed;
  };
  const rows = () =>
    inside((_, state) => state.storage.kv.get<Lease[]>("leases") ?? []);
  return {
    id: id.toString(),
    inside,
    open,
    take,
    begin,
    rows,
    stop: () => evictDurableObject(stub()),
  };
}
type Runner = ReturnType<typeof newRunner>;
const begun = {
  protocol: 3,
  asks: 1,
  package: v.package,
  program: v.program,
  walls: true,
};
/** A message of a place. */
function ask(
  { lease, pass }: Pick<Handed, "lease" | "pass">,
  method: string,
  door: string,
  body?: object | string,
  headers: Record<string, string> = {},
  film?: Partial<R2Bucket>,
) {
  const text = typeof body === "object" ? JSON.stringify(body) : body;
  return send(
    {
      host: v.host,
      method,
      path: `/api/film/leases/${lease}/${door}`,
      headers: {
        Authorization: `Bearer ${pass}`,
        ...(text !== undefined && { "Content-Length": String(text.length) }),
        ...headers,
      },
      text,
    },
    film,
  );
}
const calls = (handed: Handed, have: string[] = [], state = "working") =>
  ask(handed, "GET", `calls?have=${have}`, undefined, { "X-State": state });
const answer = (
  handed: Handed,
  id: string,
  text: string,
  {
    piece = "1&of=1",
    length = text.length,
    film = env.HONE_FILM as Partial<R2Bucket>,
  } = {},
) =>
  ask(
    handed,
    "PUT",
    `calls/${id}?piece=${piece}`,
    text,
    { "X-Status": "200", "Content-Length": String(length) },
    film,
  );
/** Asks the program at the place. The answer is read inside the runner, as it does itself. */
async function asks(runner: Runner, path: string, signal?: AbortSignal) {
  let text: Promise<string> | undefined;
  await runner.inside((leases) => {
    text = leases.ask(path, { signal }).then(
      (response) => response.text(),
      (error: Error) => `failed: ${error.message}`,
    );
  });
  return () => runner.inside(() => text as Promise<string>);
}
const idsOf = async (response: Response) =>
  ((await response.json()) as { calls: { id: string; path: string }[] }).calls;

/** The bucket, with something that happens before a piece is written, or after it and before the runner hears of it. */
const between = (
  happens: () => Promise<unknown>,
  before?: () => Promise<unknown>,
): Partial<R2Bucket> => ({
  put: (async (key: string, value: ReadableStream) => {
    await before?.();
    const put = await env.HONE_FILM.put(key, value);
    await happens();
    return put;
  }) as R2Bucket["put"],
  delete: (key) => env.HONE_FILM.delete(key),
});

describe("the messages both sides agreed on", () => {
  const names = Object.keys(files)
    .map((file) => file.replace(/^.*\/|\.json$/g, ""))
    .filter((name) => name !== "values")
    .filter(
      (name) =>
        (JSON.parse(read(name)) as Example).request.host !== "card.example",
    );
  it.each(names)("%s", async (name) => {
    const { given } = JSON.parse(read(name)) as Example;
    const runner = newRunner();
    const real: Record<string, string> = {
      [v.lease.slice(0, 64)]: runner.id,
    };
    hooks.work = { package: v.package };
    let handed: Handed | null = null;
    if (given === "offered") {
      await runner.open("own");
      hooks.work.runner = runner.id;
    } else if (given !== "nothing") {
      handed = await runner.take("own");
      real[v.pass] = handed.pass;
    }
    if (handed && given !== "handed")
      expect((await ask(handed, "POST", "begin", begun)).status).toBe(200);
    if (handed && ["called", "first piece", "answered"].includes(given)) {
      await runner.inside((leases) => {
        leases.ask("/status").catch(() => {});
        const { path, type, headers, sha } = JSON.parse(read("calls")).answer
          .json.calls[1] as {
          path: string;
          type: string;
          headers: Record<string, string>;
          sha: string;
        };
        leases
          .ask(path, {
            method: "PUT",
            headers: { ...headers, "Content-Type": type, "X-Other": "no" },
            body: {
              length: 7,
              sha,
              open: async () => new Response("weights").body as ReadableStream,
            },
          })
          .catch(() => {});
      });
      const [call, other] = await idsOf(await calls(handed));
      real[v.call] = call?.id ?? "";
      real[v.other] = other?.id ?? "";
      if (given !== "called") {
        const before = given === "answered" ? "answer" : "answer-first-piece";
        let text = read(before);
        for (const [from, to] of Object.entries(real))
          text = text.replaceAll(from, to);
        expect((await send(JSON.parse(text).request)).status).toBe(204);
      }
    }
    if (handed && given === "ended")
      expect(
        (await ask(handed, "POST", "end", { why: "stopped" })).status,
      ).toBe(204);
    if (given === "out of order") {
      expectLogs("film_door_failed");
      Object.assign(HoneRunner.prototype, {
        lease() {
          throw new Error("out of order");
        },
      });
    }
    let text = read(name);
    for (const [from, to] of Object.entries(real))
      text = text.replaceAll(from, to);
    const { request, answer: wanted } = JSON.parse(text) as Example;
    if (wanted.status === 204 && request.path.includes("calls?"))
      hooks.heard = () => queueMicrotask(() => vi.advanceTimersByTime(25_000));
    const got = await send(request);
    if (request.path === "/api/film/work" && wanted.status === 200) {
      const fresh = (await got.clone().json()) as Handed;
      expect(fresh.pass).toMatch(/^[A-Za-z0-9_-]{43}$/);
      (wanted.json as Handed).pass = fresh.pass;
    }
    expect({
      status: got.status,
      headers: Object.fromEntries(got.headers),
      body: await got.text(),
    }).toEqual({
      status: wanted.status,
      headers: Object.fromEntries(new Headers(wanted.headers)),
      body: wanted.json ? JSON.stringify(wanted.json) : (wanted.text ?? ""),
    });
  });
});

describe("a lease", () => {
  it("is for one place at a time, each place once, and three in all", async () => {
    const runner = newRunner();
    await runner.open("own");
    await expect(runner.open("card")).rejects.toThrow("has a place");
    await runner.inside((leases) => leases.end("stopped"));
    await expect(runner.open("own")).rejects.toThrow("had this one");
    const both = await runner.inside((leases) =>
      Promise.allSettled(
        (["card", "container"] as const).map((place) =>
          leases.open(
            place,
            job,
            { package: v.package, deadline: Date.now() + minute },
            () => {},
          ),
        ),
      ),
    );
    expect(both.map(({ status }) => status)).toEqual(["fulfilled", "rejected"]);
    await runner.inside((leases) => leases.end("stopped"));
    await runner.open("container");
    expect((await runner.rows()).map(({ n, place }) => [n, place])).toEqual([
      [1, "own"],
      [2, "card"],
      [3, "container"],
    ]);
  });

  it("stays at the container for an uploaded film, and for one that may have been", async () => {
    const { request } = job;
    const kept = [
      { request: { ...request, feeds: [{}] } },
      { request: { ...request, recording: undefined } },
      { request, previous: {} },
    ] as unknown as (typeof job)[];
    const about = { package: v.package, deadline: Date.now() + minute };
    for (const film of kept) {
      const runner = newRunner();
      for (const place of ["own", "card"] as const)
        await expect(
          runner.inside((leases) => leases.open(place, film, about, () => {})),
        ).rejects.toThrow("Only the container");
      await runner.inside((leases) =>
        leases.open("container", film, about, () => {}),
      );
      expect(await runner.inside((leases) => leases.hand())).toBeNull();
      expect(await runner.inside((leases) => leases.had())).toEqual([
        "container",
      ]);
    }
  });

  it("gives its pass to one asker and keeps only the checksum", async () => {
    const runner = newRunner();
    await runner.open("own");
    hooks.work = { package: v.package, runner: runner.id };
    const { request } = JSON.parse(read("work-job")) as Example;
    const both = await Promise.all([send(request), send(request)]);
    expect(both.map(({ status }) => status).sort()).toEqual([200, 204]);
    const handed = (await both
      .find(({ status }) => status === 200)
      ?.json()) as Handed;
    const rows = JSON.stringify(await runner.rows());
    expect(rows).not.toContain(handed.pass);
    expect(rows).toContain(sha256Hex(new TextEncoder().encode(handed.pass)));
    expect(said).toEqual([
      { state: "free", package: v.package },
      { state: "free", package: v.package },
    ]);
  });

  it("asks nobody when the lasting key is wrong or there is none", async () => {
    const { request } = JSON.parse(read("work-job")) as Example;
    const wrong = {
      ...request.headers,
      Authorization: `Bearer ${"x".repeat(43)}`,
    };
    expect((await send({ ...request, headers: wrong })).status).toBe(404);
    const { HONE_OWN_KEY_HASH: _, ...bare } = env as typeof env & {
      HONE_OWN_KEY_HASH?: string;
    };
    const none = await worker.fetch(
      new Request(`https://${v.host}${request.path}`, {
        method: "POST",
        headers: request.headers,
        body: JSON.stringify(request.json),
      }),
      bare as typeof env,
      createExecutionContext(),
    );
    expect(none.status).toBe(404);
    expect(said).toEqual([]);
  });

  it("reads no body before the pass counts", async () => {
    const runner = newRunner();
    const handed = await runner.take("own");
    const foreign = { ...handed, pass: "x".repeat(43) };
    for (const [method, door] of [
      ["POST", "begin"],
      ["POST", "end"],
      ["PUT", `calls/${v.gone}?piece=1&of=1`],
      ["POST", "../../work"],
    ] as const) {
      const request = new Request(
        new URL(`https://${v.host}/api/film/leases/${foreign.lease}/${door}`),
        {
          method,
          headers: {
            Authorization: `Bearer ${foreign.pass}`,
            "Content-Length": "1",
            "X-Status": "200",
          },
          body: "{",
        },
      );
      const withKey = { ...env, HONE_OWN_KEY_HASH: keyHash } as typeof env;
      const refused = await worker.fetch(
        request,
        withKey,
        createExecutionContext(),
      );
      expect(refused.status).toBe(404);
      expect(request.bodyUsed).toBe(false);
    }
  });

  it("sets the job back to zero with the new lease or not at all", async () => {
    const runner = newRunner();
    await expect(
      runner.inside((leases) =>
        leases.open("own", job, { package: v.package, deadline: 1 }, () => {
          throw new Error("no");
        }),
      ),
    ).rejects.toThrow("no");
    expect(await runner.rows()).toEqual([]);
  });
});

describe("time without an alarm", () => {
  const over = async (runner: Runner, handed: Handed, why: string) => {
    expect((await calls(handed)).status).toBe(410);
    expect((await runner.rows())[0]?.ended?.why).toBe(why);
  };
  it("ends an offer nobody takes", async () => {
    const runner = newRunner();
    await runner.open("own");
    pass(90);
    expect(await runner.inside((leases) => leases.hand())).toBeNull();
    expect((await runner.rows())[0]?.ended?.why).toBe("start");
  });
  it.each([
    ["own", 2],
    ["card", 5],
  ] as const)("ends %s when it does not begin", async (place, minutes) => {
    const runner = newRunner();
    const handed = await runner.take(place);
    pass(minutes * 60 - 1);
    expect((await calls(handed)).status).toBe(409);
    pass(1);
    await over(runner, handed, "start");
  });
  it.each([
    ["own", 6],
    ["card", 2],
  ] as const)("ends %s when it is silent", async (place, minutes) => {
    const runner = newRunner();
    const handed = await runner.begin(place);
    pass(minutes * 60 - 1);
    expect((await ask(handed, "GET", `calls/${v.gone}`)).status).toBe(409);
    pass(minutes * 60 - 1);
    expect((await ask(handed, "GET", `calls/${v.gone}`)).status).toBe(409);
    await runner.stop();
    pass(minutes * 60);
    await over(runner, handed, "silent");
  });
  it.each([
    ["own", 120],
    ["card", 60],
  ] as const)("ends %s at its last moment", async (place, minutes) => {
    const runner = newRunner();
    const handed = await runner.begin(place);
    expect(handed.until).toBe(Date.now() + minutes * minute);
    for (let i = 0; i < minutes - 1; i++) {
      pass(60);
      const heard = await ask(handed, "GET", `calls/${v.gone}`);
      expect(heard.status).toBe(409);
    }
    pass(60);
    await over(runner, handed, "time");
  });
  it("ends a pause after 15 minutes, and work in between starts it again", async () => {
    const runner = newRunner();
    const handed = await runner.begin("own");
    const say = (state: string) =>
      // An unknown call in hand is dropped, so the answer comes at once.
      calls(handed, [v.gone], state);
    expect((await say("paused")).status).toBe(200);
    pass(300);
    expect((await say("paused")).status).toBe(200);
    expect((await say("working")).status).toBe(200);
    for (let i = 0; i < 3; i++) {
      expect((await say("paused")).status).toBe(200);
      pass(300);
    }
    await over(runner, handed, "busy");
  });
  it("never outlives the job", async () => {
    const runner = newRunner();
    await runner.open("own", Date.now() + minute);
    const handed = (await runner.inside((leases) => leases.hand())) as Handed;
    expect(handed.until).toBe(Date.now() + minute);
    expect(await runner.inside((leases) => leases.due())).toBe(handed.until);
    pass(60);
    expect((await ask(handed, "POST", "begin", begun)).status).toBe(410);
  });
});

describe("calls and answers", () => {
  it("wakes the request that waits, and leaves an older one empty", async () => {
    const runner = newRunner();
    const handed = await runner.begin("own");
    // In an array, so that waiting until it is heard is not waiting for its answer.
    const waiting = async (have?: string[]) => {
      let heard = false;
      hooks.heard = () => {
        heard = true;
      };
      const answer = calls(handed, have);
      // Seen from inside the runner: a promise is not settled across two objects.
      while (!heard) await runner.inside(() => {});
      return [answer] as const;
    };
    const [older] = await waiting();
    const [newer] = await waiting();
    expect((await older).status).toBe(204);
    const text = await asks(runner, "/status");
    const [call] = await idsOf(await newer);
    expect(call?.path).toBe("/status");
    const [ending] = await waiting([call?.id ?? ""]);
    await runner.inside((leases) => leases.end("stopped"));
    expect((await ending).status).toBe(410);
    expect(await text()).toBe("failed: The lease ended");
  });

  it("puts six in hand and no more", async () => {
    const runner = newRunner();
    const handed = await runner.begin("own");
    for (let i = 0; i < 8; i++) await asks(runner, `/clip/${i}`);
    const first = await idsOf(await calls(handed));
    expect(first.map(({ path }) => path)).toEqual(
      [0, 1, 2, 3, 4, 5].map((i) => `/clip/${i}`),
    );
    const ids = first.map(({ id }) => id);
    await answer(handed, ids[0] as string, "done");
    const next = await idsOf(await calls(handed, ids.slice(1)));
    expect(next.map(({ path }) => path)).toEqual(["/clip/6"]);
  });

  it("joins the pieces in their order and leaves nothing behind", async () => {
    const runner = newRunner();
    const handed = await runner.begin("own");
    const text = await asks(runner, "/clip/1");
    const [call] = await idsOf(await calls(handed));
    const id = call?.id ?? "";
    await answer(handed, id, "world", { piece: "2&of=2" });
    expect(await stored()).toHaveLength(1);
    expect((await stored())[0]).toMatch(
      new RegExp(`^lease/${runner.id}/1/${id}/2\\.[0-9a-f]{8}$`),
    );
    await answer(handed, id, "hello ", { piece: "1&of=2" });
    expect(await text()).toBe("hello world");
    expect(await stored()).toEqual([]);
    // Its answer was lost on the way: no error, and nothing is kept.
    const again = await answer(handed, id, "hello ", { piece: "1&of=2" });
    expect(again.status).toBe(204);
    const other = await answer(handed, id, "jello ", { piece: "1&of=2" });
    expect(other.status).toBe(409);
    expect(await stored()).toEqual([]);
  });

  it("keeps the first whole piece of two that come at once", async () => {
    const runner = newRunner();
    const handed = await runner.begin("own");
    const text = await asks(runner, "/clip/1");
    const [call] = await idsOf(await calls(handed));
    const id = call?.id ?? "";
    const slow = await answer(handed, id, "slow", {
      film: between(async () => {
        expect((await answer(handed, id, "fast")).status).toBe(204);
      }),
    });
    expect(slow.status).toBe(409);
    expect(await text()).toBe("fast");
    expect(await stored()).toEqual([]);
  });

  it.each([
    ["longer", 4],
    ["shorter", 40],
  ])("refuses a piece that is %s than it says", async (_, length) => {
    const runner = newRunner();
    const handed = await runner.begin("own");
    const text = await asks(runner, "/clip/1");
    const [call] = await idsOf(await calls(handed));
    const id = call?.id ?? "";
    expect((await answer(handed, id, "too long", { length })).status).toBe(400);
    expect(await stored()).toEqual([]);
    expect((await answer(handed, id, "right")).status).toBe(204);
    expect(await text()).toBe("right");
  });

  it("asks for the piece again when the bucket fails", async () => {
    const runner = newRunner();
    const handed = await runner.begin("own");
    await asks(runner, "/clip/1");
    const [call] = await idsOf(await calls(handed));
    expectLogs("film_door_failed");
    const failed = await answer(handed, call?.id ?? "", "text", {
      film: {
        put: async () => {
          throw new Error("no bucket");
        },
      },
    });
    expect(failed.status).toBe(503);
    expect((await answer(handed, call?.id ?? "", "text")).status).toBe(204);
  });

  it("drops a call nobody waits for, with what came of it", async () => {
    const runner = newRunner();
    const handed = await runner.begin("own");
    const stop = new AbortController();
    const text = await asks(runner, "/clip/1", stop.signal);
    const [call] = await idsOf(await calls(handed));
    const id = call?.id ?? "";
    await answer(handed, id, "half", { piece: "1&of=2" });
    const late = await answer(handed, id, "other", {
      piece: "2&of=2",
      film: between(() => runner.inside(() => stop.abort(new Error("enough")))),
    });
    expect(late.status).toBe(409);
    expect(await text()).toBe("failed: enough");
    expect(await stored()).toEqual([]);
    const said = await calls(handed, [id]);
    expect(await said.json()).toEqual({ calls: [], drop: [id] });
  });

  it("forgets open calls when the runner starts again, and keeps the lease", async () => {
    const runner = newRunner();
    const handed = await runner.begin("own");
    await asks(runner, "/clip/1");
    const [call] = await idsOf(await calls(handed));
    await runner.stop();
    expect((await answer(handed, call?.id ?? "", "text")).status).toBe(409);
    const text = await asks(runner, "/clip/1");
    const again = (await (await calls(handed, [call?.id ?? ""])).json()) as {
      calls: { id: string }[];
      drop: string[];
    };
    expect(again.drop).toEqual([call?.id]);
    expect(again.calls).toHaveLength(1);
    await answer(handed, again.calls[0]?.id ?? "", "text");
    expect(await text()).toBe("text");
  });

  it("streams a large answer whole", async () => {
    const runner = newRunner();
    const handed = await runner.begin("own");
    const text = await asks(runner, "/clip/1");
    const [call] = await idsOf(await calls(handed));
    const id = call?.id ?? "";
    const large = "0123456789abcdef".repeat(128 * 1024);
    await answer(handed, id, large, { piece: "1&of=2" });
    await answer(handed, id, "end", { piece: "2&of=2" });
    expect((await text()) === `${large}end`).toBe(true);
  });
});

describe("moving on", () => {
  /** A lease with a call of which one piece is in. */
  async function half() {
    const runner = newRunner();
    const handed = await runner.begin("own");
    const text = await asks(runner, "/clip/1");
    const [call] = await idsOf(await calls(handed));
    const id = call?.id ?? "";
    await answer(handed, id, "half", { piece: "1&of=2" });
    expect(await stored()).toHaveLength(1);
    return { runner, handed, id, text };
  }
  const steps = async (runner: Runner) =>
    (await runner.rows()).map(({ step }) => step);

  it("finishes when the runner stops after the end is stored", async () => {
    const { runner, handed } = await half();
    hooks.settled = async () => {
      throw new Error("stopped");
    };
    await runner.inside(async (leases) => {
      leases.end("busy");
      await expect(leases.settle()).rejects.toThrow("stopped");
    });
    await runner.stop();
    expect(await steps(runner)).toEqual([1]);
    expect((await calls(handed)).status).toBe(410);
    await expect(runner.open("card")).rejects.toThrow("stopped");
    expect(await steps(runner)).toEqual([1]);
    hooks.settled = undefined;
    await runner.open("card");
    expect(await steps(runner)).toEqual([3, undefined]);
    expect(await stored()).toEqual([]);
  });

  it("finishes when the runner stops after its last write", async () => {
    const { runner, handed } = await half();
    hooks.film = {
      delete: async () => {
        throw new Error("stopped");
      },
    };
    await runner.inside(async (leases) => {
      leases.end("busy");
      await expect(leases.settle()).rejects.toThrow("stopped");
    });
    await runner.stop();
    expect(await steps(runner)).toEqual([2]);
    expect(await stored()).toHaveLength(1);
    await expect(runner.open("card")).rejects.toThrow("stopped");
    hooks.film = undefined;
    await runner.inside((leases) => leases.settle());
    expect(await steps(runner)).toEqual([3]);
    expect(await stored()).toEqual([]);
    expect((await calls(handed)).status).toBe(410);
  });

  it("makes the next lease when the runner stops before or after it", async () => {
    const { runner, handed } = await half();
    await runner.inside((leases) => {
      leases.end("busy");
      return leases.settle();
    });
    await runner.stop();
    expect(await steps(runner)).toEqual([3]);
    await runner.open("card");
    await runner.stop();
    const next = (await runner.inside((leases) => leases.hand())) as Handed;
    expect(next.lease).toBe(`${runner.id}.2`);
    expect(next.pass).not.toBe(handed.pass);
    expect((await calls(handed)).status).toBe(410);
    const crossed = { ...next, pass: handed.pass };
    expect((await calls(crossed)).status).toBe(404);
    expect((await ask(next, "POST", "begin", begun)).status).toBe(200);
  });

  it("counts one of two places that finish in the same second", async () => {
    const { runner, handed, id, text } = await half();
    let second = async () => "";
    const late = await answer(handed, id, "of the first", {
      piece: "2&of=2",
      film: between(
        async () => expect(await stored()).toHaveLength(1),
        async () => {
          await runner.inside((leases) => leases.end("silent"));
          const next = await runner.begin("card");
          second = await asks(runner, "/clip/1");
          const [call] = await idsOf(await calls(next));
          const done = await answer(next, call?.id ?? "", "of the second");
          expect(done.status).toBe(204);
          expect(await second()).toBe("of the second");
        },
      ),
    });
    expect(late.status).toBe(410);
    expect(await text()).toBe("failed: The lease ended");
    expect(await second()).toBe("of the second");
    expect(await stored()).toEqual([]);
  });

  it("takes no answer for a lease that ended while it was written", async () => {
    const { runner, handed, id } = await half();
    const late = await answer(handed, id, "late", {
      piece: "2&of=2",
      film: between(() =>
        runner.inside((leases) => {
          leases.end("stopped");
          return leases.settle();
        }),
      ),
    });
    expect(late.status).toBe(410);
    expect(await stored()).toEqual([]);
  });
});
