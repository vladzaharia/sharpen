import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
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
import { MODULES, type Module } from "../src/core/module";
import {
  type LeagueFeed,
  leagueDay,
  type QueuedRequest,
} from "../src/team/league/feed";
import type { FeedResponse } from "../src/team/league/provider";
import type { LeagueSource } from "../src/team/league/source";
import {
  assertPoliteness,
  DEFAULT_MIN_INTERVAL_MS,
  DEFAULT_PER_HOST_DAY,
  hostServerShare,
  LEAGUE_SOURCES,
} from "../src/team/league/sources";
import { icalSource } from "../src/team/league/sources/ical/index";
import { SOURCE_RUNTIMES } from "../src/team/league/sources/runtimes";
import { sha256Hex } from "../src/team/league/util";
import { nextId } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { teamStub } from "./team-stub";

/**
 * L06: the feed reads its limits and rules from the source's descriptor. Two fake sources with numbers no
 * real league has: `fixa` (fixed host, shared by every server) and `linka` (a host per link).
 */
const SECOND = 1000;
const HOUR = 60 * 60 * SECOND;
const DAY = 24 * HOUR;
const FIXED_HOST = "fixa.test";
const fake = (
  id: string,
  hosts: LeagueSource["hosts"],
  politeness: LeagueSource["politeness"],
) =>
  ({
    id,
    hosts,
    scopes: { schedule: ["schedule"] },
    politeness,
    feed: {
      kinds: ["robots", "schedule"],
      schedule: ["robots", "schedule"],
      leagueWide: ["robots"],
      neverFetched: () => false,
      samples: {},
    },
  }) as unknown as LeagueSource;
const FAKES = {
  fixa: fake(
    "fixa",
    { fixed: [FIXED_HOST], origin: `https://${FIXED_HOST}` },
    { minGapMs: 3 * SECOND, perServerDay: 3, sourceDay: 5 },
  ),
  linka: fake(
    "linka",
    { perLink: true },
    {
      minGapMs: 4 * SECOND,
      perServerDay: 40,
      sourceDay: 120,
      perHostDay: 12,
      minIntervalMs: 6 * HOUR,
    },
  ),
  linkb: fake(
    "linkb",
    { perLink: true },
    { minGapMs: 4 * SECOND, perServerDay: 500, sourceDay: 5000 },
  ),
};
const runtimes = SOURCE_RUNTIMES as unknown as Record<string, LeagueSource>;
const fixa = () =>
  env.LEAGUE_FEEDS.getByName("fixa") as DurableObjectStub<LeagueFeed>;
const linka = () =>
  env.LEAGUE_FEEDS.getByName("linka") as DurableObjectStub<LeagueFeed>;

const linkb = () =>
  env.LEAGUE_FEEDS.getByName("linkb") as DurableObjectStub<LeagueFeed>;

const received: { guild: string; jobId: string; response: FeedResponse }[] = [];
const receiver: Module = {
  id: "team",
  migrations: [],
  enabled: () => true,
  owns: () => false,
  route: () => ({}),
  posts: {},
  wake: () => [],
  tick: async () => {},
  league: (core, jobId, response) => {
    received.push({
      guild: core.storage.kv.get<string>("guild") ?? "",
      jobId,
      response,
    });
  },
};
const stubbed = MODULES.includes(teamStub);
beforeAll(() => {
  Object.assign(runtimes, FAKES);
  if (stubbed) MODULES.splice(MODULES.indexOf(teamStub), 1);
  MODULES.push(receiver);
});
afterAll(() => {
  for (const id of Object.keys(FAKES)) delete runtimes[id];
  MODULES.splice(MODULES.indexOf(receiver), 1);
  if (stubbed) MODULES.push(teamStub);
});

