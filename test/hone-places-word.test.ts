import {
  env as bindings,
  createExecutionContext,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import worker from "../src/index";
import { sha256Hex } from "../src/sha256";
import { filmProtocol } from "../src/team/coaching/budget-pricing";
import type { Choosing } from "../src/team/coaching/places/choose";
import { limits, reportOf } from "../src/team/coaching/places/report";
import { HoneRunner } from "../src/team/coaching/runner";
import said from "./fixtures/places-report.json";

const env = bindings as unknown as Env;
const current = env.HONE_PACKAGE;
const keys = ["k", "n", "f"].map((letter) => letter.repeat(43));
const hashes = keys.map((key) => sha256Hex(new TextEncoder().encode(key)));
const good = said.good[0] as object;
const job = {
  request: { recording: "recording", feeds: [] },
  startsAt: 0,
  endsAt: 75 * 60,
} as unknown as Parameters<Choosing["choose"]>[1];

describe("what the courier says and hears", () => {
  const sent: { url: string; body: string }[] = [];
  const dropped: boolean[] = [];
  let handedOut = false;
  beforeEach(() => {
    sent.length = dropped.length = 0;
    handedOut = false;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      sent.push({ url: String(url), body: String(init?.body) });
      return Response.json({ id: "channel" });
    });
    Object.assign(HoneRunner.prototype, {
      hand() {
        handedOut = true;
        return { lease: "lease", pass: "pass", until: 1 };
      },
      drop(_: "own", offered = false) {
        if (!handedOut && !offered) return false;
        handedOut = false;
        dropped.push(offered);
        return true;
      },
    });
  });
  afterEach(async () => {
    Reflect.deleteProperty(HoneRunner.prototype, "hand");
    Reflect.deleteProperty(HoneRunner.prototype, "drop");
    vi.unstubAllGlobals();
    vi.useRealTimers();
    await runInDurableObject(coordinator(), (_, { storage }) =>
      storage.deleteAll(),
    );
  });
  const coordinator = () => env.HONE_COORDINATOR.getByName("installation");
  const ask = (
    report: unknown = good,
    key = keys[0] as string,
    kept = hashes[0],
  ) => {
    const body = JSON.stringify({
      protocol: filmProtocol,
      state: "free",
      package: current,
      report,
    });
    return worker.fetch(
      new Request("https://sharpen.here/api/film/work", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Length": String(body.length),
        },
        body,
      }),
      {
        ...env,
        HONE_OWN_KEY_HASH: kept,
      } as typeof env,
      createExecutionContext(),
    ) as Promise<Response>;
  };
  const queue = () =>
    coordinator().choose(
      env.HONE_RUNNERS.newUniqueId().toString(),
      job,
      Date.now() + 360 * 60_000,
    );
  const told = async () =>
    (await coordinator().machine()).failures.map(({ what }) => what);

  it("takes the fixture's numbers and refuses all else", () => {
    expect(limits).toEqual(said.limits);
    for (const report of said.good) expect(reportOf(report)).toEqual(report);
    for (const report of said.bad) expect(reportOf(report)).toBeNull();
  });

  it("opens to two keys while one is changed, and keeps the newest numbers", async () => {
    const both = `${hashes[0]} ${hashes[1]}`;
    expect((await ask(good, keys[0], both)).status).toBe(204);
    expect((await ask(good, keys[1], both)).status).toBe(204);
    expect((await ask(good, keys[2], both)).status).toBe(404);
    expect((await ask({ ...good, why: "Rink 2" })).status).toBe(400);
    expect(await coordinator().machine()).toMatchObject({
      word: "all",
      tooOld: false,
      last: { state: "free", report: good },
    });
  });

  it("tells a courier that is too old, and gives it no game", async () => {
    await ask();
    expect(await queue()).toMatchObject({ place: "own" });
    const answer = await ask({ courier: 0, shape: "older" });
    expect(answer.status).toBe(426);
    expect(handedOut).toBe(false);
    expect(await queue()).toEqual({ place: "container" });
    expect((await coordinator().machine()).tooOld).toBe(true);
  });

  it("says the stop word, and ends a game being read under none", async () => {
    await ask();
    await queue();
    expect((await ask()).status).toBe(200);
    await coordinator().setStopWord("games");
    expect(dropped).toEqual([]);
    await coordinator().setStopWord("none");
    expect(dropped).toEqual([true]);
    const answer = await ask();
    expect([answer.status, answer.headers.get("X-Word")]).toEqual([
      204,
      "none",
    ]);
    expect(await queue()).toEqual({ place: "container" });
    expect(await told()).toEqual([]);
  });

  it("ends a lease at a question for work, and tells the operator once an hour", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await ask();
    await queue();
    await ask();
    expect((await ask()).status).toBe(204);
    expect(dropped).toEqual([false]);
    expect(await told()).toEqual(["lease"]);
    const posts = sent.filter(({ url }) => url.endsWith("/messages"));
    expect(posts.length).toBeGreaterThan(0);
    expect(posts[0]?.body).toContain(
      "https://frontoffice.sharpen.here/platform",
    );
  });

  it("tells of walls, film left and 12 hours away, each once an hour", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const bad = { ...good, why: "walls", left: true };
    await ask(bad);
    await ask(bad);
    expect(await told()).toEqual(["walls", "film"]);
    vi.setSystemTime(Date.now() + 3600_000);
    await ask(bad);
    expect(await told()).toEqual(["walls", "film", "walls", "film"]);
    vi.setSystemTime(Date.now() + 12 * 3600_000);
    await runDurableObjectAlarm(coordinator());
    expect((await told()).at(-1)).toBe("away");
  });
});
