import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import { ADAPTERS } from "../src/stick-puck/adapters/index";
import type { Credential } from "../src/stick-puck/adapters/types";
import { cookieJar, fetchSource } from "../src/stick-puck/fetch";
import { extraPacks } from "../src/stick-puck/packs/index";
import { rinks as activenetRinks } from "./fixtures/stick-puck/activenet/contract";
import perfectmind from "./fixtures/stick-puck/perfectmind/contract";
import { expectLogs, outbound } from "./setup";
import {
  drainScale,
  expireTokens,
  failNext,
  robots,
  SCALE,
  SCALE_TOKEN_HOSTS,
  type ScaleCall,
  scaleCalls,
  scaleData,
  scaleFeed,
  scaleToken,
  sessionHops,
  sessionPage,
  setCookieOn,
  startScale,
  useScale,
} from "./support/rink-scale";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const START = Date.parse("2026-12-01T16:00:00Z");
const RANGE = { from: "2026-12-01", to: "2026-12-15" };
const T01 = "t01.scale.test";
const NOW = Date.parse("2026-12-01T16:00:00Z");
const T02 = "t02.scale.test";
const CRED = `cred:scaletoken:${T01}`;

const onT01 = (): ScaleCall[] => scaleData().filter((c) => c.host === T01);
const sessionsOf = (host = T01) =>
  scaleData().filter((c) => c.host === host && c.path === "/session");
const postsOf = (host = T01) =>
  scaleData().filter((c) => c.host === host && c.method === "POST");

type Stored = {
  cookie: string;
  token: string | null;
  at: number;
  expiresAt: number;
};
const kvGet = <T>(key: string) =>
  runInDurableObject(scaleFeed(), (_i, state) => state.storage.kv.get<T>(key));
const kvList = (prefix: string) =>
  runInDurableObject(scaleFeed(), (_i, state) => [
    ...state.storage.kv.list({ prefix }),
  ]);
const setScaleEnv = (values: Partial<Env>) =>
  runInDurableObject(scaleFeed(), (instance) => {
    const target = instance as unknown as { env: Env };
    target.env = { ...target.env, ...values };
  });
const rinkRow = (id: string) =>
  runInDurableObject(scaleFeed(), (_i, state) =>
    state.storage.sql
      .exec<{
        failures: number;
        last_error: string | null;
        last_attempt: number;
        next_attempt: number;
        last_success: number | null;
      }>("SELECT * FROM rink_kinds WHERE rink_id=? AND kind='stick-puck'", id)
      .one(),
  );

/** Starts the feed with only the token rinks due, so a test sees their requests alone. */
async function startToken() {
  await startScale();
  await runInDurableObject(scaleFeed(), (_i, state) => {
    state.storage.sql.exec(
      "UPDATE rink_kinds SET next_attempt=? WHERE rink_id<='r30'",
      START + 48 * HOUR,
    );
  });
}

/** Runs the feed's alarm, one request at a time, until `done` holds; `twice` delivers every alarm twice at once. */
const until = (
  done: (storage: DurableObjectStorage) => boolean,
  twice = false,
) =>
  runInDurableObject(scaleFeed(), async (instance, state) => {
    for (let i = 0; i < 800; i++) {
      if (done(state.storage)) return;
      const at =
        (await state.storage.getAlarm()) === null
          ? null
          : (state.storage.kv.get<number>("alarmAt") ?? null);
      if (at === null) throw new Error("The feed has no alarm");
      if (at > Date.now()) vi.setSystemTime(at);
      await state.storage.deleteAlarm();
      await (twice
        ? Promise.all([instance.alarm(), instance.alarm()])
        : instance.alarm());
    }
    throw new Error("The condition never held");
  });
const hasKey = (key: string) => (s: DurableObjectStorage) =>
  s.kv.get(key) !== undefined;
const heldPages = (s: DurableObjectStorage) =>
  [...s.kv.list<{ pages?: number }>({ prefix: "cursor:scaletoken:t01" })].some(
    ([, cursor]) => (cursor.pages ?? 0) >= 1,
  );
