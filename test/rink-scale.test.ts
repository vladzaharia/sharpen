import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  adapterOf,
  packHosts,
  planPack,
} from "../src/stick-puck/adapters/index";
import type { RinkFeed } from "../src/stick-puck/feed";
import { PACKS, packOf } from "../src/stick-puck/packs/index";
import { registerForTests } from "../src/stick-puck/testing";
import { SESSION_KINDS, type SourceRequest } from "../src/stick-puck/types";
import catalog from "./fixtures/stick-puck/woocommerce/contract";
import { expectLogs, outbound } from "./setup";
import {
  bondPage,
  bondSlots,
  krakenDoc,
  krakenDropInDoc,
  rectimesBookings,
  snokingDoc,
  snokingDropInDoc,
} from "./stick-puck-fixtures";
import {
  drainScale,
  SCALE,
  SCALE_PLAIN_HOSTS,
  scaleCalls,
  scaleData,
  scaleFeed,
  scalePlain,
  startScale,
  useScale,
} from "./support/rink-scale";

const SECOND = 1000;
const HOUR = 60 * 60 * SECOND;
const START = Date.parse("2026-12-01T16:00:00Z");
const RANGE = { from: "2026-12-01", to: "2026-12-15" };

const rinkRow = (id: string, kind = "stick-puck") =>
  runInDurableObject(scaleFeed(), (_instance, state) =>
    state.storage.sql
      .exec<{ failures: number; last_error: string | null }>(
        "SELECT failures, last_error FROM rink_kinds WHERE rink_id=? AND kind=?",
        id,
        kind,
      )
      .one(),
  );

describe("the scale kit", () => {
  useScale();

  it("is registered for the file only, and is never an area", () => {
    expect(packOf("scale")).toBe(SCALE);
    expect(adapterOf("scaleplain")).toBe(scalePlain);
    expect(Object.keys(PACKS)).not.toContain("scale");
    const again = registerForTests({ packs: [], adapters: [] });
    again();
    expect(() =>
      registerForTests({ packs: [{ ...SCALE, id: "seattle" }], adapters: [] }),
    ).toThrow();
  });

  it("has 50 rinks in 5 regions, each listing both kinds", () => {
    expect(SCALE.rinks).toHaveLength(50);
    expect(SCALE.regions).toHaveLength(5);
    for (const rink of SCALE.rinks) expect(rink.dropIn).toBeDefined();
  });

  it("plans one request per plain host and kind, to the hosts of its rinks", () => {
    const plan = planPack(SCALE, RANGE);
    expect(plan).toHaveLength(20);
    const hosts = packHosts(SCALE).get("scaleplain");
    expect([...(hosts ?? [])].sort()).toEqual([...SCALE_PLAIN_HOSTS].sort());
    for (const request of plan) {
      const { host } = new URL(request.url);
      expect(hosts?.has(host)).toBe(true);
      expect(host.endsWith(".scale.test")).toBe(true);
      expect(request.until).toBe(RANGE.to);
      expect(request.rinkIds).toHaveLength(3);
    }
    const keys = plan.map((r) => r.key);
    for (const rink of SCALE.rinks.slice(0, 30))
      for (const request of scalePlain.plan([rink], RANGE))
        expect(keys).toContain(request.key);
  });

  it("pages by ?page=n up to its last page", () => {
    const first = planPack(SCALE, RANGE)[0] as SourceRequest;
    const body = (page: number) => JSON.stringify({ page, pages: 3 });
    const second = scalePlain.next(first, body(1));
    expect(new URL(second?.url ?? "").searchParams.get("page")).toBe("2");
    expect(second?.key).toBe(first.key);
    expect(scalePlain.next(first, body(3))).toBeNull();
    expect(() => scalePlain.next(first, "{}")).toThrow();
  });

  it("one refresh of 50 rinks reads robots once per host, then sends 20 data requests at least 10 s apart", async () => {
    await startScale();
    await drainScale(START + HOUR);
    const robots = scaleCalls.filter((c) => c.path === "/robots.txt");
    expect(robots.map((c) => c.host).sort()).toEqual(
      [...SCALE_PLAIN_HOSTS].sort(),
    );
    const data = scaleData();
    expect(data).toHaveLength(20);
    for (const host of SCALE_PLAIN_HOSTS)
      for (const kind of SESSION_KINDS)
        expect(
          data.filter((c) => c.host === host && c.path === `/${kind}`),
        ).toHaveLength(1);
    for (const host of SCALE_PLAIN_HOSTS) {
      const times = scaleCalls.filter((c) => c.host === host).map((c) => c.at);
      for (let i = 1; i < times.length; i++)
        expect(
          (times[i] as number) - (times[i - 1] as number),
        ).toBeGreaterThanOrEqual(10 * SECOND);
    }
    const snapshot = await scaleFeed().week("2026-11-30");
    expect(snapshot.rinks.filter((r) => r.fetchedAt !== null)).toHaveLength(60);
  });

  it("refuses a planned host that is not one of its rinks' hosts", async () => {
    expectLogs("rink_source_failed");
    const plan = scalePlain.plan.bind(scalePlain);
    vi.spyOn(scalePlain, "plan").mockImplementation((rinks, range) =>
      plan(rinks, range).map((request) =>
        request.key === "scaleplain:p01.scale.test:stick-puck"
          ? { ...request, url: "https://evil.scale.test/stick-puck" }
          : request.key === "scaleplain:p02.scale.test:stick-puck"
            ? { ...request, url: "https://p02.other.test/stick-puck" }
            : request,
      ),
    );
    await startScale();
    await drainScale(START + HOUR);
    expect(scaleCalls.some((c) => c.host === "evil.scale.test")).toBe(false);
    expect(scaleCalls.some((c) => c.host === "p02.other.test")).toBe(false);
    expect((await rinkRow("r01")).last_error).toBe("host");
    expect((await rinkRow("r04")).last_error).toBe("host");
    expect((await rinkRow("r07")).last_error).toBeNull();
  });

  it("refuses a next page on another host", async () => {
    expectLogs("rink_source_failed");
    vi.spyOn(scalePlain, "next").mockImplementation((request) => ({
      ...request,
      url: "https://evil.scale.test/stick-puck?page=2",
    }));
    await startScale();
    await drainScale(START + HOUR);
    expect(scaleCalls.some((c) => c.host === "evil.scale.test")).toBe(false);
    expect((await rinkRow("r01")).last_error).toBe("host");
  });
});

