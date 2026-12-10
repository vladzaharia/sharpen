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
  localDate,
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

/** The `nextKey` of each request `scaleToken` was asked to read a horizon against. Emptied before each test. */
export const listedFrom: string[] = [];

export type ScaleTokenConfig = { adapter: "scaletoken"; host: string };
/** Days one scaleToken page covers. */
const TOKEN_PAGE_DAYS = 4;
const TOKEN_TTL_MS = 15 * 60 * SECOND;

type TokenDoc = {
  nextKey: string | null;
  maxDate: string;
  items: {
    id: string;
    rink: string;
    kind: SessionKind;
    entry: "Player" | "Goalie";
    title: string;
    start: string;
    end: string;
    left: number;
    capacity: number;
  }[];
};

const tokenConfigOf = (
  rink: Rink,
  kind: SessionKind,
): ScaleTokenConfig | null => {
  const source = rinkSource(rink, kind) as unknown as
    | { adapter: string }
    | undefined;
  return source?.adapter === "scaletoken" ? (source as ScaleTokenConfig) : null;
};

/** The test-only session adapter: a GET /session page opens a cookie and a form token, data is a form POST paged by `nextKey`, and the Player and Goalie entries of a session are separate items. */
export const scaleToken = {
  id: "scaletoken",
  name: "Scale token",
  domains: ["scale.test"],
  hostsOf: (config) => [config.host],
  refreshMs: REFRESH,
  reportsSpots: true,
  maxPages: 5,

  listedThrough: (body, request) => {
    listedFrom.push(new URLSearchParams(request.body).get("nextKey") ?? "");
    const { maxDate } = JSON.parse(body) as Partial<TokenDoc>;
    return maxDate || null;
  },

  isConfig(value): value is ScaleTokenConfig {
    const v = recordOf(value);
    return (
      v?.adapter === "scaletoken" &&
      hasOnly(v, ["adapter", "host"]) &&
      typeof v.host === "string" &&
      v.host !== ""
    );
  },

  handshake: {
    scope: (request) => `scaletoken:${new URL(request.url).host}`,
    request: (request) => ({
      key: `${request.key}:session`,
      adapter: request.adapter,
      rinkIds: request.rinkIds,
      kinds: request.kinds,
      method: "GET",
      url: `https://${new URL(request.url).host}/session`,
      maxBytes: 100_000,
    }),
    read(response) {
      const token = /<input[^>]*name="__token"[^>]*value="([^"]+)"/.exec(
        response.body,
      )?.[1];
      if (!token) throw new Error("scaletoken: no token");
      return { token };
    },
    apply(request, credential) {
      const body = new URLSearchParams(request.body);
      body.set("__token", credential.token ?? "");
      return {
        ...request,
        body: body.toString(),
        headers: { ...request.headers, cookie: credential.cookie },
      };
    },
    expired: (body) => body.includes('"response_code":"session expired"'),
    ttlMs: TOKEN_TTL_MS,
  },

  plan(rinks, range) {
    const byKey = new Map<string, SourceRequest>();
    for (const rink of rinks)
      for (const kind of SESSION_KINDS) {
        const config = tokenConfigOf(rink, kind);
        if (!config) continue;
        const key = `scaletoken:${config.host}:${kind}`;
        const planned = byKey.get(key);
        if (planned) {
          if (!planned.rinkIds.includes(rink.id)) planned.rinkIds.push(rink.id);
          continue;
        }
        byKey.set(key, {
          key,
          adapter: "scaletoken" as SourceConfig["adapter"],
          rinkIds: [rink.id],
          kinds: [kind],
          method: "POST",
          url: `https://${config.host}/data/${kind}`,
          body: new URLSearchParams({
            from: range.from,
            maxDate: range.to,
            nextKey: range.from,
          }).toString(),
          headers: { "content-type": "application/x-www-form-urlencoded" },
          maxBytes: 2_000_000,
          until: range.to,
        });
      }
    return [...byKey.values()];
  },

  parse(rinks, body, pack, kinds) {
    const doc = JSON.parse(body) as TokenDoc;
    if (!Array.isArray(doc.items)) throw new Error("scaletoken: no items");
    const goalies = new Map(
      doc.items
        .filter((item) => item.entry === "Goalie")
        .map((item) => [item.id, item]),
    );
    const sessions: Session[] = [];
    for (const item of doc.items) {
      if (item.entry !== "Player" || !kinds.includes(item.kind)) continue;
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
      const goalie = item.kind === "drop-in" ? goalies.get(item.id) : undefined;
      sessions.push({
        rinkId: rink.id,
        ref: item.id,
        kind: item.kind,
        startsAt,
        endsAt,
        spots: { left: item.left, capacity: item.capacity },
        ...(goalie
          ? { goalies: { left: goalie.left, capacity: goalie.capacity } }
          : {}),
        ...c,
      });
    }
    assertUniqueRefs(sessions);
    return sessions;
  },

  next(request, body) {
    const { nextKey } = JSON.parse(body) as Partial<TokenDoc>;
    if (nextKey === null) return null;
    if (typeof nextKey !== "string") throw new Error("scaletoken: no nextKey");
    if (nextKey > (request.until ?? "")) return null;
    const form = new URLSearchParams(request.body);
    form.set("nextKey", nextKey);
    return { ...request, body: form.toString() };
  },

  merge(bodies) {
    const docs = bodies.map((b) => JSON.parse(b) as TokenDoc);
    return JSON.stringify({
      nextKey: null,
      maxDate: docs[0]?.maxDate ?? "",
      items: docs.flatMap((d) => d.items),
    });
  },
} satisfies AdapterDescriptor<"scaletoken", ScaleTokenConfig>;

