import { evictDurableObject, runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import { botLines } from "../src/stick-puck/adapters/index";
import {
  hostCap,
  PACKS,
  packBudget,
  rinkLimits,
} from "../src/stick-puck/packs/index";
import type { Pack } from "../src/stick-puck/types";
import { expectLogs } from "./setup";
import {
  drainScale,
  failNext,
  robots,
  SCALE,
  SCALE_PLAIN_HOSTS,
  SCALE_TOKEN_HOSTS,
  scaleCalls,
  scaleData,
  scaleFeed,
  scalePlain,
  startScale,
  useScale,
} from "./support/rink-scale";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const START = Date.parse("2026-12-01T16:00:00Z");
/** Local midnight that ends 2026-12-01 in America/Los_Angeles. */
const MIDNIGHT = Date.parse("2026-12-02T08:00:00Z");
const P01 = "p01.scale.test";
const P02 = "p02.scale.test";
const P10 = "p10.scale.test";
const P03 = "p03.scale.test";
const P04 = "p04.scale.test";
const T01 = "t01.scale.test";
const T02 = "t02.scale.test";

const kvGet = <T>(key: string) =>
  runInDurableObject(scaleFeed(), (_i, state) => state.storage.kv.get<T>(key));
const kvPut = (key: string, value: unknown) =>
  runInDurableObject(scaleFeed(), (_i, state) =>
    state.storage.kv.put(key, value),
  );
/** The wake time the feed stored; the storage alarm itself follows the real clock. */
const alarmAt = () => kvGet<number>("alarmAt");
const hostDay = (host: string) =>
  kvGet<{ day: string; sent: number }>(`hostDay:${host}`);
const rows = () =>
  runInDurableObject(scaleFeed(), (_i, state) =>
    state.storage.sql
      .exec<{
        rink_id: string;
        kind: string;
        last_success: number | null;
        last_attempt: number | null;
        next_attempt: number;
      }>("SELECT * FROM rink_kinds ORDER BY rink_id, kind")
      .toArray(),
  );
const setEnv = (values: Partial<Env>) =>
  runInDurableObject(scaleFeed(), (instance) => {
    const target = instance as unknown as { env: Env };
    target.env = { ...target.env, ...values };
  });
const callsTo = (host: string) => scaleCalls.filter((c) => c.host === host);

describe("packBudget", () => {
  const pack = { ...SCALE, id: "vancouver", dailyBudget: 400 };
  const table: [unknown, number][] = [
    ["450", 400],
    ["200", 200],
    ["0", 0],
    ["vancouver=100,*=450", 100],
    ["vancouver=100", 100],
    ["seattle=50,*=300", 300],
    ["seattle=50,vancouver=999", 400],
    ["*=250", 250],
    ["x", 400],
    ["-1", 400],
    ["", 400],
    [undefined, 400],
    ["vancouver=abc", 400],
    ["vancouver=abc,*=120", 120],
    ["vancouver=100,junk,=5,*=", 100],
    ["vancouver=300,vancouver=100", 100],
    ["vancouver=100,vancouver=300", 100],
    ["*=300,*=100", 100],
    ["seattle=1,*=300,*=250", 250],
  ];
  for (const [value, expected] of table)
    it(`${JSON.stringify(value)} gives ${expected}`, () => {
      expect(packBudget(pack, value)).toBe(expected);
    });

  it("a value above the pack's own number never raises it", () => {
    expect(packBudget(pack, "5000")).toBe(400);
    expect(packBudget(pack, "vancouver=5000")).toBe(400);
    expect(packBudget(PACKS.seattle, "450")).toBe(450);
    expect(packBudget(PACKS.seattle, undefined)).toBe(450);
  });

  it("hostCap is the host's own number, else the default, else none", () => {
    expect(hostCap(SCALE, T01)).toBe(120);
    expect(hostCap(SCALE, P01)).toBe(40);
    expect(hostCap(SCALE, "constructor")).toBe(40);
    expect(hostCap(PACKS.seattle, "any.test")).toBeUndefined();
  });
});

describe("the bot page", () => {
  const page = async () =>
    (await SELF.fetch("https://sharpen.example/bot")).text();
  const seattle = PACKS.seattle as { dailyBudget: number } & Record<
    string,
    unknown
  >;

  it("states each pack's numbers: Seattle's budget, Vancouver's budget, host cap and refresh period", async () => {
    const sentence =
      "450 requests for Seattle rink schedule sites and 480 for Vancouver, and at most 170 to any one Vancouver site";
    expect(rinkLimits({})).toBe(sentence);
    expect(botLines().rinkWaits).not.toContain("Seattle schedules");
    expect(botLines().rinkWaits).not.toContain("Vancouver schedules");
    expect(await page()).toContain(`<li>${sentence}</li>`);
  });

  it("states the budget the feed enforces for every pack, and changes with it", async () => {
    const own = seattle.dailyBudget;
    try {
      for (const budget of [450, 300]) {
        seattle.dailyBudget = budget;
        for (const pack of Object.values(PACKS))
          expect(rinkLimits({})).toContain(
            packBudget(pack, undefined).toLocaleString("en-US"),
          );
        expect(await page()).toContain(`<li>${budget} requests for`);
      }
      expect(rinkLimits({ RINK_DAILY_BUDGET: "200" })).toContain("200");
      expect(rinkLimits({ RINK_DAILY_BUDGET: "1" })).toContain("1 request for");
    } finally {
      seattle.dailyBudget = own;
    }
  });

  it("states the largest host cap and the pack's refresh period", async () => {
    try {
      seattle.hostDaily = { default: 40, hosts: { "x.test": 200 } };
      seattle.refreshMs = { spots: 6 * HOUR, plain: HOUR };
      expect(rinkLimits({})).toBe(
        "450 requests for Seattle rink schedule sites and 480 for Vancouver, and at most 200 to any one site",
      );
      expect(await page()).toContain("at most 200 to any one site");
      expect(botLines().rinkWaits).toContain(
        `${PACKS.seattle.name} schedules are read every hour.`,
      );
      seattle.refreshMs = { spots: HOUR, plain: 6 * HOUR };
      expect(botLines().rinkWaits).not.toContain("schedules are read");
    } finally {
      seattle.hostDaily = undefined;
      seattle.refreshMs = undefined;
    }
  });
});

describe("the bot page with a pack that has host caps", () => {
  it("names the pack when only some packs have a cap", () => {
    const packs = PACKS as Record<string, unknown>;
    const own = packs.vancouver;
    packs.vancouver = { ...SCALE, id: "vancouver", name: "Vancouver" };
    try {
      expect(rinkLimits({})).toBe(
        "450 requests for Seattle rink schedule sites and 600 for Vancouver, and at most 120 to any one Vancouver site",
      );
    } finally {
      packs.vancouver = own;
    }
    expect(rinkLimits({})).toBe(
      "450 requests for Seattle rink schedule sites and 480 for Vancouver, and at most 170 to any one Vancouver site",
    );
  });
});

describe("per-host daily cap", () => {
  useScale();

  it("stops a capped host until local midnight while other hosts continue", async () => {
    expectLogs("rink_host_capped");
    await startScale();
    // Room for the robots read and one page.
    await kvPut(`hostDay:${P01}`, { day: "2026-12-01", sent: 38 });
    await drainScale(MIDNIGHT - MINUTE);
    expect(callsTo(P01)).toHaveLength(2);
    expect((await hostDay(P01))?.sent).toBe(40);
    expect(callsTo(P02).length).toBeGreaterThan(1);
    expect(callsTo(SCALE_PLAIN_HOSTS[9] ?? "").length).toBeGreaterThan(1);
    await drainScale(MIDNIGHT + HOUR);
    const later = callsTo(P01).slice(2);
    expect(later.length).toBeGreaterThan(0);
    for (const call of later) expect(call.at).toBeGreaterThanOrEqual(MIDNIGHT);
    expect(await hostDay(P01)).toMatchObject({ day: "2026-12-02" });
  });

  it("sleeps until midnight when every host is capped, without spinning", async () => {
    expectLogs("rink_host_capped");
    await startScale();
    for (const host of SCALE_PLAIN_HOSTS)
      await kvPut(`hostDay:${host}`, { day: "2026-12-01", sent: 40 });
    await drainScale(MIDNIGHT - MINUTE);
    expect(scaleCalls).toHaveLength(0);
    expect(await alarmAt()).toBe(MIDNIGHT);
  });

  it("logs a capped host once a day", async () => {
    expectLogs("rink_host_capped");
    const logged: string[] = [];
    const warn = console.warn;
    console.warn = (line: unknown) => {
      logged.push(String(line));
      warn(line);
    };
    try {
      await startScale();
      await kvPut(`hostDay:${P01}`, { day: "2026-12-01", sent: 40 });
      await drainScale(MIDNIGHT - MINUTE);
    } finally {
      console.warn = warn;
    }
    expect(logged.filter((l) => l.includes("rink_host_capped"))).toHaveLength(
      1,
    );
  });

  it("counts every request to the host, robots reads included, once per request across restarts and repeated alarms", async () => {
    await startScale();
    await drainScale(START + 2 * MINUTE);
    await evictDurableObject(scaleFeed());
    await setEnv({ RINK_FETCH: "on" });
    await runInDurableObject(scaleFeed(), async (instance, state) => {
      for (let i = 0; i < 6; i++) {
        const at = state.storage.kv.get<number>("alarmAt");
        if (at !== undefined && at > Date.now()) vi.setSystemTime(at);
        await Promise.all([instance.alarm(), instance.alarm()]);
      }
    });
    for (const host of SCALE_PLAIN_HOSTS) {
      const sent = (await hostDay(host))?.sent ?? 0;
      expect(sent).toBe(callsTo(host).length);
    }
    expect(scaleCalls.some((c) => c.path === "/robots.txt")).toBe(true);
  });
});

describe("per-host daily cap with sessions", () => {
  useScale({ token: true });

  it("counts handshakes and robots reads against the cap", async () => {
    await startScale();
    await drainScale(START + 40 * MINUTE);
    const own = callsTo(T01);
    expect(own.some((c) => c.path === "/session")).toBe(true);
    expect(own.some((c) => c.path === "/robots.txt")).toBe(true);
    expect((await hostDay(T01))?.sent).toBe(own.length);
    for (const host of SCALE_TOKEN_HOSTS)
      expect((await hostDay(host))?.sent).toBe(callsTo(host).length);
  });
});

describe("a Retry-After hold", () => {
  useScale();

  it("keeps every group of the host waiting and delays no other host", async () => {
    expectLogs("rink_source_failed");
    failNext(P02, 429, 1, "900");
    await startScale();
    await drainScale(START + 10 * MINUTE);
    const first =
      callsTo(P02).filter((c) => c.path !== "/robots.txt")[0]?.at ?? 0;
    expect(await kvGet<number>(`hold:${P02}`)).toBe(first + 15 * MINUTE);
    await drainScale(START + 30 * MINUTE);
    const own = callsTo(P02).filter((c) => c.path !== "/robots.txt");
    expect(own.length).toBeGreaterThan(1);
    // Both kinds on the host: the one after the 429 waited too.
    for (const call of own.slice(1))
      expect(call.at).toBeGreaterThanOrEqual(first + 15 * MINUTE);
    // The other hosts were all read inside the first minutes.
    for (const host of SCALE_PLAIN_HOSTS.filter((h) => h !== P02)) {
      const data = callsTo(host).filter((c) => c.path !== "/robots.txt");
      expect(data.length).toBeGreaterThan(0);
      expect(data[0]?.at).toBeLessThan(first + 15 * MINUTE);
    }
  });
});

describe("a 429 without a Retry-After header", () => {
  useScale();

  it("holds no host: the next group on it goes out after the usual spacing", async () => {
    expectLogs("rink_source_failed");
    failNext(P02, 429, 1);
    await startScale();
    await drainScale(START + 10 * MINUTE);
    const own = callsTo(P02).filter((c) => c.path !== "/robots.txt");
    expect(own.length).toBeGreaterThan(1);
    expect(await kvGet(`hold:${P02}`)).toBeUndefined();
    expect(own[1]?.at ?? 0).toBeLessThan((own[0]?.at ?? 0) + 15 * MINUTE);
  });
});

describe("order of due groups", () => {
  useScale();

  it("sends the oldest due group first, then plan order", async () => {
    await startScale();
    await runInDurableObject(scaleFeed(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE rink_kinds SET next_attempt=? WHERE rink_id<'r31'",
        START - HOUR,
      );
      state.storage.sql.exec(
        "UPDATE rink_kinds SET next_attempt=? WHERE rink_id IN ('r28','r29','r30')",
        START - 5 * HOUR,
      );
      state.storage.sql.exec(
        "UPDATE rink_kinds SET next_attempt=? WHERE rink_id>='r31'",
        START + 48 * HOUR,
      );
    });
    await drainScale(START + 10 * MINUTE);
    const hosts = [...new Set(scaleData().map((c) => c.host))];
    expect(hosts[0]).toBe(P10);
    expect(hosts.slice(1)).toEqual(SCALE_PLAIN_HOSTS.slice(0, 9));
  });
});