const reauthed = (s: DurableObjectStorage) =>
  [...s.kv.list<{ reauthed?: boolean }>({ prefix: "cursor:" })].some(
    ([, cursor]) => cursor.reauthed === true,
  );

describe("the handshake", () => {
  useScale({ token: true });

  it("runs once per scope per refresh: session, then every data request", async () => {
    await startToken();
    await drainScale(START + HOUR);
    for (const host of SCALE_TOKEN_HOSTS) {
      expect(sessionsOf(host)).toHaveLength(1);
      const paths = scaleData()
        .filter((c) => c.host === host)
        .map((c) => c.path);
      expect(paths[0]).toBe("/session");
      expect(paths.filter((p) => p === "/data/stick-puck")).toHaveLength(4);
      expect(paths.filter((p) => p === "/data/drop-in")).toHaveLength(4);
    }
    const snapshot = await scaleFeed().week("2026-11-30");
    for (const id of ["r31", "r38", "r39", "r50"])
      expect(snapshot.rinks.find((r) => r.id === id)?.fetchedAt).not.toBeNull();
    expect(
      snapshot.sessions.filter(
        (s) => s.rinkId === "r31" && s.kind === "drop-in",
      ).length,
    ).toBeGreaterThan(0);
    expect(
      snapshot.sessions.find((s) => s.rinkId === "r31" && s.kind === "drop-in")
        ?.goalies,
    ).toEqual({ left: 1, capacity: 2 });
  });

  it("applies the credential to each data request and keeps it out of the cursor", async () => {
    await startToken();
    await until(heldPages);
    const stored = await kvGet<Stored>(CRED);
    expect(stored?.cookie).toMatch(/^sid=sid-\d+; theme=dark$/);
    expect(stored?.token).toMatch(/^tok-\d+$/);
    expect(stored?.expiresAt).toBe((stored?.at ?? 0) + 15 * MINUTE);
    const cursors = JSON.stringify(await kvList("cursor:"));
    expect(cursors).not.toContain("sid=");
    expect(cursors).not.toContain("tok-");
    expect(cursors).not.toContain("__token");
    const held = JSON.stringify(await kvList("cpage:"));
    expect(held).not.toContain("__token");
    const post = postsOf()[0] as ScaleCall;
    expect(post.cookie).toBe(stored?.cookie);
    expect(new URLSearchParams(post.body ?? "").get("__token")).toBe(
      stored?.token,
    );
    expect(sessionsOf()).toHaveLength(1);
    expect(sessionsOf()[0]?.cookie).toBeNull();
  });

  it("a 401 on page 2 opens a new session and asks for page 2 again", async () => {
    await startToken();
    await until(heldPages);
    expireTokens(T01, 401);
    await until(reauthed);
    const cursor = (await kvList("cursor:")).find(([k]) =>
      k.includes(T01),
    )?.[1] as { pages: number; reauthed: boolean };
    expect(cursor).toMatchObject({ pages: 1, reauthed: true });
    expect(await kvGet(CRED)).toBeUndefined();
    expect(await kvList("cpage:scaletoken:t01")).toHaveLength(1);
    await drainScale(START + HOUR);
    expect(sessionsOf()).toHaveLength(2);
    // 1 session and 4 pages of each kind, plus one refused page and one extra session.
    expect(onT01()).toHaveLength(11);
    expect(postsOf().filter((c) => c.path === "/data/stick-puck")).toHaveLength(
      5,
    );
    expect((await rinkRow("r31")).last_success).not.toBeNull();
  });

  it("a second refusal fails with the normal backoff and deletes the credential", async () => {
    expectLogs("rink_source_failed");
    expireTokens(T01, 401, 2);
    await startToken();
    await until(
      (s) =>
        s.sql
          .exec("SELECT 1 FROM rink_kinds WHERE rink_id='r31' AND failures=1")
          .toArray().length > 0,
    );
    expect(await kvGet(CRED)).toBeUndefined();
    expect(await kvList("cursor:scaletoken:t01")).toHaveLength(0);
    const row = await rinkRow("r31");
    expect(row.last_error).toBe("session expired");
    // A spots source waits at least an hour.
    expect(row.next_attempt - row.last_attempt).toBe(HOUR);
    expect(sessionsOf()).toHaveLength(2);
    expect(postsOf()).toHaveLength(2);
  });

  it("an expired-session body on a 200 is handled like a 401", async () => {
    await startToken();
    await until(heldPages);
    expireTokens(T01, 200);
    await drainScale(START + HOUR);
    expect(sessionsOf()).toHaveLength(2);
    expect(postsOf().filter((c) => c.path === "/data/stick-puck")).toHaveLength(
      5,
    );
    expect((await rinkRow("r31")).failures).toBe(0);
    expect((await rinkRow("r31")).last_success).not.toBeNull();
  });

  it("a host that always answers 403 costs a bounded number of requests", async () => {
    expectLogs("rink_source_failed");
    expireTokens(T01, 403, 10_000);
    await startToken();
    await drainScale(START + 50 * MINUTE);
    // Per group: session, refused page, session, refused page; then it waits.
    expect(onT01()).toHaveLength(8);
    await drainScale(START + 6 * HOUR);
    // At most six attempts a group in a refresh period, four requests each.
    expect(onT01().length).toBeLessThanOrEqual(2 * 6 * 4);
    expect(postsOf().length).toBeLessThanOrEqual(2 * 6 * 2);
    expect((await rinkRow("r31")).failures).toBeGreaterThan(0);
  });

  it("a session page that is refused costs one request an attempt", async () => {
    expectLogs("rink_source_failed");
    failNext(T01, 403, 10_000);
    await startToken();
    await drainScale(START + 50 * MINUTE);
    expect(onT01()).toHaveLength(2);
    expect(postsOf()).toHaveLength(0);
    expect((await rinkRow("r31")).last_error).toBe("session status 403");
    await drainScale(START + 6 * HOUR);
    expect(onT01().length).toBeLessThanOrEqual(2 * 6);
  });

  it("a session page without a token fails and stores nothing", async () => {
    expectLogs("rink_source_failed");
    sessionPage(T01, "<html>maintenance</html>");
    await startToken();
    await drainScale(START + 50 * MINUTE);
    expect((await rinkRow("r31")).last_error).toBe("session unreadable");
    expect(await kvGet(CRED)).toBeUndefined();
    expect(postsOf()).toHaveLength(0);
  });

  it("a session path that robots.txt disallows fails the group with no data request", async () => {
    expectLogs("rink_source_failed");
    robots(T01, "User-agent: *\nDisallow: /session\n");
    await startToken();
    await drainScale(START + 50 * MINUTE);
    expect(sessionsOf()).toHaveLength(0);
    expect(postsOf()).toHaveLength(0);
    expect((await rinkRow("r31")).last_error).toBe("robots");
    expect(
      scaleCalls.filter((c) => c.host === T01 && c.path === "/robots.txt"),
    ).toHaveLength(1);
  });

  it("follows up to two redirects of the session page on its own host, carrying cookies", async () => {
    sessionHops(T01, 2);
    await startToken();
    await until(hasKey(CRED));
    expect(sessionsOf()).toHaveLength(3);
    expect(sessionsOf().map((c) => c.cookie)).toEqual([
      null,
      "hop1=1",
      "hop1=1; hop2=1",
    ]);
    expect((await kvGet<Stored>(CRED))?.cookie).toBe(
      "hop1=1; hop2=1; sid=sid-1; theme=dark",
    );
    expect(await kvGet(`hsNext:scaletoken:${T01}`)).toBeUndefined();
  });

  it("stops after two redirects", async () => {
    expectLogs("rink_source_failed");
    sessionHops(T01, 3);
    await startToken();
    await drainScale(START + 50 * MINUTE);
    expect(sessionsOf().length).toBe(6);
    expect(postsOf()).toHaveLength(0);
    expect((await rinkRow("r31")).last_error).toBe("session redirect");
    expect(await kvGet(CRED)).toBeUndefined();
  });

  it("fails a redirect to another host", async () => {
    expectLogs("rink_source_failed");
    sessionHops(T01, { to: "https://evil.scale.test/session" });
    await startToken();
    await drainScale(START + 50 * MINUTE);
    expect(scaleCalls.some((c) => c.host === "evil.scale.test")).toBe(false);
    expect(postsOf()).toHaveLength(0);
    expect((await rinkRow("r31")).last_error).toBe("session redirect");
    expect((await rinkRow("r31")).failures).toBeGreaterThan(0);
    expect(await kvGet(CRED)).toBeUndefined();
    expect(await kvGet(`hsNext:scaletoken:${T01}`)).toBeUndefined();
  });

  it("a handshake counts against the day and the host spacing", async () => {
    expectLogs("rink_budget_exhausted");
    await setScaleEnv({ RINK_DAILY_BUDGET: "2" });
    await startToken();
    await drainScale(START + 2 * HOUR);
    // The robots read and the handshake are the day's two requests.
    expect(scaleCalls.map((c) => c.path)).toEqual(["/robots.txt", "/session"]);
    expect(
      (scaleCalls[1] as ScaleCall).at - (scaleCalls[0] as ScaleCall).at,
    ).toBeGreaterThanOrEqual(10 * SECOND);
    expect((await kvGet<{ sent: number }>("budget"))?.sent).toBe(2);
    expect(postsOf()).toHaveLength(0);
  });

  it("every request, session pages included, is counted and spaced", async () => {
    await startToken();
    await drainScale(START + HOUR);
    expect((await kvGet<{ sent: number }>("budget"))?.sent).toBe(
      scaleCalls.length,
    );
    for (const host of SCALE_TOKEN_HOSTS) {
      const times = scaleCalls.filter((c) => c.host === host).map((c) => c.at);
      for (let i = 1; i < times.length; i++)
        expect(
          (times[i] as number) - (times[i - 1] as number),
        ).toBeGreaterThanOrEqual(10 * SECOND);
    }
  });

  it("a new session is opened after the credential expires mid-cursor", async () => {
    await startToken();
    await until(heldPages);
    vi.setSystemTime(Date.now() + 16 * MINUTE);
    await drainScale(START + 2 * HOUR);
    expect(
      onT01()
        .map((c) => c.path)
        .slice(0, 3),
    ).toEqual(["/session", "/data/stick-puck", "/session"]);
    expect((await rinkRow("r31")).failures).toBe(0);
    expect((await rinkRow("r31")).last_success).not.toBeNull();
  });

  it("a stored credential survives a restart: no second handshake", async () => {
    await startToken();
    await until(hasKey(CRED));
    const before = await kvGet<Stored>(CRED);
    await evictDurableObject(scaleFeed());
    await setScaleEnv({ RINK_FETCH: "on" });
    expect(await kvGet<Stored>(CRED)).toEqual(before);
    await drainScale(START + HOUR);
    expect(sessionsOf()).toHaveLength(1);
    expect(postsOf()[0]?.cookie).toBe(before?.cookie);
    expect((await rinkRow("r31")).last_success).not.toBeNull();
  });

  it("a refused page survives a restart: the session is opened once and the page retried once", async () => {
    await startToken();
    await until(heldPages);
    expireTokens(T01, 401);
    await until(reauthed);
    await evictDurableObject(scaleFeed());
    await setScaleEnv({ RINK_FETCH: "on" });
    const cursor = (await kvList("cursor:")).find(([k]) =>
      k.includes(T01),
    )?.[1] as { pages: number; reauthed: boolean };
    expect(cursor).toMatchObject({ pages: 1, reauthed: true });
    await drainScale(START + HOUR);
    expect(sessionsOf()).toHaveLength(2);
    expect(postsOf().filter((c) => c.path === "/data/stick-puck")).toHaveLength(
      5,
    );
    expect((await rinkRow("r31")).failures).toBe(0);
  });

  it("a half-finished session redirect survives a restart", async () => {
    sessionHops(T01, 1);
    await startToken();
    await until(hasKey(`hsNext:scaletoken:${T01}`));
    await evictDurableObject(scaleFeed());
    await setScaleEnv({ RINK_FETCH: "on" });
    await drainScale(START + HOUR);
    expect(sessionsOf()).toHaveLength(2);
    expect((await rinkRow("r31")).last_success).not.toBeNull();
  });

  it.each([302, 419, 440])(
    "a %i on a page clears the credential and re-opens once",
    async (status) => {
      await startToken();
      await until(heldPages);
      expireTokens(T01, status);
      await until(reauthed);
      expect(await kvGet(CRED)).toBeUndefined();
      await drainScale(START + HOUR);
      expect(sessionsOf()).toHaveLength(2);
      expect((await rinkRow("r31")).failures).toBe(0);
      expect((await rinkRow("r31")).last_success).not.toBeNull();
    },
  );

  it("a refusal of page 3 after a refusal of page 2 fails: one re-opened session a refresh", async () => {
    expectLogs("rink_source_failed");
    await startToken();
    await until(heldPages);
    expireTokens(T01, 401);
    await until((s) =>
      [
        ...s.kv.list<{ pages?: number; reauthed?: boolean }>({
          prefix: "cursor:scaletoken:t01",
        }),
      ].some(([, c]) => c.reauthed === true && (c.pages ?? 0) >= 2),
    );
    expireTokens(T01, 401);
    await until(
      (s) =>
        s.sql
          .exec("SELECT 1 FROM rink_kinds WHERE rink_id='r31' AND failures=1")
          .toArray().length > 0,
    );
    expect((await rinkRow("r31")).last_error).toBe("session expired");
    expect(await kvGet(CRED)).toBeUndefined();
    expect(sessionsOf()).toHaveLength(2);
  });

  it("merges a Set-Cookie on a data response into the credential for the next page", async () => {
    setCookieOn(T01, "data", "extra=1; Path=/");
    await startToken();
    await until(heldPages);
    expect((await kvGet<Stored>(CRED))?.cookie).toBe(
      "sid=sid-1; theme=dark; extra=1",
    );
    await until((s) =>
      [
        ...s.kv.list<{ pages?: number }>({ prefix: "cursor:scaletoken:t01" }),
      ].some(([, c]) => (c.pages ?? 0) >= 2),
    );
    expect(postsOf()[1]?.cookie).toBe("sid=sid-1; theme=dark; extra=1");
  });

  it("a cookie over the cap on a data response deletes the credential and fails without the value", async () => {
    expectLogs("rink_source_failed");
    setCookieOn(T01, "data", `big=${"x".repeat(5000)}`);
    await startToken();
    await drainScale(START + 50 * MINUTE);
    expect(await kvGet(CRED)).toBeUndefined();
    const row = await rinkRow("r31");
    expect(row.failures).toBe(1);
    expect(row.last_error).toBe("unreadable");
    expect(JSON.stringify(await kvList("cursor:"))).not.toContain("xxxx");
  });

  it("a cookie over the cap on the session page fails and stores nothing", async () => {
    expectLogs("rink_source_failed");
    setCookieOn(T01, "session", `big=${"x".repeat(5000)}`);
    await startToken();
    await drainScale(START + 50 * MINUTE);
    expect(await kvGet(CRED)).toBeUndefined();
    expect(postsOf()).toHaveLength(0);
    const row = await rinkRow("r31");
    expect(row.last_error).toBe("session unreadable");
    expect(row.last_error).not.toContain("xxxx");
  });

  for (const hook of ["scope", "apply", "expired"] as const)
    it(`a throwing ${hook} hook costs at most one request, fails once and waits for the backoff`, async () => {
      expectLogs("rink_source_failed");
      const spy = vi
        .spyOn(scaleToken.handshake, hook)
        .mockImplementation((() => {
          throw new Error("boom");
        }) as never);
      try {
        await startToken();
        await drainScale(START + 50 * MINUTE);
        const row = await rinkRow("r31");
        expect(row.failures).toBe(1);
        expect(row.last_error).toBe("unreadable");
        expect(row.next_attempt - row.last_attempt).toBe(HOUR);
        expect(postsOf().length).toBeLessThanOrEqual(2);
        expect(await kvList("cursor:scaletoken:t01")).toHaveLength(0);
      } finally {
        spy.mockRestore();
      }
    });

  for (const hook of ["request", "read"] as const)
    it(`a throwing ${hook} hook fails the session once, sends no data request and waits for the backoff`, async () => {
      expectLogs("rink_source_failed");
      const spy = vi
        .spyOn(scaleToken.handshake, hook)
        .mockImplementation((() => {
          throw new Error("boom");
        }) as never);
      try {
        await startToken();
        await drainScale(START + 50 * MINUTE);
        const row = await rinkRow("r31");
        expect(row.failures).toBe(1);
        expect(row.last_error).toBe("session unreadable");
        expect(row.next_attempt - row.last_attempt).toBe(HOUR);
        expect(postsOf()).toHaveLength(0);
        expect(sessionsOf().length).toBeLessThanOrEqual(2);
        expect(await kvGet(CRED)).toBeUndefined();
        expect(await kvList("cursor:scaletoken:t01")).toHaveLength(0);
      } finally {
        spy.mockRestore();
      }
    });

  it("a slow host whose Crawl-delay outlasts the credential fails instead of repeating the handshake", async () => {
    expectLogs("rink_source_failed");
    robots(T01, "User-agent: *\nCrawl-delay: 1200\n");
    await startToken();
    await drainScale(START + 6 * HOUR);
    const row = await rinkRow("r31");
    expect(row.failures).toBeGreaterThan(0);
    expect(row.last_error).toBe("session expired");
    expect(postsOf()).toHaveLength(0);
    expect(sessionsOf().length).toBeLessThanOrEqual(2 * 6);
  });

  it("an expired redirect hop fails instead of restarting the chain", async () => {
    expectLogs("rink_source_failed");
    robots(T01, "User-agent: *\nCrawl-delay: 1200\n");
    sessionHops(T01, 1);
    await startToken();
    await drainScale(START + 6 * HOUR);
    const row = await rinkRow("r31");
    expect(row.failures).toBeGreaterThan(0);
    expect(row.last_error).toBe("session redirect");
    expect(postsOf()).toHaveLength(0);
    expect(sessionsOf().length).toBeLessThanOrEqual(2 * 6 * 2);
  });

  it("a handshake page on another host than the data request fails before anything is sent", async () => {
    expectLogs("rink_source_failed");
    const original = scaleToken.handshake.request;
    const spy = vi
      .spyOn(scaleToken.handshake, "request")
      .mockImplementation((request) => {
        const page = original(request);
        return new URL(request.url).host === T01
          ? { ...page, url: `https://${T02}/session` }
          : page;
      });
    try {
      await startToken();
      await drainScale(START + 50 * MINUTE);
      expect(onT01()).toHaveLength(0);
      expect((await rinkRow("r31")).last_error).toBe("host");
    } finally {
      spy.mockRestore();
    }
  });

  it("a redirect hop is a plain GET: no body", async () => {
    const original = scaleToken.handshake.request;
    const spy = vi
      .spyOn(scaleToken.handshake, "request")
      .mockImplementation((request) => ({
        ...original(request),
        method: "POST" as never,
        body: "form=1",
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }));
    try {
      sessionHops(T01, 1);
      await startToken();
      await until(hasKey(CRED));
      const pages = sessionsOf();
      expect(pages.map((c) => [c.method, c.body])).toEqual([
        ["POST", "form=1"],
        ["GET", null],
      ]);
      expect(pages[1]?.cookie).toBe("hop1=1");
    } finally {
      spy.mockRestore();
    }
  });

  it("a redirect hop of a POST handshake page carries no content-type or body header", async () => {
    const original = scaleToken.handshake.request;
    const spy = vi
      .spyOn(scaleToken.handshake, "request")
      .mockImplementation((request) => ({
        ...original(request),
        method: "POST" as never,
        body: "form=1",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "Content-Length": "6",
          "X-Page": "1",
        },
      }));
    try {
      sessionHops(T01, 1);
      await startToken();
      await until(hasKey(CRED));
      const pages = sessionsOf();
      expect(pages.map((c) => [c.method, c.contentType])).toEqual([
        ["POST", "application/x-www-form-urlencoded"],
        ["GET", null],
      ]);
      expect(pages[1]?.xPage).toBe("1");
    } finally {
      spy.mockRestore();
    }
  });

  it("deletes credentials and robots redirects of sources that left the pack", async () => {
    const reduced = {
      ...SCALE,
      rinks: SCALE.rinks.filter((r) => !["r48", "r49", "r50"].includes(r.id)),
    };
    await startToken();
    await runInDurableObject(scaleFeed(), (_i, state) => {
      for (const host of [
        T01,
        "p10.scale.test",
        "t05.scale.test",
        "gone.scale.test",
      ]) {
        state.storage.kv.put(`cred:scaletoken:${host}`, {
          cookie: "sid=1",
          token: "t",
          at: 0,
          expiresAt: START + 10 * HOUR,
        });
        state.storage.kv.put(`robotsRedirect:${host}`, {
          url: `https://${host}/robots.txt`,
          hops: 1,
        });
      }
    });
    extraPacks.set("scale", reduced);
    try {
      await drainScale(START);
    } finally {
      extraPacks.set("scale", SCALE);
    }
    expect((await kvList("cred:")).map(([k]) => k)).toEqual([CRED]);
    expect((await kvList("robotsRedirect:")).map(([k]) => k)).toEqual([
      "robotsRedirect:p10.scale.test",
    ]);
  });

  it("an alarm delivered twice at once sends one handshake", async () => {
    await startToken();
    await until(
      (s) =>
        s.kv.get("budget") !== undefined &&
        s.sql
          .exec(
            "SELECT 1 FROM rink_kinds WHERE rink_id='r50' AND last_success IS NOT NULL",
          )
          .toArray().length > 0,
      true,
    );
    for (const host of SCALE_TOKEN_HOSTS)
      expect(sessionsOf(host)).toHaveLength(1);
    expect((await kvGet<{ sent: number }>("budget"))?.sent).toBe(
      scaleCalls.length,
    );
  });
});