type Call = { url: string; at: number };
const site = {
  calls: [] as Call[],
  robots: {} as Record<string, () => Response>,
  page: {} as Record<string, () => Response>,
};
const allow = () => new Response("User-agent: *\nAllow: /\n");
beforeEach(() => {
  received.length = 0;
  site.calls = [];
  site.robots = {};
  site.page = {};
  outbound.mockImplementation(async (input) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    site.calls.push({ url: url.href, at: Date.now() });
    const answers = url.pathname === "/robots.txt" ? site.robots : site.page;
    return (answers[url.hostname] ?? (() => allow()))();
  });
});

const pages = () =>
  site.calls.filter((call) => !call.url.endsWith("/robots.txt"));
const robotsCalls = (host?: string) =>
  site.calls.filter(
    (call) =>
      call.url.endsWith("/robots.txt") && (!host || call.url.includes(host)),
  );
const fixedRequest = (n: number, extra: Partial<QueuedRequest> = {}) => ({
  key: `fixa:page:${n}`,
  url: `https://${FIXED_HOST}/cal/${n}.ics`,
  page: "schedule" as const,
  accept: "text" as const,
  ttlMs: HOUR,
  maxBytes: 100_000,
  cls: 5 as const,
  ...extra,
});
const linkRequest = (
  guild: string,
  host: string,
  path = "/cal.ics?token=abc123",
  extra: Partial<QueuedRequest> = {},
): QueuedRequest => {
  const url = `https://${host}${path}`;
  return {
    key: `linka:${guild}:${sha256Hex(new TextEncoder().encode(url))}`,
    url,
    page: "schedule",
    accept: "text",
    ttlMs: HOUR,
    maxBytes: 100_000,
    cls: 5,
    ...extra,
  };
};
/** A per-link source reads for the servers an operator allowed, and no others. */
const allowed: string[] = [];
const setEnv = (
  stub: DurableObjectStub<LeagueFeed>,
  values: Record<string, string>,
) =>
  runInDurableObject(stub, (instance) => {
    const target = instance as unknown as { env: Record<string, unknown> };
    target.env = { ...target.env, ...values };
  });
const allowServers = async () => {
  for (const stub of [linka(), linkb()])
    await setEnv(stub, { LEAGUE_URL_SERVERS: allowed.join(" ") });
};
async function server(): Promise<string> {
  const id = nextId();
  allowed.push(id);
  await allowServers();
  await runInDurableObject(env.WORKSHOPS.getByName(id), (_instance, state) =>
    state.storage.kv.put("guild", id),
  );
  return id;
}
/** A server that has read before today, so it may spend all of the source's day. */
async function established(
  stub: DurableObjectStub<LeagueFeed>,
): Promise<string> {
  const id = await server();
  await runInDurableObject(stub, (_instance, state) => {
    state.storage.sql.exec(
      "INSERT INTO servers(guild_id,synced_at) VALUES (?,1)",
      id,
    );
  });
  return id;
}
const alarmAt = (stub: DurableObjectStub<LeagueFeed>) =>
  runInDurableObject(stub, (_instance, state) => state.storage.getAlarm());
/** Runs the alarm at each time the feed asks for, up to `until`. */
async function drain(
  stub: DurableObjectStub<LeagueFeed>,
  until = Date.now() + HOUR,
) {
  for (let i = 0; i < 400; i++) {
    const at = await alarmAt(stub);
    if (at === null || at > until) return;
    if (at > Date.now()) vi.setSystemTime(at);
    await runDurableObjectAlarm(stub);
  }
  throw new Error("The feed never settled");
}
const midnight = () => leagueDay(Date.now()).endsAt;
const gaps = (calls: Call[]) =>
  calls.slice(1).map((call, i) => call.at - (calls[i]?.at ?? 0));

