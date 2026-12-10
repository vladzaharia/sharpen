import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, beforeEach, vi } from "vitest";
import type { Env } from "../../src/env";
import {
  type AdapterDescriptor,
  hasOnly,
  REFRESH,
  recordOf,
} from "../../src/stick-puck/adapters/types";
import type { RinkFeed } from "../../src/stick-puck/feed";
import { classify } from "../../src/stick-puck/groups";
import { rinkSource } from "../../src/stick-puck/packs/index";
import { registerForTests } from "../../src/stick-puck/testing";
import {
  addDays,
  assertUniqueRefs,
  logRejected,
  splitLocal,
  zonedEpoch,
} from "../../src/stick-puck/time";
import {
  type GroupRule,
  type Pack,
  type PackGroup,
  type Rink,
  SESSION_KINDS,
  type Session,
  type SessionKind,
  type SourceConfig,
  type SourceRequest,
} from "../../src/stick-puck/types";
import { outbound } from "../setup";

const SECOND = 1000;
const HOUR = 60 * 60 * SECOND;
/** Rinks r01 to r30 are on scalePlain hosts, three to a host. */
const PLAIN_HOSTS = Array.from(
  { length: 10 },
  (_, i) => `p${String(i + 1).padStart(2, "0")}.scale.test`,
);
const rinkId = (n: number) => `r${String(n).padStart(2, "0")}`;

export type ScalePlainConfig = { adapter: "scaleplain"; host: string };
/** Sessions on one page of a scalePlain response. */
const PAGE_SIZE = 20;
/** A session lands on every third day of the range. */
const DAY_STEP = 3;

type PlainDoc = {
  page: number;
  pages: number;
  sessions: {
    id: string;
    rink: string;
    kind: SessionKind;
    title: string;
    start: string;
    end: string;
    left?: number;
    capacity?: number;
  }[];
};

const configOf = (rink: Rink, kind: SessionKind): ScalePlainConfig | null => {
  const source = rinkSource(rink, kind) as unknown as
    | { adapter: string }
    | undefined;
  return source?.adapter === "scaleplain" ? (source as ScalePlainConfig) : null;
};

const withPage = (url: string, page: number) => {
  const next = new URL(url);
  next.searchParams.set("page", String(page));
  return next.href;
};

/** The test-only plain adapter: one GET per host and kind, paged by `?page=n`. */
export const scalePlain = {
  id: "scaleplain",
  name: "Scale plain",
  domains: ["scale.test"],
  hostsOf: (config) => [config.host],
  refreshMs: REFRESH,
  reportsSpots: true,
  maxPages: 5,

  isConfig(value): value is ScalePlainConfig {
    const v = recordOf(value);
    return (
      v?.adapter === "scaleplain" &&
      hasOnly(v, ["adapter", "host"]) &&
      typeof v.host === "string" &&
      v.host !== ""
    );
  },

  plan(rinks, range) {
    const byKey = new Map<string, SourceRequest>();
    for (const rink of rinks)
      for (const kind of SESSION_KINDS) {
        const config = configOf(rink, kind);
        if (!config) continue;
        const key = `scaleplain:${config.host}:${kind}`;
        const planned = byKey.get(key);
        if (planned) {
          if (!planned.rinkIds.includes(rink.id)) planned.rinkIds.push(rink.id);
          continue;
        }
        const params = new URLSearchParams({
          from: range.from,
          to: range.to,
          page: "1",
        });
        byKey.set(key, {
          key,
          adapter: "scaleplain" as SourceConfig["adapter"],
          rinkIds: [rink.id],
          kinds: [kind],
          method: "GET",
          url: `https://${config.host}/${kind}?${params}`,
          maxBytes: 2_000_000,
          until: range.to,
        });
      }
    return [...byKey.values()];
  },

  parse(rinks, body, pack, kinds) {
    const doc = JSON.parse(body) as PlainDoc;
    if (!Array.isArray(doc.sessions))
      throw new Error("scaleplain: no sessions");
    const sessions: Session[] = [];
    for (const item of doc.sessions) {
      if (!kinds.includes(item.kind)) continue;
      const rink = rinks.find((r) => r.id === item.rink);
      const c = classify(pack, item.kind, item.title);
      if (!rink || !c) continue;
      const [startDate, startTime] = splitLocal(item.start);
      const [endDate, endTime] = splitLocal(item.end);
      const startsAt = zonedEpoch(startDate, startTime, pack.timeZone);
      const endsAt = zonedEpoch(endDate, endTime, pack.timeZone);
      if (startsAt === null || endsAt === null || endsAt <= startsAt) {
        logRejected(rink.id, item.id);
        continue;
      }
      sessions.push({
        rinkId: rink.id,
        ref: item.id,
        kind: item.kind,
        startsAt,
        endsAt,
        ...(item.capacity !== undefined && item.left !== undefined
          ? { spots: { left: item.left, capacity: item.capacity } }
          : {}),
        ...c,
      });
    }
    assertUniqueRefs(sessions);
    return sessions;
  },

  next(request, body) {
    const { page, pages } = JSON.parse(body) as Partial<PlainDoc>;
    if (!Number.isInteger(page) || !Number.isInteger(pages))
      throw new Error("scaleplain: no page");
    if ((page as number) >= (pages as number)) return null;
    return { ...request, url: withPage(request.url, (page as number) + 1) };
  },

  merge(bodies) {
    const docs = bodies.map((b) => JSON.parse(b) as PlainDoc);
    return JSON.stringify({
      page: 1,
      pages: 1,
      sessions: docs.flatMap((d) => d.sessions),
    });
  },
} satisfies AdapterDescriptor<"scaleplain", ScalePlainConfig>;

