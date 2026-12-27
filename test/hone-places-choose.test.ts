import {
  env as bindings,
  createExecutionContext,
  evictDurableObject,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import worker from "../src/index";
import { sha256Hex } from "../src/sha256";
import { filmProtocol } from "../src/team/coaching/budget-pricing";
import type { Choosing } from "../src/team/coaching/places/choose";
import type { WorkState } from "../src/team/coaching/places/doors";
import { HoneRunner } from "../src/team/coaching/runner";

const env = bindings as unknown as Env;
const current = env.HONE_PACKAGE;
const other = "b".repeat(64);
const minute = 60_000;
type Job = Parameters<Choosing["choose"]>[1];
const recording = {
  request: { recording: "recording", feeds: [] },
} as unknown as Job;
const pass = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);

function newCoordinator() {
  const stub = env.HONE_COORDINATOR.getByName(crypto.randomUUID());
  const deadline = () => Date.now() + 60 * minute;
  return {
    ask: (state: WorkState = "free", has: string | null = current) =>
      stub.work({ state, package: has }),
    choose: (token: string, job = recording) =>
      stub.choose(token, job, deadline()),
    free: (token: string) => stub.free(token),
    release: (token: string) => stub.release(token, null, true),
    restart: () => evictDurableObject(stub),
  };
}
const own = { place: "own", package: current };
const container = { place: "container" };

describe("choosing where a job is read", () => {
  it("gives one of two waiting jobs to the one place", async () => {
    const c = newCoordinator();
    expect(await c.ask()).toEqual({ package: current });
    expect(await c.choose("first")).toEqual(own);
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
      expect(await c.ask(state, has)).toEqual({ package: current });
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
    expect(await c.choose("late")).toEqual(container);
    await c.ask();
    expect(await c.choose("silent")).toEqual(container);
    expect(await c.choose("next")).toEqual(own);
  });

  it("keeps the choice over a restart and forgets the last ask", async () => {
    const c = newCoordinator();
    await c.ask();
    await c.choose("job");
    await c.restart();
    expect(await c.choose("job")).toEqual(own);
    expect(await c.ask()).toEqual({ package: current, runner: "job" });
    await c.free("job");
    await c.restart();
    expect(await c.choose("next")).toEqual(container);
  });

  it("frees a place twice without taking it from the next job", async () => {
    const c = newCoordinator();
    await c.ask();
    await c.choose("first");
    await c.free("first");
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
    expect(await c.choose("next")).toEqual(own);
    pass(60 * 60);
    expect(await c.ask()).toEqual({ package: current });
    expect(await c.choose("after")).toEqual(own);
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
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(HoneRunner.prototype, "hand");
    runners.length = 0;
  });
  const coordinator = () => env.HONE_COORDINATOR.getByName("installation");
  const send = (keyHash: string) =>
    worker.fetch(
      new Request("https://sharpen.here/api/film/work", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Length": String(
            JSON.stringify({
              protocol: filmProtocol,
              state: "free",
              package: current,
            }).length,
          ),
        },
        body: JSON.stringify({
          protocol: filmProtocol,
          state: "free",
          package: current,
        }),
      }),
      { ...env, HONE_OWN_KEY_HASH: keyHash } as typeof env,
      createExecutionContext(),
    ) as Promise<Response>;
  const choose = (token: string) =>
    coordinator().choose(token, recording, Date.now() + 60 * minute);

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