describe("limits come from the descriptor", () => {
  it("spaces requests by the source's minimum gap, not ten seconds", async () => {
    const guild = await server();
    for (const n of [1, 2])
      await fixa().request(guild, `j${n}`, fixedRequest(n));
    await drain(fixa());
    expect(site.calls).toHaveLength(3);
    expect(gaps(site.calls)).toEqual([3 * SECOND, 3 * SECOND]);
  });

  it("stops a server at the source's per-server day, then sends after midnight league time", async () => {
    expectLogs("league_budget");
    const guild = await server();
    for (const n of [1, 2, 3, 4])
      await fixa().request(guild, `j${n}`, fixedRequest(n));
    const end = midnight();
    await drain(fixa(), end - 1);
    expect(pages()).toHaveLength(3);
    await drain(fixa(), end + HOUR);
    expect(pages()).toHaveLength(4);
    expect(pages()[3]?.at).toBeGreaterThanOrEqual(end);
  });

  it("shares the source's day and its gap between two servers", async () => {
    expectLogs("league_budget");
    const [one, two] = [await established(fixa()), await established(fixa())];
    for (const n of [1, 2, 3]) {
      await fixa().request(one, `a${n}`, fixedRequest(n));
      await fixa().request(two, `b${n}`, fixedRequest(n + 10));
    }
    const end = midnight();
    await drain(fixa(), end - 1);
    // Five sends in the day: robots.txt and four pages, though each server may send three.
    expect(site.calls).toHaveLength(5);
    expect(pages()).toHaveLength(4);
    for (const gap of gaps(site.calls))
      expect(gap).toBeGreaterThanOrEqual(3 * SECOND);
    await drain(fixa(), end + HOUR);
    expect(pages()).toHaveLength(6);
  });

  it("stops a host at the source's per-host day for the server asking, while another host goes on", async () => {
    expectLogs("league_budget");
    const guild = await server();
    for (let n = 1; n <= 4; n++)
      await linka().request(
        guild,
        `j${n}`,
        linkRequest(guild, "a.test", `/${n}.ics`),
      );
    await linka().request(guild, "b", linkRequest(guild, "b.test"));
    const end = midnight();
    await drain(linka(), end - 1);
    // The host's robots.txt read counts toward its day: it and three pages.
    expect(pages().filter((c) => c.url.includes("a.test"))).toHaveLength(3);
    expect(pages().filter((c) => c.url.includes("b.test"))).toHaveLength(1);
    await drain(linka(), end + HOUR);
    expect(pages().filter((c) => c.url.includes("a.test"))).toHaveLength(4);
  });

  it("counts a host's day for each server on its own, under one day for the host across all of them", async () => {
    expectLogs("league_budget");
    const guilds = await Promise.all([server(), server(), server()]);
    for (const guild of guilds)
      for (let n = 1; n <= 5; n++)
        await linka().request(
          guild,
          `j${n}`,
          linkRequest(guild, "a.test", `/${n}.ics`),
        );
    const end = midnight();
    await drain(linka(), end - 1);
    // Fifteen links on a host with a day of twelve, a third of it for each server: its robots.txt and the pages, whoever asked.
    expect(site.calls.filter((c) => c.url.includes("a.test"))).toHaveLength(12);
    // The rest wait for the next day, and are read then.
    await drain(linka(), end + 6 * HOUR);
    const total = site.calls.filter((c) => c.url.includes("a.test")).length;
    expect(total).toBeGreaterThan(12);
    expect(total).toBeLessThanOrEqual(24);
  });

  it("reads a host for several servers when none has spent its share", async () => {
    const guilds = await Promise.all([server(), server()]);
    for (const guild of guilds)
      await linka().request(guild, "j", linkRequest(guild, "a.test"));
    await drain(linka(), midnight() - 1);
    expect(pages().filter((c) => c.url.includes("a.test"))).toHaveLength(2);
  });

  it("never reads a link without a server to charge", async () => {
    const read = await runInDurableObject(linka(), async (instance) => {
      const feed = instance as unknown as {
        get: (...args: unknown[]) => Promise<unknown>;
      };
      return feed
        .get("https://a.test/cal.ics", "text", 1000, undefined, undefined)
        .then(
          () => "read",
          (error: Error) => error.message,
        );
    });
    expect(read).toMatch(/server that pays/);
    expect(site.calls).toHaveLength(0);
  });

  it("serves a link from its copy inside the minimum interval, even for Sync now", async () => {
    const guild = await server();
    await linka().request(guild, "first", linkRequest(guild, "a.test"));
    await drain(linka());
    expect(pages()).toHaveLength(1);
    vi.setSystemTime(Date.now() + 2 * HOUR);
    await linka().request(
      guild,
      "again",
      linkRequest(guild, "a.test", undefined, { bypassTtl: true }),
    );
    await drain(linka());
    expect(pages()).toHaveLength(1);
    expect(received.map((item) => item.jobId)).toEqual(["first", "again"]);
    vi.setSystemTime(Date.now() + 5 * HOUR);
    await linka().request(
      guild,
      "late",
      linkRequest(guild, "a.test", undefined, { bypassTtl: true }),
    );
    await drain(linka());
    expect(pages()).toHaveLength(2);
  });
});

