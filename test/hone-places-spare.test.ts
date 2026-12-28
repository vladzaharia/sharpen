import {
  env as bindings,
  createExecutionContext,
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import worker from "../src/index";
import { sha256Hex } from "../src/sha256";
import { filmProtocol } from "../src/team/coaching/budget-pricing";
import type { Choosing } from "../src/team/coaching/places/choose";
import type { Learned } from "../src/team/coaching/places/machine";
import { HoneRunner } from "../src/team/coaching/runner";
import said from "./fixtures/places-report.json";
import { expectLogs } from "./setup";

const env = bindings as unknown as Env;
const current = env.HONE_PACKAGE;
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const key = "k".repeat(43);
const hash = sha256Hex(new TextEncoder().encode(key));
const job = {
  request: { recording: "recording", feeds: [] },
  startsAt: 0,
  endsAt: 75 * 60,
} as unknown as Parameters<Choosing["choose"]>[1];
// 3 AM in Los Angeles, far ahead so that no alarm comes by itself; the night ends at 7.
const night = Date.parse("2100-01-05T03:00:00-08:00");
const morning = Date.parse("2100-01-05T07:00:00-08:00");
const handed = { lease: "lease", pass: "pass", until: 1 };

describe("spare time for the learning store", () => {
  const leased: string[] = [];
  const sent: string[] = [];
  beforeEach(() => {
    leased.length = sent.length = 0;
    vi.useFakeTimers({ toFake: ["Date"], now: night });
    vi.stubGlobal("fetch", async (_: string, init?: RequestInit) => {
      sent.push(String(init?.body));
      return Response.json({ id: "channel" });
    });
    Object.assign(HoneRunner.prototype, {
      hand(this: { ctx: DurableObjectState }) {
        leased.push(this.ctx.id.toString());
        return handed;
      },
      drop: () => false,
      yieldAgain: () => true,
    });
  });
  afterEach(async () => {
    for (const name of ["hand", "drop", "yieldAgain"])
      Reflect.deleteProperty(HoneRunner.prototype, name);
    vi.unstubAllGlobals();
    vi.useRealTimers();
    await runInDurableObject(coordinator(), async (instance, { storage }) => {
      Reflect.deleteProperty(
        (instance as unknown as Inside).env,
        "HONE_LEARNING",
      );
      await storage.deleteAlarm();
      await storage.deleteAll();
    });
    await evictDurableObject(coordinator());
  });
  type Inside = { env: Env };
  const coordinator = () => env.HONE_COORDINATOR.getByName("installation");
  const runner = () => env.HONE_RUNNERS.newUniqueId().toString();
  const ask = async (state = "free", courier = 2, has = current) => {
    const body = JSON.stringify({
      protocol: filmProtocol,
      state,
      package: has,
      report: { ...(said.good[0] as object), courier },
    });
    const answer = (await worker.fetch(
      new Request("https://sharpen.here/api/film/work", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Length": String(body.length),
        },
        body,
      }),
      { ...env, HONE_OWN_KEY_HASH: hash } as typeof env,
      createExecutionContext(),
    )) as Response;
    return {
      status: answer.status,
      spare: answer.headers.get("X-Spare"),
    };
  };
  const spare = { status: 204, spare: String(morning) };
  const none = { status: 204, spare: null };
  const choose = (token: string) =>
    coordinator().choose(token, job, Date.now() + 360 * minute);
  const word = async (to: "all" | "games" | "none") =>
    coordinator().setStopWord(
      to,
      (await coordinator().machine()).word,
      "100000000000000900",
    );
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

  it("is told at night to a courier of version 2, free or spare, over and over", async () => {
    expect(await ask()).toEqual(spare);
    expect(await ask("spare")).toEqual(spare);
    expect(await ask("spare")).toEqual(spare);
    expect((await coordinator().machine()).last?.state).toBe("spare");
  });

  it("leaves a courier of version 1 as it was", async () => {
    expect(await ask("free", 1)).toEqual(none);
    expect((await ask("spare", 1)).status).toBe(400);
    const token = runner();
    expect(await choose(token)).toEqual({ place: "own", package: current });
    expect((await ask("free", 1)).status).toBe(200);
  });

  it.each([
    ["2100-01-05T00:59:59-08:00", null],
    ["2100-01-05T01:00:00-08:00", morning],
    ["2100-01-05T06:59:59-08:00", morning],
    ["2100-01-05T07:00:00-08:00", null],
    ["2100-01-05T13:00:00-08:00", null],
  ])("at %s says until %s", async (at, until) => {
    vi.setSystemTime(Date.parse(at));
    expect((await ask("spare")).spare).toBe(until && String(until));
  });

  it("ends with a stop word", async () => {
    await ask("spare");
    for (const to of ["games", "none"] as const) {
      await word(to);
      expect(await ask("spare")).toEqual(none);
    }
    await word("all");
    expect(await ask("spare")).toEqual(spare);
  });

  it("gives a game that arrives the place, and the lease once it is free", async () => {
    await ask("spare");
    const token = runner();
    expect(await choose(token)).toEqual({ place: "own", package: current });
    // Never to `spare`, however often it asks.
    expect(await ask("spare")).toEqual(none);
    expect(await ask("spare")).toEqual(none);
    expect(leased).toEqual([]);
    expect(await ask()).toEqual({ status: 200, spare: null });
    expect(leased).toEqual([token]);
  });

  it("says nothing while a job waits for the place", async () => {
    await ask();
    const first = runner();
    await choose(first);
    later(4 * minute);
    const second = runner();
    expect(await choose(second)).toEqual({ place: "wait" });
    await coordinator().free(first);
    // The second has not asked again yet.
    expect(await ask()).toEqual(none);
    expect(await choose(second)).toEqual({ place: "own", package: current });
    await coordinator().free(second);
    later(91_000);
    expect(await ask()).toEqual(spare);
  });

  it("lets the night reading take a spare place, and says nothing while it runs", async () => {
    await ask("spare");
    const token = runner();
    expect(await coordinator().enterNight(token, morning)).toBe(true);
    expect(await ask("spare")).toEqual(none);
    expect(leased).toEqual([]);
    expect((await ask()).status).toBe(200);
    expect(leased).toEqual([token]);
    await coordinator().leaveNight(token);
    expect(await ask("spare")).toEqual(spare);
  });

  it("keeps a game's place over a restart of the object", async () => {
    await ask("spare");
    const token = runner();
    await choose(token);
    await evictDurableObject(coordinator());
    expect(await ask("spare")).toEqual(none);
    expect((await ask()).status).toBe(200);
    await coordinator().free(token);
    await evictDurableObject(coordinator());
    expect(await ask("spare")).toEqual(spare);
  });

  const learned: Learned = {
    night: {
      films: 6,
      gaveWay: 2,
      teaching: [{ part: "numbers", done: 1500, of: 1500 }],
    },
    exceptions: [{ what: "review", part: "numbers" }],
    stuck: null,
  };
  const store = (now: () => Promise<Learned>) =>
    runInDurableObject(coordinator(), (instance) => {
      (instance as unknown as Inside).env.HONE_LEARNING = {
        now,
      } as unknown as Env["HONE_LEARNING"];
    });
  const messages = () =>
    sent.filter((body) => body.includes("No teaching for 7 days."));
  const nextDay = async () => {
    later(day);
    await ask("spare");
    await runDurableObjectAlarm(coordinator());
  };

  it("gives the operator what the store says, and nothing when it fails", async () => {
    await ask();
    expect(await coordinator().machine()).not.toHaveProperty("learned");
    await store(async () => learned);
    expect((await coordinator().machine()).learned).toEqual(learned);
    expectLogs("film_learning_failed");
    await store(async () => {
      throw new Error("down");
    });
    expect(await coordinator().machine()).not.toHaveProperty("learned");
  });

  it("tells once after 7 days with work waiting and none done", async () => {
    let stuck: number | null = null;
    await store(async () => ({ ...learned, stuck }));
    // Nothing waits: nothing to tell.
    for (let n = 0; n < 9; n++) await nextDay();
    expect(messages()).toEqual([]);
    stuck = Date.now();
    for (let n = 0; n < 6; n++) await nextDay();
    expect(messages()).toEqual([]);
    for (let n = 0; n < 9; n++) await nextDay();
    expect(messages()).toHaveLength(1);
    expect(
      (await coordinator().machine()).failures.map(({ what }) => what),
    ).toEqual(["learning"]);
  });
});