describe("refresh cadence", () => {
  useScale();

  it("the pack's refreshMs sets next_attempt, not the adapter's", async () => {
    expect(scalePlain.refreshMs.spots).not.toBe(6 * HOUR);
    await startScale();
    await drainScale(START + 40 * MINUTE);
    const done = (await rows()).filter(
      (r) => r.last_success !== null && r.rink_id < "r31",
    );
    expect(done.length).toBeGreaterThan(0);
    for (const row of done)
      expect(row.next_attempt - (row.last_success ?? 0)).toBe(6 * HOUR);
  });
});

describe("a day of 15 hosts under budget pressure", () => {
  useScale({ token: true });

  it("stops a host that would exceed its cap at the cap and still fetches every other pair once per refresh period", async () => {
    expectLogs("rink_host_capped");
    const capped = SCALE as { hostDaily?: Pack["hostDaily"] };
    const own = capped.hostDaily;
    // One plain host gets fewer requests a day than its sources want.
    capped.hostDaily = { default: 40, hosts: { [T01]: 120, [P01]: 6 } };
    try {
      // Measure one refresh, then give the pack a day whose budget it uses 90 percent of.
      await startScale();
      await drainScale(START + 2 * HOUR);
      const perRefresh = scaleCalls.length;
      expect((await rows()).every((r) => r.last_success !== null)).toBe(true);
      const budget = Math.ceil((4 * perRefresh) / 0.9);
      expect(budget).toBeLessThanOrEqual(SCALE.dailyBudget);
      await setEnv({ RINK_DAILY_BUDGET: String(budget) });
      const end = MIDNIGHT - MINUTE;
      await drainScale(end);
      expect(callsTo(P01)).toHaveLength(6);
      expect((await hostDay(P01))?.sent).toBe(6);
      expect(callsTo(P02).length).toBeGreaterThan(6);
      for (const row of await rows())
        if (!["r01", "r02", "r03"].includes(row.rink_id))
          expect(row.last_success).toBeGreaterThan(end - 6 * HOUR - HOUR);
      expect(scaleCalls.length).toBeLessThanOrEqual(budget);
      for (const host of [...SCALE_PLAIN_HOSTS, ...SCALE_TOKEN_HOSTS])
        expect(callsTo(host).length).toBeLessThanOrEqual(
          hostCap(SCALE, host) ?? Infinity,
        );
    } finally {
      capped.hostDaily = own;
    }
  });
});

