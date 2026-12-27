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
import { nameKey } from "../src/stick-puck/groups";
import { withdrawalWake, withdrawInterest } from "../src/stick-puck/interest";
import { stickPuckModule } from "../src/stick-puck/module";
import { PACKS, SEATTLE } from "../src/stick-puck/packs/index";
import { arenaWeekOf, iceWeeks } from "../src/stick-puck/posts";
import { iceMessage } from "../src/stick-puck/render";
import { STICK_PUCK_MIGRATIONS } from "../src/stick-puck/schema";
import { iceStore } from "../src/stick-puck/section";
import {
  followTimes,
  saveSpSettings,
  spSettings,
} from "../src/stick-puck/settings";
import { stickPuckTick, stickPuckWake } from "../src/stick-puck/tick";
import {
  type Interest,
  NAMED_PREFIX,
  type RinkPort,
  type WeekSnapshot,
} from "../src/stick-puck/types";
import catalog from "./fixtures/stick-puck/woocommerce/contract";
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
  failNext,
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
      const stored = await sql("SELECT * FROM interest");
      await evictDurableObject(scaleFeed());
      await turnOn();
      // No server speaks again: what was stored is what plans.
      expect(await sql("SELECT * FROM interest")).toEqual(stored);
      expect(stored).toHaveLength(1);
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
      await tell("s1", ids(1, 7));
      await drainScale(START + 2 * HOUR);
      expect(hostsCalled()).toContain(P01);
      // Six hours on, both followed groups are due; the cold one is still asked first.
      vi.setSystemTime(START + 7 * HOUR);
      scaleCalls.length = 0;
      const sentAt = await runInDurableObject(scaleFeed(), (_i, state) =>
        state.storage.kv.get<number>("lastSent"),
      );
      await tell("s1", ids(1, 7, 4));
      // The wake is the feed's own: never sooner than the spacing after the last request.
      expect(await alarmAt()).toBeGreaterThanOrEqual(
        (sentAt ?? 0) + 10 * SECOND,
      );
      await drainScale(Date.now() + 10 * MINUTE);
      const hosts = scaleData().map((c) => c.host);
      expect(hosts[0]).toBe(P02);
      expect(hosts.filter((h) => h === P01).length).toBeGreaterThan(0);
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

  describe("a rink followed again", () => {
    const statusOf = async (id: string) =>
      (await tell("s1", ids(1))).rinks.find(
        (r) => r.id === id && r.kind === "stick-puck",
      );

    it("reads as stale once its pair is overdue by more than its refresh period, until the refetch lands", async () => {
      await turnOn();
      await tell("s1", ids(1));
      await drainScale(START + 2 * HOUR);
      expect((await statusOf("r01"))?.stale).toBe(false);
      await tell("s1", []);
      // Seven hours on it is overdue by one hour of its six: still current.
      vi.setSystemTime(START + 7 * HOUR);
      expect((await statusOf("r01"))?.stale).toBe(false);
      await tell("s1", []);
      vi.setSystemTime(START + 20 * HOUR);
      const again = await statusOf("r01");
      expect(again?.fetchedAt).not.toBeNull();
      expect(again?.stale).toBe(true);
      await drainScale(Date.now() + 5 * MINUTE);
      const fetched = await statusOf("r01");
      expect(fetched?.stale).toBe(false);
      expect(fetched?.fetchedAt).toBeGreaterThan(START + 19 * HOUR);
    });
  });

  describe("the last server leaves", () => {
    it("fetches nothing: a registered feed with no interest is not the never-registered feed", async () => {
      await turnOn();
      await tell("s1", ids(1));
      await drainScale(START + HOUR);
      expect(scaleCalls.length).toBeGreaterThan(0);
      await tell("s1", []);
      expect(await sql("SELECT * FROM interest")).toHaveLength(0);
      expect(await sql("SELECT * FROM interest_servers")).toHaveLength(1);
      // The same telling again writes nothing.
      const before = await sql("SELECT * FROM interest_servers");
      await tell("s1", []);
      expect(await sql("SELECT * FROM interest_servers")).toEqual(before);
      scaleCalls.length = 0;
      await drainScale(START + 26 * HOUR);
      expect(scaleCalls).toHaveLength(0);
    });

    it("adds the interest tables to a feed that already holds rinks, which then fetches everything until a server speaks", async () => {
      await turnOn();
      await tell("s1", ids(1));
      await drainScale(START + HOUR);
      const kept = await sql("SELECT COUNT(*) AS n FROM sessions");
      await runInDurableObject(scaleFeed(), (_i, state) => {
        state.storage.sql.exec("DROP TABLE interest");
        state.storage.sql.exec("DROP TABLE interest_servers");
        state.storage.kv.delete("registered");
      });
      await evictDurableObject(scaleFeed());
      await turnOn();
      expect(await sql("SELECT COUNT(*) AS n FROM sessions")).toEqual(kept);
      expect(await sql("SELECT * FROM interest_servers")).toHaveLength(0);
      scaleCalls.length = 0;
      await drainScale(START + 8 * HOUR);
      expect(hostsCalled().length).toBeGreaterThan(1);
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
        if (
          url.host === "kentvalleyicecentre.net" &&
          url.pathname === "/wp-json/wc/store/v1/products"
        )
          return new Response(catalog.body());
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
        if (
          url.host === "kentvalleyicecentre.net" &&
          url.pathname === "/wp-json/wc/store/v1/products"
        )
          return new Response(catalog.body());
        throw new Error("Unexpected network request in test");
      });
    const day = async (interest?: Interest) => {
      const calls: string[] = [];
      site(calls);
      const seattle = feedOf("seattle");
      await turnOn(seattle);
      await seattle.week(MONDAY, interest);
      let first = 0;
      let sixAndAHalf = 0;
      await runInDurableObject(seattle, async (instance, state) => {
        for (let i = 0; i < 400; i++) {
          const at =
            (await state.storage.getAlarm()) === null
              ? null
              : (state.storage.kv.get<number>("alarmAt") ?? null);
          if (at === null || at > START + DAY) return;
          if (first === 0 && at > START + HOUR) first = calls.length;
          if (sixAndAHalf === 0 && at > START + 6.5 * HOUR)
            sixAndAHalf = calls.length;
          if (at > Date.now()) vi.setSystemTime(at);
          await state.storage.deleteAlarm();
          await (instance as unknown as { alarm(): Promise<void> }).alarm();
        }
      });
      return {
        calls,
        first,
        sixAndAHalf,
        snapshot: await seattle.week(MONDAY, interest),
      };
    };
    const everything = {
      serverId: "s1",
      rinks: SEATTLE.rinks.map((r) => r.id),
    };

    /** The counts test/rink-feed.test.ts pins for a Seattle day. */
    const expectPinnedCounts = (run: Awaited<ReturnType<typeof day>>) => {
      const robots = (u: string) => u.endsWith("/robots.txt");
      const param = (u: string, name: string) =>
        new URL(u).searchParams.get(name);
      const dropIn = (u: string) =>
        param(u, "filter[homeTeam.name__like]") === "%Drop%" ||
        param(u, "filter[event_type_id]") === "9";
      const daysmart = (company: string) =>
        run.calls
          .slice(0, run.sixAndAHalf)
          .filter(
            (u) =>
              new URL(u).host === "api.daysmartrecreation.com" &&
              param(u, "company") === company,
          );
      // Seven data requests and one robots check per host.
      expect(
        run.calls.slice(0, run.first).filter((u) => !robots(u)),
      ).toHaveLength(7);
      expect(run.first).toBe(11);
      // At 6.5 hours: 7 of each DaySmart request and 2 for each six-hour source.
      expect(daysmart("kraken").filter((u) => !dropIn(u))).toHaveLength(7);
      expect(daysmart("kraken").filter(dropIn)).toHaveLength(7);
      expect(daysmart("snoking").filter((u) => !dropIn(u))).toHaveLength(7);
      expect(daysmart("snoking").filter(dropIn)).toHaveLength(7);
      const early = run.calls
        .slice(0, run.sixAndAHalf)
        .filter((u) => !robots(u));
      expect(early.filter((u) => u.includes("rectimes"))).toHaveLength(2);
      expect(
        early.filter((u) => u.includes("bondsports.co/schedule")),
      ).toHaveLength(2);
      expect(
        early.filter((u) => new URL(u).host === "kentvalleyicecentre.net"),
      ).toHaveLength(2);
      // A day stays within the schedule ceiling (210, robots at most 4) and the day ceiling (315).
      expect(run.calls.length).toBeLessThanOrEqual(210);
      expect(run.calls.filter(robots).length).toBeLessThanOrEqual(4);
      expect(run.calls.length).toBeLessThanOrEqual(315);
      // Eight Stick and Puck listings and seven drop-ins.
      expect(run.snapshot.rinks).toHaveLength(15);
    };

    it("sends the requests the Seattle day test pins when nobody has told the feed", async () => {
      expectPinnedCounts(await day());
    });

    it("sends the same requests, with the same snapshot and version, when a server follows every rink", async () => {
      const all = await day(everything);
      expectPinnedCounts(all);
      const plain = await feedOf("seattle").week(MONDAY);
      expect(all.snapshot).toEqual(plain);
      expect(all.snapshot.version).toBe(plain.version);
    });
  });

  describe("the Workshop side", () => {
    // The kit registers the pack for the feed; the Workshop reads areas from PACKS, so the file adds it there too.
    const asked: { pack: string; interest: Interest | undefined }[] = [];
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
      asked.length = 0;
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
      return JSON.stringify(week && iceMessage([week]));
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
        expect(asked[0]).toMatchObject({ serverId: "ws-1", rinks: ids(1) });
        await drainScale(START + 2 * HOUR);
        await stickPuckTick(core);
        expect(message(core, "r01")).not.toContain("Couldn't be read");
      });
      await configure(ids(1, 4));
      await runInDurableObject(workshop(), async (_i, state) => {
        const core = { storage: state.storage, rinks: port } as Core;
        await stickPuckTick(core);
        expect(message(core, "r04")).toContain("Couldn't be read");
        expect(message(core, "r04")).not.toContain("No Stick and Puck");
        await drainScale(Date.now() + 5 * MINUTE);
        await stickPuckTick(core);
        expect(message(core, "r04")).not.toContain("Couldn't be read");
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

    const port = (serverId = "ws-1"): RinkPort => ({
      serverId,
      feed: (pack: string) =>
        ({
          week: (from: string, interest?: Interest) => {
            asked.push({ pack, interest });
            return pack === "scale"
              ? scaleFeed().week(from, interest)
              : Promise.resolve({
                  from,
                  sessions: [],
                  rinks: [],
                  version: "v",
                });
          },
        }) as never,
    });
    const web = (rinks: string[]) => rinks.map((id) => `rink:${id}`);
    /** A save from the web; it syncs arena posts at once, against the stored week. */
    const follow = (rinks: string[], extra: Record<string, unknown> = {}) =>
      runInDurableObject(workshop(), (_i, state) =>
        iceStore.save(
          { storage: state.storage },
          { follow: web(rinks), ...extra },
          admin.id,
        ),
      );
    const arenaPosts = () =>
      runInDurableObject(workshop(), (_i, state) =>
        state.storage.sql
          .exec<{ id: string; revision: number; active: number }>(
            "SELECT id, revision, active FROM posts WHERE module = 'stick-puck' ORDER BY id",
          )
          .toArray(),
      );
    /** The week's post, once the rink is in it. */
    const rowsOf = async (rink: string) => {
      const shown = await runInDurableObject(workshop(), (_i, state) =>
        iceWeeks(
          { storage: state.storage } as Core,
          "scale" as never,
          MONDAY,
          "stick-puck",
          Date.now(),
        ).some((week) => week.rink.id === rink),
      );
      return shown ? arenaPosts() : [];
    };
    const tick = (serverId = "ws-1") =>
      runInDurableObject(workshop(), (_i, state) =>
        stickPuckTick({ storage: state.storage, rinks: port(serverId) }),
      );
    const messageOf = (rink: string) =>
      runInDurableObject(workshop(), (_i, state) =>
        message({ storage: state.storage } as Core, rink),
      );

    describe("following a new rink", () => {
      it("waits for a new rink added to an area the server already follows in full", async () => {
        const setPackRinks = (chosen: string[]) =>
          Object.assign(PACKS, {
            scale: {
              ...SCALE,
              rinks: SCALE.rinks.filter((r) => chosen.includes(r.id)),
            },
          });
        try {
          setPackRinks(ids(1));
          await turnOn();
          await configure(ids(1));
          await runInDurableObject(workshop(), (_i, state) => {
            saveSpSettings(
              state.storage.sql,
              { follow: { all: true, regions: [], rinks: [] } },
              admin.id,
              Date.now(),
            );
          });
          await tick();
          vi.setSystemTime(START + 2 * HOUR);
          await drainScale(START + 2 * HOUR);
          await tick();
          await drainScale(Date.now() + 5 * MINUTE);
          await tick();
          expect(await messageOf("r01")).not.toContain("Couldn't be read");
          const existing = await rowsOf("r01");
          expect(existing).toHaveLength(1);
          // The pack grows between pulls. No one edits the server settings.
          setPackRinks(ids(1, 4));
          await tick();
          expect(await rowsOf("r04")).toHaveLength(0);
          await runInDurableObject(workshop(), (_i, state) => {
            expect(stickPuckWake({ storage: state.storage })).toContain(
              Date.now() + 5 * MINUTE,
            );
          });
          await drainScale(Date.now() + 5 * MINUTE);
          await tick();
          expect(await rowsOf("r04")).toHaveLength(1);
          expect(await messageOf("r04")).not.toContain("Couldn't be read");
          expect(await rowsOf("r01")).toEqual(existing);
        } finally {
          Object.assign(PACKS, { scale: SCALE });
        }
      });

      it("posts it once the feed has it, with no edit, and never as not available first", async () => {
        await turnOn();
        await configure(ids(1));
        await tick();
        vi.setSystemTime(START + 2 * HOUR);
        await drainScale(START + 2 * HOUR);
        await tick();
        await drainScale(Date.now() + 5 * MINUTE);
        await tick();
        expect(await messageOf("r01")).not.toContain("Couldn't be read");
        const first = await rowsOf("r01");
        expect(first).toHaveLength(1);
        // The save syncs arena posts against the week it holds, where r04 has no status.
        await follow(ids(1, 4));
        expect(await rowsOf("r04")).toHaveLength(0);
        // Its first fetch is still pending.
        await tick();
        expect(await rowsOf("r04")).toHaveLength(0);
        await drainScale(Date.now() + 5 * MINUTE);
        await tick();
        const rows = await rowsOf("r04");
        expect(rows).toHaveLength(1);
        expect(rows[0]?.revision).toBe(first[0]?.revision);
        expect(await messageOf("r04")).not.toContain("Couldn't be read");
        await tick();
        expect(await rowsOf("r04")).toEqual(rows);
      });

      it("posts that the schedule is not available once, after the wait, when its source fails", async () => {
        await turnOn();
        await configure(ids(1));
        await tick();
        vi.setSystemTime(START + 2 * HOUR);
        await drainScale(START + 2 * HOUR);
        await tick();
        failNext(P02, 500, 200);
        await follow(ids(1, 4));
        await drainScale(Date.now() + 5 * MINUTE);
        await tick();
        expect(await rowsOf("r04")).toHaveLength(0);
        vi.setSystemTime(START + 2 * HOUR + 16 * MINUTE);
        await tick();
        const rows = await rowsOf("r04");
        expect(rows).toHaveLength(1);
        expect(await messageOf("r04")).toContain("Couldn't be read");
        await tick();
        expect(await rowsOf("r04")).toEqual(rows);
      });

      it("treats a rink followed again like a new one, and a rink with a post as today", async () => {
        await turnOn();
        await configure(ids(1, 4));
        await tick();
        vi.setSystemTime(START + 2 * HOUR);
        await drainScale(START + 2 * HOUR);
        await tick();
        const before = await rowsOf("r04");
        expect(before).toHaveLength(1);
        // A rink that has a post is edited as always: the save does not wait for it.
        await follow(ids(1, 4), { postHour: 20 });
        expect(await rowsOf("r04")).toEqual(before);
        await follow(ids(1));
        await tick();
        await tick();
        await follow(ids(1, 4));
        const rows = await rowsOf("r04");
        expect(rows.length).toBeLessThanOrEqual(1);
        await tick();
        await drainScale(Date.now() + 5 * MINUTE);
        await tick();
        expect(await rowsOf("r04")).toHaveLength(1);
        expect(await messageOf("r04")).not.toContain("Couldn't be read");
      });

      it("changes nothing for a server whose follows did not change", async () => {
        await configure(ids(1));
        const silent = serve(async (from) => ({
          from,
          sessions: [],
          rinks: [],
          version: "v",
        }));
        const run = (at: number) => {
          vi.setSystemTime(at);
          return runInDurableObject(workshop(), (_i, state) =>
            stickPuckTick({ storage: state.storage, rinks: silent }),
          );
        };
        // Follows changed long ago: the rink the feed has not loaded is posted as not available, as before.
        await run(START + HOUR);
        expect(await rowsOf("r01")).toHaveLength(1);
      });

      it("changes nothing for a server that never recorded a follow change", async () => {
        await configure(ids(1));
        await runInDurableObject(workshop(), (_i, state) => {
          state.storage.sql.exec(
            "UPDATE sp_settings SET follow_changed_at = NULL",
          );
        });
        const silent = serve(async (from) => ({
          from,
          sessions: [],
          rinks: [],
          version: "v",
        }));
        await runInDurableObject(workshop(), (_i, state) =>
          stickPuckTick({ storage: state.storage, rinks: silent }),
        );
        expect(await rowsOf("r01")).toHaveLength(1);
      });
    });

    describe("a server that stops following", () => {
      const interestOf = () =>
        sql<{ server_id: string; rink_id: string }>(
          "SELECT server_id, rink_id FROM interest",
        );

      it("tells the old feed it follows nothing when the area changes, once", async () => {
        await turnOn();
        await configure(ids(1));
        await tick();
        expect(await interestOf()).toEqual([
          { server_id: "ws-1", rink_id: "r01" },
        ]);
        await runInDurableObject(workshop(), (_i, state) => {
          saveSpSettings(
            state.storage.sql,
            { area: "seattle" },
            admin.id,
            Date.now(),
          );
        });
        asked.length = 0;
        await tick();
        expect(asked.filter((a) => a.pack === "scale")).toEqual([
          {
            pack: "scale",
            interest: {
              serverId: "ws-1",
              rinks: [],
              revision: expect.any(Number),
            },
          },
        ]);
        expect(await interestOf()).toEqual([]);
        // Nothing follows it now: no request goes out for nobody.
        scaleCalls.length = 0;
        await drainScale(START + 30 * HOUR);
        expect(scaleCalls).toHaveLength(0);
        asked.length = 0;
        await tick();
        expect(asked.filter((a) => a.pack === "scale")).toHaveLength(0);
      });

      it("retries an old area's withdrawal after restart without delaying the new area's first pull", async () => {
        expectLogs("module_tick_failed");
        await turnOn();
        await configure(ids(1));
        await tick();
        await runInDurableObject(workshop(), async (_i, state) => {
          saveSpSettings(
            state.storage.sql,
            { area: "seattle" },
            admin.id,
            Date.now(),
          );
          const rinks = port();
          const withFailure = {
            ...rinks,
            feed: (pack: string) =>
              pack === "scale"
                ? {
                    week: async () => {
                      throw new Error("feed unavailable");
                    },
                  }
                : rinks.feed(pack as never),
          } as RinkPort;
          await stickPuckTick({ storage: state.storage, rinks: withFailure });
          expect(
            state.storage.sql
              .exec("SELECT 1 FROM sp_weeks WHERE pack_id = 'seattle'")
              .toArray().length,
          ).toBeGreaterThan(0);
          expect(withdrawalWake({ storage: state.storage }, "seattle")).toEqual(
            [START + MINUTE],
          );
        });
        await evictDurableObject(workshop());
        vi.setSystemTime(START + MINUTE);
        await tick();
        expect(await interestOf()).toEqual([]);
      });

      it("a delayed pull cannot re-register after a pause or override the follows after resuming", async () => {
        await turnOn();
        await configure(ids(1));
        await runInDurableObject(workshop(), async (_i, state) => {
          const core = { storage: state.storage, rinks: port() };
          const late = serve(async (from, old) => {
            state.storage.kv.put("suspended", START);
            await withdrawInterest(core);
            await scaleFeed().week(from, old);
            expect(await interestOf()).toEqual([]);
            state.storage.kv.delete("suspended");
            saveSpSettings(
              state.storage.sql,
              { follow: { all: false, regions: [], rinks: ids(4) } },
              admin.id,
              Date.now(),
            );
            await stickPuckTick(core);
            return scaleFeed().week(from, old);
          });
          await stickPuckTick({ ...core, rinks: late });
          expect(await interestOf()).toEqual([
            { server_id: "ws-1", rink_id: "r04" },
          ]);
          const snapshot = state.storage.sql
            .exec<{ snapshot: string }>(
              "SELECT snapshot FROM sp_weeks WHERE pack_id = 'scale' LIMIT 1",
            )
            .one();
          expect(
            (JSON.parse(snapshot.snapshot) as WeekSnapshot).rinks.map(
              (r) => r.id,
            ),
          ).toContain("r04");
        });
      });

      it("tells it when both channels are cleared, wakes for that, and repeats safely", async () => {
        await turnOn();
        await configure(ids(1));
        await tick();
        await runInDurableObject(workshop(), (_i, state) => {
          saveSpSettings(
            state.storage.sql,
            { channelId: null, dropInChannelId: null },
            admin.id,
            Date.now(),
          );
        });
        const woken = await runInDurableObject(workshop(), (_i, state) =>
          stickPuckWake({ storage: state.storage } as Core),
        );
        expect(woken.some((t) => t <= Date.now())).toBe(true);
        asked.length = 0;
        await Promise.all([tick(), tick()]);
        expect(asked.every((a) => a.interest?.rinks.length === 0)).toBe(true);
        expect(asked.length).toBeGreaterThan(0);
        expect(await interestOf()).toEqual([]);
        asked.length = 0;
        await tick();
        expect(asked).toHaveLength(0);
        const quiet = await runInDurableObject(workshop(), (_i, state) =>
          stickPuckWake({ storage: state.storage } as Core),
        );
        expect(quiet.every((t) => t > Date.now())).toBe(true);
      });

      it("withdraws when the module is switched off, and a server without an id has nothing to withdraw", async () => {
        await turnOn();
        await configure(ids(1));
        await tick();
        await runInDurableObject(workshop(), async (_i, state) => {
          await withdrawInterest({
            storage: state.storage,
            rinks: port(""),
          } as Core);
          // No id: nothing was told, so nothing was withdrawn, and the mark is cleared.
        });
        expect(await interestOf()).toEqual([
          { server_id: "ws-1", rink_id: "r01" },
        ]);
      });
    });

    describe("telling the feed", () => {
      it("sends no interest and changes nothing when the server has no id", async () => {
        await turnOn();
        await configure(ids(1));
        await tick("");
        expect(asked.length).toBeGreaterThan(0);
        expect(asked.every((a) => a.interest === undefined)).toBe(true);
        expect(await sql("SELECT * FROM interest")).toHaveLength(0);
        expect(await sql("SELECT * FROM interest_servers")).toHaveLength(0);
        const times = await runInDurableObject(workshop(), (_i, state) =>
          followTimes(state.storage.sql),
        );
        expect(times.syncedAt).toBeNull();
      });

      it("leaves a save that raced a tick unsynced until the next tick, then syncs it once", async () => {
        await turnOn();
        await configure(ids(1));
        const racing: RinkPort = {
          serverId: "ws-1",
          feed: () =>
            ({
              week: async (from: string, interest?: Interest) => {
                asked.push({ pack: "scale", interest });
                const week = await scaleFeed().week(from, interest);
                if (asked.length === 1)
                  await runInDurableObject(workshop(), (_i, state) => {
                    saveSpSettings(
                      state.storage.sql,
                      { follow: { all: false, regions: [], rinks: ids(1, 4) } },
                      admin.id,
                      Date.now() + SECOND,
                    );
                  });
                return week;
              },
            }) as never,
        };
        const times = () =>
          runInDurableObject(workshop(), (_i, state) => ({
            ...followTimes(state.storage.sql),
            wake: stickPuckWake({ storage: state.storage } as Core),
          }));
        const run = (at: number) => {
          vi.setSystemTime(at);
          return runInDurableObject(workshop(), (_i, state) =>
            stickPuckTick({ storage: state.storage, rinks: racing }),
          );
        };
        await run(START);
        const raced = await times();
        expect(raced.syncedAt).toBeNull();
        expect(raced.wake.some((t) => t <= Date.now())).toBe(true);
        await run(START + 2 * SECOND);
        const synced = await times();
        expect(synced.syncedAt as number).toBeGreaterThanOrEqual(
          synced.changedAt as number,
        );
        expect(asked.at(-1)?.interest?.rinks).toEqual(ids(1, 4));
        await run(START + 3 * SECOND);
        expect((await times()).syncedAt).toBe(synced.syncedAt);
      });

      it("adds the follow times to a settings table made before them", async () => {
        await configure(ids(1));
        await runInDurableObject(workshop(), (_i, state) => {
          const db = state.storage.sql;
          db.exec("ALTER TABLE sp_settings DROP COLUMN follow_changed_at");
          db.exec("ALTER TABLE sp_settings DROP COLUMN follow_synced_at");
          const migrate = STICK_PUCK_MIGRATIONS.find(
            (m) => m.name === "sp-0006-follow-changed",
          );
          migrate?.run(db);
          migrate?.run(db);
          expect(followTimes(db)).toEqual({ changedAt: null, syncedAt: null });
          expect(spSettings(db).area).toBe("scale");
        });
      });
    });

    describe("naming a group at a rink followed in the same save", () => {
      const key = nameKey("Beginner night");
      const named = `${NAMED_PREFIX}${key}`;
      const store = async () => {
        await configure(ids(1));
        await runInDurableObject(workshop(), (_i, state) => {
          const day = Math.floor(START / 1000);
          state.storage.sql.exec(
            "INSERT INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES ('scale', ?, ?, 'v', ?)",
            MONDAY,
            JSON.stringify({
              from: MONDAY,
              version: "v",
              rinks: [],
              sessions: [
                {
                  rinkId: "r04",
                  ref: "n1",
                  kind: "drop-in",
                  startsAt: day + 3600,
                  endsAt: day + 7200,
                  group: "named",
                  name: "Beginner night",
                },
              ],
            }),
            START,
          );
        });
      };
      const groupsNow = () =>
        runInDurableObject(
          workshop(),
          (_i, state) => spSettings(state.storage.sql).groups as string[],
        );

      it("offers the name once the save follows the rink, and refuses it while the rink stays unfollowed", async () => {
        await store();
        await expect(follow(ids(1), { groups: [named] })).rejects.toThrow();
        await follow(ids(1, 4), { groups: [named] });
        expect(await groupsNow()).toContain(named);
      });

      it("refuses the name of a rink the same save stops following", async () => {
        await store();
        await follow(ids(1, 4));
        await expect(follow(ids(1), { groups: [named] })).rejects.toThrow();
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
