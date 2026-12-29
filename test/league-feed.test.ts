import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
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
import pkg from "../package.json";
import { MODULES, type Module } from "../src/core/module";
import type { Env } from "../src/env";
import {
  type FeedClass,
  type LeagueFeed,
  leagueDay,
  type QueuedRequest,
} from "../src/team/league/feed";
import type { FeedResponse } from "../src/team/league/provider";
import { allowed, parseRobots } from "../src/team/league/robots";
import { nextId } from "./helpers";
import { expectLogs, loggedLines, outbound } from "./setup";
import { teamStub } from "./team-stub";

const ORIGIN = "https://krakenhockeyleague.com";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const feed = () =>
  env.LEAGUE_FEEDS.getByName("khl") as DurableObjectStub<LeagueFeed>;

// A team module that records what the feed delivers; in broken mode the throwing stub steps aside for this file.
const received: { guild: string; jobId: string; response: FeedResponse }[] = [];
const control = { failures: 0 };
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
    if (control.failures > 0) {
      control.failures--;
      throw new Error("Workshop unavailable");
    }
    received.push({
      guild: core.storage.kv.get<string>("guild") ?? "",
      jobId,
      response,
    });
  },
};
const stubbed = MODULES.includes(teamStub);
beforeAll(() => {
  if (stubbed) MODULES.splice(MODULES.indexOf(teamStub), 1);
  MODULES.push(receiver);
});
afterAll(() => {
  MODULES.splice(MODULES.indexOf(receiver), 1);
  if (stubbed) MODULES.push(teamStub);
});

type Call = { url: string; at: number; headers: Headers };
const WWW = "https://www.krakenhockeyleague.com";
const site = {
  calls: [] as Call[],
  www: (): Response => new Response("User-agent: *\nAllow: /\n"),
  robots: (): Response => new Response("User-agent: *\nAllow: /\n"),
  page: (_url: string, _headers: Headers): Response =>
    new Response("date,home,away\n", { headers: { ETag: '"v1"' } }),
};
beforeEach(() => {
  received.length = 0;
  control.failures = 0;
  site.calls = [];
  site.robots = () => new Response("User-agent: *\nAllow: /\n");
  site.www = () => new Response("User-agent: *\nAllow: /\n");
  site.page = () =>
    new Response("date,home,away\n", { headers: { ETag: '"v1"' } });
  outbound.mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith(`${ORIGIN}/`) && url !== `${WWW}/robots.txt`)
      throw new Error("Unexpected network request in test");
    const headers = new Headers(init?.headers);
    site.calls.push({ url, at: Date.now(), headers });
    if (url === `${WWW}/robots.txt`) return site.www();
    return url === `${ORIGIN}/robots.txt`
      ? site.robots()
      : site.page(url, headers);
  });
});

const pages = () =>
  site.calls.filter((call) => !call.url.endsWith("/robots.txt"));
const request = (
  path: string,
  extra: Partial<QueuedRequest> = {},
): QueuedRequest => ({
  key: `khl:test:${path}`,
  url: `${ORIGIN}${path}`,
  page: "schedule",
  accept: "csv",
  ttlMs: HOUR,
  maxBytes: 100_000,
  cls: 5,
  ...extra,
});
const schedule = (n: number | string, extra: Partial<QueuedRequest> = {}) =>
  request(`/hlm/schedule_export.asp?season=1&team=${n}`, extra);
/** Marks the Workshop so the receiver knows which server a response reached. */
async function server(): Promise<string> {
  const id = nextId();
  await runInDurableObject(env.WORKSHOPS.getByName(id), (_instance, state) =>
    state.storage.kv.put("guild", id),
  );
  return id;
}
const alarmAt = () =>
  runInDurableObject(feed(), (_instance, state) => state.storage.getAlarm());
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
const responses = (guild?: string) =>
  received
    .filter((item) => !guild || item.guild === guild)
    .map((item) => item.response);
const queued = () =>
  runInDurableObject(feed(), (_instance, state) =>
    state.storage.sql.exec("SELECT * FROM queue").toArray(),
  );
const setEnv = (values: Partial<Env>) =>
  runInDurableObject(feed(), (instance) => {
    const target = instance as unknown as { env: Env };
    target.env = { ...target.env, ...values };
  });
/** Reads robots.txt through one real request, so a test starts from a warm feed. */
async function warm(guild: string) {
  await feed().request(guild, "warm", schedule("warm"));
  await drain();
  site.calls = [];
  received.length = 0;
}

describe("league feed spacing", () => {
  it("sends one request at a time, 10 s apart, across concurrent servers, with the bot's user agent", async () => {
    const guilds = await Promise.all([server(), server(), server()]);
    await Promise.all(
      guilds.flatMap((guild, index) => [
        feed().request(guild, `job-${index}-a`, schedule(`${index}a`)),
        feed().request(guild, `job-${index}-b`, schedule(`${index}b`)),
      ]),
    );
    await drain();
    expect(site.calls[0]?.url).toBe(`${ORIGIN}/robots.txt`);
    expect(site.calls).toHaveLength(7);
    for (let i = 1; i < site.calls.length; i++)
      expect(
        (site.calls[i]?.at ?? 0) - (site.calls[i - 1]?.at ?? 0),
      ).toBeGreaterThanOrEqual(10 * SECOND);
    for (const call of site.calls)
      expect(call.headers.get("User-Agent")).toBe(
        `SharpenBot/${pkg.version} (+https://sharpen.here/bot)`,
      );
    expect(responses().map((response) => response.status)).toEqual(
      Array(6).fill(200),
    );
    // Round-robin: no server gets two requests before every server has one.
    const order = pages().map((call) => /team=(\d)/.exec(call.url)?.[1]);
    expect(new Set(order.slice(0, 3)).size).toBe(3);
  });

  it("keeps the spacing across a restart because the last send is in storage", async () => {
    const guild = await server();
    await feed().request(guild, "a", schedule("a"));
    await feed().request(guild, "b", schedule("b"));
    await runDurableObjectAlarm(feed());
    expect(site.calls.map((call) => call.url)).toEqual([
      `${ORIGIN}/robots.txt`,
    ]);
    await evictDurableObject(feed());
    // An alarm run early, straight after the restart, sends nothing.
    await runDurableObjectAlarm(feed());
    expect(site.calls).toHaveLength(1);
    expect(await alarmAt()).toBe((site.calls[0]?.at ?? 0) + 10 * SECOND);
    await drain();
    expect(site.calls).toHaveLength(3);
    expect((site.calls[1]?.at ?? 0) - (site.calls[0]?.at ?? 0)).toBe(
      10 * SECOND,
    );
    expect((site.calls[2]?.at ?? 0) - (site.calls[1]?.at ?? 0)).toBe(
      10 * SECOND,
    );
  });

  it("restores queued work and pending deliveries after a restart", async () => {
    const guild = await server();
    control.failures = 1;
    expectLogs("league_delivery_retry", "module_league_failed");
    await feed().request(guild, "a", schedule("a"));
    await runDurableObjectAlarm(feed());
    await evictDurableObject(feed());
    vi.setSystemTime(Date.now() + 10 * SECOND);
    await runDurableObjectAlarm(feed());
    expect(responses()).toHaveLength(0);
    await evictDurableObject(feed());
    await drain();
    expect(responses(guild)).toMatchObject([
      { key: schedule("a").key, status: 200, body: "date,home,away\n" },
    ]);
    expect(pages()).toHaveLength(1);
  });
});