describe("hosts of a per-link source", () => {
  it("keeps spacing, robots.txt and holds per host", async () => {
    const guild = await server();
    await linka().request(guild, "a1", linkRequest(guild, "a.test", "/1.ics"));
    await linka().request(guild, "a2", linkRequest(guild, "a.test", "/2.ics"));
    await linka().request(guild, "b1", linkRequest(guild, "b.test", "/1.ics"));
    await drain(linka());
    expect(robotsCalls("a.test")).toHaveLength(1);
    expect(robotsCalls("b.test")).toHaveLength(1);
    const a = site.calls.filter((call) => call.url.includes("a.test"));
    const b = site.calls.filter((call) => call.url.includes("b.test"));
    for (const gap of [...gaps(a), ...gaps(b)])
      expect(gap).toBeGreaterThanOrEqual(4 * SECOND);
    // The second host never waits for the first one's spacing.
    expect((b[0]?.at ?? 0) - (a[0]?.at ?? 0)).toBeLessThan(4 * SECOND);
    expect(received).toHaveLength(3);
  });

  it("honours a 429 and its Retry-After for that link only", async () => {
    expectLogs("league_refused");
    const guild = await server();
    let limited = true;
    site.page["a.test"] = () => {
      if (!limited) return new Response("ok");
      limited = false;
      return new Response("slow", {
        status: 429,
        headers: { "Retry-After": "600" },
      });
    };
    await linka().request(guild, "a1", linkRequest(guild, "a.test", "/1.ics"));
    await linka().request(guild, "a2", linkRequest(guild, "a.test", "/2.ics"));
    await linka().request(guild, "b1", linkRequest(guild, "b.test", "/1.ics"));
    await drain(linka(), Date.now() + 30 * SECOND);
    await linka().request(guild, "a3", linkRequest(guild, "a.test", "/1.ics"));
    await drain(linka());
    const limitedLink = pages().filter((c) => c.url.includes("a.test/1.ics"));
    expect(limitedLink).toHaveLength(2);
    expect(limitedLink[1]?.at ?? 0).toBeGreaterThanOrEqual(
      (limitedLink[0]?.at ?? 0) + 600 * SECOND,
    );
    // Neither the host's other link nor another host waits for it.
    for (const other of ["a.test/2.ics", "b.test/1.ics"])
      expect(
        (pages().find((c) => c.url.includes(other))?.at ?? Infinity) -
          (limitedLink[0]?.at ?? 0),
      ).toBeLessThan(600 * SECOND);
    expect(received.find((item) => item.jobId === "a1")?.response.status).toBe(
      429,
    );
  });

  it("stops only the host whose robots.txt disallows, and reads it again after a day", async () => {
    const guild = await server();
    site.robots["a.test"] = () => new Response("User-agent: *\nDisallow: /\n");
    await linka().request(guild, "a1", linkRequest(guild, "a.test", "/1.ics"));
    await linka().request(guild, "b1", linkRequest(guild, "b.test", "/1.ics"));
    await drain(linka());
    expect(pages().map((call) => call.url)).toEqual(["https://b.test/1.ics"]);
    expect(received.find((item) => item.jobId === "a1")?.response.refused).toBe(
      "disallowed",
    );
    // Within the day the copy stands; after it the file is read again and the host is allowed.
    site.robots["a.test"] = () => allow();
    vi.setSystemTime(Date.now() + HOUR);
    await linka().request(guild, "a2", linkRequest(guild, "a.test", "/2.ics"));
    await drain(linka());
    expect(robotsCalls("a.test")).toHaveLength(1);
    expect(pages()).toHaveLength(1);
    vi.setSystemTime(Date.now() + DAY);
    await linka().request(guild, "a3", linkRequest(guild, "a.test", "/3.ics"));
    await drain(linka());
    expect(robotsCalls("a.test")).toHaveLength(2);
    expect(pages().map((call) => call.url)).toContain("https://a.test/3.ics");
  });

  it("treats a host with no robots.txt as allowing everything", async () => {
    const guild = await server();
    site.robots["a.test"] = () => new Response("not found", { status: 404 });
    await linka().request(guild, "a1", linkRequest(guild, "a.test"));
    await drain(linka());
    expect(pages()).toHaveLength(1);
  });

  it("refuses a request whose key is not this server's or holds the link", async () => {
    const guild = await server();
    const other = await server();
    const own = linkRequest(guild, "a.test");
    const refused = (request: QueuedRequest) =>
      runInDurableObject(linka(), async (instance: LeagueFeed) => {
        try {
          await instance.request(guild, "j", request);
          return "accepted";
        } catch (error) {
          return (error as Error).message;
        }
      });
    expect(await refused(linkRequest(other, "a.test"))).toBe(
      "Invalid league request.",
    );
    expect(await refused({ ...own, key: `linka:${guild}:${own.url}` })).toBe(
      "Invalid league request.",
    );
    expect(await refused(own)).toBe("accepted");
  });

  it("accepts only <source>:<guild>:<64 hex> and stores nothing from a refused key", async () => {
    const guild = await server();
    const own = linkRequest(guild, "a.test", "/secret/cal.ics");
    const hash = own.key.split(":")[2] ?? "";
    const refusedKeys = [
      `linka:${guild}:a.test/secret/cal.ics`,
      `linka:${guild}:${hash}#a.test/secret`,
      `linka:${guild}:${hash.slice(0, 40)}`,
      `linka:${guild}:${hash.toUpperCase()}`,
      `linka:${guild}:${hash}/secret`,
      `linka:${guild}:${hash}x`,
      `linka:g1:${hash}`,
      `linka:${guild}x:${hash}`,
    ];
    const outcomes = await runInDurableObject(
      linka(),
      async (instance: LeagueFeed) => {
        const results: string[] = [];
        for (const key of refusedKeys)
          try {
            await instance.request(guild, "j", { ...own, key });
            results.push("accepted");
          } catch (error) {
            results.push((error as Error).message);
          }
        return results;
      },
    );
    expect(outcomes).toEqual(refusedKeys.map(() => "Invalid league request."));
    const rows = await runInDurableObject(linka(), (_instance, state) =>
      ["queue", "responses", "deliveries"].map(
        (table) =>
          state.storage.sql
            .exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)
            .one().n,
      ),
    );
    expect(rows).toEqual([0, 0, 0]);
    await linka().request(guild, "j", own);
  });

  it("stores no part of the link once the request is sent", async () => {
    const guild = await server();
    const request = linkRequest(
      guild,
      "a.test",
      "/private/cal.ics?token=abc123",
    );
    site.page["a.test"] = () =>
      new Response("BEGIN:VCALENDAR\r\nEND:VCALENDAR");
    await linka().request(guild, "j", request);
    await drain(linka());
    expect(received).toHaveLength(1);
    const stored = await runInDurableObject(linka(), (_instance, state) => {
      const tables = state.storage.sql
        .exec<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'",
        )
        .toArray()
        .map((table) => table.name);
      const rows = tables.flatMap((name) =>
        state.storage.sql
          .exec(`SELECT * FROM ${name}`)
          .toArray()
          .map((row) =>
            JSON.stringify(row, (_k, value) =>
              value instanceof ArrayBuffer
                ? new TextDecoder().decode(value)
                : value,
            ),
          ),
      );
      const kv = [...state.storage.kv.list()].map(([key, value]) =>
        JSON.stringify([key, value]),
      );
      return { rows, kv, tables };
    });
    expect(stored.tables).toContain("responses");
    const everything = [...stored.rows, ...stored.kv].join("\n");
    expect(everything).not.toContain("abc123");
    expect(everything).not.toContain("/private/cal.ics");
    expect(everything).toContain(
      sha256Hex(new TextEncoder().encode(request.url)),
    );
    const urls = await runInDurableObject(linka(), (_instance, state) =>
      state.storage.sql
        .exec<{ url: string | null }>("SELECT url FROM responses")
        .toArray(),
    );
    expect(urls).toEqual([{ url: null }]);
  });

  it("delivers both unversioned and current queue rows across a calendar key rotation", async () => {
    const guild = await server();
    const feed = linka();
    const older = linkRequest(guild, "a.test", "/older.ics");
    const newer = linkRequest(guild, "a.test", "/newer.ics");
    const current = "test-only-replacement-calendar-key-0001";
    await feed.request(guild, "older", older);
    await runInDurableObject(feed, (_, state) => {
      state.storage.sql.exec(
        "UPDATE queue SET request=json_remove(request, '$.keyId') WHERE key=?",
        older.key,
      );
    });
    await setEnv(feed, {
      LEAGUE_LINK_KEYS: JSON.stringify([["spring", current]]),
    });
    await feed.request(guild, "newer", newer);
    const versions = await runInDurableObject(feed, (_, state) =>
      state.storage.sql
        .exec(
          "SELECT job_id, json_extract(request, '$.keyId') AS id FROM queue ORDER BY job_id",
        )
        .toArray(),
    );
    expect(versions).toEqual([
      { job_id: "newer", id: "spring" },
      { job_id: "older", id: null },
    ]);
    await drain(feed);
    expect(
      pages()
        .map((call) => call.url)
        .sort(),
    ).toEqual([newer.url, older.url]);
  });
});

