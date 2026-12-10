import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Core } from "../src/core/module";
import type { Env } from "../src/env";
import type { RinkFeed } from "../src/stick-puck/feed";
import { stickPuckModule } from "../src/stick-puck/module";
import { PACKS, SEATTLE } from "../src/stick-puck/packs/index";
import { arenaWeekOf } from "../src/stick-puck/posts";
import { arenaMessage } from "../src/stick-puck/render";
import { saveSpSettings } from "../src/stick-puck/settings";
import { stickPuckTick, stickPuckWake } from "../src/stick-puck/tick";
import type { Interest, RinkPort, WeekSnapshot } from "../src/stick-puck/types";
import { admin, verifyStored, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
import {
  bondPage,
  bondSlots,
  fakeRinks,
  gamesKrakenDoc,
  gamesSnokingDoc,
  krakenDoc,
  krakenDropInDoc,
  rectimesBookings,
  snokingDoc,
  snokingDropInDoc,
} from "./stick-puck-fixtures";
import {
  drainScale,
  SCALE,
  scaleCalls,
  scaleData,
  scaleFeed,
  useScale,
} from "./support/rink-scale";
import { swapModule } from "./team-stub";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.parse("2026-12-01T16:00:00Z");
const MONDAY = "2026-11-30";
const CHANNEL = "100000000000000777";
const ids = (...numbers: number[]) =>
  numbers.map((n) => `r${String(n).padStart(2, "0")}`);
const range = (from: number, to: number) =>
  ids(...Array.from({ length: to - from + 1 }, (_, i) => from + i));
const P01 = "p01.scale.test";
const P02 = "p02.scale.test";
const T01 = "t01.scale.test";

describe("interest", () => {
  useScale({ token: true });

  const feedOf = (name = "scale") =>
    env.RINK_FEEDS.getByName(name) as DurableObjectStub<RinkFeed>;
  const turnOn = (stub = scaleFeed()) =>
    runInDurableObject(stub, (instance) => {
      const target = instance as unknown as { env: Env };
      target.env = { ...target.env, RINK_FETCH: "on" };
    });
  const tell = (serverId: string, rinks: string[], stub = scaleFeed()) =>
    stub.week(MONDAY, { serverId, rinks });
  const sql = <T extends Record<string, SqlStorageValue>>(
    query: string,
    stub = scaleFeed(),
  ) =>
    runInDurableObject(stub, (_i, state) =>
      state.storage.sql.exec<T>(query).toArray(),
    );
  const hostsCalled = () => [...new Set(scaleCalls.map((c) => c.host))].sort();
  const storedRinks = async () =>
    (await sql<{ rink_id: string }>("SELECT DISTINCT rink_id FROM sessions"))
      .map((r) => r.rink_id)
      .sort();
  const alarmAt = () =>
    runInDurableObject(scaleFeed(), (_i, state) =>
      state.storage.kv.get<number>("alarmAt"),
    );

  describe("what the feed fetches", () => {
    it("fetches only the hosts of the followed rinks over a day", async () => {
      await turnOn();
      await tell("s1", ids(1, 2, 3));
      await drainScale(START + DAY);
      expect(hostsCalled()).toEqual([P01]);
      expect(scaleData().length).toBeGreaterThan(0);
      expect(await storedRinks()).toEqual(ids(1, 2, 3));
    });

    it("sends a shared instance request that stores only the followed rink", async () => {
      await turnOn();
      await tell("s1", ids(31));
      await drainScale(START + 2 * HOUR);
      expect(hostsCalled()).toEqual([T01]);
      expect(await storedRinks()).toEqual(ids(31));
    });

    it("stops asking for a rink once it is unfollowed", async () => {
      await turnOn();
      await tell("s1", ids(1, 4));
      await drainScale(START + 2 * HOUR);
      expect(hostsCalled()).toEqual([P01, P02]);
      await tell("s1", ids(1));
      scaleCalls.length = 0;
      await drainScale(START + 14 * HOUR);
      expect(hostsCalled()).toEqual([P01]);
    });

    it("plans nothing once every server's interest has expired", async () => {
      await turnOn();
      await tell("s1", ids(1));
      await drainScale(START + HOUR);
      expect(scaleCalls.length).toBeGreaterThan(0);
      scaleCalls.length = 0;
      vi.setSystemTime(START + 15 * DAY);
      await drainScale(START + 16 * DAY);
      expect(scaleCalls).toHaveLength(0);
      expect(await sql("SELECT * FROM interest")).toHaveLength(0);
      expect(await sql("SELECT * FROM interest_servers")).toHaveLength(0);
    });

    it("fetches the union of two servers, and a rink stays while the other follows it", async () => {
      await turnOn();
      await tell("a", ids(1));
      await tell("b", ids(1, 4));
      await drainScale(START + 2 * HOUR);
      expect(hostsCalled()).toEqual([P01, P02]);
      await tell("b", []);
      scaleCalls.length = 0;
      await drainScale(START + 14 * HOUR);
      expect(hostsCalled()).toEqual([P01]);
      await tell("a", []);
      scaleCalls.length = 0;
      await drainScale(START + 26 * HOUR);
      expect(scaleCalls).toHaveLength(0);
    });

    it("returns only the followed rinks, and nothing that names the server", async () => {
      await turnOn();
      await tell("s1", ids(1, 2, 3));
      await drainScale(START + 2 * HOUR);
      const wide = await scaleFeed().week(MONDAY);
      const narrow = await tell("secret-server-id", range(1, 3));
      expect(new Set(narrow.rinks.map((r) => r.id))).toEqual(
        new Set(range(1, 3)),
      );
      expect(narrow.rinks).toHaveLength(6);
      expect(new Set(narrow.sessions.map((s) => s.rinkId))).toEqual(
        new Set(range(1, 3)),
      );
      expect(narrow.rinks).toEqual(
        wide.rinks.filter((r) => range(1, 3).includes(r.id)),
      );
      expect(JSON.stringify(narrow)).not.toContain("secret-server-id");
      expect(wide.rinks).toHaveLength(100);
    });

    it("keeps the interest through a restart", async () => {
      await turnOn();
      await tell("s1", ids(1));
      await evictDurableObject(scaleFeed());
      await turnOn();
      await tell("s1", ids(1));
      await drainScale(START + 2 * HOUR);
      expect(hostsCalled()).toEqual([P01]);
    });
  });

  describe("recording interest", () => {
    const seen = () =>
      sql<{ seen_at: number }>("SELECT seen_at FROM interest ORDER BY rink_id");
    it("writes nothing for the same interest within a day, and refreshes it after", async () => {
      await tell("s1", ids(1, 2));
      const first = await seen();
      expect(first).toHaveLength(2);
      vi.setSystemTime(START + 3 * HOUR);
      await tell("s1", ids(2, 1, 1));
      expect(await seen()).toEqual(first);
      vi.setSystemTime(START + 25 * HOUR);
      await tell("s1", ids(1, 2));
      expect(await seen()).toEqual([
        { seen_at: START + 25 * HOUR },
        { seen_at: START + 25 * HOUR },
      ]);
      expect(await sql("SELECT * FROM interest_servers")).toHaveLength(1);
    });

    it("replaces a server's rinks when they change and leaves other servers alone", async () => {
      await tell("a", ids(1, 2));
      await tell("b", ids(3));
      await tell("a", ids(4));
      expect(
        await sql("SELECT server_id, rink_id FROM interest ORDER BY 1, 2"),
      ).toEqual([
        { server_id: "a", rink_id: "r04" },
        { server_id: "b", rink_id: "r03" },
      ]);
    });

    it("stays consistent when two servers read while an alarm runs", async () => {
      await turnOn();
      await tell("a", ids(1));
      await runInDurableObject(scaleFeed(), async (instance) => {
        const feed = instance as unknown as RinkFeed & {
          alarm(): Promise<void>;
        };
        const [a, b] = await Promise.all([
          feed.week(MONDAY, { serverId: "a", rinks: ids(1, 4) }),
          feed.week(MONDAY, { serverId: "b", rinks: ids(7) }),
          feed.alarm(),
          feed.week(MONDAY, { serverId: "b", rinks: ids(7) }),
        ]);
        expect(new Set(a.rinks.map((r) => r.id))).toEqual(new Set(ids(1, 4)));
        expect(new Set(b.rinks.map((r) => r.id))).toEqual(new Set(ids(7)));
      });
      expect(
        await sql("SELECT server_id, rink_id FROM interest ORDER BY 1, 2"),
      ).toEqual([
        { server_id: "a", rink_id: "r01" },
        { server_id: "a", rink_id: "r04" },
        { server_id: "b", rink_id: "r07" },
      ]);
      expect(await sql("SELECT * FROM interest_servers")).toHaveLength(2);
    });
  });

  describe("a newly followed rink", () => {
    it("is fetched next, ahead of every other due group, without bypassing the spacing", async () => {
      await turnOn();
      await tell("s1", ids(1));
      await drainScale(START + 2 * HOUR);
      const sentAt = await runInDurableObject(scaleFeed(), (_i, state) =>
        state.storage.kv.get<number>("lastSent"),
      );
      scaleCalls.length = 0;
      await tell("s1", ids(1, 4));
      // The wake is the feed's own: never sooner than the spacing after the last request.
      expect(await alarmAt()).toBeGreaterThanOrEqual(
        (sentAt ?? 0) + 10 * SECOND,
      );
      await drainScale(Date.now() + 5 * MINUTE);
      const first = scaleData()[0];
      expect(first?.host).toBe(P02);
      for (let i = 1; i < scaleCalls.length; i++)
        expect(
          (scaleCalls[i] as { at: number }).at -
            (scaleCalls[i - 1] as { at: number }).at,
        ).toBeGreaterThanOrEqual(10 * SECOND);
    });

    it("a cold wake still honours the daily cap of its host", async () => {
      expectLogs("rink_host_capped");
      await turnOn();
      await tell("s1", ids(1));
      await runInDurableObject(scaleFeed(), (_i, state) =>
        state.storage.kv.put(`hostDay:${P02}`, {
          day: "2026-12-01",
          sent: 40,
        }),
      );
      await tell("s1", ids(1, 4));
      scaleCalls.length = 0;
      await drainScale(START + 8 * HOUR);
      expect(scaleCalls.filter((c) => c.host === P02)).toHaveLength(0);
    });

    it("is fetched in a group with a sibling that is not due yet, and the pair comes back in step", async () => {
      await turnOn();
      await tell("s1", ids(1));
      await drainScale(START + 2 * HOUR);
      await tell("s1", ids(1, 2));
      await drainScale(START + 3 * HOUR);
      const rows = await sql<{ rink_id: string; next_attempt: number }>(
        "SELECT rink_id, next_attempt FROM rink_kinds WHERE rink_id IN ('r01', 'r02') AND kind = 'stick-puck' ORDER BY rink_id",
      );
      expect(rows[1]?.next_attempt).toBe(rows[0]?.next_attempt);
    });
  });

  describe("a league team keeps its games without a follow", () => {
    it("fetches the games of a linked company while no server follows its rinks", async () => {
      const calls: string[] = [];
      outbound.mockImplementation(async (input) => {
        const url = new URL(
          String(input instanceof Request ? input.url : input),
        );
        calls.push(url.href);
        if (url.pathname === "/robots.txt")
          return new Response("User-agent: *\nAllow: /\n");
        const company = url.searchParams.get("company") ?? "";
        if (url.pathname.endsWith("/teams"))
          return Response.json({ data: [], included: [] });
        if (url.searchParams.get("filter[event_type_id]") === "g")
          return Response.json(
            company === "kraken" ? gamesKrakenDoc() : gamesSnokingDoc(),
          );
        if (url.host === "api.rectimes.com")
          return Response.json(rectimesBookings());
        if (url.host === "schedule.bondsports.co")
          return new Response(bondPage(bondSlots()));
        if (company === "kraken")
          return Response.json(
            url.searchParams.get("filter[homeTeam.name__like]") === "%Drop%"
              ? krakenDropInDoc()
              : krakenDoc(),
          );
        return Response.json(
          url.searchParams.get("filter[event_type_id]") === "9"
            ? snokingDropInDoc()
            : snokingDoc(),
        );
      });
      const seattle = feedOf("seattle");
      await turnOn(seattle);
      const bondRink = SEATTLE.rinks.find(
        (r) => (r.source as { adapter: string }).adapter === "bond",
      );
      await seattle.week(MONDAY, {
        serverId: "s1",
        rinks: [bondRink?.id as string],
      });
      await seattle.registerTeam({
        serverId: "s1",
        company: "kraken",
        teamId: 13465,
      });
      await drainScale(START + 3 * HOUR);
      await runInDurableObject(seattle, async (instance, state) => {
        for (let i = 0; i < 400; i++) {
          const at =
            (await state.storage.getAlarm()) === null
              ? null
              : (state.storage.kv.get<number>("alarmAt") ?? null);
          if (at === null || at > START + 3 * HOUR) return;
          if (at > Date.now()) vi.setSystemTime(at);
          await state.storage.deleteAlarm();
          await (instance as unknown as { alarm(): Promise<void> }).alarm();
        }
      });
      const games = calls.filter((u) =>
        u.includes("filter%5Bevent_type_id%5D=g"),
      );
      expect(games.length).toBeGreaterThanOrEqual(2);
      expect(
        calls.filter(
          (u) =>
            u.includes("company=kraken") &&
            !u.includes("filter%5Bevent_type_id%5D=g") &&
            !u.includes("/teams"),
        ),
      ).toHaveLength(0);
      expect(calls.some((u) => u.includes("bondsports"))).toBe(true);
    });
  });

  describe("Seattle with a server that follows everything", () => {
    const site = (calls: string[]) =>
      outbound.mockImplementation(async (input) => {
        const url = new URL(
          String(input instanceof Request ? input.url : input),
        );
        calls.push(url.href);
        if (url.pathname === "/robots.txt")
          return new Response("User-agent: *\nAllow: /\n");
        if (url.host === "api.daysmartrecreation.com") {
          const company = url.searchParams.get("company") ?? "";
          if (url.pathname.endsWith("/teams"))
            return Response.json({ data: [], included: [] });
          if (url.searchParams.get("filter[event_type_id]") === "g")
            return Response.json(
              company === "kraken" ? gamesKrakenDoc() : gamesSnokingDoc(),
            );
          if (company === "kraken")
            return Response.json(
              url.searchParams.get("filter[homeTeam.name__like]") === "%Drop%"
                ? krakenDropInDoc()
                : krakenDoc(),
            );
          return Response.json(
            url.searchParams.get("filter[event_type_id]") === "9"
              ? snokingDropInDoc()
              : snokingDoc(),
          );
        }
        if (url.host === "api.rectimes.com")
          return Response.json(rectimesBookings());
        if (url.host === "schedule.bondsports.co")
          return new Response(bondPage(bondSlots()));
        throw new Error("Unexpected network request in test");
      });
    const day = async (interest?: Interest) => {
      const calls: string[] = [];
      site(calls);
      const seattle = feedOf("seattle");
      await turnOn(seattle);
      await seattle.week(MONDAY, interest);
      let hour = 0;
      await runInDurableObject(seattle, async (instance, state) => {
        for (let i = 0; i < 400; i++) {
          const at =
            (await state.storage.getAlarm()) === null
              ? null
              : (state.storage.kv.get<number>("alarmAt") ?? null);
          if (at === null || at > START + DAY) return;
          if (hour === 0 && at > START + HOUR) hour = calls.length;
          if (at > Date.now()) vi.setSystemTime(at);
          await state.storage.deleteAlarm();
          await (instance as unknown as { alarm(): Promise<void> }).alarm();
        }
      });
      return { calls, hour, snapshot: await seattle.week(MONDAY, interest) };
    };
    const everything = {
      serverId: "s1",
      rinks: SEATTLE.rinks.map((r) => r.id),
    };

    it("sends the same requests over a day as a feed nobody has told", async () => {
      const none = await day();
      expect(none.calls).toHaveLength(107);
      expect(none.hour).toBe(9);
    });

    it("sends the same requests, with the same snapshot and version, when a server follows every rink", async () => {
      const all = await day(everything);
      expect(all.calls).toHaveLength(107);
      expect(all.hour).toBe(9);
      expect(all.calls.filter((u) => !u.endsWith("/robots.txt"))).toHaveLength(
        104,
      );
      const plain = await feedOf("seattle").week(MONDAY);
      expect(all.snapshot).toEqual(plain);
    });
  });

  describe("the Workshop side", () => {
    // The kit registers the pack for the feed; the Workshop reads areas from PACKS, so the file adds it there too.
    let restore = () => {};
    beforeAll(() => {
      Object.assign(PACKS, { scale: SCALE });
      // The second run of the suite registers a module that throws; this describe needs the real one.
      restore = swapModule({ ...stickPuckModule });
    });
    afterAll(() => {
      restore();
      delete (PACKS as Record<string, unknown>).scale;
    });
    beforeEach(() => {
      vi.setSystemTime(START);
    });
    const serve = (
      week: (from: string, interest?: Interest) => Promise<WeekSnapshot>,
    ) =>
      ({
        serverId: "ws-1",
        feed: () => ({ ...fakeRinks({ week }).feed(), week }),
      }) satisfies RinkPort;
    const configure = async (follow: string[]) => {
      await runInDurableObject(workshop(), (_i, state) => {
        saveSpSettings(
          state.storage.sql,
          {
            area: "scale" as never,
            channelId: CHANNEL,
            follow: { all: false, regions: [], rinks: follow },
          },
          admin.id,
          Date.now(),
        );
      });
      await verifyStored();
    };
    const message = (core: Core, rinkId: string) => {
      const week = arenaWeekOf(
        core,
        "scale" as never,
        MONDAY,
        rinkId,
        Date.now(),
      );
      return JSON.stringify(week && arenaMessage(week, 1, 1, []));
    };

    it("tells the feed what the server follows, and shows a rink the feed has not loaded as not available", async () => {
      await turnOn();
      const asked: (Interest | undefined)[] = [];
      const port: RinkPort = {
        serverId: "ws-1",
        feed: () =>
          ({
            week: (from: string, interest?: Interest) => {
              asked.push(interest);
              return scaleFeed().week(from, interest);
            },
          }) as never,
      };
      await configure(ids(1));
      await runInDurableObject(workshop(), async (_i, state) => {
        const core = { storage: state.storage, rinks: port } as Core;
        await stickPuckTick(core);
        expect(asked[0]).toEqual({ serverId: "ws-1", rinks: ids(1) });
        await drainScale(START + 2 * HOUR);
        await stickPuckTick(core);
        expect(message(core, "r01")).not.toContain("Schedule not available");
      });
      await configure(ids(1, 4));
      await runInDurableObject(workshop(), async (_i, state) => {
        const core = { storage: state.storage, rinks: port } as Core;
        await stickPuckTick(core);
        expect(message(core, "r04")).toContain("Schedule not available");
        expect(message(core, "r04")).not.toContain("No Stick and Puck");
        await drainScale(Date.now() + 5 * MINUTE);
        await stickPuckTick(core);
        expect(message(core, "r04")).not.toContain("Schedule not available");
      });
    });

    it("looks again every five minutes for an hour after a follow changes, and a repeated save changes nothing", async () => {
      await configure(ids(1));
      const times = (core: Pick<Core, "storage">) => ({
        changed: core.storage.sql
          .exec<{ c: number }>(
            "SELECT follow_changed_at AS c FROM sp_settings WHERE id = 1",
          )
          .one().c,
      });
      await runInDurableObject(workshop(), async (_i, state) => {
        const first = times({ storage: state.storage }).changed;
        saveSpSettings(
          state.storage.sql,
          { follow: { all: false, regions: [], rinks: ids(1) } },
          admin.id,
          Date.now() + MINUTE,
        );
        expect(times({ storage: state.storage }).changed).toBe(first);
        const core = { storage: state.storage } as Core;
        // Not yet told: wake now.
        expect(stickPuckWake(core).some((t) => t <= Date.now())).toBe(true);
        const port = serve(async (from) => ({
          from,
          sessions: [],
          rinks: [],
          version: "v",
        }));
        await stickPuckTick({ ...core, rinks: port });
        const woken = stickPuckWake(core);
        expect(woken).toContain(Date.now() + 5 * MINUTE);
        vi.setSystemTime(START + 2 * HOUR);
        expect(stickPuckWake(core)).not.toContain(Date.now() + 5 * MINUTE);
      });
    });

    it("logs a stored week over a megabyte and still stores it", async () => {
      expectLogs("rink_snapshot_large");
      await configure(ids(1));
      const big = (from: string) => ({
        from,
        version: "big",
        rinks: [],
        sessions: Array.from({ length: 6000 }, (_, i) => ({
          rinkId: "r01",
          ref: `x${i}`,
          kind: "stick-puck" as const,
          startsAt: 1_800_000_000 + i,
          endsAt: 1_800_003_600 + i,
          name: "x".repeat(200),
        })),
      });
      await runInDurableObject(workshop(), async (_i, state) => {
        const port = serve(async (from) => big(from) as never);
        await stickPuckTick({ storage: state.storage, rinks: port });
        expect(
          state.storage.sql
            .exec<{ n: number }>("SELECT COUNT(*) AS n FROM sp_weeks")
            .one().n,
        ).toBeGreaterThan(0);
      });
    });
  });
});
