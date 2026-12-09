import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import type { RinkFeed } from "../src/stick-puck/feed";
import { USER_AGENT } from "../src/team/league/feed";
import { expectLogs, outbound } from "./setup";
import {
  bondPage,
  bondSlots,
  krakenDoc,
  rectimesBookings,
  snokingDoc,
} from "./stick-puck-fixtures";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.parse("2026-12-01T16:00:00Z");
const MONDAY_1 = "2026-11-30";
const MONDAY_2 = "2026-12-07";

const feed = () =>
  env.RINK_FEEDS.getByName("seattle") as DurableObjectStub<RinkFeed>;
/** When the feed asked for its alarm; the runtime clamps a time before the real now, so the request is read from storage. */
const alarmAt = () =>
  runInDurableObject(feed(), async (_instance, state) =>
    (await state.storage.getAlarm()) === null
      ? null
      : (state.storage.kv.get<number>("alarmAt") ?? null),
  );
/** Runs the feed's alarm at each time it asks for, up to `until`. */
async function drain(until = Date.now() + DAY) {
  for (let i = 0; i < 400; i++) {
    const at = await alarmAt();
    if (at === null || at > until) return;
    if (at > Date.now()) vi.setSystemTime(at);
    await runDurableObjectAlarm(feed());
  }
  throw new Error("The feed never settled");
}
const setEnv = (values: Partial<Env>) =>
  runInDurableObject(feed(), (instance) => {
    const target = instance as unknown as { env: Env };
    target.env = { ...target.env, ...values };
  });
const rows = () =>
  runInDurableObject(feed(), (_instance, state) =>
    state.storage.sql
      .exec<{ rink_id: string; ref: string }>(
        "SELECT rink_id, ref FROM sessions ORDER BY rink_id, ref",
      )
      .toArray()
      .map((row) => `${row.rink_id}:${row.ref}`),
  );
const rinkRow = (id: string) =>
  runInDurableObject(feed(), (_instance, state) =>
    state.storage.sql
      .exec<{
        failures: number;
        last_error: string | null;
        last_attempt: number;
        next_attempt: number;
      }>("SELECT * FROM rinks WHERE id=?", id)
      .one(),
  );
const cursors = () =>
  runInDurableObject(feed(), (_instance, state) => [
    ...state.storage.kv.list({ prefix: "cursor:" }),
  ]);
/** A fresh feed with fetching on and its first alarm armed. */
async function start() {
  await setEnv({ RINK_FETCH: "on" });
  await feed().week(MONDAY_1);
}

type Call = { url: string; at: number; headers: Headers; method: string };
const site = {
  calls: [] as Call[],
  robots: (_host: string): Response =>
    new Response("User-agent: *\nAllow: /\n"),
  kraken: (): Response => Response.json(krakenDoc()),
  snoking: (_page: number): Response => Response.json(snokingDoc()),
  rectimes: (): Response => Response.json(rectimesBookings()),
  bond: (): Response => new Response(bondPage(bondSlots())),
};
const dataCalls = () =>
  site.calls.filter((c) => !c.url.endsWith("/robots.txt"));
const bondCalls = () =>
  site.calls.filter((c) => c.url.includes("bondsports.co/schedule"));

beforeEach(() => {
  vi.setSystemTime(START);
  site.calls = [];
  site.robots = () => new Response("User-agent: *\nAllow: /\n");
  site.kraken = () => Response.json(krakenDoc());
  site.snoking = () => Response.json(snokingDoc());
  site.rectimes = () => Response.json(rectimesBookings());
  site.bond = () => new Response(bondPage(bondSlots()));
  outbound.mockImplementation(async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    site.calls.push({
      url: url.href,
      at: Date.now(),
      headers: new Headers(init?.headers),
      method: init?.method ?? "GET",
    });
    if (url.pathname === "/robots.txt") return site.robots(url.host);
    if (url.host === "api.daysmartrecreation.com") {
      if (url.searchParams.get("company") === "kraken") return site.kraken();
      return site.snoking(Number(url.searchParams.get("page[number]") ?? 1));
    }
    if (url.host === "api.rectimes.com") return site.rectimes();
    if (url.host === "schedule.bondsports.co") return site.bond();
    throw new Error("Unexpected network request in test");
  });
});

