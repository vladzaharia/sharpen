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
import { filmProtocol } from "../src/team/coaching/budget-pricing";
import { type Choosing, Places } from "../src/team/coaching/places/choose";
import type { WorkState } from "../src/team/coaching/places/doors";
import { HoneRunner } from "../src/team/coaching/runner";
import said from "./fixtures/places-report.json";

const env = bindings as unknown as Env;
const current = env.HONE_PACKAGE;
const other = "b".repeat(64);
const minute = 60_000;
type Job = Parameters<Choosing["choose"]>[1];
/** A recording of this much film. */
const film = (minutes: number) =>
  ({
    request: { recording: "recording", feeds: [] },
    startsAt: 0,
    endsAt: minutes * 60,
  }) as unknown as Job;
const recording = film(75);
const pass = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);

function newCoordinator() {
  const stub = env.HONE_COORDINATOR.getByName(crypto.randomUUID());
  const deadline = () => Date.now() + 360 * minute;
  return {
    ask: (state: WorkState = "free", has: string | null = current) =>
      stub.work({ state, package: has }),
    choose: (token: string, job = recording, until = deadline()) =>
      stub.choose(token, job, until),
    rows: () =>
      runInDurableObject(stub, (_, { storage }) =>
        Object.keys(storage.kv.get<object>("chosen") ?? {}),
      ),
    free: (token: string) => stub.free(token),
    release: (token: string) => stub.release(token, null, true),
    restart: () => evictDurableObject(stub),
  };
}
/** As in production: the object leaves memory before every call. */
function forgetful() {
  const stub = env.HONE_COORDINATOR.getByName(crypto.randomUUID());
  const away = async () => {
    // Only a running object can be evicted.
    await runInDurableObject(stub, () => {});
    await evictDurableObject(stub);
  };
  const inside = async <T>(
    run: (places: Places, storage: DurableObjectStorage) => T,
  ) => {
    await away();
    return runInDurableObject(stub, (instance, { storage }) =>
      run((instance as unknown as { places: Places }).places, storage),
    );
  };
  return {
    ask: async (state: WorkState = "free") => {
      await away();
      return stub.work({ state, package: current });
    },
    choose: async (token: string, job = recording) => {
      await away();
      return stub.choose(token, job, Date.now() + 360 * minute);
    },
    free: async (token: string) => {
      await away();
      return stub.free(token);
    },
    night: async (token: string) => {
      await away();
      return stub.enterNight(token, Date.now() + 60 * minute);
    },
    inside,
    idle: () => inside((places) => places.idle()),
    stored: () =>
      inside(
        (_, storage) =>
          storage.kv.get<{ asked?: { at: number } }>("heard")?.asked?.at,
      ),
  };
}
const own = { place: "own", package: current };
const container = { place: "container" };
const wait = { place: "wait" };