describe("the handshake contract", () => {
  const credential: Credential = { cookie: "sid=1", token: "abc", at: 0 };
  const withHandshake = [...Object.values(ADAPTERS), scaleToken].filter(
    (a) => a.handshake,
  );

  it("has an adapter to check", () => {
    expect(withHandshake.length).toBeGreaterThan(0);
  });

  for (const adapter of withHandshake)
    it(`${adapter.id}: reads a token, applies a credential purely, plans none, keeps one scope`, () => {
      const handshake = adapter.handshake as NonNullable<
        typeof adapter.handshake
      >;
      // PerfectMind and ActiveNet sites are real hosts: their rinks are their fixture packs', not the scale pack's.
      const plan = adapter.plan(
        adapter.id === "perfectmind"
          ? perfectmind.pack.rinks
          : adapter.id === "activenet"
            ? activenetRinks
            : SCALE.rinks,
        RANGE,
      );
      expect(plan.length).toBeGreaterThan(0);
      for (const request of plan) {
        expect(JSON.stringify(request)).not.toMatch(/__token|cookie/i);
        const copy = structuredClone(request);
        const applied = handshake.apply(request, credential);
        expect(request).toEqual(copy);
        expect(applied).not.toEqual(request);
        expect(JSON.stringify(applied)).toContain("abc");
        expect(JSON.stringify(applied)).toContain("sid=1");
        expect(handshake.scope(request)).toBe(handshake.scope(applied));
        const page = handshake.request(request);
        expect(new URL(page.url).host).toBe(new URL(request.url).host);
        expect(page.method).toBe("GET");
      }
    });

  it("scaletoken: read returns the token and throws without one", () => {
    const handshake = scaleToken.handshake;
    expect(
      handshake.read({
        status: 200,
        setCookie: [],
        body: '<input name="__token" value="t-1">',
      }),
    ).toEqual({ token: "t-1" });
    expect(() =>
      handshake.read({ status: 200, setCookie: [], body: "<html></html>" }),
    ).toThrow();
  });

  it("scaletoken: the scope is stable across the pages of one request", () => {
    const first = scaleToken.plan(SCALE.rinks, RANGE)[0];
    const second = scaleToken.next(
      first as never,
      JSON.stringify({ nextKey: "2026-12-05" }),
    );
    expect(second).not.toBeNull();
    expect(scaleToken.handshake.scope(second as never)).toBe(
      scaleToken.handshake.scope(first as never),
    );
  });
});

