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
import {
  limits,
  reportOf,
  spareCourier,
} from "../src/team/coaching/places/report";
import { HoneRunner } from "../src/team/coaching/runner";
import said from "./fixtures/places-report.json";
import { expectLogs } from "./setup";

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
  let begun = false;
  beforeEach(() => {
    sent.length = dropped.length = 0;
    // Far ahead, so that no alarm comes by itself.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2100, 0) });
    handedOut = false;
    begun = true;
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
        if (!(handedOut && begun) && !offered) return false;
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
    more: object = {},
  ) => {
    const body = JSON.stringify({
      protocol: filmProtocol,
      state: "free",
      package: current,
      report,
      ...more,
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
  const deliver = () => runDurableObjectAlarm(coordinator());
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
  const alarmIn = () =>
    runInDurableObject(coordinator(), async (_, { storage }) => {
      const at = await storage.getAlarm();
      return at === null ? null : (at - Date.now()) / 60_000;
    });
  const set = async (word: "all" | "games" | "none") =>
    coordinator().setStopWord(
      word,
      (await coordinator().machine()).word,
      "100000000000000900",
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
    expect(await coordinator().machine()).toMatchObject({
      word: "all",
      tooOld: false,
      last: { state: "free", report: good },
    });
  });

  it("refuses the old key an hour after the new one is first used", async () => {
    const both = `${hashes[0]} ${hashes[1]}`;
    await ask(good, keys[0], both);
    vi.setSystemTime(Date.now() + 5 * 3600_000);
    await ask(good, keys[1], both);
    vi.setSystemTime(Date.now() + 3600_000 - 1);
    expect((await ask(good, keys[0], both)).status).toBe(204);
    vi.setSystemTime(Date.now() + 1);
    expect((await ask(good, keys[0], both)).status).toBe(404);
    expect((await ask(good, keys[1], both)).status).toBe(204);
  });

  it("takes the order of the list for which key is new", async () => {
    const both = `${hashes[0]} ${hashes[1]}`;
    await ask(good, keys[1], both);
    later(2 * 3600_000);
    expect((await ask(good, keys[0], both)).status).toBe(404);
    expect((await ask(good, keys[1], both)).status).toBe(204);
  });

  it("offers a lease again until it has begun, and says nothing", async () => {
    begun = false;
    await ask();
    await queue();
    expect((await ask()).status).toBe(200);
    expect((await ask()).status).toBe(200);
    expect(dropped).toEqual([]);
    expect(await told()).toEqual([]);
  });

  it("drops numbers it refuses and keeps the question", async () => {
    await ask();
    await queue();
    await set("games");
    const answer = await ask({ ...good, why: "Rink 2" });
    expect([answer.status, answer.headers.get("X-Word")]).toEqual([
      200,
      "games",
    ]);
    expect((await coordinator().machine()).last).not.toHaveProperty(
      "report.why",
    );
  });

  it("tells once of jobs that keep ending early, until one ends well", async () => {
    const ended = (word: string) => ({
      ...good,
      last: { film: 1, took: 1, others: 0, ended: word },
    });
    await ask(ended("busy"));
    expect(await told()).toEqual([]);
    await ask(ended("stuck"));
    await deliver();
    vi.setSystemTime(Date.now() + 25 * 3600_000);
    await ask(ended("stuck"));
    expect(await told()).toEqual(["short"]);
    // A job that was cut off delivered nothing, and clears nothing.
    vi.setSystemTime(Date.now() + 25 * 3600_000);
    await ask(ended("silent"));
    await ask(ended("stuck"));
    expect(await told()).toEqual(["short"]);
    await ask(ended("app"));
    await ask(ended("stuck"));
    expect(await told()).toEqual(["short", "short"]);
  });

  it("tells of a port that stays taken, once", async () => {
    const taken = { ...good, why: "port" };
    /** The courier goes on asking: every minute. */
    const stays = async (minutes: number) => {
      for (let i = 0; i < minutes; i++) {
        later(60_000);
        await ask(taken);
      }
    };
    await ask(taken);
    await stays(14);
    expect(await told()).toEqual([]);
    await stays(1);
    await deliver();
    await stays(60);
    expect(await told()).toEqual(["port"]);
    // Free again, and taken anew: another quarter of an hour.
    await ask({ ...good, why: "none" });
    await ask(taken);
    await stays(14);
    expect(await told()).toEqual(["port"]);
    await stays(1);
    expect(await told()).toEqual(["port", "port"]);
  });

  it("starts the quarter of an hour anew after a silent courier", async () => {
    const taken = { ...good, why: "port" };
    await ask(taken);
    later(3600_000);
    await ask(taken);
    expect(await told()).toEqual([]);
  });

  it("tells of an older film program after three hours of asking free, until it has this one", async () => {
    const older = "b".repeat(64);
    /** The courier goes on asking: every four minutes. */
    const stays = async (minutes: number, has = older, state = "free") => {
      for (let i = 0; i < minutes; i += 4) {
        later(4 * 60_000);
        await ask(good, keys[0], hashes[0], { package: has, state });
      }
    };
    await stays(4);
    await stays(176);
    expect(await told()).toEqual([]);
    // A game under way breaks the hours.
    await stays(4, older, "busy");
    await stays(180);
    expect(await told()).toEqual([]);
    await stays(4);
    await deliver();
    expect(await told()).toEqual(["behind"]);
    expect(sent.at(-1)?.body).toContain("runs an older version");
    await stays(360);
    await stays(4, older, "busy");
    await stays(360);
    expect(await told()).toEqual(["behind"]);
    // It has this one: told anew only after another three hours.
    await stays(4, current);
    await stays(180);
    expect(await told()).toEqual(["behind"]);
    await stays(4);
    expect(await told()).toEqual(["behind", "behind"]);
  });

  it("tells of a machine that names no film program, and of none that was off", async () => {
    const older = "b".repeat(64);
    await ask(good, keys[0], hashes[0], { package: older });
    later(4 * 3600_000);
    await ask(good, keys[0], hashes[0], { package: older });
    expect(await told()).toEqual([]);
    // A download that fails takes its time at every ask.
    for (let i = 0; i < 9; i++) {
      later(20 * 60_000);
      expect(await told()).toEqual([]);
      await ask(good, keys[0], hashes[0], { package: null });
    }
    expect(await told()).toEqual(["behind"]);
  });

  it("tells of walls once for each job", async () => {
    const ended = (took: number) => ({
      ...good,
      why: "walls",
      last: { film: 1, took, others: 0, ended: "walls" },
    });
    await ask(ended(1));
    await deliver();
    vi.setSystemTime(Date.now() + 3600_000);
    await ask(ended(1));
    expect(await told()).toEqual(["walls"]);
    await ask(ended(2));
    expect(await told()).toEqual(["walls", "walls"]);
  });

  it("sends by the alarm alone, with growing pauses, and gives up after a day", async () => {
    expectLogs("film_tell_failed");
    let tries = 0;
    vi.stubGlobal("fetch", async () => {
      tries++;
      return Response.json({}, { status: 403 });
    });
    const left = { ...good, left: true };
    await ask(left);
    await ask(left);
    expect(tries).toBe(0);
    for (const minutes of [1, 5, 30, 60, 60]) {
      await deliver();
      expect(await alarmIn()).toBe(minutes);
      later(minutes * 60_000);
    }
    const before = tries;
    await ask(good);
    expect(tries).toBe(before);
    later(24 * 3600_000);
    await deliver();
    // Given up, and the 12 hours since the last question are told in the same alarm.
    expect((await told()).at(-1)).toBe("away");
    const owed = await runInDurableObject(coordinator(), (_, { storage }) =>
      storage.kv.get<{ what: string }[]>("owed"),
    );
    expect(owed?.map(({ what }) => what)).toEqual(["away"]);
  });

  it("tells anew of film still left when a day of tries reached nobody", async () => {
    expectLogs("film_tell_failed");
    let open = false;
    const post = globalThis.fetch;
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
      open ? post(url, init) : Response.json({}, { status: 403 }),
    );
    const left = { ...good, why: "unclean", left: true };
    const stays = () =>
      ask(left, keys[0], hashes[0], { state: "busy" }).then(deliver);
    for (let hour = 0; hour < 24; hour++) {
      await stays();
      later(3600_000);
    }
    expect(await told()).toEqual(["film"]);
    // The day is over and it is given up. The next question tells it again.
    await stays();
    open = true;
    await stays();
    expect(await told()).toEqual(["film", "film"]);
    expect(sent.at(-1)?.body).toContain("Film could not be deleted");
    later(3600_000);
    await stays();
    expect(await told()).toEqual(["film", "film"]);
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
    await set("games");
    expect(dropped).toEqual([]);
    await set("none");
    expect(dropped).toEqual([true]);
    const answer = await ask();
    expect([answer.status, answer.headers.get("X-Word")]).toEqual([
      204,
      "none",
    ]);
    expect(await queue()).toEqual({ place: "container" });
    expect(await told()).toEqual([]);
  });

  it("saves the word while the game cannot be moved, and moves it later", async () => {
    expectLogs("film_move_failed");
    await ask();
    await queue();
    await ask();
    const { drop } = HoneRunner.prototype as unknown as { drop: unknown };
    Object.assign(HoneRunner.prototype, {
      drop() {
        throw new Error("down");
      },
    });
    expect(await set("none")).toBe("saved");
    expect((await coordinator().machine()).word).toBe("none");
    expect(dropped).toEqual([]);
    Object.assign(HoneRunner.prototype, { drop });
    expect(await runDurableObjectAlarm(coordinator())).toBe(true);
    expect(dropped).toEqual([true]);
    expect(await queue()).toEqual({ place: "container" });
  });

  it("ends a lease at a question for work, and tells the operator once an hour", async () => {
    await ask();
    await queue();
    await ask();
    expect((await ask()).status).toBe(204);
    expect(dropped).toEqual([false]);
    expect(await told()).toEqual(["lease"]);
    await deliver();
    const posts = sent.filter(({ url }) => url.endsWith("/messages"));
    expect(posts.length).toBeGreaterThan(0);
    expect(posts[0]?.body).toContain(
      "https://frontoffice.sharpen.here/platform",
    );
  });

  it("tells of walls, film left and 12 hours away, each once", async () => {
    const bad = { ...good, why: "walls", left: true };
    await ask(bad);
    await ask(bad);
    await deliver();
    expect(await told()).toEqual(["walls", "film"]);
    vi.setSystemTime(Date.now() + 3600_000);
    await ask(bad);
    expect(await told()).toEqual(["walls", "film"]);
    vi.setSystemTime(Date.now() + 12 * 3600_000);
    await deliver();
    expect((await told()).at(-1)).toBe("away");
  });

  it("does not take the film of a night job under way for film left over", async () => {
    const working = { ...good, courier: spareCourier, left: true };
    /** A night of it: the courier asks beside its job, and between two jobs. */
    for (let hour = 0; hour < 6; hour++) {
      await ask(working, keys[0], hashes[0], { state: "spare" });
      await deliver();
      expect((await coordinator().machine()).last).toMatchObject({
        state: "spare",
        report: { left: false },
      });
      later(3600_000);
      await ask({ ...working, left: false });
    }
    expect(await told()).toEqual([]);
    expect(sent).toEqual([]);
    // Between jobs it counts, whatever was said during one.
    await ask(working, keys[0], hashes[0], { state: "busy" });
    expect(await told()).toEqual(["film"]);
  });

  it("tells of film left once, until none is left", async () => {
    const left = { ...good, why: "unclean", left: true };
    const busy = { state: "busy" };
    for (let hour = 0; hour < 9; hour++) {
      await ask(left, keys[0], hashes[0], busy);
      await deliver();
      later(3600_000);
      // A job's own film says nothing of what was left.
      await ask(
        { ...good, courier: spareCourier, left: true },
        keys[0],
        hashes[0],
        { state: "spare" },
      );
    }
    expect(await told()).toEqual(["film"]);
    await ask();
    await ask(left, keys[0], hashes[0], busy);
    await deliver();
    expect(await told()).toEqual(["film", "film"]);
    // Within the hour nothing is told twice. What stays is told after it.
    await ask();
    await ask(left, keys[0], hashes[0], busy);
    expect(await told()).toEqual(["film", "film"]);
    later(3600_000);
    await ask(left, keys[0], hashes[0], busy);
    expect(await told()).toEqual(["film", "film", "film"]);
  });
});