describe("choosing where a job is read", () => {
  it("gives one of two waiting jobs to the one place", async () => {
    const c = newCoordinator();
    expect(await c.ask()).toEqual({ package: current });
    expect(await c.choose("first")).toEqual(own);
    // 75 minutes of film are more than 45 to wait for.
    expect(await c.choose("second")).toEqual(container);
    expect(await c.choose("first")).toEqual(own);
    expect(await c.ask()).toEqual({ package: current, runner: "first" });
  });

  it.each([
    [90, own],
    [91, container],
  ])("counts an ask that is %i seconds old as that", async (age, choice) => {
    const c = newCoordinator();
    await c.ask();
    pass(age);
    expect(await c.choose("job")).toEqual(choice);
  });

  it.each([
    ["busy", current],
    ["paused", current],
    ["free", other],
    ["free", null],
  ] as const)(
    "keeps no job for a place that is %s with %s",
    async (state, has) => {
      const c = newCoordinator();
      await c.ask();
      expect(await c.ask(state, has)).toEqual({ package: current });
      expect(await c.choose("job")).toEqual(container);
    },
  );

  it("names the runner only to a place that can take the job now", async () => {
    const c = newCoordinator();
    await c.ask();
    await c.choose("job");
    for (const [state, has] of [
      ["busy", current],
      ["paused", current],
      ["free", other],
    ] as const)
      expect(await c.ask(state, has)).toEqual({
        package: current,
        holder: "job",
      });
    expect(await c.ask()).toEqual({ package: current, runner: "job" });
  });

  it("sends a job to the container when nothing has asked", async () => {
    const c = newCoordinator();
    expect(await c.choose("job")).toEqual(container);
    await c.ask();
    // Told once: it began there.
    expect(await c.choose("job")).toEqual(container);
    expect(await c.ask()).toEqual({ package: current });
  });

  it.each([
    ["uploaded", { request: { recording: "recording", feeds: ["upload"] } }],
    ["without a recording", { request: { feeds: [] } }],
    [
      "read before",
      { request: { recording: "recording", feeds: [] }, previous: "job" },
    ],
  ])("never lets a film %s leave the container", async (_, job) => {
    const c = newCoordinator();
    await c.ask();
    expect(await c.choose("job", job as unknown as Job)).toEqual(container);
    expect(await c.choose("next")).toEqual(own);
  });

  it("frees the place of a job whose place fell silent, and does not give it back", async () => {
    const c = newCoordinator();
    await c.ask();
    await c.choose("silent");
    pass(6 * 60);
    await c.free("silent");
    expect(await c.choose("silent")).toEqual(container);
    expect(await c.choose("late")).toEqual(wait);
    pass(91);
    expect(await c.choose("late")).toEqual(container);
    await c.ask();
    expect(await c.choose("silent")).toEqual(container);
    expect(await c.choose("next")).toEqual(own);
  });

  it("keeps the choice over a restart", async () => {
    const c = forgetful();
    await c.ask();
    await c.choose("job");
    expect(await c.choose("job")).toEqual(own);
    expect(await c.ask()).toEqual({ package: current, runner: "job" });
  });

  it.each([
    [90, own],
    [91, container],
  ])(
    "keeps an ask that is %i seconds old as that over a restart",
    async (age, choice) => {
      const c = forgetful();
      await c.ask();
      pass(age);
      expect(await c.idle()).toBe(choice === own);
      expect(await c.choose("job")).toEqual(choice);
    },
  );

  it("forgets an ask that was made for another package", async () => {
    const c = forgetful();
    await c.ask();
    await c.inside((_, storage) => {
      const released = new Places(storage, other);
      expect(released.idle()).toBe(false);
      expect(
        released.choose("job", recording, Date.now() + 360 * minute),
      ).toEqual(container);
    });
  });

  it("keeps the ask that took a job forgotten over a restart", async () => {
    const c = forgetful();
    await c.ask();
    await c.choose("first");
    await c.ask();
    await c.free("first");
    expect(await c.idle()).toBe(false);
    // Let go a moment ago: a job waits for it, and no longer than that.
    expect(await c.choose("second")).toEqual(wait);
    pass(91);
    expect(await c.choose("second")).toEqual(container);
  });

  it("still knows after a restart that the place is paused", async () => {
    const c = forgetful();
    await c.ask();
    await c.choose("first", film(30));
    expect(await c.choose("second")).toEqual(wait);
    await c.ask("paused");
    expect(await c.choose("second")).toEqual(container);
  });

  it("gives a night its place after a restart, and a job that it waits", async () => {
    const c = forgetful();
    await c.ask();
    expect(await c.night("night")).toBe(true);
    await c.inside((places) => places.yielding());
    pass(91);
    await c.inside((places) => places.yielding());
    expect(await c.choose("job")).toEqual(wait);
    await c.inside((places) => places.yielded(true));
    expect(await c.idle()).toBe(true);
    expect(await c.choose("job")).toEqual(own);
  });

  it("waits for nothing once the run of the night was not there", async () => {
    const c = forgetful();
    await c.inside((places) => places.yielding());
    await c.inside((places) => places.yielded(false));
    expect(await c.choose("job")).toEqual(container);
  });

  it("stores a question that says nothing new only after 20 seconds", async () => {
    const c = forgetful();
    await c.ask();
    const first = await c.stored();
    pass(15);
    await c.ask();
    expect(await c.stored()).toBe(first);
    pass(5);
    await c.ask();
    expect(await c.stored()).toBe(Date.now());
    pass(1);
    await c.ask("busy");
    expect(await c.stored()).toBe(Date.now());
  });

  it("counts a stored time that is ahead of the clock as none", async () => {
    const c = forgetful();
    await c.inside((places) => places.yielding());
    expect(await c.choose("job")).toEqual(wait);
    pass(-60);
    expect(await c.inside((places) => places.awaited())).toBe(false);
    expect(await c.choose("job")).toEqual(container);
    await c.ask();
    pass(-60);
    expect(await c.idle()).toBe(false);
    expect(await c.choose("next")).toEqual(container);
    // The next question is stored again, and the place is there.
    await c.ask();
    expect(await c.stored()).toBe(Date.now());
    expect(await c.idle()).toBe(true);
  });

  it("frees a place twice without taking it from the next job", async () => {
    const c = newCoordinator();
    await c.ask();
    await c.choose("first");
    await c.free("first");
    await c.ask();
    await c.choose("second");
    await c.free("first");
    expect(await c.ask()).toEqual({ package: current, runner: "second" });
    expect(await c.choose("third")).toEqual(container);
  });

  it("frees the place with the job's end and after its time", async () => {
    const c = newCoordinator();
    await c.ask();
    await c.choose("ended");
    await c.release("ended");
    expect(await c.choose("ended")).toEqual(container);
    await c.ask();
    expect(await c.choose("next")).toEqual(own);
    pass(360 * 60);
    expect(await c.ask()).toEqual({ package: current });
    expect(await c.choose("after")).toEqual(own);
  });

  it("stores nothing for a job that ended or whose time is wrong", async () => {
    const c = newCoordinator();
    await c.release("dead");
    await c.ask();
    expect(await c.choose("dead")).toEqual(container);
    for (const until of [
      Date.now(),
      Date.now() + 361 * minute,
      Date.now() + 300.5 * minute + 0.5,
    ])
      expect(await c.choose("job", recording, until)).toEqual(container);
    expect(await c.rows()).toEqual([]);
    expect(await c.choose("job")).toEqual(own);
  });

  it.each([
    [301.5, own],
    [301, container],
  ])("gives own with %d minutes left as that", async (left, choice) => {
    const c = newCoordinator();
    await c.ask();
    expect(
      await c.choose("job", recording, Date.now() + left * minute),
    ).toEqual(choice);
  });

  it("forgets the ask that took a job", async () => {
    const c = newCoordinator();
    await c.ask();
    await c.choose("first");
    await c.ask();
    await c.free("first");
    pass(91);
    expect(await c.choose("second")).toEqual(container);
  });

  it("waits while the game at own has at most 45 minutes left", async () => {
    const c = newCoordinator();
    await c.ask();
    // 75 minutes of film take 48 and three quarters.
    await c.choose("first");
    expect(await c.choose("early")).toEqual(container);
    pass(4 * 60);
    expect(await c.choose("second")).toEqual(wait);
    expect(await c.rows()).toEqual(["first", "early"]);
    // Not stored: asked again it may get another answer.
    await c.free("first");
    await c.ask();
    expect(await c.choose("second")).toEqual(own);
  });

  it("waits only while the container could still read after it", async () => {
    const c = newCoordinator();
    await c.ask();
    await c.choose("first", film(60));
    // 39 minutes left, then the hand-over, 120 at own and 180 at the container.
    const at = (left: number) => Date.now() + left * minute;
    expect(await c.choose("second", recording, at(340.5))).toEqual(wait);
    expect(await c.choose("third", recording, at(340))).toEqual(container);
  });

  it("stops waiting for a game 10 minutes over, also with no free", async () => {
    const c = newCoordinator();
    await c.ask();
    // Expected after 48 and three quarters; its runner never calls free.
    await c.choose("first");
    pass(58.75 * 60);
    expect(await c.choose("second")).toEqual(wait);
    pass(1);
    expect(await c.choose("second")).toEqual(container);
  });

  it("does not wait for a paused place", async () => {
    const c = newCoordinator();
    await c.ask();
    await c.choose("first", film(30));
    expect(await c.choose("second")).toEqual(wait);
    await c.ask("paused");
    expect(await c.choose("second")).toEqual(container);
  });
});