describe("refresh", () => {
  it("refreshes every source once, one request at a time, 10 s apart, with the bot's user agent", async () => {
    await start();
    await drain(START + HOUR);
    expect(dataCalls()).toHaveLength(4);
    expect(site.calls).toHaveLength(7);
    for (let i = 1; i < site.calls.length; i++)
      expect(
        (site.calls[i] as Call).at - (site.calls[i - 1] as Call).at,
      ).toBeGreaterThanOrEqual(10 * SECOND);
    for (const call of site.calls)
      expect(call.headers.get("User-Agent")).toBe(USER_AGENT);
  });

  it("stores only in-range sessions", async () => {
    await start();
    await drain(START + HOUR);
    const stored = await rows();
    expect(stored).not.toContain("olympicview:9333431");
    expect(stored).not.toContain("everett:6457512");
    expect(stored.filter((r) => r.startsWith("kraken:"))).toHaveLength(2);
    expect(stored.filter((r) => r.startsWith("lynnwood:"))).toHaveLength(3);
    expect(stored.filter((r) => r.startsWith("snoking-"))).toHaveLength(3);
    expect(stored).toContain("everett:5670503");
  });

  it("a success replaces the rink's rows in range", async () => {
    await start();
    await drain(START + HOUR);
    expect(await rows()).toContain("lynnwood:8082019");
    site.rectimes = () =>
      Response.json(
        rectimesBookings().filter((b) => (b.id as number) !== 8082019),
      );
    await drain(START + 7 * HOUR);
    const stored = await rows();
    expect(stored).not.toContain("lynnwood:8082019");
    expect(stored).toContain("lynnwood:8979383");
  });

  it("a failure keeps rows and backs off 15, 30, 60 min to 6 h, leaving the others", async () => {
    expectLogs("rink_source_failed");
    await start();
    await drain(START + HOUR);
    site.bond = () => new Response("down", { status: 500 });
    await drain(START + 20 * HOUR);
    const times = bondCalls().map((c) => c.at);
    const gaps = times
      .slice(1, 7)
      .map((t, i) => (t - (times[i] as number)) / MINUTE);
    expect(gaps).toEqual([360, 15, 30, 60, 120, 240]);
    expect(await rows()).toContain("everett:5670503");
    expect((await rinkRow("everett")).last_error).toBe("status 500");
    expect((await rinkRow("kraken")).failures).toBe(0);
  });

  it("a 429 waits at least Retry-After", async () => {
    expectLogs("rink_source_failed");
    site.bond = () =>
      new Response("slow down", {
        status: 429,
        headers: { "Retry-After": "7200" },
      });
    await start();
    await drain(START + 3 * HOUR);
    const times = bondCalls().map((c) => c.at);
    expect(times).toHaveLength(2);
    expect((times[1] as number) - (times[0] as number)).toBeGreaterThanOrEqual(
      2 * HOUR,
    );
  });

  it("a Bond page without slots counts as down", async () => {
    expectLogs("rink_source_failed");
    await start();
    await drain(START + HOUR);
    site.bond = () => new Response("<html><body>maintenance</body></html>");
    await drain(START + 7 * HOUR);
    expect((await rinkRow("everett")).last_error).toBe("unreadable");
    expect(await rows()).toContain("everett:5670503");
    const snapshot = await feed().week(MONDAY_2);
    expect(
      snapshot.rinks.find((r) => r.id === "everett")?.fetchedAt,
    ).not.toBeNull();
  });

  it("robots disallow refuses the host", async () => {
    expectLogs("rink_source_failed");
    site.robots = (host) =>
      new Response(
        host === "schedule.bondsports.co"
          ? "User-agent: *\nDisallow: /schedule\n"
          : "User-agent: *\nAllow: /\n",
      );
    await start();
    await drain(START + HOUR);
    expect(bondCalls()).toHaveLength(0);
    expect((await rinkRow("everett")).last_error).toBe("robots");
    expect(dataCalls()).toHaveLength(3);
  });

  it("a robots.txt that cannot be read fails the host's groups", async () => {
    expectLogs("rink_source_failed");
    site.robots = (host) =>
      host === "schedule.bondsports.co"
        ? new Response("busy", { status: 500 })
        : new Response("User-agent: *\nAllow: /\n");
    await start();
    await drain(START + HOUR);
    expect(bondCalls()).toHaveLength(0);
    expect((await rinkRow("everett")).last_error).toBe("robots unavailable");
  });

  it("pages Sno-King until last-page, and a restart between pages resumes from the cursor", async () => {
    const doc = snokingDoc();
    const [first, ...rest] = doc.data;
    const page = (data: typeof doc.data, current: number) =>
      Response.json({
        ...doc,
        data,
        meta: { page: { "current-page": current, "last-page": 2 } },
      });
    site.snoking = (n) => (n === 1 ? page([first as never], 1) : page(rest, 2));
    await start();
    const pageOne = () =>
      site.calls.some(
        (c) =>
          c.url.includes("company=snoking") &&
          new URL(c.url).searchParams.get("page[number]") === "1",
      );
    for (let i = 0; i < 20 && !pageOne(); i++) {
      const at = (await alarmAt()) as number;
      if (at > Date.now()) vi.setSystemTime(at);
      await runDurableObjectAlarm(feed());
    }
    expect(await cursors()).toHaveLength(1);
    expect((await rows()).filter((r) => r.startsWith("snoking-"))).toHaveLength(
      0,
    );
    await evictDurableObject(feed());
    await setEnv({ RINK_FETCH: "on" });
    await drain(START + HOUR);
    const pages = site.calls
      .filter((c) => c.url.includes("company=snoking"))
      .map((c) => new URL(c.url).searchParams.get("page[number]"));
    expect(pages).toEqual(["1", "2"]);
    expect(await cursors()).toHaveLength(0);
    expect((await rows()).filter((r) => r.startsWith("snoking-"))).toHaveLength(
      3,
    );
  });

  it("stops at the daily budget and resumes after local midnight", async () => {
    expectLogs("rink_budget_exhausted");
    await setEnv({ RINK_DAILY_BUDGET: "3" });
    await start();
    await drain(START + 2 * HOUR);
    expect(site.calls).toHaveLength(3);
    const midnight = Date.parse("2026-12-02T08:00:00Z");
    expect(await alarmAt()).toBe(midnight);
    await drain(midnight + MINUTE);
    expect(site.calls).toHaveLength(6);
  });

  it("two alarms at once send one request", async () => {
    await start();
    vi.setSystemTime((await alarmAt()) as number);
    await runInDurableObject(feed(), (instance) =>
      Promise.all([instance.alarm(), instance.alarm()]),
    );
    expect(site.calls).toHaveLength(1);
  });

  it("RINK_FETCH off makes zero requests", async () => {
    await feed().week(MONDAY_1);
    await drain(START + 2 * DAY);
    expect(site.calls).toHaveLength(0);
    await setEnv({ RINK_FETCH: "on" });
    await drain(START + 2 * DAY);
    expect(site.calls).toHaveLength(0);
  });

  it("the alarm survives a restart", async () => {
    await start();
    const armed = await alarmAt();
    expect(armed).not.toBeNull();
    await evictDurableObject(feed());
    expect(await alarmAt()).toBe(armed);
    await setEnv({ RINK_FETCH: "on" });
    await drain(START + HOUR);
    expect(site.calls).toHaveLength(7);
  });
});