describe("robots.txt", () => {
  it("uses the SharpenBot group, obeys its disallow and its crawl-delay", async () => {
    site.robots = () =>
      new Response(
        "User-agent: *\nDisallow: /\n\nUser-agent: SharpenBot\nCrawl-delay: 30\nDisallow: /team/\n",
      );
    const guild = await server();
    await feed().request(guild, "a", schedule("a"));
    await feed().request(guild, "b", schedule("b"));
    await feed().request(
      guild,
      "roster",
      request("/team/7/roster?season=1", {
        page: "roster",
        accept: "html",
        cls: 3,
      }),
    );
    await drain();
    expect(pages().map((call) => call.url)).toEqual([
      schedule("a").url,
      schedule("b").url,
    ]);
    expect((site.calls[2]?.at ?? 0) - (site.calls[1]?.at ?? 0)).toBe(
      30 * SECOND,
    );
    expect(
      responses().find((response) => response.key.includes("roster")),
    ).toMatchObject({
      status: 0,
      refused: "disallowed",
    });
    // Once read, a disallowed page is refused at once and never queued.
    await feed().request(
      guild,
      "roster-2",
      request("/team/8/roster?season=1", {
        page: "roster",
        accept: "html",
        cls: 3,
      }),
    );
    expect(await queued()).toHaveLength(0);
  });

  it("spaces the robots.txt re-read from the request before it by the crawl delay", async () => {
    site.robots = () =>
      new Response("User-agent: *\nCrawl-delay: 10\nAllow: /\n");
    const guild = await server();
    await warm(guild);
    const readAt = await runInDurableObject(
      feed(),
      (_instance, state) =>
        state.storage.kv.get<{ readAt: number }>("robots")?.readAt ?? 0,
    );
    vi.setSystemTime(readAt + DAY - 5 * SECOND);
    await feed().request(guild, "a", schedule("a"));
    await drain(Date.now() + MINUTE);
    vi.setSystemTime(Date.now() + 6 * SECOND);
    await feed().request(guild, "b", schedule("b"));
    await drain(Date.now() + MINUTE);
    expect(site.calls.map((call) => call.url)).toEqual([
      schedule("a").url,
      `${ORIGIN}/robots.txt`,
      schedule("b").url,
    ]);
    for (const [i, call] of site.calls.entries())
      if (i > 0)
        expect(call.at - (site.calls[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(
          10 * SECOND,
        );
  });

  it("is read again after 24 hours, and a newly disallowed page stops", async () => {
    const guild = await server();
    await warm(guild);
    vi.setSystemTime(Date.now() + DAY + MINUTE);
    site.robots = () =>
      new Response("User-agent: *\nDisallow: /hlm/ticker_api.php\n");
    await feed().request(
      guild,
      "ticker",
      request("/hlm/ticker_api.php", { page: "ticker", accept: "json" }),
    );
    await drain();
    expect(site.calls.map((call) => call.url)).toEqual([
      `${ORIGIN}/robots.txt`,
    ]);
    expect(responses()).toMatchObject([{ status: 0, refused: "disallowed" }]);
    expect((await feed().status(guild)).disallowed).toEqual(["ticker"]);
  });

  it("fetches nothing until a first read succeeds, retrying with backoff", async () => {
    expectLogs("league_robots");
    site.robots = () => new Response("down", { status: 500 });
    const guild = await server();
    await feed().request(guild, "a", schedule("a"));
    await drain(Date.now() + 2 * MINUTE + SECOND);
    expect(site.calls.map((call) => call.url)).toEqual([
      `${ORIGIN}/robots.txt`,
      `${ORIGIN}/robots.txt`,
    ]);
    expect((site.calls[1]?.at ?? 0) - (site.calls[0]?.at ?? 0)).toBe(MINUTE);
    expect(responses()).toHaveLength(0);
    site.robots = () => new Response("User-agent: *\nAllow: /\n");
    await drain();
    expect(pages()).toHaveLength(1);
  });

  it("keeps the last copy for 24 hours after a failed re-read, then stops", async () => {
    expectLogs("league_robots");
    const guild = await server();
    await warm(guild);
    const readAt = Date.now();
    site.robots = () =>
      new Response("down", { status: 503, headers: { "Retry-After": "60" } });
    vi.setSystemTime(readAt + DAY + MINUTE);
    await feed().request(guild, "a", schedule("a"));
    await drain(readAt + DAY + 10 * MINUTE);
    expect(pages()).toHaveLength(1);
    site.calls = [];
    vi.setSystemTime(readAt + 2 * DAY + MINUTE);
    await feed().request(guild, "b", schedule("b"));
    await drain(readAt + 2 * DAY + 3 * HOUR);
    expect(site.calls.length).toBeGreaterThan(0);
    expect(pages()).toHaveLength(0);
  });

  const moved = (location: string, status = 301) =>
    new Response(null, { status, headers: { Location: location } });

  it("follows one redirect to robots.txt on the league's other host, a gap later", async () => {
    site.robots = () => moved(`${WWW}/robots.txt`);
    const guild = await server();
    await feed().request(guild, "a", schedule("a"));
    await drain();
    expect(site.calls.slice(0, 2).map((call) => call.url)).toEqual([
      `${ORIGIN}/robots.txt`,
      `${WWW}/robots.txt`,
    ]);
    expect(
      (site.calls[1]?.at ?? 0) - (site.calls[0]?.at ?? 0),
    ).toBeGreaterThanOrEqual(10 * SECOND);
    expect(pages()).toHaveLength(1);
    expect(site.calls).toHaveLength(3);
  });

  it.each([
    "https://example.com/robots.txt",
    `${WWW}/other.txt`,
    `${WWW}/robots.txt?x=1`,
    "http://www.krakenhockeyleague.com/robots.txt",
  ])("refuses a robots.txt redirect to %s", async (location) => {
    expectLogs("league_robots");
    site.robots = () => moved(location);
    const guild = await server();
    await feed().request(guild, "a", schedule("a"));
    await drain(Date.now() + HOUR / 2);
    expect(site.calls.length).toBeGreaterThan(0);
    expect(
      site.calls.every((call) => call.url === `${ORIGIN}/robots.txt`),
    ).toBe(true);
    expect(pages()).toHaveLength(0);
  });

  it("refuses a chain of two robots.txt redirects", async () => {
    expectLogs("league_robots");
    site.robots = () => moved(`${WWW}/robots.txt`);
    site.www = () => moved(`${ORIGIN}/robots.txt`);
    const guild = await server();
    await feed().request(guild, "a", schedule("a"));
    await drain(Date.now() + HOUR / 2);
    expect(site.calls.slice(0, 2).map((call) => call.url)).toEqual([
      `${ORIGIN}/robots.txt`,
      `${WWW}/robots.txt`,
    ]);
    expect(site.calls.every((call) => call.url.endsWith("/robots.txt"))).toBe(
      true,
    );
    expect(pages()).toHaveLength(0);
  });

  it("treats a 404 as allowing everything", async () => {
    site.robots = () => new Response("missing", { status: 404 });
    const guild = await server();
    await feed().request(guild, "a", schedule("a"));
    await drain();
    expect(pages()).toHaveLength(1);
  });

  it("matches the longest rule, with Allow winning a tie", () => {
    const rules = parseRobots(
      "User-agent: *\nDisallow: /game/\nAllow: /game/*/summary$\nDisallow: /a\nAllow: /a\n",
    );
    expect(allowed(rules, "/game/1/summary")).toBe(true);
    expect(allowed(rules, "/game/1/summary?x=1")).toBe(false);
    expect(allowed(rules, "/game/1/preview")).toBe(false);
    expect(allowed(rules, "/a")).toBe(true);
    expect(allowed(rules, "/robots.txt")).toBe(true);
  });
});

describe("never-fetched paths", () => {
  it("refuses them at enqueue whatever the caller passes, even when robots.txt allows them", async () => {
    const guild = await server();
    await warm(guild);
    const urls = [
      `${ORIGIN}/hlm/player.asp?id=1`,
      `${ORIGIN}/hlm/team.asp?id=1`,
      `${ORIGIN}/hlm/schedule_page.asp`,
      `${ORIGIN}/hlm/game.asp?id=1`,
      `${ORIGIN}/HLM/Player.asp`,
      `${ORIGIN}/%68lm/game.asp`,
      `${ORIGIN}/hlm/schedule_export.asp/../player.asp`,
      `${ORIGIN}/hlm/%2e%2e/hlm/team.asp`,
      `${ORIGIN}//hlm/player.asp`,
      `${ORIGIN}/sites/print/page`,
      `${ORIGIN}/sites//print/page`,
      `${ORIGIN}/Sites/Print/page`,
      `${ORIGIN}/scoresheet/53470`,
      `${ORIGIN}/suspension-details/12`,
      `http://krakenhockeyleague.com/hlm/schedule_export.asp`,
      `https://krakenhockeyleague.com:8443/hlm/schedule_export.asp`,
      `https://user@krakenhockeyleague.com/hlm/schedule_export.asp`,
      `https://example.com/hlm/schedule_export.asp`,
      `https://krakenhockeyleague.com.example.com/hlm/schedule_export.asp`,
      "not a url",
    ];
    for (const [index, url] of urls.entries())
      await feed().request(guild, `bad-${index}`, {
        ...schedule(index),
        url,
      });
    expect(await queued()).toHaveLength(0);
    await drain();
    expect(site.calls).toHaveLength(0);
    expect(responses()).toHaveLength(urls.length);
    for (const response of responses())
      expect(response).toMatchObject({ status: 0, refused: "disallowed" });
  });

  it("refuses a full-scope page claimed as a schedule page at schedule scope", async () => {
    const guild = await server();
    await feed().scope(guild, "schedule");
    await feed().request(guild, "roster", {
      ...schedule("x"),
      url: `${ORIGIN}/team/7/roster?season=1`,
    });
    expect(responses()).toHaveLength(0);
    await drain();
    expect(site.calls).toHaveLength(0);
    expect(responses()).toMatchObject([{ refused: "scope" }]);
  });
});

describe("LEAGUE_FETCH", () => {
  it("makes zero requests when off", async () => {
    const guild = await server();
    await feed().request(guild, "queued", schedule("queued"));
    await setEnv({ LEAGUE_FETCH: "off" });
    await feed().request(guild, "later", schedule("later"));
    await drain();
    expect(outbound).not.toHaveBeenCalled();
    expect(responses().map((response) => response.refused)).toEqual([
      "scope",
      "scope",
    ]);
    expect((await feed().status(guild)).fetch).toBe("off");
  });
});

describe("cache", () => {
  it("fetches a page once for every server that asks within its TTL", async () => {
    const [a, b, c] = await Promise.all([server(), server(), server()]);
    await feed().request(a ?? "", "a", schedule("shared"));
    await feed().request(a ?? "", "a", schedule("shared"));
    await feed().request(b ?? "", "b", schedule("shared"));
    expect(await queued()).toHaveLength(2);
    await drain();
    expect(pages()).toHaveLength(1);
    vi.setSystemTime(Date.now() + 30 * MINUTE);
    await feed().request(c ?? "", "c", schedule("shared"));
    await drain();
    expect(pages()).toHaveLength(1);
    for (const guild of [a, b, c])
      expect(responses(guild)).toMatchObject([
        { status: 200, body: "date,home,away\n" },
      ]);
    expect(responses(c)[0]?.fromCache).toBe(true);
    // Only the server whose job sent the request is charged.
    expect((await feed().status(b ?? "")).server.sent).toBe(0);
    expect((await feed().status(a ?? "")).server.sent).toBe(1);
  });

  it("shares a page that is not published yet across servers for the hour, then asks again", async () => {
    site.page = () => new Response("", { status: 404 });
    const [a, b, c] = await Promise.all([server(), server(), server()]);
    const sheet = request("/game/7/summary", {
      page: "summary",
      accept: "html",
    });
    await feed().request(a ?? "", "a", sheet, "full");
    await feed().request(b ?? "", "b", sheet, "full");
    await drain();
    expect(pages()).toHaveLength(1);
    expect(responses(a)).toMatchObject([{ status: 404 }]);
    expect(responses(b)).toMatchObject([{ status: 404 }]);
    vi.setSystemTime(Date.now() + 30 * MINUTE);
    await feed().request(c ?? "", "c", sheet, "full");
    await drain();
    expect(pages()).toHaveLength(1);
    expect(responses(c)).toMatchObject([{ status: 404, fromCache: true }]);
    vi.setSystemTime(Date.now() + 31 * MINUTE);
    site.page = () => new Response("now published");
    await feed().request(a ?? "", "a-after-expiry", sheet, "full");
    await drain();
    expect(pages()).toHaveLength(2);
    expect(responses(a)).toMatchObject([
      { status: 404 },
      { status: 200, body: "now published", fromCache: false },
    ]);
  });

  it("keeps the higher class when the same page is queued again by another job", async () => {
    const guild = await server();
    await feed().request(guild, "final", schedule("cls", { cls: 5 }));
    await feed().request(guild, "backfill", schedule("cls", { cls: 0 }));
    expect(await queued()).toMatchObject([{ cls: 5 }]);
  });

  it("sends conditional headers after the TTL and serves the stored body on a 304", async () => {
    const guild = await server();
    await feed().request(guild, "a", schedule("a"));
    await drain();
    site.page = (_url, headers) =>
      headers.get("If-None-Match") === '"v1"'
        ? new Response(null, { status: 304 })
        : new Response("changed");
    vi.setSystemTime(Date.now() + 2 * HOUR);
    await feed().request(guild, "a2", schedule("a"));
    await drain();
    expect(pages()).toHaveLength(2);
    expect(pages()[1]?.headers.get("If-None-Match")).toBe('"v1"');
    expect(responses()[1]).toMatchObject({
      status: 200,
      body: "date,home,away\n",
    });
    // A 304 counts against the budget.
    expect((await feed().status(guild)).server.sent).toBe(2);
  });

  it.each([200, 404])(
    "serves no copy read before a request's `notBefore` (%i)",
    async (status) => {
      site.page = () => new Response(status === 200 ? "a" : "", { status });
      const guild = await server();
      const sheet = request("/scoresheet?game=1", {
        page: "scoresheet",
        accept: "html",
      });
      await feed().request(guild, "before", sheet);
      await drain();
      vi.setSystemTime(Date.now() + 25 * MINUTE);
      const due = { ...sheet, notBefore: Date.now() };
      await feed().request(guild, "round", due);
      await drain();
      expect(pages()).toHaveLength(2);
      // The copy read for it serves the next one.
      await feed().request(guild, "another", due);
      await drain();
      expect(pages()).toHaveLength(2);
    },
  );

  it("reads a page once for two asks that wait for it", async () => {
    const guild = await server();
    await feed().request(guild, "round", schedule(1));
    await feed().request(guild, "film", schedule(1));
    await drain();
    expect(pages()).toHaveLength(1);
    expect(responses(guild)).toHaveLength(1);
  });

  it("serves the suspensions page at most once an hour, whatever asks", async () => {
    const guild = await server();
    const suspensions = request("/suspensions/?page=1", {
      page: "suspensions",
      accept: "html",
      ttlMs: 0,
    });
    await feed().request(guild, "a", suspensions);
    await drain();
    vi.setSystemTime(Date.now() + 30 * MINUTE);
    await feed().request(guild, "b", { ...suspensions, bypassTtl: true });
    await drain();
    expect(pages()).toHaveLength(1);
    vi.setSystemTime(Date.now() + 31 * MINUTE);
    await feed().request(guild, "c", suspensions);
    await drain();
    expect(pages()).toHaveLength(2);
  });
});

describe("suspensions pages", () => {
  const listing = (page: number) =>
    request(`/suspensions/?page=${page}`, {
      page: "suspensions",
      accept: "html",
      ttlMs: 0,
    });

  it("refuses a page robots.txt disallows and never fetches it", async () => {
    site.robots = () =>
      new Response("User-agent: *\nDisallow: /suspensions/\n");
    const guild = await server();
    await feed().request(guild, "a", listing(1));
    await drain();
    expect(pages()).toEqual([]);
    expect(responses(guild)).toMatchObject([
      { key: listing(1).key, status: 0, refused: "disallowed" },
    ]);
  });

  it("charges a page of the list to the global ceiling only", async () => {
    const guild = await server();
    await feed().request(guild, "a", listing(1));
    await drain();
    expect(pages()).toHaveLength(1);
    const status = await feed().status(guild);
    expect(status.server.sent).toBe(0);
    expect(status.all.sent).toBeGreaterThan(0);
  });

  it("sends the pages of the list 10 s apart by the feed's clock", async () => {
    const guild = await server();
    await feed().request(guild, "a", listing(1));
    await feed().request(guild, "b", listing(2));
    await drain();
    expect(site.calls.map((call) => call.url)).toEqual([
      `${ORIGIN}/robots.txt`,
      `${ORIGIN}/suspensions/?page=1`,
      `${ORIGIN}/suspensions/?page=2`,
    ]);
    for (let i = 1; i < site.calls.length; i++)
      expect(
        (site.calls[i]?.at ?? 0) - (site.calls[i - 1]?.at ?? 0),
      ).toBeGreaterThanOrEqual(10 * SECOND);
  });
});

describe("backoff", () => {
  it("holds the host for Retry-After on a 429 and delivers the status to the job", async () => {
    expectLogs("league_refused");
    const guild = await server();
    await warm(guild);
    site.page = (url) =>
      url.includes("team=a")
        ? new Response("slow down", {
            status: 429,
            headers: { "Retry-After": "120" },
          })
        : new Response("ok");
    await feed().request(guild, "a", schedule("a"));
    await feed().request(guild, "b", schedule("b"));
    await drain();
    expect(pages().map((call) => call.url)).toEqual([
      schedule("a").url,
      schedule("b").url,
    ]);
    expect((pages()[1]?.at ?? 0) - (pages()[0]?.at ?? 0)).toBe(120 * SECOND);
    expect(responses()[0]).toMatchObject({ status: 429 });
  });

  it("holds 15 minutes for a 503 without Retry-After, doubles on 5xx and holds a day on a 403", async () => {
    expectLogs("league_refused");
    const guild = await server();
    await warm(guild);
    const statuses = [503, 500, 500, 403];
    site.page = () => new Response("no", { status: statuses.shift() ?? 200 });
    for (const name of ["a", "b", "c", "d", "e"])
      await feed().request(guild, name, schedule(name));
    await drain(Date.now() + 2 * DAY);
    const gaps = pages()
      .slice(1)
      .map((call, i) => call.at - (pages()[i]?.at ?? 0));
    // The day-long hold ends after robots.txt is due again, so it is read first.
    expect(gaps).toEqual([15 * MINUTE, MINUTE, 2 * MINUTE, DAY + 10 * SECOND]);
    expect(responses().map((response) => response.status)).toEqual([
      503, 500, 500, 403, 200,
    ]);
  });
});

/** Gives a server a successful read on an earlier day. */
describe("background reading", () => {
  const sheet = (n: number, extra: Partial<QueuedRequest> = {}) =>
    schedule(`bg${n}`, {
      cls: 0,
      background: true,
      page: "scoresheet",
      ...extra,
    });
  const challenge = () =>
    new Response("no", {
      status: 403,
      headers: { "cf-mitigated": "challenge" },
    });
  /** The pages asked for, by their `team=`. */
  const asked = () => pages().map((call) => /team=(\w+)/.exec(call.url)?.[1]);
  /** The warnings of one event, as they were logged. */
  const logged = (event: string) =>
    loggedLines()
      .map((line) => JSON.parse(line))
      .filter((line) => line.event === event);
  const at = () => pages().map((call) => call.at);

  it("goes only when the host has been quiet, one every few minutes, after what a team asked", async () => {
    expectLogs("league_background");
    const guild = await server();
    await warm(guild);
    const start = Date.now();
    await feed().request(guild, "x", sheet(1));
    await feed().request(guild, "y", sheet(2));
    await feed().request(guild, "team", schedule(1));
    await drain();
    const [team, first, second] = at() as [number, number, number];
    expect(pages()[0]?.url).toContain("team=1");
    expect(team - start).toBeLessThanOrEqual(10 * SECOND);
    expect(first - team).toBe(5 * MINUTE);
    expect(second - first).toBe(5 * MINUTE);
  });

  it.each([
    ["a challenge", 403, { "cf-mitigated": "challenge" }],
    ["a 401", 401, {}],
    ["a 403", 403, {}],
  ])(
    "holds only that kind of page at %s, for a day and then twice as long",
    async (_, status, headers) => {
      expectLogs("league_refused", "league_background");
      const guild = await server();
      await warm(guild);
      let refusing = true;
      site.page = (url) =>
        refusing && url.includes("bg")
          ? new Response("no", { status, headers })
          : new Response("ok");
      await feed().request(guild, "x", sheet(1));
      await drain(Date.now() + HOUR);
      const refused = Date.now();
      // Background reading of the kind is turned down, as budget, and nothing is charged.
      await feed().request(guild, "z", sheet(3));
      await drain(Date.now() + MINUTE);
      expect((await responses()).at(-1)).toMatchObject({ refused: "budget" });
      // A team's ask of the kind waits too; another kind goes at once.
      await feed().request(guild, "y", sheet(2, { cls: 5, background: false }));
      await feed().request(guild, "team", schedule(1));
      await drain(Date.now() + HOUR);
      expect(asked()).toEqual(["bg1", "1"]);
      expect((await feed().status(guild)).hold).toBeNull();
      // The warming read, the refused one and the other: nothing for what waits.
      expect((await feed().status(guild)).server.sent).toBe(3);
      expect(await queued()).toHaveLength(1);
      expect(logged("league_refused")).toMatchObject([
        { page: "scoresheet", background: true, pauseDays: 1 },
      ]);
      // The waiting one goes when the day is over, and is refused again.
      await drain(refused + DAY + HOUR);
      expect(asked()).toEqual(["bg1", "1", "bg2"]);
      expect(logged("league_refused").at(-1)).toMatchObject({ pauseDays: 2 });
      // A page of the kind that is read ends the doubling.
      refusing = false;
      vi.setSystemTime(Date.now() + 2 * DAY);
      await feed().request(guild, "w", sheet(5));
      await drain(Date.now() + HOUR);
      refusing = true;
      await feed().request(guild, "v", sheet(6));
      await drain(Date.now() + HOUR);
      expect(logged("league_refused").at(-1)).toMatchObject({ pauseDays: 1 });
    },
  );

  it("holds the host once a second kind is refused with nothing served in between", async () => {
    expectLogs("league_refused");
    const guild = await server();
    await warm(guild);
    site.page = challenge;
    await feed().request(guild, "x", schedule("a", { page: "scoresheet" }));
    await feed().request(guild, "y", schedule("b", { page: "summary" }));
    await drain(Date.now() + HOUR);
    await feed().request(guild, "team", schedule("c"));
    await drain(Date.now() + HOUR);
    expect(asked()).toEqual(["a", "b"]);
    expect((await feed().status(guild)).hold?.reason).toBe("refused");
    site.page = () => new Response("ok");
    await drain(Date.now() + 2 * DAY);
    expect(asked()).toEqual(["a", "b", "c"]);
  });

  it.each([
    ["does not hold", "a page", 200, undefined],
    ["holds", "only a 404", 404, "refused"],
  ])(
    "%s the host for two kinds refused with %s served in between",
    async (_, __, status, reason) => {
      expectLogs("league_refused");
      const guild = await server();
      await warm(guild);
      site.page = (url) =>
        url.includes("team=ok") ? new Response("ok", { status }) : challenge();
      for (const [team, page] of [
        ["a", "scoresheet"],
        ["ok", "schedule"],
        ["b", "summary"],
      ] as const) {
        await feed().request(guild, team, schedule(team, { page }));
        await drain(Date.now() + MINUTE);
      }
      expect((await feed().status(guild)).hold?.reason).toBe(reason);
    },
  );

  it("stops saying the budget holds a page once its kind is what holds it", async () => {
    expectLogs("league_refused");
    const guild = await server();
    await warm(guild);
    site.page = challenge;
    await feed().request(guild, "x", schedule("a", { page: "scoresheet" }));
    await feed().request(guild, "y", schedule("b", { page: "scoresheet" }));
    // As the spent budget leaves a row.
    await runInDurableObject(feed(), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE queue SET held=1, due_at=? WHERE key LIKE '%team=b%'",
        Date.now() + HOUR,
      );
    });
    await drain(Date.now() + 2 * HOUR);
    expect(await queued()).toHaveLength(1);
    expect((await feed().status(guild)).paused).toBe(false);
  });

  it("lets a waiting background row go when a new ask for it is refused", async () => {
    expectLogs("league_refused");
    const guild = await server();
    await warm(guild);
    site.page = challenge;
    await feed().request(guild, "x", sheet(1));
    await feed().request(guild, "y", sheet(2));
    await drain(Date.now() + HOUR);
    expect(await queued()).toHaveLength(1);
    await feed().request(guild, "again", sheet(2));
    await drain(Date.now() + MINUTE);
    expect(responses().at(-1)).toMatchObject({ refused: "budget" });
    expect(await queued()).toHaveLength(0);
  });

  /** What the version before left after a background page was refused `step` times in a row, the last just now. */
  const heldBefore = async (guild: string, step: number, ago: number) => {
    await warm(guild);
    await runInDurableObject(feed(), (_instance, state) => {
      const at = Date.now();
      state.storage.kv.put("hold", {
        until: at + DAY,
        reason: "refused",
        step: 0,
      });
      state.storage.kv.put("background", {
        until: at - ago + 2 ** (step - 1) * DAY,
        step,
      });
      for (const [key, page] of [
        ["bg1", "scoresheet"],
        ["bg2", "scoresheet"],
        ["bg3", "summary"],
      ] as const)
        state.storage.sql.exec(
          "INSERT INTO queue(guild_id,key,job_id,request,cls,due_at,enqueued_at) VALUES (?,?,?,?,0,?,0)",
          guild,
          key,
          key,
          JSON.stringify(schedule(key, { cls: 0, background: true, page })),
          at,
        );
    });
    await evictDurableObject(feed());
  };

  it.each([1, 2])(
    "turns a hold that a background page caused, refused %i times, into a hold of its kind",
    async (step) => {
      expectLogs("league_background");
      const guild = await server();
      await heldBefore(guild, step, 0);
      await feed().request(guild, "team", schedule(1));
      await drain(Date.now() + HOUR);
      expect(asked()).toEqual(["1", "bg3"]);
      expect((await feed().status(guild)).hold).toBeNull();
      // And it stays that way at the next start.
      await evictDurableObject(feed());
      await drain(Date.now() + HOUR);
      expect(asked()).toEqual(["1", "bg3"]);
    },
  );

  it("keeps a hold of the host that no background page caused", async () => {
    const guild = await server();
    await heldBefore(guild, 1, HOUR);
    await feed().request(guild, "team", schedule(1));
    await drain(Date.now() + HOUR);
    expect(pages()).toHaveLength(0);
    expect((await feed().status(guild)).hold?.reason).toBe("refused");
  });

  it("holds a refused kind for as long as its Retry-After asks, and not the host", async () => {
    expectLogs("league_refused");
    const guild = await server();
    await warm(guild);
    site.page = () =>
      new Response("no", {
        status: 403,
        headers: { "Retry-After": String((3 * DAY) / SECOND) },
      });
    await feed().request(guild, "x", sheet(1));
    await drain(Date.now() + HOUR);
    const refused = Date.now();
    site.page = () => new Response("ok");
    await feed().request(guild, "team", schedule(1));
    await feed().request(guild, "y", sheet(2, { cls: 5, background: false }));
    await drain(refused + 2 * DAY);
    expect(asked()).toEqual(["bg1", "1"]);
    expect((await feed().status(guild)).hold).toBeNull();
    await drain(refused + 4 * DAY);
    expect(asked()).toEqual(["bg1", "1", "bg2"]);
  });

  it("stops at a 429, holding the host only as long as it asks", async () => {
    expectLogs("league_refused");
    const guild = await server();
    await warm(guild);
    site.page = () =>
      new Response("no", { status: 429, headers: { "Retry-After": "120" } });
    await feed().request(guild, "x", sheet(1));
    await drain();
    expect(logged("league_refused")).toMatchObject([
      { status: 429, background: true, pauseDays: 1 },
    ]);
    site.page = () => new Response("ok");
    await feed().request(guild, "y", sheet(2));
    await feed().request(guild, "team", schedule(1));
    await drain(Date.now() + HOUR);
    expect(pages()).toHaveLength(2);
    expect(responses().map((r) => r.refused ?? r.status)).toEqual([
      429,
      "budget",
      200,
    ]);
  });

  it.each([429, 503])("logs a team's page answered %i", async (status) => {
    expectLogs("league_refused");
    const guild = await server();
    await warm(guild);
    let asked = 0;
    site.page = () => new Response("no", { status: asked++ ? 200 : status });
    await feed().request(guild, "team", schedule(1));
    await drain(Date.now() + HOUR);
    expect(logged("league_refused")).toMatchObject([
      { status, background: false },
    ]);
  });

  it("doubles up to 32 days and no further, also across restarts", async () => {
    expectLogs("league_refused");
    const guild = await server();
    await warm(guild);
    site.page = () => new Response("no", { status: 403 });
    const days: number[] = [];
    for (let n = 0; n < 8; n++) {
      await evictDurableObject(feed());
      await feed().request(guild, `s${n}`, sheet(n));
      await drain(Date.now() + HOUR);
      const last = logged("league_refused").at(-1);
      days.push(last.pauseDays);
      vi.setSystemTime(Date.now() + last.pauseDays * DAY);
    }
    expect(days).toEqual([1, 2, 4, 8, 16, 32, 32, 32]);
  });

  it("keeps the pause and the quiet time across a restart", async () => {
    expectLogs("league_background");
    const guild = await server();
    await warm(guild);
    const start = Date.now();
    await feed().request(guild, "x", sheet(1));
    await evictDurableObject(feed());
    await drain();
    expect((at()[0] ?? 0) - start).toBeGreaterThanOrEqual(4 * MINUTE);
  });

  it("reads a sheet two servers want once, and answers both", async () => {
    expectLogs("league_background");
    const [one, two] = [await server(), await server()];
    await warm(one);
    await feed().request(one, "a", sheet(1));
    await feed().request(two, "b", sheet(1));
    await drain();
    expect(pages()).toHaveLength(1);
    expect(received.map((item) => item.jobId).sort()).toEqual(["a", "b"]);
  });

  it("does not end a team's waiting ask with a paused one", async () => {
    expectLogs("league_refused");
    const guild = await server();
    await warm(guild);
    site.page = () => new Response("no", { status: 429 });
    await feed().request(guild, "x", sheet(1));
    await drain();
    received.length = 0;
    site.page = () => new Response("ok");
    await feed().request(guild, "team", schedule("bg2"));
    await feed().request(guild, "again", sheet(2));
    expect(received).toEqual([]);
    await drain(Date.now() + HOUR);
    expect(responses().map((r) => r.status)).toEqual([200]);
  });

  it("marks the sheets queued before there was a background", async () => {
    const guild = await server();
    await warm(guild);
    await runInDurableObject(feed(), (_instance, state) => {
      for (const [job, cls] of [
        ["saved-sheet:1", 0],
        ["sheet-backfill:g1", 0],
        ["sheet-backfill:g2", 4],
        ["schedule", 0],
      ] as const)
        state.storage.sql.exec(
          "INSERT INTO queue(guild_id,key,job_id,request,cls,due_at,enqueued_at) VALUES (?,?,?,?,?,?,0)",
          guild,
          job,
          job,
          JSON.stringify(schedule(job, { cls })),
          cls,
          Number.MAX_SAFE_INTEGER,
        );
    });
    await evictDurableObject(feed());
    expect(
      (await queued())
        .filter((row) => JSON.parse(row.request as string).background)
        .map((row) => row.job_id)
        .sort(),
    ).toEqual(["saved-sheet:1", "sheet-backfill:g1"]);
  });

  it("holds a team's page kind too, saying how many just went out", async () => {
    expectLogs("league_refused");
    const guild = await server();
    await warm(guild);
    let asked = 0;
    site.page = () =>
      new Response("no", {
        status: asked++ ? 403 : 200,
        headers: { "cf-mitigated": asked > 1 ? "challenge" : "" },
      });
    for (const n of [1, 2, 3])
      await feed().request(guild, `t${n}`, schedule(n));
    await drain();
    expect(pages()).toHaveLength(2);
    expect(logged("league_refused")).toMatchObject([
      { status: 403, challenge: true, background: false, lastMinute: 4 },
    ]);
  });

  it("does not take over, or delay, a page a team then asks for", async () => {
    expectLogs("league_refused");
    const guild = await server();
    await warm(guild);
    site.page = () => new Response("no", { status: 403 });
    await feed().request(guild, "x", sheet(1));
    // Deferred, since the host was just asked; then the team wants the same page.
    await runDurableObjectAlarm(feed());
    await feed().request(guild, "team", schedule("bg1"));
    await feed().request(guild, "again", sheet(1));
    await drain(Date.now() + MINUTE);
    expect(pages()).toHaveLength(1);
    expect(logged("league_refused")).toMatchObject([{ background: false }]);
    expect(received.map((item) => item.jobId)).toContain("team");
  });
});

/** Gives a server a successful read on an earlier day. */
const established = (guild: string) =>
  runInDurableObject(feed(), (_instance, state) =>
    state.storage.sql.exec(
      "INSERT INTO servers(guild_id,synced_at) VALUES (?,1) ON CONFLICT(guild_id) DO UPDATE SET synced_at=1",
      guild,
    ),
  );
/** Counts requests as already sent today by some other server. */
const spent = (count: number) =>
  runInDurableObject(feed(), (_instance, state) =>
    state.storage.sql.exec(
      "INSERT INTO budget(day,guild_id,cls,count) VALUES (?,'elsewhere',5,?)",
      leagueDay(Date.now()).day,
      count,
    ),
  );

describe("budget", () => {
  it("takes no more reserve from a server than it has left, and no more from all together than their share", async () => {
    const guild = await server();
    await warm(guild);
    const { day } = leagueDay(Date.now());
    await feed().reserve(guild, day, 1_000_000);
    expect((await feed().status(guild)).server.reserve).toBe(149);
    for (let i = 0; i < 10; i++)
      await feed().reserve(await server(), day, 1_000_000);
    expect((await feed().status(guild)).all.reserve).toBe(600);
  });

  it("keeps the last part of the day for servers already read on an earlier day", async () => {
    expectLogs("league_budget");
    const old = await server();
    const fresh = await server();
    await warm(old);
    await established(old);
    await spent(1400);
    await feed().request(fresh, "new", schedule("new"));
    await feed().request(old, "old", schedule("old"));
    await drain(Date.now() + HOUR);
    expect(pages().map((call) => call.url)).toEqual([schedule("old").url]);
    expect((await feed().status(fresh)).paused).toBe(true);
  });

  it("never takes a new server's reserve from a server already read", async () => {
    const old = await server();
    await warm(old);
    await established(old);
    await spent(1400);
    const { day } = leagueDay(Date.now());
    for (let i = 0; i < 10; i++)
      await feed().reserve(await server(), day, 1_000_000);
    await feed().request(old, "old", schedule("old"));
    await drain(Date.now() + HOUR);
    expect(pages().map((call) => call.url)).toEqual([schedule("old").url]);
  });

  it("keeps a small part of the day for each syncing server while the others are busy", async () => {
    expectLogs("league_budget");
    const quiet = await server();
    await warm(quiet);
    await established(quiet);
    const busy = await server();
    const { day } = leagueDay(Date.now());
    await runInDurableObject(feed(), (_instance, state) => {
      const sent = [
        ...Array.from({ length: 13 }, (_, i) => [`busy-${i}`, 150]),
        [busy, 45],
      ];
      for (const [guild, count] of sent) {
        state.storage.sql.exec(
          "INSERT INTO servers(guild_id,served_at,synced_at) VALUES (?,?,1)",
          guild,
          Date.now(),
        );
        state.storage.sql.exec(
          "INSERT INTO budget(day,guild_id,cls,count) VALUES (?,?,5,?)",
          day,
          guild,
          count,
        );
      }
    });
    // 1,997 sent, and the last 3 are what the quiet server has left of its part.
    await feed().request(busy, "busy", schedule("busy"));
    await feed().request(quiet, "quiet", schedule("quiet", { cls: 1 }));
    await drain(Date.now() + HOUR);
    expect(pages().map((call) => call.url)).toEqual([schedule("quiet").url]);
    expect((await feed().status(quiet)).all.sent).toBe(1998);
  });

  it("goes on reading when more servers sync than the day has parts for", async () => {
    const guild = await server();
    await warm(guild);
    await established(guild);
    await runInDurableObject(feed(), (_instance, state) => {
      state.storage.sql.exec(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<2100) INSERT INTO servers(guild_id,served_at,synced_at) SELECT 'many-' || i, ?, 1 FROM n",
        Date.now(),
      );
    });
    await feed().request(guild, "one", schedule("one"));
    await drain(Date.now() + HOUR);
    expect(pages().map((call) => call.url)).toEqual([schedule("one").url]);
  });

  it("counts a server as read from the day after its first successful read", async () => {
    expectLogs("league_budget");
    const guild = await server();
    await warm(guild);
    await spent(1400);
    await feed().request(guild, "same-day", schedule("same"));
    await drain(Date.now() + HOUR);
    expect(pages()).toHaveLength(0);
    vi.setSystemTime(leagueDay(Date.now()).endsAt);
    await spent(1400);
    await drain(Date.now() + HOUR);
    await feed().request(guild, "next-day", schedule("next"));
    await drain(Date.now() + HOUR);
    expect(pages().map((call) => call.url)).toContain(schedule("next").url);
  });

  /** Requests classes 0 to 4 for a fresh server with the given reserve and returns the classes dropped. */
  async function dropped(reserve: number): Promise<number[]> {
    const guild = await server();
    await feed().reserve(guild, leagueDay(Date.now()).day, reserve);
    for (const cls of [0, 1, 2, 3, 4] as FeedClass[])
      await feed().request(
        guild,
        `cls-${cls}`,
        schedule(`${guild}-${cls}`, { cls }),
      );
    await drain();
    return received
      .filter(
        (item) => item.guild === guild && item.response.refused === "budget",
      )
      .map((item) => Number(item.jobId.slice(4)))
      .sort();
  }

  it("sheds classes in order as sent plus reserve crosses each ceiling", async () => {
    expectLogs("league_budget");
    expect(await dropped(0)).toEqual([]);
    expect(await dropped(90)).toEqual([0]);
    expect(await dropped(105)).toEqual([0, 1]);
    expect(await dropped(120)).toEqual([0, 1, 2]);
    expect(await dropped(128)).toEqual([0, 1, 2, 3]);
    expect(await dropped(135)).toEqual([0, 1, 2, 3, 4]);
  });

  it("sends the highest class first and a protected request uses the reserve", async () => {
    const guild = await server();
    await warm(guild);
    const { day } = leagueDay(Date.now());
    await feed().reserve(guild, day, 2);
    await feed().request(guild, "low", schedule("low", { cls: 1 }));
    await feed().request(guild, "high", schedule("high", { cls: 5 }));
    await drain();
    expect(pages().map((call) => call.url)).toEqual([
      schedule("high").url,
      schedule("low").url,
    ]);
    expect((await feed().status(guild)).server).toMatchObject({
      sent: 3,
      reserve: 1,
      budget: 150,
    });
  });

  it("holds protected requests past the server budget to midnight league time, then sends them", async () => {
    expectLogs("league_budget");
    // 23:30 on 31 December in Los Angeles, 07:30 UTC on 1 January.
    vi.setSystemTime(new Date("2030-01-01T07:30:00Z"));
    const guild = await server();
    await warm(guild);
    const { day, endsAt } = leagueDay(Date.now());
    expect(day).toBe("2029-12-31");
    expect(endsAt).toBe(Date.parse("2030-01-01T08:00:00Z"));
    await runInDurableObject(feed(), (_instance, state) =>
      state.storage.sql.exec(
        "UPDATE budget SET count=150 WHERE guild_id=?",
        guild,
      ),
    );
    await feed().request(guild, "protected", schedule("p", { cls: 5 }));
    await feed().request(guild, "roster", schedule("r", { cls: 3 }));
    await drain(endsAt - 1);
    expect(pages()).toHaveLength(0);
    expect(responses()).toMatchObject([{ refused: "budget" }]);
    expect(await feed().status(guild)).toMatchObject({
      paused: true,
      server: { sent: 150 },
    });
    await drain();
    expect(pages()).toHaveLength(1);
    expect(pages()[0]?.at).toBe(endsAt);
    expect(await feed().status(guild)).toMatchObject({
      day: "2030-01-01",
      paused: false,
      server: { sent: 1 },
    });
  });

  it("counts the global ceiling across servers and league-wide pages only against it", async () => {
    expectLogs("league_budget");
    const guild = await server();
    await warm(guild);
    const other = await server();
    const { day } = leagueDay(Date.now());
    await feed().request(
      other,
      "ticker",
      request("/hlm/ticker_api.php", { page: "ticker", accept: "json" }),
    );
    await drain();
    expect(await feed().status(other)).toMatchObject({
      server: { sent: 0 },
      all: { sent: 3 },
    });
    await established(other);
    await runInDurableObject(feed(), (_instance, state) =>
      state.storage.sql.exec(
        "UPDATE budget SET count=count+1996 WHERE day=? AND guild_id=? AND cls=5",
        day,
        guild,
      ),
    );
    received.length = 0;
    site.calls = [];
    await feed().request(other, "p", schedule("p", { cls: 5 }));
    await feed().request(other, "q", schedule("q", { cls: 4 }));
    await drain(Date.now() + HOUR);
    expect(pages()).toHaveLength(1);
    await feed().request(other, "r", schedule("r", { cls: 5 }));
    await drain(Date.now() + HOUR);
    expect(pages()).toHaveLength(1);
    expect((await feed().status(other)).paused).toBe(true);
    expect(responses(other).map((response) => response.refused)).toEqual([
      undefined,
      "budget",
    ]);
    expect((await feed().status(other)).all).toMatchObject({
      sent: 2000,
      budget: 2000,
    });
  });

  it("spreads backfill at 40 a day per server", async () => {
    expectLogs("league_budget");
    const guild = await server();
    await warm(guild);
    const { day } = leagueDay(Date.now());
    await runInDurableObject(feed(), (_instance, state) =>
      state.storage.sql.exec(
        "INSERT INTO budget(day,guild_id,cls,count) VALUES (?,?,0,40)",
        day,
        guild,
      ),
    );
    await feed().request(guild, "backfill", schedule("bf", { cls: 0 }));
    await drain();
    expect(pages()).toHaveLength(0);
    expect(responses()).toMatchObject([{ refused: "budget" }]);
  });
});