describe("a per-link source that sets no limits of its own", () => {
  it("caps one server's share of a host per day and spaces its requests", async () => {
    expectLogs("league_budget");
    const share = hostServerShare(DEFAULT_PER_HOST_DAY);
    const guild = await server();
    for (let link = 0; link < share + 2; link++) {
      const url = `https://a.test/${link}.ics`;
      await linkb().request(guild, `j${link}`, {
        ...linkRequest(guild, "a.test", `/${link}.ics`),
        key: `linkb:${guild}:${sha256Hex(new TextEncoder().encode(url))}`,
      });
    }
    const end = midnight();
    await drain(linkb(), end - 1);
    // The host's robots.txt read counts toward its day too.
    expect(site.calls).toHaveLength(share);
    expect(pages()).toHaveLength(share - 1);
    for (const gap of gaps(site.calls))
      expect(gap).toBeGreaterThanOrEqual(4 * SECOND);
  });

  it("keeps one server from filling a host's day for another", async () => {
    expectLogs("league_budget");
    const share = hostServerShare(DEFAULT_PER_HOST_DAY);
    expect(share * 2).toBeLessThan(DEFAULT_PER_HOST_DAY);
    const first = await server();
    const second = await server();
    for (const [guild, tag] of [
      [first, "a"],
      [second, "b"],
    ] as const)
      for (let link = 0; link < share + 2; link++) {
        const url = `https://a.test/${tag}${link}.ics`;
        await linkb().request(guild, `${tag}${link}`, {
          ...linkRequest(guild, "a.test", `/${tag}${link}.ics`),
          key: `linkb:${guild}:${sha256Hex(new TextEncoder().encode(url))}`,
        });
      }
    await drain(linkb(), midnight() - 1);
    expect(site.calls).toHaveLength(share * 2);
    expect(
      site.calls.some((call) => call.url.includes(`/b${share - 2}.ics`)),
    ).toBe(true);
  });

  it("serves a link from its copy inside the default interval", async () => {
    const guild = await server();
    const make = (extra: Partial<QueuedRequest> = {}) => ({
      ...linkRequest(guild, "a.test", undefined, extra),
      key: `linkb:${guild}:${sha256Hex(new TextEncoder().encode("https://a.test/cal.ics?token=abc123"))}`,
    });
    await linkb().request(guild, "first", make());
    await drain(linkb());
    vi.setSystemTime(Date.now() + 2 * HOUR);
    await linkb().request(guild, "again", make({ bypassTtl: true }));
    await drain(linkb());
    expect(pages()).toHaveLength(1);
    expect(DEFAULT_MIN_INTERVAL_MS).toBeGreaterThan(2 * HOUR);
  });
});

