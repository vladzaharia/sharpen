import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import { ADAPTERS } from "../src/stick-puck/adapters";
import { RINK_DEFAULT_BUDGET, type RinkFeed } from "../src/stick-puck/feed";
import { fetchSource } from "../src/stick-puck/fetch";
import { SEATTLE } from "../src/stick-puck/packs/index";
import { sessionKey, type WeekSnapshot } from "../src/stick-puck/types";
import { USER_AGENT } from "../src/team/league/feed";
import catalog, { ticket } from "./fixtures/stick-puck/woocommerce/contract";
import { expectLogs, outbound } from "./setup";
import {
  bondPage,
  bondSlots,
  gamesKrakenDoc,
  gamesSnokingDoc,
  krakenDoc,
  krakenDropInDoc,
  rectimesBookings,
  rectimesWithDropIns,
  snokingDoc,
  snokingDropInDoc,
} from "./stick-puck-fixtures";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const HALF_DAY = DAY / 2;
const START = Date.parse("2026-12-01T16:00:00Z");
const MONDAY_1 = "2026-11-30";
const MONDAY_2 = "2026-12-07";

/** The Sno-King Stick and Puck request, the one that pages. */
const isSnokingStick = (c: { url: string }) =>
  c.url.includes("company=snoking") &&
  !["9", "g"].includes(
    new URL(c.url).searchParams.get("filter[event_type_id]") ?? "",
  );
const feed = () =>
  env.RINK_FEEDS.getByName("seattle") as DurableObjectStub<RinkFeed>;
/** When the feed asked for its alarm; the runtime clamps a time before the real now, so the request is read from storage. */
const alarmAt = () =>
  runInDurableObject(feed(), async (_instance, state) =>
    (await state.storage.getAlarm()) === null
      ? null
      : (state.storage.kv.get<number>("alarmAt") ?? null),
  );
/** Runs the feed's alarm at each time it asks for, up to `until`, in one pass inside the object. An alarm that sends nothing must not re-arm within the request gap. */
const drain = (until = Date.now() + DAY) =>
  runInDurableObject(feed(), async (instance, state) => {
    for (let i = 0; i < 400; i++) {
      const at =
        (await state.storage.getAlarm()) === null
          ? null
          : (state.storage.kv.get<number>("alarmAt") ?? null);
      if (at === null || at > until) return;
      if (at > Date.now()) vi.setSystemTime(at);
      const before = site.calls.length;
      await state.storage.deleteAlarm();
      await instance.alarm();
      if (site.calls.length === before) {
        const next =
          (await state.storage.getAlarm()) === null
            ? null
            : (state.storage.kv.get<number>("alarmAt") ?? null);
        if (next !== null)
          expect(next - Date.now()).toBeGreaterThanOrEqual(10 * SECOND);
      }
    }
    throw new Error("The feed never settled");
  });
/** The default daily limit and the share of it a day may use. */
const DAILY_LIMIT = RINK_DEFAULT_BUDGET;
const DAY_CEILING = DAILY_LIMIT * 0.7;
/** What a day of schedules alone may use: 70 percent of 300, their own measured ceiling. */
const SCHEDULE_CEILING = 210;
const setEnv = (values: Partial<Env>) =>
  runInDurableObject(feed(), (instance) => {
    const target = instance as unknown as { env: Env };
    target.env = { ...target.env, ...values };
  });
const rows = (kind = "stick-puck") =>
  runInDurableObject(feed(), (_instance, state) =>
    state.storage.sql
      .exec<{ rink_id: string; ref: string }>(
        "SELECT rink_id, ref FROM sessions WHERE kind=? AND session_group IS NULL ORDER BY rink_id, ref",
        kind,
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
      }>("SELECT * FROM rink_kinds WHERE rink_id=? AND kind='stick-puck'", id)
      .one(),
  );
const heldPages = () =>
  runInDurableObject(feed(), (_instance, state) => [
    ...state.storage.kv.list<Uint8Array>({ prefix: "cpage:" }),
  ]);
const cursors = () =>
  runInDurableObject(feed(), (_instance, state) => [
    ...state.storage.kv.list({ prefix: "cursor:" }),
  ]);
const stickAndPuck = (snapshot: WeekSnapshot) =>
  snapshot.sessions.filter((s) => s.kind === "stick-puck" && !s.group);
/** A fresh feed with fetching on and its first alarm armed. */
async function start() {
  await setEnv({ RINK_FETCH: "on" });
  await feed().week(MONDAY_1);
}

type Call = { url: string; at: number; headers: Headers; method: string };
const site = {
  calls: [] as Call[],
  robots: (_host: string, _url: URL): Response =>
    new Response("User-agent: *\nAllow: /\n"),
  kraken: (): Response => Response.json(krakenDoc()),
  krakenDropIn: (_page: number): Response => Response.json(krakenDropInDoc()),
  snoking: (_page: number): Response => Response.json(snokingDoc()),
  snokingDropIn: (_page: number): Response => Response.json(snokingDropInDoc()),
  rectimes: (): Response => Response.json(rectimesBookings()),
  bond: (): Response => new Response(bondPage(bondSlots())),
  kent: (): Response => new Response(catalog.body()),
  games: (company: string, _page: number): Response =>
    Response.json(company === "kraken" ? gamesKrakenDoc() : gamesSnokingDoc()),
  teams: (_company: string, _name: string): Response =>
    Response.json({ data: [], included: [] }),
};
const isGames = (c: { url: string }) =>
  new URL(c.url).searchParams.get("filter[event_type_id]") === "g";
const isTeams = (c: { url: string }) =>
  new URL(c.url).pathname.endsWith("/teams");
const dataCalls = () =>
  site.calls.filter((c) => !c.url.endsWith("/robots.txt"));
const bondCalls = () =>
  site.calls.filter((c) => c.url.includes("bondsports.co/schedule"));

beforeEach(() => {
  vi.setSystemTime(START);
  site.calls = [];
  site.robots = () => new Response("User-agent: *\nAllow: /\n");
  site.kraken = () => Response.json(krakenDoc());
  site.krakenDropIn = () => Response.json(krakenDropInDoc());
  site.snoking = () => Response.json(snokingDoc());
  site.snokingDropIn = () => Response.json(snokingDropInDoc());
  site.rectimes = () => Response.json(rectimesBookings());
  site.bond = () => new Response(bondPage(bondSlots()));
  site.kent = () => new Response(catalog.body());
  site.games = (company) =>
    Response.json(company === "kraken" ? gamesKrakenDoc() : gamesSnokingDoc());
  site.teams = () => Response.json({ data: [], included: [] });
  outbound.mockImplementation(async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    site.calls.push({
      url: url.href,
      at: Date.now(),
      headers: new Headers(init?.headers),
      method: init?.method ?? "GET",
    });
    if (url.pathname.endsWith("/robots.txt")) return site.robots(url.host, url);
    if (url.host === "api.daysmartrecreation.com") {
      const page = Number(url.searchParams.get("page[number]") ?? 1);
      const company = url.searchParams.get("company") ?? "";
      if (url.pathname.endsWith("/teams"))
        return site.teams(
          company,
          url.searchParams.get("filter[name__like]") ?? "",
        );
      if (url.searchParams.get("filter[event_type_id]") === "g")
        return site.games(company, page);
      if (url.searchParams.get("company") === "kraken")
        return url.searchParams.get("filter[homeTeam.name__like]") === "%Drop%"
          ? site.krakenDropIn(page)
          : site.kraken();
      return url.searchParams.get("filter[event_type_id]") === "9"
        ? site.snokingDropIn(page)
        : site.snoking(page);
    }
    if (url.host === "api.rectimes.com") return site.rectimes();
    if (url.host === "schedule.bondsports.co") return site.bond();
    if (
      url.host === "kentvalleyicecentre.net" &&
      url.pathname === "/wp-json/wc/store/v1/products"
    )
      return site.kent();
    throw new Error("Unexpected network request in test");
  });
});