describe("Seattle snapshot version", () => {
  const feed = () =>
    env.RINK_FEEDS.getByName("seattle") as DurableObjectStub<RinkFeed>;

  beforeEach(() => {
    vi.setSystemTime(START);
    outbound.mockImplementation(async (input) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      if (url.pathname === "/robots.txt")
        return new Response("User-agent: *\nAllow: /\n");
      if (url.host === "api.daysmartrecreation.com") {
        const type = url.searchParams.get("filter[event_type_id]");
        if (url.searchParams.get("company") === "kraken")
          return Response.json(
            url.searchParams.get("filter[homeTeam.name__like]") === "%Drop%"
              ? krakenDropInDoc()
              : krakenDoc(),
          );
        return Response.json(type === "9" ? snokingDropInDoc() : snokingDoc());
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
  });

  it("pinned Seattle snapshot version: a fixed fixture week gives the same version string", async () => {
    await runInDurableObject(feed(), (instance) => {
      const target = instance as unknown as { env: object };
      target.env = { ...target.env, RINK_FETCH: "on" };
    });
    await feed().week("2026-11-30");
    await runInDurableObject(feed(), async (instance, state) => {
      for (let i = 0; i < 400; i++) {
        const at =
          (await state.storage.getAlarm()) === null
            ? null
            : (state.storage.kv.get<number>("alarmAt") ?? null);
        if (at === null || at > START + HOUR) return;
        if (at > Date.now()) vi.setSystemTime(at);
        await state.storage.deleteAlarm();
        await instance.alarm();
      }
      throw new Error("The feed never settled");
    });
    const snapshot = await feed().week("2026-11-30");
    expect(snapshot.sessions.length).toBeGreaterThan(0);
    expect(snapshot.rinks.at(-1)).toMatchObject({
      id: "kent-valley",
      kind: "stick-puck",
      listedTo: "2026-12-15",
      fetchedAt: expect.any(Number),
    });
    expect(snapshot.sessions.some((s) => s.rinkId === "kent-valley")).toBe(
      false,
    );
    expect(
      snapshot.sessions
        .filter((s) => s.posting)
        .map(({ ref, posting }) => [ref, posting]),
    ).toEqual([
      ["405263", { fullGear: true, bringPucks: true }],
      ["405553", { fullGear: true, bringPucks: true }],
    ]);
    expect(snapshot.version).toBe(
      "5009a36240e5d8a01284e26e9e86a82c1a3ec0e4240ac67749caf80fbe6b19c7",
    );
  });
});