describe("every source states positive limits", () => {
  const sources = [
    ...Object.values(LEAGUE_SOURCES),
    ...Object.values(SOURCE_RUNTIMES).filter((s) => !(s.id in FAKES)),
    icalSource,
  ];
  it("has a positive finite number for every limit it sets", () => {
    for (const source of sources) {
      expect(() =>
        assertPoliteness(source.id, source.politeness),
      ).not.toThrow();
      for (const name of ["minGapMs", "perServerDay", "sourceDay"] as const)
        expect(Number.isFinite(source.politeness[name])).toBe(true);
    }
  });
  it("refuses zero, negative, missing and non-finite limits", () => {
    const ok = { minGapMs: 1, perServerDay: 1, sourceDay: 1 };
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => assertPoliteness("x", { ...ok, minGapMs: bad })).toThrow();
      expect(() => assertPoliteness("x", { ...ok, perHostDay: bad })).toThrow();
      expect(() =>
        assertPoliteness("x", { ...ok, minIntervalMs: bad }),
      ).toThrow();
    }
    expect(() =>
      assertPoliteness("x", { minGapMs: 1, perServerDay: 1 } as never),
    ).toThrow();
  });
  it("keeps the defaults no looser than the calendar source", () => {
    expect(DEFAULT_PER_HOST_DAY).toBeLessThanOrEqual(
      icalSource.politeness.perHostDay ?? 0,
    );
    expect(DEFAULT_MIN_INTERVAL_MS).toBeGreaterThanOrEqual(
      icalSource.politeness.minIntervalMs ?? Number.POSITIVE_INFINITY,
    );
  });
});