describe("the door for work", () => {
  const key = "k".repeat(43);
  const hash = sha256Hex(new TextEncoder().encode(key));
  const runners: string[] = [];
  const handed = { lease: "lease", pass: "pass", until: 1 };
  beforeEach(() => {
    Object.assign(HoneRunner.prototype, {
      hand(this: { ctx: DurableObjectState }) {
        runners.push(this.ctx.id.toString());
        return handed;
      },
      drop: () => false,
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(HoneRunner.prototype, "hand");
    Reflect.deleteProperty(HoneRunner.prototype, "drop");
    runners.length = 0;
  });
  const coordinator = () => env.HONE_COORDINATOR.getByName("installation");
  const question = JSON.stringify({
    protocol: filmProtocol,
    state: "free",
    package: current,
    report: said.good[0],
  });
  const send = (keyHash: string) =>
    worker.fetch(
      new Request("https://sharpen.here/api/film/work", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Length": String(question.length),
        },
        body: question,
      }),
      { ...env, HONE_OWN_KEY_HASH: keyHash } as typeof env,
      createExecutionContext(),
    ) as Promise<Response>;
  const choose = (token: string) =>
    coordinator().choose(token, recording, Date.now() + 360 * minute);

  it("is shut without a key, and every job goes to the container", async () => {
    expect((await send("")).status).toBe(404);
    expect(await choose("job")).toEqual(container);
  });

  it("hands the waiting runner's lease to the place", async () => {
    const first = await send(hash);
    expect(first.status).toBe(204);
    expect(first.headers.get("X-Package")).toBe(current);
    const token = env.HONE_RUNNERS.newUniqueId().toString();
    expect(await choose(token)).toEqual(own);
    expect(await (await send(hash)).json()).toEqual(handed);
    expect(runners).toEqual([token]);
  });
});
