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
import type { Leases } from "../src/team/coaching/places/lease";
import type { Learned } from "../src/team/coaching/places/machine";
import { HoneRunner } from "../src/team/coaching/runner";
import said from "./fixtures/places-report.json";
import { expectLogs } from "./setup";

const env = bindings as unknown as Env;
const { hand, drop } = HoneRunner.prototype;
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
  beforeEach(async () => {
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
  const ask = async (
    state = "free",
    courier = 2,
    has = current,
    more: object = {},
  ) => {
    const body = JSON.stringify({
      protocol: filmProtocol,
      state,
      package: has,
      report: { ...(said.good[0] as object), courier, ...more },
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

  const bodies = async () => {
    const token = runner();
    const until = Date.now() + 3 * hour;
    expect(await coordinator().enterBody(token, until)).toBe(true);
    return { token, place: await coordinator().chooseBody(token) };
  };

  it("gives way to the skeletons of a new film, whose lease comes once it is free", async () => {
    expect(await ask("spare", 3)).toEqual(spare);
    const { token, place } = await bodies();
    expect(place).toBe("own");
    // Told nothing to do for the store, the courier ends its work as "busy": a cut, and no try of the film.
    expect(await ask("spare", 3)).toEqual(none);
    expect(leased).toEqual([]);
    expect(await ask("free", 3)).toMatchObject({ status: 200, spare: null });
    expect(leased).toEqual([token]);
    await coordinator().leaveBody(token);
    expect(await ask("spare", 3)).toEqual(spare);
  });

  it("gives a film that is read again up for skeletons, and a review comes before both", async () => {
    await ask("free", 3);
    const film = runner();
    expect(await coordinator().enterNight(film, morning)).toBe(true);
    const { token, place } = await bodies();
    expect(place).toBe("own");
    expect(await coordinator().enterNight(film, morning)).toBe(false);
    const review = runner();
    Object.assign(HoneRunner.prototype, { yieldBody: () => true });
    expect(await choose(review)).toMatchObject({ place: "own" });
    Reflect.deleteProperty(HoneRunner.prototype, "yieldBody");
    await ask("free", 3);
    expect(leased).toEqual([review]);
    expect(await coordinator().chooseBody(token)).toBe("wait");
  });

  it("lets a review wait for the place that skeletons just gave back", async () => {
    await ask("free", 3);
    const { token, place } = await bodies();
    expect(place).toBe("own");
    expect((await ask("free", 3)).status).toBe(200);
    // The try begins again, for the container.
    const until = Date.now() + 3 * hour;
    expect(await coordinator().enterBody(token, until)).toBe(true);
    const review = runner();
    expect(await choose(review)).toEqual({ place: "wait" });
    await ask("free", 3);
    expect(await choose(review)).toMatchObject({ place: "own" });
  });

  it("has no skeletons for a courier of version 2, nor under the word none", async () => {
    await ask("free", 2);
    const { token, place } = await bodies();
    expect(place).toBe("container");
    await coordinator().leaveBody(token);
    await ask("free", 3);
    await word("games");
    const games = await bodies();
    expect(games.place).toBe("own");
    expect((await ask("free", 3)).status).toBe(200);
    // An older courier in its stead is not handed them.
    expect(await ask("free", 2)).toEqual(none);
    await coordinator().leaveBody(games.token);
    await word("none");
    expect((await bodies()).place).toBe("container");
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

  // As in production: the object leaves memory between two of the courier's questions.
  const fresh = async (state = "spare") => {
    // Only a running object can be evicted.
    await runInDurableObject(coordinator(), () => {});
    await evictDurableObject(coordinator());
    return ask(state);
  };

  it("is told all night to an object that keeps leaving memory, and a game goes first", async () => {
    vi.setSystemTime(Date.parse("2100-01-05T01:00:00-08:00"));
    const token = runner();
    for (let n = 0; n < 36; n++) {
      expect(await fresh()).toEqual(spare);
      if (n === 12) {
        await evictDurableObject(coordinator());
        expect(await choose(token)).toEqual({ place: "own", package: current });
        expect(await fresh()).toEqual(none);
        expect(leased).toEqual([]);
        expect(await fresh("free")).toEqual({ status: 200, spare: null });
        expect(leased).toEqual([token]);
        await coordinator().free(token);
      }
      later(10 * minute);
    }
    expect(await fresh()).toEqual(none);
  });

  it("says nothing after a restart in the middle of an offer", async () => {
    await ask();
    const first = runner();
    await choose(first);
    later(4 * minute);
    expect(await choose(runner())).toEqual({ place: "wait" });
    await coordinator().free(first);
    // The second has not asked again, and nothing of it is in memory.
    expect(await fresh()).toEqual(none);
    later(90_000);
    expect(await fresh()).toEqual(none);
    later(1000);
    expect(await fresh()).toEqual(spare);
  });

  it("does not end a begun game over a late `spare` question", async () => {
    Object.assign(HoneRunner.prototype, { hand, drop });
    await ask("spare");
    const id = env.HONE_RUNNERS.newUniqueId();
    const token = id.toString();
    await choose(token);
    const leases = <T>(run: (leases: Leases) => T | Promise<T>) =>
      runInDurableObject(env.HONE_RUNNERS.get(id), (instance) =>
        run((instance as unknown as { leases: Leases }).leases),
      );
    const given = await leases(async (all) => {
      await all.open(
        "own",
        job as unknown as Parameters<Leases["open"]>[1],
        { package: current, deadline: Date.now() + 360 * minute },
        () => {},
      );
      return all.hand("own");
    });
    const body = JSON.stringify({
      protocol: filmProtocol,
      asks: 1,
      package: current,
      program: "a".repeat(32),
      walls: true,
    });
    const begun = (await worker.fetch(
      new Request(
        `https://sharpen.here/api/film/leases/${given?.lease}/begin`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${given?.pass}`,
            "Content-Length": String(body.length),
          },
          body,
        },
      ),
      { ...env, HONE_OWN_KEY_HASH: hash } as typeof env,
      createExecutionContext(),
    )) as Response;
    expect(begun.status).toBe(200);
    const ended = () =>
      runInDurableObject(
        env.HONE_RUNNERS.get(id),
        (_, { storage }) =>
          storage.kv.get<{ ended?: { why: string } }[]>("leases")?.[0]?.ended
            ?.why,
      );
    expect(await ask("spare")).toEqual(none);
    expect(await ended()).toBeUndefined();
    // The same question as `free` is the place come back from being down.
    await ask();
    expect(await ended()).toBe("silent");
  });

  const learned: Learned = {
    night: {
      until: morning - day,
      films: 6,
      gaveWay: 2,
      teaching: [{ part: "numbers", done: 1500, of: 1500 }],
    },
    exceptions: [{ what: "back", part: "numbers", bar: null }],
    stuck: null,
    why: "no_film",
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
    // The second run sends what the first one found.
    await runDurableObjectAlarm(coordinator());
    await runDurableObjectAlarm(coordinator());
  };

  it("gives the operator what the store says, apart from the machine", async () => {
    await ask();
    expect(await coordinator().learned()).toBeUndefined();
    await store(async () => learned);
    expect(await coordinator().learned()).toEqual(learned);
    expectLogs("film_learning_failed");
    await store(async () => {
      throw new Error("down");
    });
    // What it last said stays.
    expect(await coordinator().learned()).toEqual(learned);
  });

  it("waits a second for a slow store, and holds nothing else back", async () => {
    await ask();
    await store(() => new Promise<Learned>(() => {}));
    expectLogs("film_learning_failed");
    await coordinator().lost();
    later(day);
    await ask();
    await runDurableObjectAlarm(coordinator());
    expect(sent.join()).toContain("A film job ended early");
    expect(await coordinator().learned()).toBeUndefined();
  });

  it("keeps an answer that comes after the second", async () => {
    await ask();
    let answer = (_: Learned) => {};
    await store(
      () =>
        new Promise<Learned>((resolve) => {
          answer = resolve;
        }),
    );
    expectLogs("film_learning_failed");
    expect(await coordinator().learned()).toBeUndefined();
    await runInDurableObject(coordinator(), () => answer(learned));
    await store(() => new Promise<Learned>(() => {}));
    expect(await coordinator().learned()).toEqual(learned);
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

  it("still tells of a program that hangs after the store's message", async () => {
    await store(async () => ({ ...learned, stuck: Date.now() - 8 * day }));
    await ask();
    await nextDay();
    expect(messages()).toHaveLength(1);
    await ask("free", 2, current, {
      last: { film: 75, took: 60, others: 0, ended: "stuck" },
    });
    expect(
      (await coordinator().machine()).failures.map(({ what }) => what),
    ).toContain("short");
  });

  it("leaves no alarm in the past while it knows no origin for a link", async () => {
    await coordinator().lost();
    const alarm = await runInDurableObject(coordinator(), (_, { storage }) =>
      storage.getAlarm(),
    );
    expect(alarm ?? Number.POSITIVE_INFINITY).toBeGreaterThan(Date.now());
    // It goes out once the machine has said where it asks.
    await ask();
    await runDurableObjectAlarm(coordinator());
    expect(sent.join()).toContain("A film job ended early");
  });

  it("waits 7 days between two messages, though the wait seems another one", async () => {
    let stuck = Date.now() - 8 * day;
    await store(async () => ({ ...learned, stuck }));
    await ask();
    await nextDay();
    expect(messages()).toHaveLength(1);
    // The oldest film that waited was taken away.
    stuck += 1;
    for (let n = 0; n < 6; n++) await nextDay();
    expect(messages()).toHaveLength(1);
    await nextDay();
    await nextDay();
    expect(messages()).toHaveLength(2);
  });
});