describe("pages", () => {
  it("describes the bot with its user agent and both budgets", async () => {
    const response = await SELF.fetch("https://sharpen.example/bot");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/html");
    const html = await response.text();
    expect(html).toContain(
      `SharpenBot/${pkg.version} (+https://sharpen.here/bot)`,
    );
    expect(html).toContain("150 requests for each server");
    expect(html).toContain("2,000 requests for all servers together");
    expect(html).toContain(
      "450 requests for Seattle rink schedule sites and 480 for Vancouver, and at most 170 to any one Vancouver site",
    );
    expect(html).not.toMatch(/\{\{\w+\}\}/);
  });

  it("never states a limit above what the feed enforces", async () => {
    const mutable = env as unknown as Record<string, string>;
    const before = [mutable.LEAGUE_DAILY_BUDGET, mutable.LEAGUE_GLOBAL_BUDGET];
    mutable.LEAGUE_DAILY_BUDGET = "900";
    mutable.LEAGUE_GLOBAL_BUDGET = "50";
    try {
      const html = await (
        await SELF.fetch("https://sharpen.example/bot")
      ).text();
      expect(html).toContain("150 requests for each server");
      expect(html).toContain("50 requests for all servers together");
    } finally {
      [mutable.LEAGUE_DAILY_BUDGET, mutable.LEAGUE_GLOBAL_BUDGET] = before as [
        string,
        string,
      ];
    }
  });

  it("serves stored league logos with immutable caching and nothing else", async () => {
    // A PNG header for a 100 by 100 image: the store reads the size from the bytes.
    const png = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48,
      0x44, 0x52, 0, 0, 0, 100, 0, 0, 0, 100, 8, 6, 0, 0, 0, 1, 2, 3,
    ]);
    site.page = () =>
      new Response(png, { headers: { "Content-Type": "image/png" } });
    const guild = await server();
    await feed().request(
      guild,
      "logo",
      request("/hockey/images/teamlogos100/kraken.png", {
        page: "logo",
        accept: "image",
        cls: 1,
      }),
    );
    await drain();
    const [logo] = responses();
    expect(logo?.status).toBe(200);
    expect(Uint8Array.from(logo?.body ?? "", (c) => c.charCodeAt(0))).toEqual(
      png,
    );
    const hash = await runInDurableObject(
      feed(),
      (_instance, state) =>
        state.storage.sql
          .exec<{ hash: string }>("SELECT hash FROM images")
          .one().hash,
    );
    const served = await SELF.fetch(
      `https://sharpen.example/league-logos/khl/${hash}.png`,
    );
    expect(served.status).toBe(200);
    expect(served.headers.get("Content-Type")).toBe("image/png");
    expect(served.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(served.headers.get("Cache-Control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(png);
    for (const path of [
      `/league-logos/khl/${hash}.gif`,
      `/league-logos/other/${hash}.png`,
      `/league-logos/khl/${"0".repeat(64)}.png`,
    ]) {
      const missing = await SELF.fetch(`https://sharpen.example${path}`);
      expect(missing.status).toBe(404);
      expect(missing.headers.get("Cache-Control")).toBe("no-store");
    }
  });
});

describe("logo requests", () => {
  it("fetches one logo once for two servers asking at the same time", async () => {
    const png = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4, 5, 6,
    ]);
    site.page = () =>
      new Response(png, { headers: { "Content-Type": "image/png" } });
    const first = await server();
    const second = await server();
    const ask = () =>
      request("/hockey/images/teamlogos100/shared.png", {
        page: "logo",
        accept: "image",
        cls: 1,
      });
    await Promise.all([
      feed().request(first, "logo-a", ask()),
      feed().request(second, "logo-b", ask()),
    ]);
    await drain();
    expect(pages()).toHaveLength(1);
    expect(responses()).toHaveLength(2);
    expect(responses().every((one) => one.status === 200)).toBe(true);
  });
});