describe("a host that caps while its source is paging or about to page", () => {
  useScale({ token: true });
  const TOKEN_RINKS = ["r39", "r40", "r41"];
  const day = "2026-12-01";
  const tokenRows = async () =>
    (await rows()).filter((r) => r.rink_id >= "r31");
  const lastError = () =>
    runInDurableObject(scaleFeed(), (_i, state) =>
      state.storage.sql
        .exec<{ rink_id: string; last_error: string | null }>(
          "SELECT rink_id, last_error FROM rink_kinds WHERE last_error IS NOT NULL",
        )
        .toArray(),
    );

  it("does not stop the pack: the cursor is dropped as a failure and other hosts keep fetching until the host opens", async () => {
    expectLogs("rink_host_capped", "rink_source_failed");
    await startScale();
    await runInDurableObject(scaleFeed(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE rink_kinds SET next_attempt=? WHERE rink_id<'r31'",
        START + 20 * MINUTE,
      );
    });
    // Each token host has room for a robots read, a handshake and the first page, which has a next page.
    for (const host of SCALE_TOKEN_HOSTS)
      await kvPut(`hostDay:${host}`, {
        day,
        sent: (hostCap(SCALE, host) ?? 0) - 3,
      });
    await drainScale(START + 3 * HOUR);
    for (const host of SCALE_TOKEN_HOSTS) {
      expect(callsTo(host)).toHaveLength(3);
      expect((await hostDay(host))?.sent).toBe(hostCap(SCALE, host));
    }
    // The plain hosts were read in the same hours.
    for (const host of SCALE_PLAIN_HOSTS)
      expect(
        callsTo(host).some(
          (c) => c.path !== "/robots.txt" && c.at < START + 3 * HOUR,
        ),
      ).toBe(true);
    expect(
      (await rows()).filter(
        (r) => r.rink_id < "r31" && r.last_success === null,
      ),
    ).toHaveLength(0);
    const errors = await lastError();
    expect(errors.length).toBeGreaterThan(0);
    for (const row of errors) expect(row.last_error).toBe("host limit");
    // The alarm is not parked at midnight while there is work, and never spins.
    await drainScale(MIDNIGHT - MINUTE);
    for (const host of SCALE_TOKEN_HOSTS) expect(callsTo(host)).toHaveLength(3);
    // After midnight every token source refreshes fully.
    await drainScale(MIDNIGHT + 3 * HOUR);
    for (const row of await tokenRows())
      expect(row.last_success).toBeGreaterThanOrEqual(MIDNIGHT);
    for (const host of SCALE_TOKEN_HOSTS)
      for (const call of callsTo(host).slice(3))
        expect(call.at).toBeGreaterThanOrEqual(MIDNIGHT);
  });

  const oneCallShort = () =>
    kvPut(`hostDay:${T02}`, {
      day,
      sent: (hostCap(SCALE, T02) ?? 0) - 1,
    });
  const ownRows = async () =>
    (await rows()).filter((r) => TOKEN_RINKS.includes(r.rink_id));

  it("does not start a source whose first page, handshake and robots read the host cannot finish", async () => {
    expectLogs("rink_source_failed");
    await startScale();
    await oneCallShort();
    await drainScale(START + 20 * MINUTE);
    expect(callsTo(T02)).toHaveLength(0);
    const own = (await lastError()).filter((r) =>
      TOKEN_RINKS.includes(r.rink_id),
    );
    expect(own.length).toBeGreaterThan(0);
    for (const row of own) expect(row.last_error).toBe("host limit");
    expect(callsTo(T01).length).toBeGreaterThan(0);
  });

  it("starts that source after local midnight, never before", async () => {
    expectLogs("rink_source_failed");
    vi.setSystemTime(MIDNIGHT - 30 * MINUTE);
    await startScale();
    await oneCallShort();
    await drainScale(MIDNIGHT - MINUTE);
    expect(callsTo(T02)).toHaveLength(0);
    await drainScale(MIDNIGHT + 3 * HOUR);
    expect(callsTo(T02).length).toBeGreaterThan(0);
    for (const row of await ownRows())
      expect(row.last_success).toBeGreaterThanOrEqual(MIDNIGHT);
  });
});