const REGIONS = [
  { id: "north", name: "North" },
  { id: "south", name: "South" },
  { id: "east", name: "East" },
  { id: "west", name: "West" },
  { id: "central", name: "Central" },
] as const;

const hostOfRink = (n: number) =>
  n <= 30
    ? (PLAIN_HOSTS[Math.floor((n - 1) / 3)] as string)
    : `t${String(Math.floor((n - 31) / 4) + 1).padStart(2, "0")}.scale.test`;

const rinks: Rink[] = Array.from({ length: 50 }, (_, i) => {
  const n = i + 1;
  const config = {
    adapter: n <= 30 ? "scaleplain" : "scaletoken",
    host: hostOfRink(n),
  } as unknown as SourceConfig;
  return {
    id: rinkId(n),
    name: `Scale rink ${n}`,
    url: `https://${hostOfRink(n)}/rink/${rinkId(n)}`,
    source: config,
    dropIn: config,
    region: (REGIONS[i % REGIONS.length] as (typeof REGIONS)[number]).id,
  };
});

const GROUPS: PackGroup[] = [
  { kind: "stick-puck", group: "adult", name: "Adult" },
  { kind: "stick-puck", group: "family", name: "Family" },
  { kind: "drop-in", group: "adult", name: "Adult" },
  { kind: "drop-in", group: "family", name: "Family" },
];
const RULES: GroupRule[] = SESSION_KINDS.flatMap((kind) => [
  { kind, group: "family", test: (t: string) => /\bfamily\b/i.test(t) },
  { kind, group: "adult", test: (t: string) => /\badult\b/i.test(t) },
]);

/** The test-only pack: 50 rinks in 5 regions, both kinds each. Never in `PACKS`, so never an area. */
export const SCALE: Pack<"scale"> = {
  id: "scale",
  name: "Scale",
  timeZone: "America/Los_Angeles",
  dailyBudget: 600,
  regions: REGIONS,
  rinks,
  groups: GROUPS,
  rules: RULES,
  never: { "stick-puck": [], "drop-in": [] },
};

export const SCALE_PLAIN_HOSTS: readonly string[] = PLAIN_HOSTS;

type Switches = {
  fail: Map<string, { status: number; times: number }>;
  robots: Map<string, string | { redirect: string }>;
};
const switches: Switches = { fail: new Map(), robots: new Map() };

/** The next `times` data requests to the host answer `status`. */
export const failNext = (host: string, status: number, times = 1) =>
  switches.fail.set(host, { status, times });