describe("refresh", () => {
  it("refreshes every source once, one request at a time, 10 s apart, with the bot's user agent", async () => {
    await start();
    await drain(START + HOUR);
    expect(dataCalls()).toHaveLength(7);
    expect(site.calls).toHaveLength(11);
    for (let i = 1; i < site.calls.length; i++)
      expect(
        (site.calls[i] as Call).at - (site.calls[i - 1] as Call).at,
      ).toBeGreaterThanOrEqual(10 * SECOND);
    for (const call of site.calls)
      expect(call.headers.get("User-Agent")).toBe(USER_AGENT);
  });

  it("fetches Kent Valley for Stick and Puck only alongside both Everett listings", async () => {
    const week = "2026-12-21";
    const interest = { serverId: "s1", rinks: ["everett", "kent-valley"] };
    const now = Date.parse("2026-12-20T16:00:00Z");
    vi.setSystemTime(now);
    await setEnv({ RINK_FETCH: "on" });
    await feed().week(week, interest);
    await drain(now + HOUR);
    expect(
      dataCalls()
        .map(({ url }) => new URL(url).host)
        .sort(),
    ).toEqual(["kentvalleyicecentre.net", "schedule.bondsports.co"]);
    const snapshot = await feed().week(week, interest);
    expect(snapshot.rinks.map((r) => [r.id, r.kind])).toEqual([
      ["everett", "stick-puck"],
      ["everett", "drop-in"],
      ["kent-valley", "stick-puck"],
    ]);
    expect(snapshot.rinks.at(-1)).toMatchObject({
      fetchedAt: expect.any(Number),
      listedTo: week,
      stale: false,
    });
    expect(snapshot.sessions.filter((s) => s.rinkId === "kent-valley")).toEqual(
      [
        {
          rinkId: "kent-valley",
          kind: "stick-puck",
          ref: "179013",
          startsAt: Date.parse("2026-12-21T17:45:00Z") / 1000,
          endsAt: Date.parse("2026-12-21T19:00:00Z") / 1000,
        },
      ],
    );
  });

  it("withdraws the last upcoming Kent ticket when only older dates remain", async () => {
    const week = "2026-12-21";
    const interest = { serverId: "s1", rinks: ["kent-valley"] };
    const now = Date.parse("2026-12-21T09:00:00Z");
    vi.setSystemTime(now);
    await setEnv({ RINK_FETCH: "on" });
    await feed().week(week, interest);
    await drain(now + HOUR);
    expect(await rows()).toEqual(["kent-valley:179013"]);
    site.kent = () =>
      Response.json([
        {
          ...ticket,
          id: 179010,
          name: "2026-12-18 (FRI) @ 9:45AM-11:00AM Stick and Puck",
        },
      ]);
    await drain(now + 7 * HOUR);
    const snapshot = await feed().week(week, interest);
    expect(snapshot.rinks[0]).toMatchObject({
      listedTo: "2026-12-18",
      stale: false,
    });
    expect(snapshot.sessions).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it("keeps the last Kent schedule on a short page that omits nearer dates", async () => {
    expectLogs("rink_source_failed");
    const week = "2026-12-21";
    const interest = { serverId: "s1", rinks: ["kent-valley"] };
    const now = Date.parse("2026-12-21T09:00:00Z");
    vi.setSystemTime(now);
    await setEnv({ RINK_FETCH: "on" });
    await feed().week(week, interest);
    await drain(now + HOUR);
    site.kent = () =>
      Response.json(
        [
          {
            ...ticket,
            id: 179014,
            name: "2026-12-22 (TUE) @ 9:45AM-11:00AM Stick and Puck",
          },
        ],
        { headers: { "X-WP-TotalPages": "2" } },
      );
    await drain(now + 7 * HOUR);
    expect((await rinkRow("kent-valley")).last_error).toBe("unreadable");
    expect(await rows()).toEqual(["kent-valley:179013"]);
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

  it("retains, corrects and withdraws posted Everett rooms without replacing the pick", async () => {
    const slots = bondSlots();
    const first = slots[0];
    if (!first) throw new Error("Missing Everett fixture");
    site.bond = () => new Response(bondPage(slots));
    const interest = { serverId: "s1", rinks: ["everett"] };
    await setEnv({ RINK_FETCH: "on" });
    await feed().week(MONDAY_2, interest);
    const read = async (hour: number) => {
      await drain(START + hour * HOUR);
      await evictDurableObject(feed());
      await setEnv({ RINK_FETCH: "on" });
      const { sessions, version } = await feed().week(MONDAY_2, interest);
      const slot = sessions.find((s) => s.ref === String(first.id));
      if (!slot) throw new Error("Missing session");
      return { version, key: sessionKey(slot), rooms: slot.lockerRooms };
    };
    const original = await read(1);
    expect(original.rooms).toBe("1 & 3");
    first.title = "Stick & Puck (LR 2 & 4)";
    const changed = await read(7);
    expect(changed.rooms).toBe("2 & 4");
    expect(changed.key).toBe(original.key);
    expect(changed.version).not.toBe(original.version);
    first.title = "Stick & Puck";
    const withdrawn = await read(13);
    expect(withdrawn.rooms).toBeUndefined();
    expect(withdrawn.key).toBe(original.key);
    expect(withdrawn.version).not.toBe(changed.version);
  });

  it("refreshes Iceplex instructions across restarts without changing the pick", async () => {
    const doc = krakenDoc();
    const slot = doc.data.find((e) => e.id === "405263");
    const team = doc.included.find(
      (i) => i.type === "teams" && i.id === String(slot?.attributes.hteam_id),
    );
    if (!slot || !team) throw new Error("fixture");
    site.kraken = () => Response.json(doc);
    const interest = { serverId: "s1", rinks: ["kraken"] };
    await setEnv({ RINK_FETCH: "on" });
    await feed().week(MONDAY_1, interest);
    const read = async (hour: number) => {
      await drain(START + hour * HOUR);
      await evictDurableObject(feed());
      await setEnv({ RINK_FETCH: "on" });
      const { sessions, version } = await feed().week(MONDAY_1, interest);
      const item = sessions.find((s) => s.ref === slot.id);
      if (!item) throw new Error("Missing practice");
      return { key: sessionKey(item), version, posting: item.posting };
    };
    const first = await read(1);
    expect(first.posting).toEqual({ fullGear: true, bringPucks: true });
    Object.assign(team.attributes, {
      best_description: "Players must wear full hockey gear.",
    });
    const changed = await read(7);
    expect(changed.posting).toEqual({ fullGear: true });
    expect(changed.key).toBe(first.key);
    expect(changed.version).not.toBe(first.version);
    Object.assign(team.attributes, { best_description: null, description: "" });
    const withdrawn = await read(13);
    expect(withdrawn.posting).toBeUndefined();
    expect(withdrawn.key).toBe(first.key);
    expect(withdrawn.version).not.toBe(changed.version);
  });

  it("excluded groups are kept and tagged", async () => {
    const doc = krakenDoc();
    const base = doc.data.find((e) => e.id === "405263");
    const team = doc.included.find((i) => i.type === "teams");
    if (!base || !team) throw new Error("fixture");
    const youth = structuredClone(base);
    youth.id = "999001";
    youth.attributes.hteam_id = 999001;
    doc.data.push(youth);
    doc.included.push({
      ...structuredClone(team),
      id: "999001",
      attributes: { ...team.attributes, name: "Youth Stick & Puck" },
    } as never);
    site.kraken = () => Response.json(doc);
    await start();
    await drain(START + HOUR);
    expect(await rows()).not.toContain("kraken:999001");
    const stored = (await feed().week(MONDAY_1)).sessions.find(
      (s) => s.ref === "999001",
    );
    expect(stored).toMatchObject({ kind: "stick-puck", group: "youth-family" });
  });

  it("stores drop-ins with their name, spots and goalies", async () => {
    await start();
    await drain(START + HOUR);
    expect(await rows("drop-in")).toContain("kraken:398760");
    const novice = (await feed().week("2026-12-07")).sessions.find(
      (s) => s.ref === "398760",
    );
    expect(novice).toMatchObject({
      kind: "drop-in",
      name: "Novice",
      spots: { left: 0, capacity: 20 },
      goalies: { left: 0, capacity: 2 },
    });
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
    expect(dataCalls()).toHaveLength(6);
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
          isSnokingStick(c) &&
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
      .filter(isSnokingStick)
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
    expect(site.calls).toHaveLength(11);
  });
});

describe("week", () => {
  it("first call: 8 rinks not loaded, no sessions, alarm armed", async () => {
    await setEnv({ RINK_FETCH: "on" });
    const snapshot = await feed().week(MONDAY_1);
    expect(snapshot.from).toBe(MONDAY_1);
    expect(snapshot.sessions).toEqual([]);
    expect(snapshot.rinks).toHaveLength(15);
    expect(snapshot.rinks.slice(0, 4).map((r) => [r.id, r.kind])).toEqual([
      ["kraken", "stick-puck"],
      ["kraken", "drop-in"],
      ["snoking-kirkland", "stick-puck"],
      ["snoking-kirkland", "drop-in"],
    ]);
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
    expect(stickAndPuck(snapshot)).toHaveLength(5);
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
    expect(stickAndPuck(await feed().week(MONDAY_2))).toHaveLength(4);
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

const BOND = "schedule.bondsports.co";
const bondRobots = (url: URL) => url.host === BOND;
const pagedSnoking = () => {
  const doc = snokingDoc();
  const [first, ...rest] = doc.data;
  const page = (data: typeof doc.data, current: number) =>
    Response.json({
      ...doc,
      data,
      meta: { page: { "current-page": current, "last-page": 2 } },
    });
  return (n: number) => (n === 1 ? page([first as never], 1) : page(rest, 2));
};
const snokingPages = () =>
  site.calls
    .filter(isSnokingStick)
    .map((c) => new URL(c.url).searchParams.get("page[number]"));
/** Runs the alarm once at the time it asks for. */
async function fire() {
  const at = (await alarmAt()) as number;
  if (at > Date.now()) vi.setSystemTime(at);
  await runDurableObjectAlarm(feed());
}
const rinkIds = () =>
  runInDurableObject(feed(), (_instance, state) =>
    state.storage.sql
      .exec<{ rink_id: string }>(
        "SELECT rink_id FROM rink_kinds WHERE kind='stick-puck' ORDER BY rink_id",
      )
      .toArray()
      .map((row) => row.rink_id),
  );

describe("spots", () => {
  const spotsDoc = (left: number) => {
    const doc = snokingDoc();
    const summary = doc.included.find(
      (i) => i.type === "event-summaries" && i.id === "485213",
    );
    if (summary) summary.attributes.remaining_registration_slots = left;
    return doc;
  };
  const daysmartCalls = (company: string) =>
    dataCalls().filter(
      (c) =>
        c.url.includes("daysmartrecreation") &&
        c.url.includes(`company=${company}`),
    );

  it("stores spots and serves them; a restart keeps them", async () => {
    site.snoking = () => Response.json(spotsDoc(17));
    await start();
    await drain(START + HOUR);
    const spotsOf = async () =>
      (await feed().week(MONDAY_2)).sessions.find((s) => s.ref === "485213")
        ?.spots;
    expect(await spotsOf()).toEqual({ left: 17, capacity: 20 });
    await evictDurableObject(feed());
    expect(await spotsOf()).toEqual({ left: 17, capacity: 20 });
  });

  it("the version changes when only spots change", async () => {
    site.snoking = () => Response.json(spotsDoc(17));
    await start();
    await drain(START + HOUR);
    const before = await feed().week(MONDAY_2);
    site.snoking = () => Response.json(spotsDoc(16));
    await drain(START + 2 * HOUR + MINUTE);
    const after = await feed().week(MONDAY_2);
    expect(after.version).not.toBe(before.version);
    expect(after.sessions.map((s) => s.ref)).toEqual(
      before.sessions.map((s) => s.ref),
    );
  });

  it("asks each DaySmart request every hour and the others every 6 hours", async () => {
    await start();
    await drain(START + 6 * HOUR + 30 * MINUTE);
    const dropIn = (c: Call) =>
      new URL(c.url).searchParams.get("filter[homeTeam.name__like]") ===
        "%Drop%" ||
      new URL(c.url).searchParams.get("filter[event_type_id]") === "9";
    expect(daysmartCalls("kraken").filter((c) => !dropIn(c))).toHaveLength(7);
    expect(daysmartCalls("kraken").filter(dropIn)).toHaveLength(7);
    expect(daysmartCalls("snoking").filter((c) => !dropIn(c))).toHaveLength(7);
    expect(daysmartCalls("snoking").filter(dropIn)).toHaveLength(7);
    expect(dataCalls().filter((c) => c.url.includes("rectimes"))).toHaveLength(
      2,
    );
    expect(bondCalls()).toHaveLength(2);
    expect(
      dataCalls().filter(
        (c) => new URL(c.url).host === "kentvalleyicecentre.net",
      ),
    ).toHaveLength(2);
    for (let i = 1; i < site.calls.length; i++)
      expect(
        (site.calls[i] as Call).at - (site.calls[i - 1] as Call).at,
      ).toBeGreaterThanOrEqual(10 * SECOND);
  });

  it("a day with both kinds stays at or under 70 percent of the daily limit", async () => {
    await start();
    await drain(START + DAY);
    expect(site.calls.length).toBeLessThanOrEqual(SCHEDULE_CEILING);
    expect(
      site.calls.filter((c) => c.url.endsWith("/robots.txt")).length,
    ).toBeLessThanOrEqual(4);
  });

  it("a two-page Sno-King refreshes every hour and a day stays within the ceiling", async () => {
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
    await drain(START + DAY);
    expect(site.calls.length).toBeLessThanOrEqual(SCHEDULE_CEILING);
    expect(site.calls.filter(isSnokingStick).length).toBeLessThanOrEqual(48);
    const firsts = site.calls
      .filter(
        (c) =>
          isSnokingStick(c) &&
          new URL(c.url).searchParams.get("page[number]") === "1",
      )
      .map((c) => c.at);
    for (let i = 1; i < firsts.length; i++)
      expect(
        (firsts[i] as number) - (firsts[i - 1] as number),
      ).toBeGreaterThanOrEqual(HOUR);
  });

  it("a source that alternates success and failure asks no more than on steady success", async () => {
    expectLogs("rink_source_failed");
    await start();
    await drain(START + HALF_DAY);
    const steady = daysmartCalls("snoking").length;
    site.calls = [];
    await runInDurableObject(feed(), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE rink_kinds SET next_attempt = 0, failures = 0",
      );
      state.storage.kv.delete("budget");
    });
    let n = 0;
    site.snoking = () =>
      n++ % 2 === 0
        ? Response.json(snokingDoc())
        : new Response("down", { status: 500 });
    vi.setSystemTime(START + HALF_DAY);
    await drain(START + 2 * HALF_DAY);
    expect(daysmartCalls("snoking").length).toBeLessThanOrEqual(steady);
  });

  it("a table made before spots gets the columns and keeps its rows", async () => {
    await runInDurableObject(feed(), (_instance, state) => {
      state.storage.sql.exec("DROP TABLE sessions");
      state.storage.sql.exec(
        "CREATE TABLE sessions (rink_id TEXT NOT NULL, ref TEXT NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, surface TEXT, PRIMARY KEY(rink_id, ref))",
      );
      state.storage.sql.exec(
        "INSERT INTO sessions VALUES ('kraken','old',1796306400,1796310900,'Rink 1')",
      );
    });
    await evictDurableObject(feed());
    const week = await feed().week(MONDAY_1);
    expect(week.sessions.find((s) => s.ref === "old")?.spots).toBeUndefined();
  });
});

describe("pack changes", () => {
  it("a rink removed from the pack loses its row and sessions and never wakes the alarm", async () => {
    await start();
    await drain(START + HOUR);
    expect(await rows()).toContain("everett:5670503");
    const index = SEATTLE.rinks.findIndex((r) => r.id === "everett");
    const [removed] = SEATTLE.rinks.splice(index, 1);
    try {
      await drain(START + 8 * HOUR);
      expect(await rinkIds()).not.toContain("everett");
      expect(await rows()).not.toContain("everett:5670503");
      expect(bondCalls()).toHaveLength(1);
    } finally {
      SEATTLE.rinks.splice(index, 0, removed as never);
    }
  });

  it("a rink added to a group that is not due waits for the group", async () => {
    const index = SEATTLE.rinks.findIndex((r) => r.id === "snoking-renton");
    const [renton] = SEATTLE.rinks.splice(index, 1);
    try {
      await start();
      await drain(START + HOUR);
      SEATTLE.rinks.splice(index, 0, renton as never);
      await feed().week(MONDAY_1);
      vi.setSystemTime(START + HOUR + MINUTE);
      await runDurableObjectAlarm(feed());
      expect((await alarmAt()) as number).toBeGreaterThanOrEqual(
        Date.now() + 10 * SECOND,
      );
      await drain(START + 2 * HOUR);
      expect(site.calls.filter((c) => c.url.includes("snoking"))).toHaveLength(
        4,
      );
      expect((await rinkRow("snoking-renton")).failures).toBe(0);
    } finally {
      if (!SEATTLE.rinks.some((r) => r.id === "snoking-renton"))
        SEATTLE.rinks.splice(index, 0, renton as never);
    }
  });

  it("an alarm that sends nothing re-arms at least a gap later", async () => {
    await start();
    await drain(START + HOUR);
    vi.setSystemTime(START + HOUR);
    await runDurableObjectAlarm(feed());
    expect(site.calls).toHaveLength(11);
    expect((await alarmAt()) as number).toBeGreaterThanOrEqual(
      START + HOUR + 10 * SECOND,
    );
  });
});

describe("drop-ins", () => {
  const pairs = () =>
    runInDurableObject(feed(), (_instance, state) =>
      state.storage.sql
        .exec<{ rink_id: string; kind: string }>(
          "SELECT rink_id, kind FROM rink_kinds ORDER BY rink_id, kind",
        )
        .toArray()
        .map((row) => `${row.rink_id}:${row.kind}`),
    );
  const statusOf = async (id: string, kind: string) =>
    (await feed().week(MONDAY_2)).rinks.find(
      (r) => r.id === id && r.kind === kind,
    );
  const krakenCalls = (dropIn: boolean) =>
    dataCalls().filter(
      (c) =>
        c.url.includes("company=kraken") &&
        (new URL(c.url).searchParams.get("filter[homeTeam.name__like]") ===
          "%Drop%") ===
          dropIn,
    );

  it("after a failure DaySmart waits at least 1 hour", async () => {
    expectLogs("rink_source_failed");
    site.kraken = () => new Response("down", { status: 500 });
    await start();
    await drain(START + 8 * HOUR);
    const times = krakenCalls(false).map((c) => c.at);
    expect(times.length).toBeGreaterThan(1);
    for (let i = 1; i < times.length; i++)
      expect(
        (times[i] as number) - (times[i - 1] as number),
      ).toBeGreaterThanOrEqual(HOUR);
  });

  it("a drop-in failure leaves Stick and Puck loaded", async () => {
    expectLogs("rink_source_failed");
    site.krakenDropIn = () => new Response("down", { status: 500 });
    await start();
    await drain(START + HOUR);
    expect((await statusOf("kraken", "drop-in"))?.fetchedAt).toBeNull();
    expect((await statusOf("kraken", "stick-puck"))?.fetchedAt).not.toBeNull();
    expect(await rows()).toContain("kraken:405263");
  });

  it("Stick and Puck and drop-in at one rink are refreshed independently", async () => {
    expectLogs("rink_source_failed");
    await start();
    await drain(START + HOUR);
    site.krakenDropIn = () => new Response("down", { status: 500 });
    await drain(START + 8 * HOUR);
    expect(krakenCalls(false).length).toBeGreaterThanOrEqual(4);
    expect(krakenCalls(true).length).toBeGreaterThanOrEqual(2);
    expect((await rinkRow("kraken")).failures).toBe(0);
  });

  it("RecTimes answers both kinds with one request", async () => {
    site.rectimes = () => Response.json(rectimesWithDropIns());
    await start();
    await drain(START + HOUR);
    expect(dataCalls().filter((c) => c.url.includes("rectimes"))).toHaveLength(
      1,
    );
    expect(await rows("drop-in")).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^(lynnwood|olympicview):/),
      ]),
    );
    for (const kind of ["stick-puck", "drop-in"])
      expect((await statusOf("olympicview", kind))?.fetchedAt).not.toBeNull();
  });

  it("the version changes when only goalies change", async () => {
    const goalieSlots = (left: number) => {
      const doc = krakenDropInDoc();
      const summary = doc.included.find(
        (i) => i.type === "event-summaries" && i.id === "398792",
      );
      if (summary?.attributes) {
        summary.attributes.remaining_registration_slots = left;
        summary.attributes.registration_status = "open";
      }
      return doc;
    };
    site.krakenDropIn = () => Response.json(goalieSlots(0));
    await start();
    await drain(START + HOUR);
    const before = await feed().week("2026-12-07");
    site.krakenDropIn = () => Response.json(goalieSlots(1));
    await drain(START + 3 * HOUR);
    const after = await feed().week("2026-12-07");
    expect(after.sessions.find((s) => s.ref === "398760")?.goalies).toEqual({
      left: 1,
      capacity: 2,
    });
    expect(after.version).not.toBe(before.version);
  });

  it("a skater on page 1 and its goalie on page 2 are stored as one drop-in", async () => {
    site.krakenDropIn = (n) => {
      const doc = krakenDropInDoc();
      const data = doc.data.filter((e) =>
        n === 1 ? e.id === "398760" : e.id === "398792",
      );
      return Response.json({
        ...doc,
        data,
        meta: { page: { "current-page": n, "last-page": 2 } },
      });
    };
    await start();
    await drain(START + HOUR);
    const novice = (await feed().week("2026-12-07")).sessions.filter(
      (s) => s.rinkId === "kraken" && s.kind === "drop-in",
    );
    expect(novice).toHaveLength(1);
    expect(novice[0]).toMatchObject({
      ref: "398760",
      spots: { left: 0, capacity: 20 },
      goalies: { left: 0, capacity: 2 },
    });
    expect(await cursors()).toHaveLength(0);
    await runInDurableObject(feed(), (_instance, state) =>
      expect([...state.storage.kv.list({ prefix: "cpage:" })]).toHaveLength(0),
    );
  });

  const krakenPages =
    (pad = "") =>
    (n: number) => {
      const doc = krakenDropInDoc();
      return Response.json({
        ...doc,
        pad,
        data: doc.data.filter((e) =>
          n === 1 ? e.id === "398760" : e.id === "398792",
        ),
        meta: { page: { "current-page": n, "last-page": 2 } },
      });
    };

  it("holds earlier pages as bytes across a restart and clears them after the store", async () => {
    // 600 000 characters of 3 bytes each: under the byte cap, over it as UTF-16 code units of one byte each.
    site.krakenDropIn = krakenPages("€".repeat(600_000));
    await start();
    for (let i = 0; i < 40 && !(await heldPages()).length; i++) await fire();
    const held = await heldPages();
    expect(held).toHaveLength(1);
    const bytes = (held[0] as [string, Uint8Array])[1].byteLength;
    expect(bytes).toBeGreaterThan(1_800_000);
    expect(bytes).toBeLessThanOrEqual(2_000_000);
    await evictDurableObject(feed());
    await setEnv({ RINK_FETCH: "on" });
    await drain(START + HOUR);
    const novice = (await feed().week("2026-12-07")).sessions.find(
      (s) => s.ref === "398760",
    );
    expect(novice?.goalies).toEqual({ left: 0, capacity: 2 });
    expect(await heldPages()).toHaveLength(0);
    expect(await cursors()).toHaveLength(0);
  });

  it("a request that fails on page 2 all day asks no more than a working two-page one", async () => {
    expectLogs("rink_source_failed");
    const page = krakenPages();
    site.krakenDropIn = (n) =>
      n === 1 ? page(1) : new Response("down", { status: 500 });
    await start();
    await drain(START + DAY);
    expect(krakenCalls(true).length).toBeLessThanOrEqual(48);
    expect(site.calls.length).toBeLessThanOrEqual(SCHEDULE_CEILING);
    expect(await heldPages()).toHaveLength(0);
    expect(
      await runInDurableObject(feed(), (_instance, state) =>
        state.storage.sql
          .exec<{ last_error: string }>(
            "SELECT last_error FROM rink_kinds WHERE rink_id='kraken' AND kind='drop-in'",
          )
          .one(),
      ),
    ).toEqual({ last_error: "status 500" });
  });

  it("gives up past the page cap and clears the held pages", async () => {
    expectLogs("rink_source_failed");
    site.krakenDropIn = (n) => {
      const doc = krakenDropInDoc();
      return Response.json({
        ...doc,
        data: [],
        meta: { page: { "current-page": n, "last-page": 99 } },
      });
    };
    await start();
    await drain(START + HOUR);
    expect(krakenCalls(true)).toHaveLength(5);
    expect(await cursors()).toHaveLength(0);
    expect(await heldPages()).toHaveLength(0);
    expect((await statusOf("kraken", "drop-in"))?.fetchedAt).toBeNull();
  });

  it("a table made before drop-ins gets the columns, its rows load as Stick and Puck, and the rink rows move", async () => {
    await runInDurableObject(feed(), (_instance, state) => {
      const sql = state.storage.sql;
      sql.exec("DROP TABLE sessions");
      sql.exec("DROP TABLE rink_kinds");
      sql.exec(
        "CREATE TABLE sessions (rink_id TEXT NOT NULL, ref TEXT NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, surface TEXT, spots_left INTEGER, spots_capacity INTEGER, PRIMARY KEY(rink_id, ref))",
      );
      sql.exec(
        "CREATE TABLE rinks (id TEXT PRIMARY KEY, last_success INTEGER, last_attempt INTEGER, last_error TEXT, failures INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0)",
      );
      sql.exec(
        "INSERT INTO sessions VALUES ('kraken','old',1796306400,1796310900,'Rink 1',4,10)",
      );
      sql.exec(
        "INSERT INTO rinks VALUES ('kraken', 1796300000000, 1796300000000, NULL, 2, 1796999999999)",
      );
    });
    await evictDurableObject(feed());
    const week = await feed().week(MONDAY_1);
    expect(week.sessions.find((s) => s.ref === "old")).toMatchObject({
      kind: "stick-puck",
      spots: { left: 4, capacity: 10 },
    });
    const migrated = () =>
      runInDurableObject(feed(), (_instance, state) => ({
        legacy: state.storage.sql
          .exec("SELECT 1 FROM sqlite_master WHERE name='rinks'")
          .toArray().length,
        row: state.storage.sql
          .exec<{
            last_success: number;
            next_attempt: number;
            failures: number;
          }>(
            "SELECT last_success, next_attempt, failures FROM rink_kinds WHERE rink_id='kraken' AND kind='stick-puck'",
          )
          .one(),
      }));
    const first = await migrated();
    expect(first.legacy).toBe(0);
    expect(first.row).toEqual({
      last_success: 1796300000000,
      next_attempt: 0,
      failures: 2,
    });
    await evictDurableObject(feed());
    await feed().week(MONDAY_1);
    expect(await migrated()).toEqual(first);
    expect(await pairs()).toContain("kraken:drop-in");
  });
});

describe("robots", () => {
  it("honours the Crawl-delay of the host", async () => {
    site.robots = (host) =>
      new Response(
        host === BOND
          ? "User-agent: *\nCrawl-delay: 60\n"
          : "User-agent: *\nAllow: /\n",
      );
    await start();
    await drain(START + HOUR);
    const bond = site.calls.filter((c) => c.url.includes(BOND));
    expect(bond).toHaveLength(2);
    expect((bond[1] as Call).at - (bond[0] as Call).at).toBeGreaterThanOrEqual(
      60 * SECOND,
    );
    expect(site.calls).toHaveLength(11);
  });

  it("a 404 with an HTML body allows the host", async () => {
    site.robots = (host) =>
      host === BOND
        ? new Response("<html><body>Not found</body></html>", {
            status: 404,
            headers: { "Content-Type": "text/html" },
          })
        : new Response("User-agent: *\nAllow: /\n");
    await start();
    await drain(START + HOUR);
    expect(bondCalls()).toHaveLength(1);
  });

  it("follows one redirect to the same host", async () => {
    site.robots = (host, url) =>
      host === BOND && !url.search
        ? new Response(null, {
            status: 301,
            headers: { Location: `https://${BOND}/robots.txt?v=2` },
          })
        : new Response("User-agent: *\nAllow: /\n");
    await start();
    await drain(START + HOUR);
    expect(site.calls.filter((c) => bondRobots(new URL(c.url)))).toHaveLength(
      3,
    );
    expect(bondCalls()).toHaveLength(1);
  });

  it("follows a redirect to another pack host and applies its file", async () => {
    site.robots = (host, url) =>
      host === BOND
        ? new Response(null, {
            status: 302,
            headers: {
              Location: "https://api.daysmartrecreation.com/bond/robots.txt",
            },
          })
        : new Response(
            url.pathname === "/bond/robots.txt"
              ? "User-agent: *\nDisallow: /private\n"
              : "User-agent: *\nAllow: /\n",
          );
    await start();
    await drain(START + HOUR);
    expect(
      site.calls.filter((c) => new URL(c.url).pathname === "/bond/robots.txt"),
    ).toHaveLength(1);
    expect(bondCalls()).toHaveLength(1);
  });

  it("applies the file of the host a redirect ends at", async () => {
    expectLogs("rink_source_failed");
    site.robots = (host, url) =>
      host === BOND
        ? new Response(null, {
            status: 302,
            headers: {
              Location: "https://api.daysmartrecreation.com/bond/robots.txt",
            },
          })
        : new Response(
            url.pathname === "/bond/robots.txt"
              ? "User-agent: *\nDisallow: /\n"
              : "User-agent: *\nAllow: /\n",
          );
    await start();
    await drain(START + 7 * HOUR);
    expect(bondCalls()).toHaveLength(0);
    expect((await rinkRow("everett")).last_error).toBe("robots");
    site.robots = () => new Response("User-agent: *\nAllow: /\n");
    await drain(START + 33 * HOUR);
    expect(bondCalls().length).toBeGreaterThan(0);
  });

  it("follows a redirect to a robots.txt the host keeps elsewhere and applies it", async () => {
    expectLogs("rink_source_failed");
    site.robots = (host, url) =>
      host === BOND && url.pathname === "/robots.txt"
        ? new Response(null, {
            status: 301,
            headers: { Location: "/static/robots.txt" },
          })
        : new Response(
            host === BOND
              ? "User-agent: *\nDisallow: /\n"
              : "User-agent: *\nAllow: /\n",
          );
    await start();
    await drain(START + 7 * HOUR);
    expect(bondCalls()).toHaveLength(0);
    expect((await rinkRow("everett")).last_error).toBe("robots");
  });

  it("blocks the host after five redirects", async () => {
    expectLogs("rink_source_failed");
    site.robots = (host, url) =>
      host === BOND
        ? new Response(null, {
            status: 301,
            headers: {
              Location: `https://${BOND}/robots.txt?v=${Number(url.searchParams.get("v") ?? 0) + 1}`,
            },
          })
        : new Response("User-agent: *\nAllow: /\n");
    await start();
    await drain(START + HOUR);
    expect(site.calls.filter((c) => bondRobots(new URL(c.url)))).toHaveLength(
      6,
    );
    expect(bondCalls()).toHaveLength(0);
    expect((await rinkRow("everett")).last_error).toBe("robots");
  });

  it("blocks a redirect to http", async () => {
    expectLogs("rink_source_failed");
    site.robots = (host) =>
      host === BOND
        ? new Response(null, {
            status: 301,
            headers: { Location: "http://example.com/robots.txt" },
          })
        : new Response("User-agent: *\nAllow: /\n");
    await start();
    await drain(START + HOUR);
    expect(site.calls.filter((c) => bondRobots(new URL(c.url)))).toHaveLength(
      1,
    );
    expect(site.calls.some((c) => c.url.startsWith("http://"))).toBe(false);
    expect(bondCalls()).toHaveLength(0);
    expect((await rinkRow("everett")).last_error).toBe("robots");
  });

  const bondRobotsCalls = () =>
    site.calls.filter(
      (c) => bondRobots(new URL(c.url)) && c.url.endsWith("/robots.txt"),
    );
  const redirectBond = (location: string, status = 301) => {
    site.robots = (host) =>
      host === BOND
        ? new Response(null, { status, headers: { Location: location } })
        : new Response("User-agent: *\nAllow: /\n");
  };

  it("a 301 to an http front page means no robots file", async () => {
    // The chain of anc.ca.apm.activecommunities.com/robots.txt.
    redirectBond("http://www.activecommunities.com");
    await start();
    await drain(START + HOUR);
    expect(bondRobotsCalls()).toHaveLength(1);
    expect(site.calls.some((c) => c.url.startsWith("http://"))).toBe(false);
    expect(bondCalls()).toHaveLength(1);
  });

  it("a 302 to an https page that is not robots.txt means no robots file", async () => {
    redirectBond("https://example.com/solutions/active-net", 302);
    await start();
    await drain(START + HOUR);
    expect(bondRobotsCalls()).toHaveLength(1);
    expect(site.calls.some((c) => c.url.includes("example.com"))).toBe(false);
    expect(bondCalls()).toHaveLength(1);
  });

  it("a query on the target does not make it a robots path", async () => {
    redirectBond(`https://${BOND}/front?next=/robots.txt#/robots.txt`);
    await start();
    await drain(START + HOUR);
    expect(bondRobotsCalls()).toHaveLength(1);
    expect(bondCalls()).toHaveLength(1);
  });

  it("a second hop to a front page ends the chain as no file", async () => {
    site.robots = (host, url) =>
      host === BOND
        ? new Response(null, {
            status: 302,
            headers: {
              Location: "https://api.daysmartrecreation.com/bond/robots.txt",
            },
          })
        : url.pathname === "/bond/robots.txt"
          ? new Response(null, {
              status: 301,
              headers: { Location: "http://www.example.com" },
            })
          : new Response("User-agent: *\nAllow: /\n");
    await start();
    await drain(START + HOUR);
    expect(
      site.calls.filter((c) => new URL(c.url).pathname === "/bond/robots.txt"),
    ).toHaveLength(1);
    expect(bondRobotsCalls()).toHaveLength(1);
    expect(site.calls.some((c) => c.url.startsWith("http://"))).toBe(false);
    expect(bondCalls()).toHaveLength(1);
  });

  it("blocks an undeclared robots origin, including a hop saved before a restart", async () => {
    expectLogs("rink_source_failed");
    const elsewhere = "https://unlisted.example/robots.txt";
    redirectBond(elsewhere);
    await start();
    await runInDurableObject(feed(), (_, state) =>
      state.storage.kv.put(`robotsRedirect:${BOND}`, {
        url: elsewhere,
        hops: 1,
      }),
    );
    await drain(START + HOUR);
    expect(site.calls.some((call) => call.url === elsewhere)).toBe(false);
    expect(bondCalls()).toHaveLength(0);
    expect((await rinkRow("everett")).last_error).toBe("robots");
    await drain(START + 30 * HOUR);
    expect(site.calls.some((call) => call.url === elsewhere)).toBe(false);
    expect((await rinkRow("everett")).last_error).toBe("robots");
  });

  it("a Location that cannot be parsed blocks the host", async () => {
    expectLogs("rink_source_failed");
    redirectBond("http://[bad");
    await start();
    await drain(START + HOUR);
    expect(bondCalls()).toHaveLength(0);
    expect((await rinkRow("everett")).last_error).toBe("robots");
  });

  it("a no-file result is kept for the day", async () => {
    redirectBond("http://www.activecommunities.com");
    await start();
    await drain(START + HOUR);
    const first = bondRobotsCalls().length;
    await drain(START + 6 * HOUR);
    expect(bondRobotsCalls()).toHaveLength(first);
    expect(first).toBe(1);
  });
});

describe("failures", () => {
  it("a DaySmart page 2 failure keeps the old rows and marks the failure", async () => {
    expectLogs("rink_source_failed");
    await start();
    await drain(START + HOUR);
    const before = (await rows()).filter((r) => r.startsWith("snoking-"));
    expect(before).toHaveLength(3);
    const paged = pagedSnoking();
    site.snoking = (n) =>
      n === 1 ? paged(1) : new Response("down", { status: 500 });
    await drain(START + 7 * HOUR);
    expect((await rows()).filter((r) => r.startsWith("snoking-"))).toEqual(
      before,
    );
    expect((await rinkRow("snoking-renton")).last_error).toBe("status 500");
    expect((await rinkRow("snoking-renton")).failures).toBeGreaterThan(0);
    expect(await cursors()).toHaveLength(0);
  });

  it("a repeated alarm after the first finished sends nothing within the gap", async () => {
    await start();
    await fire();
    expect(site.calls).toHaveLength(1);
    await runDurableObjectAlarm(feed());
    expect(site.calls).toHaveLength(1);
    expect((await alarmAt()) as number).toBeGreaterThanOrEqual(
      Date.now() + 10 * SECOND,
    );
  });

  it("an unexpected error in a pass still leaves an alarm", async () => {
    await start();
    vi.spyOn(ADAPTERS.daysmart, "plan").mockImplementation(() => {
      throw new Error("boom");
    });
    await fire().catch(() => undefined);
    const armed = await alarmAt();
    expect(armed).not.toBeNull();
    expect(armed as number).toBeGreaterThan(Date.now());
  });

  it("never sends a request to a host its adapter does not list, records a failure, and retries on the normal backoff", async () => {
    expectLogs("rink_source_failed");
    const plan = ADAPTERS.rectimes.plan.bind(ADAPTERS.rectimes);
    vi.spyOn(ADAPTERS.rectimes, "plan").mockImplementation((rinks, range) =>
      plan(rinks, range).map((request) => ({
        ...request,
        url: request.url.replace("api.rectimes.com", "elsewhere.example.com"),
      })),
    );
    await start();
    await drain(START + HOUR);
    expect(
      site.calls.some((c) => c.url.includes("elsewhere.example.com")),
    ).toBe(false);
    const failed = await runInDurableObject(feed(), (_instance, state) =>
      state.storage.sql
        .exec<{ failures: number; last_attempt: number; next_attempt: number }>(
          "SELECT failures, last_attempt, next_attempt FROM rink_kinds WHERE failures > 0",
        )
        .toArray(),
    );
    expect(failed.length).toBeGreaterThan(0);
    for (const row of failed)
      expect(row.next_attempt - row.last_attempt).toBeGreaterThanOrEqual(
        15 * 60 * SECOND,
      );
  });

  it("discards a paging cursor older than an hour and restarts from page 1", async () => {
    site.snoking = pagedSnoking();
    await start();
    for (let i = 0; i < 20 && !snokingPages().length; i++) await fire();
    expect(snokingPages()).toEqual(["1"]);
    expect(await cursors()).toHaveLength(1);
    vi.setSystemTime(Date.now() + 2 * HOUR);
    await drain(Date.now() + HOUR);
    expect(snokingPages()).toEqual(["1", "1", "2"]);
    expect(await cursors()).toHaveLength(0);
    expect(await heldPages()).toHaveLength(0);
  });

  it("drops a cursor stored before requests named their adapter, and re-plans the source from page 1 at normal spacing", async () => {
    site.snoking = pagedSnoking();
    await start();
    for (let i = 0; i < 20 && !snokingPages().length; i++) await fire();
    expect(await cursors()).toHaveLength(1);
    expect(await heldPages()).toHaveLength(1);
    const before = await runInDurableObject(feed(), (_instance, state) => {
      const [[name, cursor]] = [
        ...state.storage.kv.list<{ request: { adapter?: string } }>({
          prefix: "cursor:",
        }),
      ] as [[string, { request: { adapter?: string } }]];
      delete cursor.request.adapter;
      state.storage.kv.put(name, cursor);
      state.storage.kv.put(
        `cpage:${name.slice("cursor:".length)}:1`,
        new TextEncoder().encode("{}"),
      );
      return state.storage.sql
        .exec("SELECT * FROM rink_kinds ORDER BY rink_id, kind")
        .toArray();
    });
    await evictDurableObject(feed());
    await setEnv({ RINK_FETCH: "on" });
    const seen = site.calls.length;
    await fire();
    expect((await heldPages()).some(([name]) => name.endsWith(":1"))).toBe(
      false,
    );
    for (const [, cursor] of await cursors())
      expect(
        (cursor as { request: { adapter?: string } }).request.adapter,
      ).toBeDefined();
    await drain(Date.now() + HOUR);
    const after = site.calls
      .slice(seen)
      .filter((c) => !c.url.endsWith("/robots.txt"));
    expect(snokingPages()).toEqual(["1", "1", "2"]);
    const hosts = after.map((c) => new URL(c.url).host);
    after.forEach((c, i) => {
      const prev = after
        .slice(0, i)
        .findLast((p) => new URL(p.url).host === hosts[i]);
      if (prev) expect(c.at - prev.at).toBeGreaterThanOrEqual(10 * SECOND);
    });
    const rowsAfter = await runInDurableObject(feed(), (_instance, state) =>
      state.storage.sql
        .exec<{ failures: number; last_error: string | null }>(
          "SELECT failures, last_error FROM rink_kinds",
        )
        .toArray(),
    );
    expect(
      rowsAfter.every((r) => r.failures === 0 && r.last_error === null),
    ).toBe(true);
    expect(before.length).toBeGreaterThan(0);
  });

  it("with fetching switched off after sessions were stored, serves them and sends nothing", async () => {
    await start();
    await drain(START + HOUR);
    const stored = await rows();
    const calls = site.calls.length;
    await setEnv({ RINK_FETCH: "off" });
    await drain(START + 2 * DAY);
    expect(site.calls).toHaveLength(calls);
    expect(await rows()).toEqual(stored);
    expect(stickAndPuck(await feed().week(MONDAY_1))).toHaveLength(5);
  });
});

describe("week windows", () => {
  const unloaded = async (from: string) => {
    const snapshot = await feed().week(from);
    expect(snapshot.rinks).toHaveLength(15);
    for (const rink of snapshot.rinks) {
      expect(rink.fetchedAt).toBeNull();
      expect(rink.stale).toBe(false);
    }
    return snapshot;
  };

  it("a week beyond the fetched days or past the prune horizon is not loaded", async () => {
    await start();
    await drain(START + HOUR);
    expect(
      (await feed().week("2026-12-14")).rinks[0]?.fetchedAt,
    ).not.toBeNull();
    expect(
      (await feed().week("2026-11-16")).rinks[0]?.fetchedAt,
    ).not.toBeNull();
    await unloaded("2026-12-21");
    await unloaded("2026-11-09");
  });

  it("rejects a Monday more than 8 weeks away and a malformed date", async () => {
    await runInDurableObject(feed(), async (instance) => {
      await expect(instance.week("2027-02-01")).rejects.toThrow("too far");
      await expect(instance.week("2026-09-28")).rejects.toThrow("too far");
      await expect(instance.week("2027-01-25")).resolves.toBeDefined();
      await expect(instance.week("2026-10-05")).resolves.toBeDefined();
      await expect(instance.week("soon")).rejects.toThrow();
    });
  });

  it.each([
    [
      "2027-03-10T12:00:00Z",
      "2027-03-08",
      "2027-03-08T08:00:00Z",
      "2027-03-15T07:00:00Z",
    ],
    [
      "2026-10-28T12:00:00Z",
      "2026-10-26",
      "2026-10-26T07:00:00Z",
      "2026-11-02T08:00:00Z",
    ],
  ])(
    "the week of %s runs Monday to Monday in Los Angeles",
    async (now, monday, lo, hi) => {
      vi.setSystemTime(Date.parse(now));
      const start = Date.parse(lo) / 1000;
      const end = Date.parse(hi) / 1000;
      await runInDurableObject(feed(), (_instance, state) => {
        for (const [ref, at] of [
          ["before", start - 1],
          ["first", start],
          ["last", end - 1],
          ["after", end],
        ] as const)
          state.storage.sql.exec(
            "INSERT INTO sessions (rink_id, ref, starts_at, ends_at) VALUES ('kraken', ?, ?, ?)",
            ref,
            at,
            at + 3600,
          );
      });
      const snapshot = await feed().week(monday);
      expect(snapshot.sessions.map((s) => s.ref)).toEqual(["first", "last"]);
    },
  );
});

describe("fetchSource", () => {
  const request = {
    method: "GET",
    url: "https://example.com/x",
    maxBytes: 10,
  } as const;

  it("does not follow a redirect", async () => {
    outbound.mockResolvedValue(
      new Response(null, { status: 302, headers: { Location: "/y" } }),
    );
    expect(await fetchSource(request)).toMatchObject({
      ok: false,
      reason: "status 302",
    });
    expect(outbound).toHaveBeenCalledTimes(1);
    expect(outbound.mock.calls[0]?.[1]?.redirect).toBe("manual");
  });

  it("refuses a body over the cap", async () => {
    outbound.mockResolvedValue(new Response("x".repeat(11)));
    expect(await fetchSource(request)).toEqual({
      ok: false,
      reason: "too large",
    });
    outbound.mockResolvedValue(new Response("x".repeat(10)));
    expect(await fetchSource(request)).toEqual({
      ok: true,
      body: "x".repeat(10),
      headers: expect.any(Headers),
    });
  });

  it("reports a timeout after 30 s", async () => {
    outbound.mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    const pending = fetchSource(request);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await pending).toEqual({ ok: false, reason: "timeout" });
  });
});

describe("league games", () => {
  const FROM = START / 1000;
  const TO = FROM + 15 * (DAY / 1000);
  const named = () => site.calls.filter((c) => isTeams(c));
  const gameCalls = (company?: string) =>
    site.calls.filter(
      (c) => isGames(c) && (!company || c.url.includes(`company=${company}`)),
    );
  const register = (serverId: string, company: string, teamId: number) =>
    feed().registerTeam({ serverId, company, teamId });
  const events = (
    teams: { company: string; id: number }[],
    from = FROM,
    to = TO,
  ) => feed().rinkEvents({ teams, from, to });
  const kr = (...ids: number[]) => ids.map((id) => ({ company: "kraken", id }));
  const sk = (...ids: number[]) =>
    ids.map((id) => ({ company: "snoking", id }));
  const team = (
    id: number,
    name: string,
    season: number,
    status = "active",
  ) => ({
    type: "teams",
    id: String(id),
    attributes: { name, season_id: season, status },
  });
  const teamsDoc = (...teams: ReturnType<typeof team>[]) => ({
    data: teams,
    included: [
      { type: "seasons", id: "1187", attributes: { name: "Fall 2026" } },
      { type: "seasons", id: "1100", attributes: { name: "Spring 2026" } },
    ],
  });
  const stored = () =>
    runInDurableObject(feed(), (_i, state) =>
      state.storage.sql
        .exec<{ id: string; home_id: number | null; away_id: number | null }>(
          "SELECT id, home_id, away_id FROM games ORDER BY id",
        )
        .toArray(),
    );
  const interested = () =>
    runInDurableObject(
      feed(),
      (_i, state) =>
        state.storage.sql.exec("SELECT * FROM game_teams").toArray().length,
    );

  it("makes no request while no team is registered", async () => {
    await start();
    await drain(START + 3 * HOUR);
    expect(gameCalls()).toHaveLength(0);
  });

  it("asks once per company per hour, with the verified includes", async () => {
    await start();
    await register("s1", "kraken", 13465);
    await register("s1", "snoking", 26350);
    await drain(START + 3 * HOUR + 30 * MINUTE);
    for (const company of ["kraken", "snoking"]) {
      const calls = gameCalls(company);
      expect(calls.length).toBeGreaterThanOrEqual(3);
      for (let i = 1; i < calls.length; i++)
        expect(
          (calls[i] as Call).at - (calls[i - 1] as Call).at,
        ).toBeGreaterThanOrEqual(HOUR);
    }
    const params = new URL((gameCalls("kraken")[0] as Call).url).searchParams;
    expect(params.get("filter[start_date__gte]")).toBe("2026-12-01");
    expect(params.get("filter[start_date__lte]")).toBe("2026-12-15");
    expect(params.get("include")).toBe(
      "homeTeam,visitingTeam,resource.facility,league,lockers.resource",
    );
    expect(
      new URL((gameCalls("snoking")[0] as Call).url).searchParams.get(
        "include",
      ),
    ).toBe("homeTeam,visitingTeam,resource.facility,league,lockers.resource");
  });

  it("parses Kraken games with both locker rooms and none", async () => {
    const doc = gamesKrakenDoc();
    const second = doc.data.find((e) => e.id === "401870") as NonNullable<
      (typeof doc.data)[number]
    >;
    (second.relationships as { lockers: { data: unknown[] } }).lockers.data =
      [];
    site.games = () => Response.json(doc);
    await start();
    await register("s1", "kraken", 13465);
    await register("s1", "kraken", 13716);
    await drain(START + 10 * MINUTE);
    const [first] = await events(kr(13465));
    expect(first).toEqual({
      id: "kraken:401563",
      startsAt: Date.parse("2026-12-10T04:55:00Z") / 1000,
      endsAt: Date.parse("2026-12-10T06:10:00Z") / 1000,
      rink: "Kraken Community Iceplex",
      rinkId: "kraken",
      sheet: "Rink 2",
      home: { id: 13465, name: "Skeletons Hockey Club", lockerRoom: "LR18" },
      away: { id: 13727, name: "Kraken Up", lockerRoom: "LR5" },
      changedAt: Date.parse("2026-12-09T19:27:56Z") / 1000,
      fetchedAt: expect.any(Number),
    });
    expect(first?.fetchedAt).toBeGreaterThanOrEqual(START);
    const [none] = await events(kr(13716));
    expect(none?.home.lockerRoom).toBeNull();
    expect(none?.away.lockerRoom).toBeNull();
  });

  it("keeps Sno-King games on publish false, a playoff placeholder, and facility names", async () => {
    const doc = gamesSnokingDoc();
    doc.included.push({
      type: "facilities",
      id: "2",
      attributes: { name: "Renton Ice Arena" },
    } as never);
    site.games = () => Response.json(doc);
    await start();
    await register("s1", "snoking", 26350);
    await drain(START + 10 * MINUTE);
    const [game] = await events(sk(26350));
    expect(game?.id).toBe("snoking:479095");
    expect(game?.rink).toBe("Sno-King Renton");
    expect(game?.rinkId).toBe("snoking-renton");
    expect(game?.home.lockerRoom).toBe("Locker Room 8");
    expect(game?.away.lockerRoom).toBe("Locker Room 6");
    const rows = await stored();
    expect(rows.map((r) => r.id)).toContain("snoking:493192");
    expect(rows.find((r) => r.id === "snoking:493192")).toMatchObject({
      home_id: null,
      away_id: null,
    });
    const kirkland = await events(sk(26310));
    expect(kirkland[0]?.rink).toBe("Sno-King Kirkland");
  });

  it("moves changedAt when a locker room appears", async () => {
    const bare = gamesKrakenDoc();
    for (const e of bare.data)
      (e.relationships as { lockers: { data: unknown[] } }).lockers.data = [];
    site.games = () => Response.json(bare);
    await start();
    await register("s1", "kraken", 13716);
    await drain(START + 10 * MINUTE);
    const [before] = await events(kr(13716));
    expect(before?.home.lockerRoom).toBeNull();
    const full = gamesKrakenDoc();
    for (const e of full.included)
      if (e.type === "events" && e.id === "407111")
        (e.attributes as Record<string, unknown>).mod_d = "2026-12-09T13:00:00";
    site.games = () => Response.json(full);
    await drain(START + 2 * HOUR);
    const [after] = await events(kr(13716));
    expect(after?.home.lockerRoom).toBe("LR7");
    expect(after?.changedAt).toBe(Date.parse("2026-12-09T21:00:00Z") / 1000);
    expect(after?.changedAt).toBeGreaterThan(before?.changedAt ?? 0);
  });

  it("filters rinkEvents by team and range, in time order", async () => {
    await start();
    await register("s1", "kraken", 13465);
    await register("s1", "snoking", 26350);
    await drain(START + 10 * MINUTE);
    expect((await events(kr(13465, 13950))).map((e) => e.id)).toEqual([
      "kraken:401563",
      "kraken:401870",
    ]);
    expect((await events(kr(13727))).map((e) => e.id)).toEqual([
      "kraken:401563",
    ]);
    expect(await events([])).toEqual([]);
    expect(await events(kr(13465), FROM, FROM + 3600)).toEqual([]);
    const all = await events([
      ...kr(13465, 13716),
      ...sk(26350, 26348, 26310, 26305),
    ]);
    const times = all.map((e) => e.startsAt);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it("registration is idempotent and shared: a company is fetched while any server tracks a team", async () => {
    await start();
    await register("s1", "kraken", 13465);
    await register("s1", "kraken", 13465);
    await register("s2", "kraken", 13465);
    expect(await interested()).toBe(2);
    await drain(START + 10 * MINUTE);
    await feed().unregisterTeam({
      serverId: "s1",
      company: "kraken",
      teamId: 13465,
    });
    await drain(START + HOUR + 10 * MINUTE);
    expect(gameCalls("kraken")).toHaveLength(2);
    expect(await events(kr(13465))).toHaveLength(1);
    await feed().unregisterTeam({
      serverId: "s2",
      company: "kraken",
      teamId: 13465,
    });
    const seen = gameCalls().length;
    await drain(START + 5 * HOUR);
    expect(gameCalls()).toHaveLength(seen);
  });

  it("keeps registrations and stored events across a restart", async () => {
    await start();
    await register("s1", "kraken", 13465);
    await drain(START + 10 * MINUTE);
    await evictDurableObject(feed());
    await setEnv({ RINK_FETCH: "on" });
    expect(await interested()).toBe(1);
    expect(await events(kr(13465))).toHaveLength(1);
    const before = gameCalls().length;
    await feed().week(MONDAY_1);
    await drain(START + HOUR + 10 * MINUTE);
    expect(gameCalls().length).toBe(before + 1);
  });

  it("backs off an hour or more after an error and keeps the stored games", async () => {
    expectLogs("rink_source_failed");
    await start();
    await register("s1", "kraken", 13465);
    await drain(START + 10 * MINUTE);
    site.games = () => new Response("no", { status: 500 });
    await drain(START + 3 * HOUR);
    const calls = gameCalls("kraken");
    expect(calls.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < calls.length; i++)
      expect(
        (calls[i] as Call).at - (calls[i - 1] as Call).at,
      ).toBeGreaterThanOrEqual(HOUR);
    expect(await events(kr(13465))).toHaveLength(1);
  });

  it("a worst-case day stays within the ceiling: every paged request on two pages, both kinds of games, both companies, 20 searches", async () => {
    // Successful listings still page and refresh on the normal cadence. The
    // parser and stored rows are covered by the focused schedule and game tests.
    const listing = (page: number, lastPage: number) =>
      Response.json({
        data: [],
        meta: { page: { "current-page": page, "last-page": lastPage } },
      });
    const twoPages = (page: number) => listing(page, 2);
    site.krakenDropIn = twoPages;
    site.snoking = twoPages;
    site.snokingDropIn = twoPages;
    site.kraken = () => listing(1, 1);
    site.games = (_company, page) => twoPages(page);
    site.rectimes = () => Response.json([]);
    // Bond's listing must contain a slot to distinguish it from a missing feed.
    const bond = bondPage(bondSlots().slice(0, 1));
    site.bond = () => new Response(bond);
    // A full Pacific day: 2 December from midnight.
    const midnight = Date.parse("2026-12-02T08:00:00Z");
    vi.setSystemTime(midnight);
    await start();
    await register("s1", "kraken", 13465);
    await register("s1", "snoking", 26350);
    for (let i = 0; i < 20; i++) {
      await feed().games({
        serverId: `s${i % 7}`,
        company: i % 2 ? "kraken" : "snoking",
        teamName: `Team ${i}`,
      });
      await drain(Math.min(midnight + DAY - 1, Date.now() + 40 * MINUTE));
    }
    await drain(midnight + DAY - 1);
    const day = site.calls.filter((c) => c.at >= midnight);
    const pages = new Set<string>();
    for (const call of day) {
      const url = new URL(call.url);
      if (url.pathname !== "/v1/events") continue;
      const query = url.searchParams;
      const company = query.get("company");
      const lane =
        query.get("filter[event_type_id]") ??
        query.get("filter[homeTeam.name__like]");
      pages.add(`${company}:${lane}:${query.get("page[number]") ?? "1"}`);
    }
    expect(pages).toEqual(
      new Set([
        "kraken:%Stick%Puck%:1",
        "kraken:%Drop%:1",
        "kraken:%Drop%:2",
        "kraken:g:1",
        "kraken:g:2",
        "snoking:13:1",
        "snoking:13:2",
        "snoking:9:1",
        "snoking:9:2",
        "snoking:g:1",
        "snoking:g:2",
      ]),
    );
    expect(bondCalls().length).toBeGreaterThan(0);
    expect(day.some((call) => call.url.includes("/bookings/"))).toBe(true);
    expect(named().length).toBe(20);
    expect(day.length).toBeLessThanOrEqual(DAY_CEILING);
  });

  it.each([
    ["Kent Valley Ice Centre", "kent-valley"],
    ["accesso ShoWare Center", null],
    ["Kent Valley", null],
  ])(
    "uses the exact facility for an away game at %s",
    async (venue, rinkId) => {
      const doc = gamesKrakenDoc();
      doc.included.push(
        {
          type: "resources",
          id: "99",
          attributes: { name: "Rink A", facility_id: 7 },
        } as never,
        {
          type: "facilities",
          id: "7",
          attributes: { name: venue },
        } as never,
      );
      const away = doc.data.find((e) => e.id === "401870") as NonNullable<
        (typeof doc.data)[number]
      >;
      (away.attributes as Record<string, unknown>).resource_id = 99;
      site.games = () => Response.json(doc);
      await start();
      await register("s1", "kraken", 13950);
      await register("s1", "kraken", 13465);
      await drain(START + 10 * MINUTE);
      const [visiting] = await events(kr(13950));
      expect(visiting).toMatchObject({
        id: "kraken:401870",
        rink: venue,
        rinkId,
        sheet: "Rink A",
      });
      const [home] = await events(kr(13465));
      expect(home).toMatchObject({
        rink: "Kraken Community Iceplex",
        rinkId: "kraken",
      });
    },
  );

  it("names a Sno-King Renton game by the pack rink", async () => {
    await start();
    await register("s1", "snoking", 26350);
    await drain(START + 10 * MINUTE);
    const [game] = await events(sk(26350));
    expect(game).toMatchObject({
      rink: "Sno-King Renton",
      rinkId: "snoking-renton",
    });
  });

  it("keeps two companies that share a team id apart", async () => {
    const doc = JSON.parse(
      JSON.stringify(gamesSnokingDoc()).replaceAll("26350", "13465"),
    );
    site.games = (company) =>
      Response.json(company === "kraken" ? gamesKrakenDoc() : doc);
    await start();
    await register("s1", "kraken", 13465);
    await register("s1", "snoking", 13465);
    await drain(START + 10 * MINUTE);
    expect((await events(kr(13465))).map((e) => e.id)).toEqual([
      "kraken:401563",
    ]);
    expect((await events(sk(13465))).map((e) => e.id)).toEqual([
      "snoking:479095",
    ]);
    expect(await events([...kr(13465), ...sk(13465)])).toHaveLength(2);
  });

  it("skips a game that ends before it starts, and takes the fetch time for a missing change time", async () => {
    expectLogs("rink_game_skipped");
    const doc = gamesKrakenDoc();
    const [bad, bare] = doc.data as NonNullable<(typeof doc.data)[number]>[];
    const a = (bad as NonNullable<typeof bad>).attributes as Record<
      string,
      unknown
    >;
    a.end_gmt = a.start_gmt;
    const b = bare as NonNullable<typeof bare>;
    (b.attributes as Record<string, unknown>).mod_d = null;
    (b.relationships as { lockers: { data: unknown[] } }).lockers.data = [];
    site.games = () => Response.json(doc);
    await start();
    await register("s1", "kraken", 13465);
    await register("s1", "kraken", 13716);
    await register("s1", "kraken", 13950);
    await drain(START + 10 * MINUTE);
    const all = await events(kr(13465, 13716, 13950, 13727));
    expect(all.map((e) => e.id)).toEqual(["kraken:401870"]);
    expect(all[0]?.changedAt).toBeGreaterThanOrEqual(START / 1000);
    expect(all[0]?.changedAt).toBeLessThan(START / 1000 + 600);
  });

  it("keeps the first of a game repeated across pages", async () => {
    expectLogs("rink_game_skipped");
    const doc = gamesKrakenDoc();
    const [first, second] = doc.data;
    const page = (data: unknown[], n: number) =>
      Response.json({
        ...doc,
        data,
        meta: { page: { "current-page": n, "last-page": 2 } },
      });
    site.games = (_c, n) =>
      n === 1 ? page([first], 1) : page([first, second], 2);
    await start();
    await register("s1", "kraken", 13465);
    await register("s1", "kraken", 13950);
    await drain(START + 10 * MINUTE);
    expect((await events(kr(13465, 13950))).map((e) => e.id).sort()).toEqual([
      "kraken:401563",
      "kraken:401870",
    ]);
  });

  it("fails the company on a reshaped payload", async () => {
    expectLogs("rink_source_failed");
    site.games = () => Response.json({ nothing: true });
    await start();
    await register("s1", "kraken", 13465);
    await drain(START + 10 * MINUTE);
    expect(await events(kr(13465))).toEqual([]);
    expect(await feed().gamesStatus({ company: "kraken" })).toEqual({
      fetchedAt: null,
      failing: true,
    });
  });

  it("reads the change time in the repeated hour as the later one", async () => {
    const doc = gamesKrakenDoc();
    for (const e of [...doc.data, ...doc.included])
      if (e.type === "events")
        (e.attributes as Record<string, unknown>).mod_d = "2026-11-01T01:30:00";
    site.games = () => Response.json(doc);
    await start();
    await register("s1", "kraken", 13465);
    await drain(START + 10 * MINUTE);
    const [game] = await events(kr(13465));
    expect(game?.changedAt).toBe(Date.parse("2026-11-01T09:30:00Z") / 1000);
  });

  it("reports the last good fetch, and a failed hourly fetch keeps the events and their time", async () => {
    expectLogs("rink_source_failed");
    await start();
    expect(await feed().gamesStatus({ company: "kraken" })).toEqual({
      fetchedAt: null,
      failing: false,
    });
    await register("s1", "kraken", 13465);
    await drain(START + 10 * MINUTE);
    const status = await feed().gamesStatus({ company: "kraken" });
    expect(status.failing).toBe(false);
    expect(status.fetchedAt).toBeGreaterThanOrEqual(START);
    const [before] = await events(kr(13465));
    site.games = () => new Response("no", { status: 500 });
    await drain(START + 2 * HOUR + 10 * MINUTE);
    expect(await feed().gamesStatus({ company: "kraken" })).toEqual({
      fetchedAt: status.fetchedAt,
      failing: true,
    });
    const [after] = await events(kr(13465));
    expect(after).toEqual(before);
    expect(after?.fetchedAt).toBe(status.fetchedAt);
  });

  describe("team lookup", () => {
    it("matches one team, registers it and caches the search", async () => {
      site.teams = () =>
        Response.json(
          teamsDoc(
            team(26350, "Molsonaters", 1187),
            team(1498, "Molsonaters", 1100, "inactive"),
          ),
        );
      await start();
      const query = {
        serverId: "s1",
        company: "snoking",
        teamName: "Molsonaters",
      };
      expect(await feed().games(query)).toEqual({ status: "pending" });
      await drain(START + 10 * MINUTE);
      expect(await feed().games({ ...query, seasonHint: "fall" })).toEqual({
        status: "matched",
        team: { id: 26350, name: "Molsonaters", season: "Fall 2026" },
      });
      expect(await interested()).toBe(1);
      expect(named()).toHaveLength(1);
      expect(
        new URL((named()[0] as Call).url).searchParams.get(
          "filter[name__like]",
        ),
      ).toBe("%Molsonaters%");
    });

    it("returns candidates for an ambiguous and for an unknown name, never a guess", async () => {
      site.teams = (_c, like) =>
        like.includes("Unknown")
          ? Response.json(teamsDoc())
          : Response.json(
              teamsDoc(team(1, "Pucks A", 1187), team(2, "Pucks B", 1187)),
            );
      await start();
      await feed().games({
        serverId: "s1",
        company: "kraken",
        teamName: "Pucks",
      });
      await feed().games({
        serverId: "s1",
        company: "kraken",
        teamName: "Unknown",
      });
      await drain(START + 10 * MINUTE);
      expect(
        await feed().games({
          serverId: "s1",
          company: "kraken",
          teamName: "Pucks",
        }),
      ).toEqual({
        status: "candidates",
        candidates: [
          { id: 1, name: "Pucks A", season: "Fall 2026" },
          { id: 2, name: "Pucks B", season: "Fall 2026" },
        ],
      });
      expect(
        await feed().games({
          serverId: "s1",
          company: "kraken",
          teamName: "Unknown",
        }),
      ).toEqual({ status: "candidates", candidates: [] });
      expect(await interested()).toBe(0);
      await drain(START + 3 * HOUR);
      expect(gameCalls()).toHaveLength(0);
    });

    const ask = (serverId: string, name: string, company = "kraken") =>
      feed().games({ serverId, company, teamName: name });

    it("answers busy over 3 pending searches for a server and 10 for the pack", async () => {
      await start();
      for (const n of [1, 2, 3])
        expect((await ask("s1", `A${n}`)).status).toBe("pending");
      expect(await ask("s1", "A4")).toEqual({ status: "busy" });
      for (const server of ["s2", "s3", "s4"])
        for (const n of [1, 2, 3]) {
          const answer = await ask(server, `${server}-${n}`);
          expect(answer.status).toBe(
            server === "s4" && n > 1 ? "busy" : "pending",
          );
        }
      expect(await ask("s5", "B1")).toEqual({ status: "busy" });
      expect((await ask("s1", "A1")).status).toBe("pending");
    });

    it("sends 6 searches a day for one server and leaves the rest of the day to others", async () => {
      const midnight = Date.parse("2026-12-02T08:00:00Z");
      vi.setSystemTime(midnight);
      await start();
      for (let i = 0; i < 6; i++) {
        expect((await ask("s1", `Team ${i}`)).status).toBe("pending");
        await drain(Date.now() + 20 * MINUTE);
      }
      expect(await ask("s1", "Team 6")).toEqual({ status: "busy" });
      expect((await ask("s2", "Other")).status).toBe("pending");
      await drain(Date.now() + 20 * MINUTE);
      expect(named()).toHaveLength(7);
      vi.setSystemTime(midnight + DAY + MINUTE);
      expect((await ask("s1", "Team 6")).status).toBe("pending");
    });

    it("sends searches after the schedule and games requests", async () => {
      await start();
      await register("s1", "kraken", 13465);
      await ask("s1", "Pucks");
      await drain(START + 30 * MINUTE);
      const urls = dataCalls().map((c) => c.url);
      const first = urls.findIndex((u) => u.includes("/teams"));
      expect(first).toBeGreaterThan(0);
      expect(
        urls
          .slice(0, first)
          .some(
            (u) =>
              u.includes("event_type_id%5D=g") ||
              u.includes("event_type_id]=g"),
          ),
      ).toBe(true);
      expect(
        urls
          .slice(first)
          .some((u) => !u.includes("/teams") && !u.includes("event_type_id")),
      ).toBe(false);
    });

    it("sends 20 searches a day and holds the rest for the next day", async () => {
      const midnight = Date.parse("2026-12-02T08:00:00Z");
      vi.setSystemTime(midnight);
      await start();
      for (let i = 0; i < 21; i++) {
        await ask(`s${i % 7}`, `Team ${i}`, i % 2 ? "kraken" : "snoking");
        await drain(Math.min(midnight + DAY - 1, Date.now() + 20 * MINUTE));
      }
      await drain(midnight + DAY - 1);
      expect(named()).toHaveLength(20);
      await drain(midnight + DAY + 2 * HOUR);
      expect(named()).toHaveLength(21);
    });

    it("leaves a search for one more server when four have used all they may", async () => {
      vi.setSystemTime(Date.parse("2026-12-02T08:00:00Z"));
      await start();
      for (let i = 0; i < 24; i++) {
        await ask(`s${i % 4}`, `Team ${i}`, i % 2 ? "kraken" : "snoking");
        await drain(Date.now() + 20 * MINUTE);
      }
      expect(named().length).toBeLessThan(20);
      const before = named().length;
      expect((await ask("s9", "Other")).status).toBe("pending");
      await drain(Date.now() + 20 * MINUTE);
      expect(named()).toHaveLength(before + 1);
    });

    it("sends an open search for another server when its own has none left today", async () => {
      vi.setSystemTime(Date.parse("2026-12-02T08:00:00Z"));
      await start();
      for (let i = 0; i < 5; i++) {
        await ask("s1", `Team ${i}`);
        await drain(Date.now() + 20 * MINUTE);
      }
      await ask("s1", "Shared");
      await ask("s1", "Last");
      await drain(Date.now() + 40 * MINUTE);
      expect(named()).toHaveLength(6);
      const open = () =>
        runInDurableObject(feed(), (_instance, state) =>
          state.storage.sql
            .exec<{ name: string }>(
              "SELECT name FROM team_lookups WHERE want=1",
            )
            .toArray()
            .map((row) => row.name),
        );
      const [held] = await open();
      expect(held).toBeDefined();
      expect((await ask("s2", held as string)).status).toBe("pending");
      await drain(Date.now() + 20 * MINUTE);
      expect(named()).toHaveLength(7);
    });

    it("waits an hour after a failed search and drops it after 5 failures", async () => {
      expectLogs("rink_source_failed");
      site.teams = () => new Response("no", { status: 500 });
      await start();
      expect(await ask("s1", "Pucks")).toEqual({ status: "pending" });
      await drain(START + 8 * HOUR);
      const calls = named();
      expect(calls).toHaveLength(5);
      for (let i = 1; i < calls.length; i++)
        expect(
          (calls[i] as Call).at - (calls[i - 1] as Call).at,
        ).toBeGreaterThanOrEqual(HOUR);
      site.teams = () => Response.json(teamsDoc());
      expect(await ask("s1", "Pucks")).toEqual({ status: "pending" });
    });

    it("drops a search that was last asked for over 7 days ago", async () => {
      await start();
      await setEnv({ RINK_FETCH: "off" });
      await ask("s1", "Pucks");
      vi.setSystemTime(START + 8 * DAY);
      await setEnv({ RINK_FETCH: "on" });
      await feed().week("2026-12-07");
      await drain(START + 8 * DAY + HOUR);
      expect(named()).toHaveLength(0);
      const left = await runInDurableObject(
        feed(),
        (_i, state) =>
          state.storage.sql.exec("SELECT * FROM team_lookups").toArray().length,
      );
      expect(left).toBe(0);
    });

    it("serves the old answer while it refreshes", async () => {
      site.teams = () =>
        Response.json(teamsDoc(team(26350, "Molsonaters", 1187)));
      await start();
      await ask("s1", "Molsonaters", "snoking");
      await drain(START + 10 * MINUTE);
      const matched = {
        status: "matched",
        team: { id: 26350, name: "Molsonaters", season: "Fall 2026" },
      };
      expect(await ask("s1", "Molsonaters", "snoking")).toEqual(matched);
      vi.setSystemTime(START + 25 * HOUR);
      expect(await ask("s1", "Molsonaters", "snoking")).toEqual(matched);
      expect(await ask("s1", "Molsonaters", "snoking")).toEqual(matched);
      await drain(START + 26 * HOUR);
      expect(named()).toHaveLength(2);
      expect(await ask("s1", "Molsonaters", "snoking")).toEqual(matched);
    });

    it("sorts newest first and returns candidates, never a match, when more teams exist", async () => {
      site.teams = () =>
        Response.json({
          ...teamsDoc(team(26350, "Molsonaters", 1187)),
          meta: { page: { "current-page": 1, "last-page": 3 } },
        });
      await start();
      await ask("s1", "Molsonaters", "snoking");
      await drain(START + 10 * MINUTE);
      expect(new URL((named()[0] as Call).url).searchParams.get("sort")).toBe(
        "-id",
      );
      expect(await ask("s1", "Molsonaters", "snoking")).toEqual({
        status: "candidates",
        candidates: [{ id: 26350, name: "Molsonaters", season: "Fall 2026" }],
      });
      expect(await interested()).toBe(0);
    });

    it("never matches an inactive team", async () => {
      site.teams = () =>
        Response.json(teamsDoc(team(1498, "Molsonaters", 1100, "inactive")));
      await start();
      await ask("s1", "Molsonaters", "snoking");
      await drain(START + 10 * MINUTE);
      expect(await ask("s1", "Molsonaters", "snoking")).toEqual({
        status: "candidates",
        candidates: [{ id: 1498, name: "Molsonaters", season: "Spring 2026" }],
      });
      expect(await interested()).toBe(0);
    });
  });
});