const REGIONS = [
  { id: "north", name: "North" },
  { id: "south", name: "South" },
  { id: "east", name: "East" },
  { id: "west", name: "West" },
  { id: "central", name: "Central" },
] as const;

/** Rinks r31 to r50 are on scaleToken hosts: t01 carries eight rinks, t02 to t05 three each. */
const TOKEN_HOSTS = Array.from(
  { length: 5 },
  (_, i) => `t${String(i + 1).padStart(2, "0")}.scale.test`,
);
const hostOfRink = (n: number) =>
  n <= 30
    ? (PLAIN_HOSTS[Math.floor((n - 1) / 3)] as string)
    : (TOKEN_HOSTS[n <= 38 ? 0 : Math.floor((n - 39) / 3) + 1] as string);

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
  hostDaily: { default: 40, hosts: { "t01.scale.test": 120 } },
  refreshMs: { spots: 6 * HOUR, plain: 6 * HOUR },
  regions: REGIONS,
  rinks,
  groups: GROUPS,
  rules: RULES,
  never: { "stick-puck": [], "drop-in": [] },
};

export const SCALE_PLAIN_HOSTS: readonly string[] = PLAIN_HOSTS;
export const SCALE_TOKEN_HOSTS: readonly string[] = TOKEN_HOSTS;

type Switches = {
  fail: Map<string, { status: number; times: number; retryAfter?: string }>;
  robots: Map<string, string | { redirect: string }>;
  expire: Map<string, { status: number; times: number }>;
  hops: Map<string, number | { to: string }>;
  page: Map<string, string>;
  cookie: Map<string, { page: "session" | "data"; line: string }[]>;
  list: Map<string, number>;
};
const switches: Switches = {
  fail: new Map(),
  robots: new Map(),
  expire: new Map(),
  hops: new Map(),
  page: new Map(),
  cookie: new Map(),
  list: new Map(),
};
/** Sessions a token host opened: sid to token. */
const sessions = new Map<string, Map<string, string>>();
let opened = 0;