describe("deliveries", () => {
  const previousDeliverySchema = `
    DROP TRIGGER retain_delivery_body;
    DROP TRIGGER retain_pruned_delivery_body;
    ALTER TABLE deliveries DROP COLUMN saved_body;
  `;

  it("retries a failing Workshop with backoff and delivers once", async () => {
    expectLogs("league_delivery_retry", "module_league_failed");
    const guild = await server();
    control.failures = 2;
    await feed().request(guild, "a", schedule("a"));
    await drain();
    expect(responses()).toHaveLength(1);
    expect(pages()).toHaveLength(1);
  });

  it.each([200, 404])(
    "delivers the original sheet after a later %i replaces the cache and the feed restarts",
    async (status) => {
      expectLogs("league_delivery_retry", "module_league_failed");
      const [first, second] = await Promise.all([server(), server()]);
      const sheet = request("/game/123/summary", { page: "summary", ttlMs: 0 });
      site.page = () =>
        new Response("first sheet", { headers: { ETag: '"first"' } });
      control.failures = 1;
      await feed().request(first, "first-job", sheet, "full");
      await drain(Date.now() + 30 * SECOND);
      expect(pages()).toHaveLength(1);
      expect(responses(first)).toEqual([]);

      site.page = () =>
        new Response("later sheet", { status, headers: { ETag: '"later"' } });
      await feed().request(second, "second-job", sheet, "full");
      await drain(Date.now() + 30 * SECOND);
      expect(responses(second)).toMatchObject([
        { status, body: status === 200 ? "later sheet" : "" },
      ]);
      expect(responses(first)).toEqual([]);
      await evictDurableObject(feed());
      await drain();
      expect(responses(first)).toMatchObject([
        { status: 200, body: "first sheet", etag: '"first"' },
      ]);
      expect(pages()).toHaveLength(2);
    },
  );

  it("retains a pending delivery from the previous schema when its cached page is pruned", async () => {
    expectLogs("league_delivery_retry", "module_league_failed");
    const guild = await server();
    const page = schedule("legacy");
    control.failures = 1;
    await feed().request(guild, "pending", page);
    await drain(Date.now() + 30 * SECOND);
    expect(responses(guild)).toEqual([]);

    await runInDurableObject(feed(), (_instance, state) => {
      state.storage.sql.exec(previousDeliverySchema);
      state.storage.sql.exec(
        "UPDATE responses SET fetched_at=0 WHERE key=?",
        page.key,
      );
    });
    await evictDurableObject(feed());
    await runDurableObjectAlarm(feed());
    const cached = await runInDurableObject(feed(), (_instance, state) =>
      state.storage.sql
        .exec("SELECT key FROM responses WHERE key=?", page.key)
        .toArray(),
    );
    expect(cached).toEqual([]);
    expect(responses(guild)).toEqual([]);

    await drain();
    expect(responses(guild)).toMatchObject([
      { status: 200, body: "date,home,away\n", etag: '"v1"' },
    ]);
    expect(pages()).toHaveLength(1);
  });

  it("lets a waiting Workshop request fresh bytes when a pre-upgrade cache entry no longer matches", async () => {
    expectLogs("league_delivery_retry", "module_league_failed");
    const guild = await server();
    const page = schedule("replaced");
    control.failures = 1;
    await feed().request(guild, "pending", page);
    await drain(Date.now() + 30 * SECOND);
    await runInDurableObject(feed(), (_instance, state) => {
      state.storage.sql.exec(previousDeliverySchema);
      state.storage.sql.exec(
        "UPDATE responses SET body=?,etag=?,fetched_at=? WHERE key=?",
        new TextEncoder().encode("updated sheet").buffer,
        '"v2"',
        Date.now(),
        page.key,
      );
    });
    await evictDurableObject(feed());
    await drain();
    expect(responses(guild)).toEqual([]);
    await feed().request(guild, "pending", page);
    await drain();
    expect(responses(guild)).toMatchObject([
      { status: 200, body: "updated sheet", etag: '"v2"' },
    ]);
  });

  it("acknowledges only the response sent if a pending job is replaced during delivery", async () => {
    const [first, second] = await Promise.all([server(), server()]);
    const page = schedule("shared");
    await runInDurableObject(feed(), (instance) => {
      const target = instance as unknown as { env: Env };
      const workshops = target.env.WORKSHOPS;
      target.env = {
        ...target.env,
        WORKSHOPS: {
          getByName: (guild: string) => ({
            leagueResponse: async (jobId: string, response: FeedResponse) => {
              const applied = await workshops
                .getByName(guild)
                .leagueResponse(jobId, response);
              if (guild === first) {
                await instance.forget(first, [page.key]);
                await instance.request(second, jobId, page);
              }
              return applied;
            },
          }),
        } as unknown as Env["WORKSHOPS"],
      };
    });
    await feed().request(first, "job", page);
    await drain();
    expect(responses(first)).toMatchObject([{ status: 200, fromCache: false }]);
    expect(responses(second)).toMatchObject([{ status: 200, fromCache: true }]);
    expect(pages()).toHaveLength(1);
  });

  it("drops a delivery after 12 failed attempts", async () => {
    expectLogs(
      "league_delivery_retry",
      "league_delivery_dropped",
      "module_league_failed",
    );
    const guild = await server();
    control.failures = 100;
    await feed().request(guild, "a", schedule("a"));
    await drain();
    expect(control.failures).toBe(88);
    expect(await alarmAt()).toBeNull();
  });
});