describe("robots.txt redirected to another host", () => {
  useScale();

  it("counts and spaces each hop against the host requested", async () => {
    robots(P01, { redirect: `https://${P02}/robots.txt` });
    await startScale();
    await drainScale(START + 30 * MINUTE);
    expect(callsTo(P01).some((c) => c.path === "/robots.txt")).toBe(true);
    expect(callsTo(P02).some((c) => c.path === "/robots.txt")).toBe(true);
    for (const host of [P01, P02])
      expect((await hostDay(host))?.sent).toBe(callsTo(host).length);
  });
});

describe("per-host keys", () => {
  useScale();

  it("are pruned for hosts the pack no longer has", async () => {
    await kvPut("hold:gone.test", START + HOUR);
    await kvPut("hostDay:gone.test", { day: "2026-12-01", sent: 3 });
    await kvPut("sentAt:gone.test", START);
    await startScale();
    await drainScale(START + 5 * MINUTE);
    expect(await kvGet("hold:gone.test")).toBeUndefined();
    expect(await kvGet("hostDay:gone.test")).toBeUndefined();
    expect(await kvGet("sentAt:gone.test")).toBeUndefined();
    expect(await hostDay(P03)).toBeDefined();
  });

  it("an expired hold and a previous day's count are deleted when read", async () => {
    await runInDurableObject(scaleFeed(), (instance, state) => {
      const feed = instance as unknown as {
        hostReady(host: string): number;
        hostOpens(pack: typeof SCALE, host: string, now: number): number;
      };
      state.storage.kv.put("hold:x.test", START - 1);
      feed.hostReady("x.test");
      expect(state.storage.kv.get("hold:x.test")).toBeUndefined();
      state.storage.kv.put("hold:y.test", START + HOUR);
      feed.hostReady("y.test");
      expect(state.storage.kv.get("hold:y.test")).toBe(START + HOUR);
      state.storage.kv.put(`hostDay:${P04}`, { day: "2026-11-30", sent: 40 });
      expect(feed.hostOpens(SCALE, P04, START)).toBe(0);
      expect(state.storage.kv.get(`hostDay:${P04}`)).toBeUndefined();
    });
  });
});