/** The next `times` data requests to the host answer `status`, with a Retry-After header when `retryAfter` is given. */
export const failNext = (
  host: string,
  status: number,
  times = 1,
  retryAfter?: string,
) => switches.fail.set(host, { status, times, retryAfter });
/** What the host's robots.txt answers: its text, or a redirect to the URL. */
export const robots = (host: string, answer: string | { redirect: string }) =>
  switches.robots.set(host, answer);

/** The next `times` data requests to the host answer `status` (401 by default; 200 answers an expired-session body) and end every session the host opened. */
export const expireTokens = (host: string, status = 401, times = 1) =>
  switches.expire.set(host, { status, times });
/** The host's /session page redirects `hops` times on its own host (each hop sets a cookie), or once to the URL. */
export const sessionHops = (host: string, hops: number | { to: string }) =>
  switches.hops.set(host, hops);
/** What the host's /session page answers instead of its token page. */
export const sessionPage = (host: string, html: string) =>
  switches.page.set(host, html);

/** An extra Set-Cookie line on every `/session` or `/data/` answer of the host. */
export const setCookieOn = (
  host: string,
  page: "session" | "data",
  line: string,
) =>
  switches.cookie.set(host, [
    ...(switches.cookie.get(host) ?? []),
    { page, line },
  ]);

/** The token host lists only `days` days from today (1 = today only): its answers end there and say so in `maxDate`. */
export const listDays = (host: string, days: number) =>
  switches.list.set(host, days);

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

const tokenDoc = (url: URL, form: URLSearchParams, kind: SessionKind) => {
  const days = switches.list.get(url.hostname);
  const asked = form.get("maxDate") ?? "";
  const today = localDate(Math.floor(Date.now() / 1000), SCALE.timeZone);
  const maxDate =
    days === undefined || addDays(today, days - 1) > asked
      ? asked
      : addDays(today, days - 1);
  const start = form.get("nextKey") ?? form.get("from") ?? "";
  const mine = rinks.filter(
    (r) => tokenConfigOf(r, kind)?.host === url.hostname,
  );
  const items: TokenDoc["items"] = [];
  let day = start;
  for (let i = 0; i < TOKEN_PAGE_DAYS; i++, day = addDays(day, 1))
    for (const rink of days !== undefined && day > maxDate ? [] : mine) {
      const base = {
        id: `${rink.id}-${day}-${kind}`,
        rink: rink.id,
        kind,
        title: kind === "drop-in" ? "Adult drop-in" : "Adult stick and puck",
        start: `${day}T19:00:00`,
        end: `${day}T20:30:00`,
      };
      items.push({ ...base, entry: "Player", left: 8, capacity: 20 });
      items.push({ ...base, entry: "Goalie", left: 1, capacity: 2 });
    }
  return {
    nextKey: days !== undefined && day > maxDate ? null : day,
    maxDate,
    items,
  } satisfies TokenDoc;
};