/** What the host's robots.txt answers: its text, or a redirect to the URL. */
export const robots = (host: string, answer: string | { redirect: string }) =>
  switches.robots.set(host, answer);

const plainDoc = (url: URL, kind: SessionKind): PlainDoc => {
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  const first = rinks.filter((r) => configOf(r, kind)?.host === url.hostname);
  const items: PlainDoc["sessions"] = [];
  for (let day = from; day <= to; day = addDays(day, DAY_STEP))
    for (const rink of first)
      items.push({
        id: `${rink.id}-${day}-${kind}`,
        rink: rink.id,
        kind,
        title: kind === "drop-in" ? "Adult drop-in" : "Adult stick and puck",
        start: `${day}T19:00:00`,
        end: `${day}T20:30:00`,
        left: 8,
        capacity: 20,
      });
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const page = Number(url.searchParams.get("page") ?? 1);
  return {
    page,
    pages,
    sessions: items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
  };
};

/** A deterministic router for the scale hosts; answers like the sites a feed would read. */
export function scaleSite(
  input: Parameters<typeof fetch>[0],
  _init?: RequestInit,
): Response {
  const url = new URL(String(input instanceof Request ? input.url : input));
  if (url.pathname === "/robots.txt") {
    const answer = switches.robots.get(url.hostname);
    if (typeof answer === "object")
      return new Response(null, {
        status: 301,
        headers: { location: answer.redirect },
      });
    return new Response(answer ?? "User-agent: *\nAllow: /\n");
  }
  const failing = switches.fail.get(url.hostname);
  if (failing && failing.times > 0) {
    failing.times -= 1;
    return new Response("down", { status: failing.status });
  }
  const kind = url.pathname.slice(1) as SessionKind;
  if (PLAIN_HOSTS.includes(url.hostname) && SESSION_KINDS.includes(kind))
    return Response.json(plainDoc(url, kind));
  throw new Error(`Unexpected scale request ${url.href}`);
}

export type ScaleCall = {
  url: string;
  host: string;
  path: string;
  at: number;
  method: string;
};
/** Every request the scale hosts received, in order. Emptied before each test. */
export const scaleCalls: ScaleCall[] = [];
export const scaleData = () =>
  scaleCalls.filter((c) => c.path !== "/robots.txt");

/** Registers the scale pack and adapters for the file, and routes outbound requests to `scaleSite` in each test. */
export function useScale() {
  let unregister = () => {};
  beforeAll(() => {
    unregister = registerForTests({
      packs: [SCALE],
      adapters: [scalePlain as never],
    });
  });
  afterAll(() => unregister());
  beforeEach(() => {
    scaleCalls.length = 0;
    switches.fail.clear();
    switches.robots.clear();
    vi.setSystemTime(Date.parse("2026-12-01T16:00:00Z"));
    outbound.mockImplementation(async (input, init) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      scaleCalls.push({
        url: url.href,
        host: url.hostname,
        path: url.pathname,
        at: Date.now(),
        method: init?.method ?? "GET",
      });
      return scaleSite(input, init);
    });
  });
}

export const scaleFeed = () =>
  env.RINK_FEEDS.getByName("scale") as DurableObjectStub<RinkFeed>;

/** Turns fetching on and arms the first alarm. */
export async function startScale(monday = "2026-11-30") {
  await runInDurableObject(scaleFeed(), (instance) => {
    const target = instance as unknown as { env: Env };
    target.env = { ...target.env, RINK_FETCH: "on" };
  });
  await scaleFeed().week(monday);
}

/** Runs the feed's alarm at each time it asks for, up to `until`, in one pass inside the object. */
export const drainScale = (until = Date.now() + 24 * HOUR) =>
  runInDurableObject(scaleFeed(), async (instance, state) => {
    for (let i = 0; i < 800; i++) {
      const at =
        (await state.storage.getAlarm()) === null
          ? null
          : (state.storage.kv.get<number>("alarmAt") ?? null);
      if (at === null || at > until) return;
      if (at > Date.now()) vi.setSystemTime(at);
      await state.storage.deleteAlarm();
      await instance.alarm();
    }
    throw new Error("The feed never settled");
  });