describe("the queue loop", () => {
  it("sends a ready host though held hosts have many older rows", async () => {
    expectLogs("league_refused");
    site.page["held.test"] = () =>
      new Response("slow", { status: 429, headers: { "Retry-After": "3600" } });
    // Links of three servers limited: the host is held for every link.
    for (let n = 0; n < 3; n++) {
      const held = await server();
      await linka().request(
        held,
        "h0",
        linkRequest(held, "held.test", `/${n}.ics`),
      );
    }
    await drain(linka(), Date.now() + 30 * SECOND);
    const crowd = await server();
    await runInDurableObject(linka(), (_instance, state) => {
      const now = Date.now();
      for (let n = 0; n < 600; n++) {
        const request = JSON.stringify({
          ...linkRequest(crowd, "held.test", `/h${n}.ics`),
        });
        state.storage.sql.exec(
          "INSERT INTO queue(guild_id,key,job_id,request,cls,due_at,enqueued_at) VALUES (?,?,?,?,?,?,?)",
          crowd,
          `linka:${crowd}:${sha256Hex(new TextEncoder().encode(`h${n}`))}`,
          "h",
          request,
          5,
          now,
          now - 100_000 + n,
        );
      }
    });
    const guild = await server();
    await linka().request(guild, "ready", linkRequest(guild, "ok.test"));
    await drain(linka(), Date.now() + 30 * SECOND);
    expect(pages().map((call) => call.url)).toContain(
      "https://ok.test/cal.ics?token=abc123",
    );
  });

  it("prunes a robots redirect on the schedule of other robots state", async () => {
    await runInDurableObject(linka(), async (instance, state) => {
      state.storage.kv.put("robotsRedirect:gone.test", {
        target: "https://x/robots.txt",
        at: Date.now() - 3 * DAY,
      });
      state.storage.kv.put("robotsRedirect:new.test", {
        target: "https://x/robots.txt",
        at: Date.now(),
      });
      await (instance as unknown as { prune(): void }).prune();
      expect(state.storage.kv.get("robotsRedirect:gone.test")).toBeUndefined();
      expect(state.storage.kv.get("robotsRedirect:new.test")).toBeDefined();
    });
  });
});