describe("week", () => {
  it("first call: 7 rinks not loaded, no sessions, alarm armed", async () => {
    await setEnv({ RINK_FETCH: "on" });
    const snapshot = await feed().week(MONDAY_1);
    expect(snapshot.from).toBe(MONDAY_1);
    expect(snapshot.sessions).toEqual([]);
    expect(snapshot.rinks).toHaveLength(7);
    for (const rink of snapshot.rinks) {
      expect(rink.fetchedAt).toBeNull();
      expect(rink.stale).toBe(false);
    }
    expect(await alarmAt()).toBe(START);
  });

  it("the week of 2026-11-30 after a refresh has 5 sessions in time order, all fetchedAt set", async () => {
    await start();
    await drain(START + HOUR);
    const snapshot = await feed().week(MONDAY_1);
    expect(snapshot.sessions).toHaveLength(5);
    const starts = snapshot.sessions.map((s) => s.startsAt);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    for (const rink of snapshot.rinks) expect(rink.fetchedAt).not.toBeNull();
    expect(snapshot.sessions.find((s) => s.ref === "405263")?.surface).toBe(
      "Rink 1",
    );
  });

  it("the week of 2026-12-07 has 4", async () => {
    await start();
    await drain(START + HOUR);
    expect((await feed().week(MONDAY_2)).sessions).toHaveLength(4);
  });

  it("version is stable across an equal refresh and changes when Everett turns stale after 25 h of failures", async () => {
    expectLogs("rink_source_failed");
    await start();
    await drain(START + HOUR);
    const first = await feed().week(MONDAY_2);
    site.bond = () => new Response("down", { status: 500 });
    await drain(START + 7 * HOUR);
    const again = await feed().week(MONDAY_2);
    expect(again.version).toBe(first.version);
    expect(again.rinks[0]?.fetchedAt).not.toBe(first.rinks[0]?.fetchedAt);
    await drain(START + 26 * HOUR);
    vi.setSystemTime(START + 26 * HOUR);
    const stale = await feed().week(MONDAY_2);
    expect(stale.rinks.find((r) => r.id === "everett")?.stale).toBe(true);
    expect(stale.version).not.toBe(first.version);
  });

  it("rejects a Tuesday", async () => {
    await runInDurableObject(feed(), (instance) =>
      expect(instance.week("2026-12-01")).rejects.toThrow("not a Monday"),
    );
  });
});
