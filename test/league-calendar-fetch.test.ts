import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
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
import type { Env } from "../src/env";
import type { LeagueFeed, QueuedRequest } from "../src/team/league/feed";
import type { FeedResponse } from "../src/team/league/provider";
import { nextId } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { teamStub } from "./team-stub";

/**
 * A stored calendar link through the feed, the way a team's link is read: every refusal the guard makes, the reason
 * recorded for it, and the share of the daily count and the host's holds that belong to one server. Network is
 * blocked; each request below is answered by a fake that records what was asked.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const received: { guild: string; response: FeedResponse }[] = [];
const receiver: Module = {
  id: "team",
  migrations: [],
  enabled: () => true,
  owns: () => false,
  route: () => ({}),
  posts: {},
  wake: () => [],
  tick: async () => {},
  league: (core, _jobId, reply) => {
    received.push({
      guild: core.storage.kv.get<string>("guild") ?? "",
      response: reply,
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

type Page = () => Response | Promise<Response>;
const world = {
  dns: {} as Record<string, string[]>,
  pages: {} as Record<string, Page>,
  robots: {} as Record<string, string>,
  calls: [] as string[],
};
const PUBLIC = ["93.184.216.34"];
const ICS = () =>
  new Response("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n", {
    headers: { "Content-Type": "text/calendar" },
  });
beforeEach(() => {
  received.length = 0;
  world.dns = {};
  world.pages = {};
  world.robots = {};
  world.calls = [];
  outbound.mockImplementation(async (input) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.hostname === "cloudflare-dns.com") {
      const name = url.searchParams.get("name") ?? "";
      const v4 = url.searchParams.get("type") === "A";
      const data = (world.dns[name] ?? []).filter(
        (a) => a.includes(":") !== v4,
      );
      return Response.json({
        Status: world.dns[name] ? 0 : 3,
        Answer: data.map((d) => ({ type: v4 ? 1 : 28, data: d })),
      });
    }
    world.calls.push(url.href);
    if (url.pathname === "/robots.txt")
      return new Response(
        world.robots[url.hostname] ?? "User-agent: *\nAllow: /\n",
      );
    const page = world.pages[url.href];
    if (!page) throw new Error(`unexpected request ${url.href}`);
    return page();
  });
});
const pagesFetched = () =>
  world.calls.filter((c) => !c.endsWith("/robots.txt"));

const feed = () =>
  env.LEAGUE_FEEDS.getByName("ical") as DurableObjectStub<LeagueFeed>;
const setEnv = (values: Partial<Env>) =>
  runInDurableObject(feed(), (instance) => {
    const target = instance as unknown as { env: Env };
    target.env = { ...target.env, ...values };
  });
const allowed: string[] = [];
const server = async () => {
  const guild = nextId();
  allowed.push(guild);
  await setEnv({ LEAGUE_URL_SERVERS: allowed.join(" ") });
  await runInDurableObject(env.WORKSHOPS.getByName(guild), (_i, state) =>
    state.storage.kv.put("guild", guild),
  );
  return guild;
};
let counter = 0;
const requestFor = (
  guild: string,
  url: string,
  cls: QueuedRequest["cls"] = 5,
): QueuedRequest => ({
  key: `ical:${guild}:${(++counter).toString(16).padStart(64, "0")}`,
  url,
  page: "schedule",
  accept: "text",
  ttlMs: 1000,
  maxBytes: 4000,
  cls,
});
async function drain() {
  for (let i = 0; i < 200; i++) {
    const at = await runInDurableObject(feed(), (_i, state) =>
      state.storage.getAlarm(),
    );
    if (at === null || at > Date.now() + DAY) return;
    if (at > Date.now()) vi.setSystemTime(at);
    await runDurableObjectAlarm(feed());
  }
  throw new Error("The feed never settled");
}
const answers = (guild: string) =>
  received.filter((r) => r.guild === guild).map((r) => r.response);
async function read(guild: string, url: string, cls: QueuedRequest["cls"] = 5) {
  await feed().request(guild, `job-${++counter}`, requestFor(guild, url, cls));
  await drain();
  return answers(guild).at(-1);
}

const LINK = "https://calendar.example.test/team.ics";

describe("calendar link: a stored link through the feed", () => {
  it("reads a public calendar from the host it names", async () => {
    const guild = await server();
    world.dns["calendar.example.test"] = PUBLIC;
    world.pages[LINK] = ICS;
    const answer = await read(guild, LINK);
    expect(answer?.status).toBe(200);
    expect(pagesFetched()).toEqual([LINK]);
  });

  it("refuses a host that resolves private, and never requests the page", async () => {
    const guild = await server();
    world.dns["calendar.example.test"] = ["10.0.0.5"];
    world.pages[LINK] = ICS;
    expect(await read(guild, LINK)).toMatchObject({
      status: 0,
      reason: "unreachable",
    });
    expect(world.calls).toEqual([]);
  });

  it("refuses a redirect to http, and another host, without following it", async () => {
    const guild = await server();
    world.dns["calendar.example.test"] = PUBLIC;
    for (const to of [
      "http://calendar.example.test/b.ics",
      "https://other.example.test/b.ics",
    ]) {
      world.pages[LINK] = () =>
        new Response(null, { status: 302, headers: { Location: to } });
      expect(await read(guild, LINK)).toMatchObject({
        status: 0,
        reason: "redirect",
      });
      expect(world.calls).not.toContain(to);
    }
  });

  it("records a body over the cap as too large", async () => {
    const guild = await server();
    world.dns["calendar.example.test"] = PUBLIC;
    world.pages[LINK] = () =>
      new Response(`BEGIN:VCALENDAR\r\n${"X".repeat(9000)}`, {
        headers: { "Content-Type": "text/calendar" },
      });
    expect(await read(guild, LINK)).toMatchObject({
      status: 0,
      reason: "large",
    });
  });

  it("fails at once on a 200 that is not a calendar", async () => {
    const guild = await server();
    world.dns["calendar.example.test"] = PUBLIC;
    world.pages[LINK] = () =>
      new Response("<html>sign in</html>", {
        headers: { "Content-Type": "text/html" },
      });
    expect(await read(guild, LINK)).toMatchObject({
      status: 0,
      reason: "type",
    });
  });

  it("records a page its robots.txt disallows, and never fetches it", async () => {
    const guild = await server();
    world.dns["calendar.example.test"] = PUBLIC;
    world.robots["calendar.example.test"] = "User-agent: *\nDisallow: /\n";
    world.pages[LINK] = ICS;
    expect(await read(guild, LINK)).toMatchObject({
      status: 0,
      refused: "disallowed",
      reason: "robots",
    });
    expect(pagesFetched()).toEqual([]);
  });

  it("fetches nothing for a server that is not on the allow list", async () => {
    const guild = await server();
    await setEnv({ LEAGUE_URL_SERVERS: "100000000000000099" });
    world.dns["calendar.example.test"] = PUBLIC;
    world.pages[LINK] = ICS;
    expect(await read(guild, LINK)).toMatchObject({
      status: 0,
      refused: "scope",
    });
    expect(world.calls).toEqual([]);
  });

  it("charges the robots.txt read to the server that asked", async () => {
    expectLogs("league_budget");
    const guild = await server();
    await setEnv({ LEAGUE_DAILY_BUDGET: "1" });
    world.dns["calendar.example.test"] = PUBLIC;
    world.pages[LINK] = ICS;
    expect(await read(guild, LINK, 4)).toMatchObject({ refused: "budget" });
    expect(pagesFetched()).toEqual([]);
    await setEnv({ LEAGUE_DAILY_BUDGET: "" });
  });

  it("charges a redirect hop to the server that caused it", async () => {
    const guild = await server();
    world.dns["calendar.example.test"] = PUBLIC;
    const next = "https://calendar.example.test/next.ics";
    world.pages[LINK] = () =>
      new Response(null, { status: 302, headers: { Location: next } });
    world.pages[next] = ICS;
    // The robots.txt read and the page are two requests: with room for three, the hop is the third.
    await setEnv({ LEAGUE_DAILY_BUDGET: "3" });
    expect((await read(guild, LINK, 4))?.status).toBe(200);
    expect(world.calls).toContain(next);
    world.calls = [];
    const other = await server();
    const link = "https://hops.example.test/team.ics";
    const to = "https://hops.example.test/next.ics";
    world.dns["hops.example.test"] = PUBLIC;
    world.pages[link] = () =>
      new Response(null, { status: 302, headers: { Location: to } });
    world.pages[to] = ICS;
    await setEnv({ LEAGUE_DAILY_BUDGET: "2" });
    expect((await read(other, link, 4))?.status).toBe(0);
    expect(world.calls).not.toContain(to);
  });

  it("holds a host for the server it refused, not for another server's link", async () => {
    expectLogs("league_refused");
    const first = await server();
    const second = await server();
    world.dns["calendar.example.test"] = PUBLIC;
    const mine = "https://calendar.example.test/one.ics";
    const theirs = "https://calendar.example.test/two.ics";
    world.pages[mine] = () => new Response("no", { status: 403 });
    world.pages[theirs] = ICS;
    expect((await read(first, mine))?.status).toBe(403);
    expect((await read(second, theirs))?.status).toBe(200);
  });

  it("holds one link a host put off, and the host once links of three servers are held", async () => {
    expectLogs("league_refused");
    world.dns["calendar.example.test"] = PUBLIC;
    const busy = () =>
      new Response("later", {
        status: 429,
        headers: { "Retry-After": "7200" },
      });
    const first = await server();
    const second = await server();
    const mine = "https://calendar.example.test/one.ics";
    const theirs = "https://calendar.example.test/two.ics";
    world.pages[mine] = busy;
    world.pages[theirs] = ICS;
    expect((await read(first, mine))?.status).toBe(429);
    const start = Date.now();
    expect((await read(second, theirs))?.status).toBe(200);
    expect(Date.now() - start).toBeLessThan(HOUR);
    for (const n of [3, 4]) {
      const url = `https://calendar.example.test/${n}.ics`;
      world.pages[url] = busy;
      await read(await server(), url);
    }
    world.pages[mine] = busy;
    await read(second, mine);
    const held = Date.now();
    expect((await read(await server(), theirs))?.status).toBe(200);
    expect(Date.now() - held).toBeGreaterThanOrEqual(HOUR - 60_000);
  });

  it("keeps one hold for a host whether or not its name ends in a dot", async () => {
    world.dns["calendar.example.test"] = PUBLIC;
    world.dns["calendar.example.test."] = PUBLIC;
    const dotted = "https://calendar.example.test./team.ics";
    world.pages[dotted] = ICS;
    world.pages[LINK] = ICS;
    await read(await server(), LINK);
    world.calls = [];
    await read(await server(), dotted);
    expect(world.calls.filter((c) => c.endsWith("/robots.txt"))).toEqual([]);
  });

  it("drops the stored calendar as soon as its link is let go", async () => {
    const guild = await server();
    world.dns["calendar.example.test"] = PUBLIC;
    world.pages[LINK] = ICS;
    const stored = () =>
      runInDurableObject(feed(), (_i, state) =>
        state.storage.sql
          .exec("SELECT key FROM responses WHERE key LIKE ?", `ical:${guild}:%`)
          .toArray()
          .map((row) => row.key as string),
      );
    await read(guild, LINK);
    const keys = await stored();
    expect(keys).toHaveLength(1);
    await feed().forget(guild, keys);
    expect(await stored()).toEqual([]);
    await read(guild, LINK);
    await feed().scope(guild, "off");
    expect(await stored()).toEqual([]);
  });

  it("stores nothing for a link let go while it is being read", async () => {
    const guild = await server();
    world.dns["calendar.example.test"] = PUBLIC;
    let running: LeagueFeed | undefined;
    await runInDurableObject(feed(), (instance) => {
      running = instance as LeagueFeed;
    });
    const stored = () =>
      runInDurableObject(
        feed(),
        (_i, state) =>
          state.storage.sql
            .exec(
              "SELECT key FROM responses WHERE key LIKE ?",
              `ical:${guild}:%`,
            )
            .toArray().length,
      );
    const request = requestFor(guild, LINK);
    for (const letGo of [
      () => running?.forget(guild, [request.key]),
      () => running?.scope(guild, "off"),
    ]) {
      world.pages[LINK] = async () => {
        await letGo();
        return ICS();
      };
      await feed().request(guild, `job-${++counter}`, request);
      await drain();
      expect(await stored()).toBe(0);
    }
    expect(pagesFetched()).toEqual([LINK, LINK]);
    expect(answers(guild)).toMatchObject([{ refused: "scope" }]);
  });
});