describe("cookies", () => {
  it("cookieJar keeps name=value pairs, ignores attributes and drops Max-Age=0", () => {
    expect(
      cookieJar(
        "a=1; b=2",
        [
          "c=3; Path=/; HttpOnly; Secure",
          "a=9; Max-Age=60",
          "b=x; Max-Age=0",
          "junk",
        ],
        NOW,
      ),
    ).toBe("a=9; c=3");
    expect(cookieJar("", [], NOW)).toBe("");
  });

  it("cookieJar lets Max-Age win over Expires and ignores an empty Max-Age", () => {
    const past = "Expires=Thu, 01 Jan 1970 00:00:00 GMT";
    const future = "Expires=Fri, 01 Jan 2100 00:00:00 GMT";
    expect(
      cookieJar(
        "a=1; b=2; c=3; d=4",
        [
          `a=9; Max-Age=60; ${past}`,
          `b=9; Max-Age=0; ${future}`,
          `c=9; Max-Age=; ${past}`,
          "d=9; Max-Age=",
        ],
        NOW,
      ),
    ).toBe("a=9; d=9");
  });

  it("cookieJar uses the last of a repeated attribute", () => {
    expect(
      cookieJar(
        "a=1; b=2",
        ["a=9; Max-Age=0; Max-Age=60", "b=9; Max-Age=60; Max-Age=0"],
        NOW,
      ),
    ).toBe("a=9");
  });

  it("cookieJar removes a name on a past Expires or a negative Max-Age and keeps a future one", () => {
    expect(
      cookieJar(
        "a=1; b=2; c=3",
        [
          "a=; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
          "b=x; Max-Age=-5",
          "c=9; Expires=Fri, 01 Jan 2100 00:00:00 GMT",
          "d=4; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
        ],
        NOW,
      ),
    ).toBe("c=9");
  });

  it("fetchSource drops a cookie header unless the feed applied a credential", async () => {
    outbound.mockImplementation(async () => new Response("ok"));
    const request = {
      method: "GET",
      url: "https://t01.scale.test/x",
      headers: { cookie: "sid=1", "x-other": "1" },
      maxBytes: 100,
    } as const;
    await fetchSource(request);
    const plain = new Headers(outbound.mock.calls[0]?.[1]?.headers);
    expect(plain.get("cookie")).toBeNull();
    expect(plain.get("x-other")).toBe("1");
    await fetchSource({ ...request, credentialed: true });
    expect(
      new Headers(outbound.mock.calls[1]?.[1]?.headers).get("cookie"),
    ).toBe("sid=1");
  });

  it("fetchSource returns the Set-Cookie lines of a response", async () => {
    outbound.mockImplementation(async () => {
      const headers = new Headers();
      headers.append("set-cookie", "a=1; Path=/");
      headers.append("set-cookie", "b=2");
      return new Response("ok", { headers });
    });
    expect(
      await fetchSource({
        method: "GET",
        url: "https://t01.scale.test/x",
        maxBytes: 100,
      }),
    ).toMatchObject({ ok: true, setCookie: ["a=1; Path=/", "b=2"] });
  });
});
