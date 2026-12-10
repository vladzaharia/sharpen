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
      perServerDay: 4,
      sourceDay: 12,
      perHostDay: 4,
      minIntervalMs: 6 * HOUR,
    },
  ),
};
const runtimes = SOURCE_RUNTIMES as unknown as Record<string, LeagueSource>;
const fixa = () =>
  env.LEAGUE_FEEDS.getByName("fixa") as DurableObjectStub<LeagueFeed>;
const linka = () =>
  env.LEAGUE_FEEDS.getByName("linka") as DurableObjectStub<LeagueFeed>;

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
async function server(): Promise<string> {
  const id = nextId();
  await runInDurableObject(env.WORKSHOPS.getByName(id), (_instance, state) =>
    state.storage.kv.put("guild", id),
  );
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
    const [one, two] = [await server(), await server()];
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

  it("stops a host at the source's per-host day while another host goes on", async () => {
    expectLogs("league_budget");
    const guilds = await Promise.all([server(), server(), server(), server()]);
    for (const guild of guilds)
      await linka().request(guild, "j", linkRequest(guild, "a.test"));
    const other = await server();
    await linka().request(other, "j", linkRequest(other, "b.test"));
    const end = midnight();
    await drain(linka(), end - 1);
    expect(pages().filter((c) => c.url.includes("a.test"))).toHaveLength(3);
    expect(pages().filter((c) => c.url.includes("b.test"))).toHaveLength(1);
    await drain(linka(), end + HOUR);
    expect(pages().filter((c) => c.url.includes("a.test"))).toHaveLength(4);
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

  it("honours a 429 and its Retry-After for that host only", async () => {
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
    await drain(linka());
    const a = pages().filter((call) => call.url.includes("a.test"));
    const b = pages().filter((call) => call.url.includes("b.test"));
    expect(a).toHaveLength(2);
    expect(a[1]?.at ?? 0).toBeGreaterThanOrEqual(
      (a[0]?.at ?? 0) + 600 * SECOND,
    );
    expect((b[0]?.at ?? 0) - (a[0]?.at ?? 0)).toBeLessThan(600 * SECOND);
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
    await runDurableObjectAlarm(linka());
    await evictDurableObject(linka());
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