describe("a feed object made before responses.url became optional", () => {
  it("accepts a response with no url once it starts, and keeps its rows", async () => {
    await runInDurableObject(linkb(), (_instance, state) => {
      const sql = state.storage.sql;
      sql.exec("DROP TABLE responses");
      sql.exec(
        "CREATE TABLE responses (key TEXT PRIMARY KEY, url TEXT NOT NULL, status INTEGER NOT NULL, etag TEXT, last_modified TEXT, body BLOB, body_hash TEXT, fetched_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)",
      );
      sql.exec(
        "INSERT INTO responses(key,url,status,fetched_at,expires_at) VALUES ('old','https://x/y',200,1,2)",
      );
    });
    await evictDurableObject(linkb());
    const rows = await runInDurableObject(linkb(), (_instance, state) => {
      state.storage.sql.exec(
        "INSERT INTO responses(key,url,status,fetched_at,expires_at) VALUES ('new',NULL,200,1,2)",
      );
      return state.storage.sql
        .exec<{ key: string; url: string | null }>(
          "SELECT key,url FROM responses ORDER BY key",
        )
        .toArray();
    });
    expect(rows).toEqual([
      { key: "new", url: null },
      { key: "old", url: "https://x/y" },
    ]);
  });
});

describe("duplicate delivery and restarts", () => {
  it("sends a request once however often it is queued, and delivers it once", async () => {
    const guild = await server();
    const request = linkRequest(guild, "a.test");
    await linka().request(guild, "j", request);
    await linka().request(guild, "j", request);
    await drain(linka());
    expect(pages()).toHaveLength(1);
    expect(received.filter((item) => item.jobId === "j")).toHaveLength(1);
  });

  it("neither double-sends nor loses requests across a restart mid-queue", async () => {
    const guild = await server();
    for (const n of [1, 2, 3])
      await linka().request(
        guild,
        `j${n}`,
        linkRequest(guild, "a.test", `/${n}.ics`),
      );
    await runDurableObjectAlarm(linka());
    await evictDurableObject(linka());
    await allowServers();
    await runDurableObjectAlarm(linka());
    await evictDurableObject(linka());
    await allowServers();
    await drain(linka());
    expect(pages().map((call) => call.url)).toEqual([
      "https://a.test/1.ics",
      "https://a.test/2.ics",
      "https://a.test/3.ics",
    ]);
    expect(robotsCalls()).toHaveLength(1);
    expect(received.map((item) => item.jobId).sort()).toEqual([
      "j1",
      "j2",
      "j3",
    ]);
  });
});