/** The session page, the redirects before it, and the data POST of a token host. */
function tokenSite(url: URL, init?: RequestInit): Response | null {
  if (!TOKEN_HOSTS.includes(url.hostname)) return null;
  if (url.pathname === "/session") {
    const hops = switches.hops.get(url.hostname) ?? 0;
    const at = Number(url.searchParams.get("h") ?? 0);
    if (typeof hops === "object" && at === 0)
      return new Response(null, {
        status: 302,
        headers: { location: hops.to },
      });
    if (typeof hops === "number" && at < hops)
      return new Response(null, {
        status: 302,
        headers: {
          location: `https://${url.hostname}/session?h=${at + 1}`,
          "set-cookie": `hop${at + 1}=1; Path=/`,
        },
      });
    const token = `tok-${++opened}`;
    const sid = `sid-${opened}`;
    const known = sessions.get(url.hostname) ?? new Map<string, string>();
    known.set(sid, token);
    sessions.set(url.hostname, known);
    const headers = new Headers({ "content-type": "text/html" });
    headers.append("set-cookie", `sid=${sid}; Path=/; HttpOnly; Secure`);
    headers.append("set-cookie", "theme=dark; Path=/; Max-Age=3600");
    for (const extra of switches.cookie.get(url.hostname) ?? [])
      if (extra.page === "session") headers.append("set-cookie", extra.line);
    return new Response(
      switches.page.get(url.hostname) ??
        `<html><form><input type="hidden" name="__token" value="${token}"></form></html>`,
      { headers },
    );
  }
  const kind = url.pathname.replace("/data/", "") as SessionKind;
  if (!url.pathname.startsWith("/data/") || !SESSION_KINDS.includes(kind))
    return null;
  const expiring = switches.expire.get(url.hostname);
  if (expiring && expiring.times > 0) {
    expiring.times -= 1;
    sessions.delete(url.hostname);
    return expiring.status === 200
      ? Response.json({ response_code: "session expired" })
      : new Response("expired", { status: expiring.status });
  }
  const form = new URLSearchParams(String(init?.body ?? ""));
  const sid = /(?:^|;\s*)sid=([^;]+)/.exec(
    new Headers(init?.headers).get("cookie") ?? "",
  )?.[1];
  const token = sid ? sessions.get(url.hostname)?.get(sid) : undefined;
  if (!token || form.get("__token") !== token)
    return new Response("no session", { status: 401 });
  const headers = new Headers();
  for (const extra of switches.cookie.get(url.hostname) ?? [])
    if (extra.page === "data") headers.append("set-cookie", extra.line);
  return Response.json(tokenDoc(url, form, kind), { headers });
}

/** A deterministic router for the scale hosts; answers like the sites a feed would read. */
export function scaleSite(
  input: Parameters<typeof fetch>[0],
  init?: RequestInit,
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
    return new Response("down", {
      status: failing.status,
      headers: failing.retryAfter ? { "retry-after": failing.retryAfter } : {},
    });
  }
  const token = tokenSite(url, init);
  if (token) return token;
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
  /** The cookie header and the body the request carried. */
  cookie: string | null;
  contentType: string | null;
  /** The `x-page` header, which a test sets to see which headers a request keeps. */
  xPage: string | null;
  body: string | null;
};
/** Every request the scale hosts received, in order. Emptied before each test. */
export const scaleCalls: ScaleCall[] = [];
export const scaleData = () =>
  scaleCalls.filter((c) => c.path !== "/robots.txt");

/** Registers the scale pack and adapters for the file, and routes outbound requests to `scaleSite` in each test. The token adapter joins only with `{ token: true }`, so a file that counts plain requests sees plain rinks only. */
export function useScale({ token = false } = {}) {
  let unregister = () => {};
  beforeAll(() => {
    unregister = registerForTests({
      packs: [SCALE],
      adapters: token
        ? [scalePlain as never, scaleToken as never]
        : [scalePlain as never],
    });
  });
  afterAll(() => unregister());
  beforeEach(() => {
    scaleCalls.length = 0;
    listedFrom.length = 0;
    switches.fail.clear();
    switches.robots.clear();
    switches.expire.clear();
    switches.hops.clear();
    switches.page.clear();
    switches.cookie.clear();
    switches.list.clear();
    sessions.clear();
    opened = 0;
    vi.setSystemTime(Date.parse("2026-12-01T16:00:00Z"));
    outbound.mockImplementation(async (input, init) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      scaleCalls.push({
        url: url.href,
        host: url.hostname,
        path: url.pathname,
        at: Date.now(),
        method: init?.method ?? "GET",
        cookie: new Headers(init?.headers).get("cookie"),
        contentType: new Headers(init?.headers).get("content-type"),
        xPage: new Headers(init?.headers).get("x-page"),
        body: typeof init?.body === "string" ? init.body : null,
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
