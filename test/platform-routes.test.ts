import {
  createExecutionContext,
  env,
  evictDurableObject,
  listDurableObjectIds,
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { endSession } from "../src/accounts/session";
import { DOWNLOADS_URL, TESTFLIGHT } from "../src/core/downloads";
import {
  finishGeneration,
  listServers,
  markRemoved,
  openGeneration,
  recordPage,
  recordSummary,
} from "../src/core/platform";
import { platformOperators } from "../src/core/platform-operators";
import type { Env } from "../src/env";
import { platformRoute, requirePlatformOperator } from "../src/platform-routes";
import { teamModule } from "../src/team/module";
import { namespace } from "./helpers";
import { signedIn, type TestSession } from "./session";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

const operator = "100000000000000900";
const admin = "100000000000000901";
const A = "100000000000000011";
const B = "100000000000000012";
let csrf = "";
const origin = "https://sharpen.example";
const withOperators = (value: string | undefined) =>
  ({ ...env, PLATFORM_OPERATORS: value }) as unknown as Env;
const directory = () => namespace().getByName("member-directory");
const rows = <T>(sql: string, ...bindings: unknown[]) =>
  runInDurableObject(directory(), (_, state) =>
    state.storage.sql
      .exec<Record<string, SqlStorageValue>>(sql, ...bindings)
      .toArray(),
  ) as Promise<T[]>;
const auditRows = () =>
  rows<{ operator_id: string; action: string; guild_id: string }>(
    "SELECT operator_id, action, guild_id FROM platform_audit ORDER BY id",
  );
const kvSuspended = (id: string) =>
  runInDurableObject(
    namespace().getByName(id),
    (_, state) => state.storage.kv.get("suspended") !== undefined,
  );
const server = (id: string) =>
  rows<{ removed_at: number | null; suspended_at: number | null }>(
    "SELECT removed_at, suspended_at FROM platform_servers WHERE guild_id = ?",
    id,
  ).then((found) => found[0]);

// One session per person in a test, so the operator's CSRF token stays the same.
const sessions = new Map<string, TestSession>();
beforeEach(() => {
  sessions.clear();
  csrf = "";
});
const sessionOf = async (id: string) => {
  const found = sessions.get(id) ?? (await signedIn({ id, name: "Someone" }));
  sessions.set(id, found);
  if (id === operator) csrf = found.csrf;
  return found;
};
const activity = async (id: string) =>
  (await signedIn({ id, name: "Someone" }, { audience: "activity" }))
    .authorization as string;
const cookie = async (id: string) => ({ Cookie: (await sessionOf(id)).cookie });
const asOperator = () => cookie(operator);
const names: Record<string, string> = {
  [A]: "North Shore",
  [B]: "Harbor Hockey",
};
/** The body Pause and Remove need: the server's name, as typed. */
const named = (id: string) => ({ name: names[id] });

const seed = () =>
  runInDurableObject(directory(), (_, state) => {
    const gen = openGeneration(state.storage, 1000);
    recordPage(
      state.storage,
      gen,
      [
        { id: A, name: "North Shore", icon: "a".repeat(32) },
        { id: B, name: "Harbor Hockey", icon: null },
      ],
      1000,
    );
    recordSummary(
      state.storage,
      A,
      {
        modulesOn: ["sharpening"],
        modulesBroken: [],
        failedPosts: 2,
        noticesRetrying: 0,
        cantPost: 1,
        missingSlots: 0,
        teams: 3,
        sessions: 4,
        lastInteractionAt: 5000,
      },
      2000,
    );
  });

const get = (path: string, headers: Record<string, string> = {}) =>
  SELF.fetch(`${origin}${path}`, { headers });
const post = (
  path: string,
  headers: Record<string, string> = {},
  body: unknown = {},
  extra: Record<string, string> = {},
) =>
  SELF.fetch(`${origin}${path}`, {
    method: "POST",
    headers: {
      Origin: origin,
      "X-CSRF-Token": csrf,
      "Content-Type": "application/json",
      ...headers,
      ...extra,
    },
    body: JSON.stringify(body),
  });

const apiPaths = [
  "/api/platform/promotion?country=US",
  "/api/platform/servers",
  "/api/platform/saved-film",
  "/api/platform/film/learning",
  "/api/platform/audit",
  `/api/platform/servers/${A}`,
  `/api/platform/servers/${A}/film`,
  `/api/platform/servers/${A}/credits`,
  `/api/platform/servers/${A}/people`,
  `/api/platform/servers/${A}/forget?find=ab`,
  `/api/platform/servers/${A}/forget?person=p1`,
  `/api/platform/servers/${A}/forget-other`,
  `/api/platform/servers/${A}/remove-person?find=ab`,
  `/api/platform/servers/${A}/remove-person?person=p1`,
  "/api/platform/gone",
];
const pagePaths = [
  "/platform/promotion",
  "/platform",
  "/platform/audit",
  `/platform/servers/${A}`,
  `/platform/servers/${A}/credits`,
];

describe("the film that was saved", () => {
  it("answers an operator with this month before anything is saved", async () => {
    const answer = await get("/api/platform/saved-film", await asOperator());
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({
      month: expect.stringMatching(/^\d{4}-\d{2}$/),
      saved: 0,
      failed: 0,
      minutes: 0,
      limit: 3600,
      last: null,
      unlisted: [],
    });
  });
});

describe("platform routes answer only operators", () => {
  const visitors = async () =>
    [
      ["a signed-out visitor", {}],
      ["a server admin", await cookie(admin)],
      [
        "an Activity token of an operator",
        {
          Authorization: await activity(operator),
        },
      ],
      [
        "an Activity token beside an operator's cookie",
        {
          ...(await asOperator()),
          Authorization: await activity(operator),
        },
      ],
      [
        "a forged cookie",
        { Cookie: "__Secure-sharpen.session_token=forged.value" },
      ],
    ] as const;

  it("answers 404 to every other visitor, as for an unknown page", async () => {
    await seed();
    for (const [, headers] of await visitors()) {
      for (const path of pagePaths) {
        for (const accept of ["text/html", "*/*"]) {
          const unknown = await get("/nothing-here", {
            ...headers,
            Accept: accept,
          });
          const response = await get(path, { ...headers, Accept: accept });
          expect(response.status).toBe(404);
          expect(await response.text()).toBe(await unknown.text());
          expect(response.headers.get("Content-Type")).toBe(
            unknown.headers.get("Content-Type"),
          );
        }
      }
    }
  });

  it("answers every API path and method exactly as an unknown API path, before it looks at the origin or the token", async () => {
    await seed();
    const same = async (a: Response, b: Response) => {
      expect(a.status).toBe(b.status);
      expect(await a.text()).toBe(await b.text());
      expect([...a.headers].sort()).toEqual([...b.headers].sort());
    };
    for (const [, headers] of await visitors()) {
      for (const path of apiPaths)
        await same(
          await get(path, headers),
          await get("/api/nothing-here", headers),
        );
      for (const action of [
        "suspend",
        "resume",
        "remove",
        "retry/posts",
        "film",
        "credits",
        "hone",
        "hold",
        "release",
        "forget",
        "forget-other",
        "remove-person",
      ]) {
        // A valid origin and token do not change the answer; nor does a missing one.
        await same(
          await post(`/api/platform/servers/${A}/${action}`, headers, named(A)),
          await post("/api/nothing-here", headers, named(A)),
        );
        await same(
          await SELF.fetch(`${origin}/api/platform/servers/${A}/${action}`, {
            method: "POST",
            headers,
          }),
          await SELF.fetch(`${origin}/api/nothing-here`, {
            method: "POST",
            headers,
          }),
        );
      }
    }
    expect(await auditRows()).toEqual([]);
    expect((await server(A))?.suspended_at).toBeNull();
  });

  it("answers nobody when the list is empty, and drops an id the moment it leaves the list", async () => {
    const request = async () =>
      new Request(`${origin}/api/platform/servers`, {
        headers: await asOperator(),
      });
    expect(
      await requirePlatformOperator(await request(), withOperators(operator)),
    ).toMatchObject({
      id: operator,
    });
    for (const value of [undefined, "", " , ", "not-an-id", admin])
      expect(
        await requirePlatformOperator(await request(), withOperators(value)),
      ).toBeNull();
    expect(
      await platformRoute(
        await request(),
        withOperators(admin),
        createExecutionContext(),
      ),
    ).toBeNull();
  });

  it("reads no session for a visitor without a session cookie", async () => {
    // Counts the statements that read the session table, not the building of the library instance.
    let sessionReads = 0;
    const spy = {
      ...env,
      ACCOUNTS: new Proxy(env.ACCOUNTS, {
        get: (target, key) =>
          key === "prepare"
            ? (sql: string) => {
                if (/FROM\s+"session"/i.test(sql)) sessionReads++;
                return target.prepare(sql);
              }
            : Reflect.get(target, key).bind(target),
      }),
    } as unknown as Env;
    const request = (headers: Record<string, string>) =>
      new Request(`${origin}/platform`, { headers });
    expect(await requirePlatformOperator(request({}), spy)).toBeNull();
    expect(
      await requirePlatformOperator(
        request({ Authorization: await activity(operator) }),
        spy,
      ),
    ).toBeNull();
    expect(sessionReads).toBe(0);
    // A signed-in visitor who is not an operator is read once, then refused.
    expect(
      await requirePlatformOperator(request(await cookie(admin)), spy),
    ).toBeNull();
    expect(sessionReads).toBeGreaterThan(0);
    const adminReads = sessionReads;
    expect(
      await requirePlatformOperator(request(await cookie(operator)), spy),
    ).toMatchObject({ id: operator });
    expect(sessionReads).toBeGreaterThan(adminReads);
  });

  it("reads a list of Discord ids and nothing else", () => {
    expect(
      [
        ...platformOperators(
          withOperators(` ${operator}, ${admin}\n12,abc,${operator}`),
        ),
      ].sort(),
    ).toEqual([operator, admin].sort());
  });

  it("refuses a signed-out session after sign-out", async () => {
    const headers = await asOperator();
    expect((await get("/api/platform/servers", headers)).status).toBe(200);
    expect((await post("/api/logout", headers, {})).status).toBe(200);
    // The cookie is revoked: the answer is the one an unknown path gives.
    expect((await get("/api/platform/servers", headers)).status).toBe(
      (await get("/api/nothing-here", headers)).status,
    );
    expect((await get("/platform", headers)).status).toBe(404);
  });
});

describe("promotion downloads", () => {
  const path = "/api/platform/promotion";
  it("opens the generic edition without a store request and refuses arbitrary markets", async () => {
    const headers = await asOperator();
    expect((await get("/platform/promotion", headers)).status).toBe(200);
    const response = await get(path, headers);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toBeNull();
    expect(
      (await get(`${path}?country=https://example.org`, headers)).status,
    ).toBe(400);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("checks each product in the selected market without sharing the operator session", async () => {
    const headers = await asOperator();
    outbound.mockImplementation(async (input) => {
      const url = new URL(String(input));
      const player =
        url.href.includes("stride") ||
        url.href === TESTFLIGHT.player ||
        url.searchParams.get("id") === "6847098988";
      const name = player ? "Stride" : "Rally";
      const bundle = `here.sharpen.${name.toLowerCase()}`;
      if (url.hostname === "itunes.apple.com")
        return Response.json({
          resultCount: 1,
          results: [
            {
              bundleId: bundle,
              trackId: Number(url.searchParams.get("id")),
              trackViewUrl: "https://example.org/untrusted",
            },
          ],
        });
      if (url.hostname === "testflight.apple.com")
        return new Response(
          `Join the ${name} by Sharpen beta <a href="${url.href.replace("https:", "itms-beta:")}">View</a>` +
            (player ? "" : "This beta is full."),
        );
      if (url.hostname === "play.google.com")
        return new Response(
          `<script type="application/ld+json">${JSON.stringify({
            "@type": "SoftwareApplication",
            url: url.href,
            offers: [
              {
                "@type": "Offer",
                availability: "https://schema.org/InStock",
                priceCurrency: player ? "CAD" : "USD",
              },
            ],
          })}</script>`,
        );
      return Response.json({
        packageName: bundle,
        channel: "direct",
        versionCode: 1,
      });
    });
    const response = await get(`${path}?country=CA`, headers);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toMatchObject({
      player: {
        appStore: "https://apps.apple.com/ca/app/id6847098988",
        googlePlay:
          "https://play.google.com/store/apps/details?id=here.sharpen.stride",
        testFlight: TESTFLIGHT.player,
        android: `${DOWNLOADS_URL}#stride`,
        internal:
          "https://play.google.com/apps/internaltest/4700007948421674674",
        closed: "https://play.google.com/apps/testing/here.sharpen.stride",
      },
      gameday: {
        appStore: "https://apps.apple.com/ca/app/id6847099349",
        googlePlay: false,
        testFlight: false,
        android: `${DOWNLOADS_URL}#rally`,
        internal:
          "https://play.google.com/apps/internaltest/4701435343227317213",
        closed: "https://play.google.com/apps/testing/here.sharpen.rally",
      },
    });
    expect(outbound).toHaveBeenCalledTimes(8);
    for (const [input, init] of outbound.mock.calls) {
      const url = new URL(String(input));
      if (url.hostname === "itunes.apple.com")
        expect(url.searchParams.get("country")).toBe("ca");
      if (url.hostname === "play.google.com")
        expect(url.searchParams.get("gl")).toBe("CA");
      expect(init?.headers).toEqual({ "Accept-Language": "en-US" });
      expect(init?.redirect).toBe("manual");
    }
  });

  it("rejects unrelated results and separates missing listings from inconclusive checks", async () => {
    const headers = await asOperator();
    outbound.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.hostname === "itunes.apple.com")
        return Response.json({
          resultCount: 1,
          results: [
            { bundleId: "other", trackId: Number(url.searchParams.get("id")) },
          ],
        });
      if (url.href === TESTFLIGHT.player)
        return new Response(
          "Join the Rally by Sharpen beta " +
            TESTFLIGHT.gameday.replace("https:", "itms-beta:"),
        );
      if (url.href === TESTFLIGHT.gameday)
        return new Response(null, { status: 404 });
      if (url.hostname === "play.google.com") {
        if (url.href.includes("stride"))
          return new Response("Consent required");
        return new Response(null, { status: 503 });
      }
      if (url.href.includes("rally")) throw new Error("Timed out");
      return Response.json({
        packageName: "here.sharpen.rally",
        channel: "direct",
        versionCode: 1,
      });
    });
    expect(
      await (await get(`${path}?country=US`, headers)).json(),
    ).toMatchObject({
      player: {
        appStore: false,
        googlePlay: null,
        testFlight: false,
        android: false,
      },
      gameday: {
        appStore: false,
        googlePlay: null,
        testFlight: false,
        android: null,
      },
    });
  });
});

describe("an operator's pages and API", () => {
  it("drops a session that was signed out elsewhere at once", async () => {
    // The browser holds the cache cookie too: a read from it would still answer 200.
    const headers = { Cookie: (await sessionOf(operator)).browser };
    expect((await get("/api/platform/servers", headers)).status).toBe(200);
    // The sign-out happens beside this request: it deletes the session's row.
    await endSession(
      new Request(`${origin}/api/logout`, { headers }),
      env as unknown as Env,
    );
    // The platform check reads the database: the operator is out, and is answered as
    // any other visitor to an unknown path is, never with the list.
    const unknown = await get("/api/nothing-here", headers);
    const platform = await get("/api/platform/servers", headers);
    expect(platform.status).not.toBe(200);
    expect(platform.status).toBe(unknown.status);
    expect(await platform.text()).toBe(await unknown.text());
    expect((await get("/platform", headers)).status).toBe(404);
  });

  it("answers an id that is not a Discord id with a 404 and wakes no server's object", async () => {
    await seed();
    const woken: string[] = [];
    const spy = {
      ...env,
      WORKSHOPS: new Proxy(env.WORKSHOPS, {
        get: (target, key) =>
          key === "getByName"
            ? (name: string) => {
                woken.push(name);
                return target.getByName(name);
              }
            : Reflect.get(target, key).bind(target),
      }),
    } as unknown as Env;
    const headers = await asOperator();
    for (const id of ["12", "abc", "1".repeat(16), "1".repeat(21), `${A}x`])
      for (const action of ["", "/suspend", "/remove", "/retry/posts"]) {
        const url = `${origin}/api/platform/servers/${id}${action}`;
        const response = await platformRoute(
          new Request(url, {
            method: action ? "POST" : "GET",
            headers: {
              ...headers,
              Origin: origin,
              "X-CSRF-Token": csrf,
              "Content-Type": "application/json",
            },
            body: action ? JSON.stringify({ name: "x" }) : undefined,
          }),
          spy,
          createExecutionContext(),
        );
        expect(response?.status, url).toBe(404);
      }
    expect(
      woken.filter(
        (name) => name !== "member-directory" && !name.startsWith("session-"),
      ),
    ).toEqual([]);
    expect(await auditRows()).toEqual([]);
  });

  it("serves the app at the platform pages and nowhere else under them", async () => {
    const headers = await asOperator();
    for (const path of pagePaths) {
      const response = await get(path, headers);
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain("<title>Front Office</title>");
      expect(html).toContain('href="/app-icons/dashboard/favicon.svg"');
      expect(html).not.toContain('rel="manifest"');
      expect(html).not.toContain('href="/app-icons/launcher/favicon.svg"');
      expect(response.headers.get("Content-Security-Policy")).toContain(
        "frame-ancestors 'none'",
      );
    }
    for (const path of [
      "/platform/other",
      "/platform/servers/12",
      "/platform/servers",
      `/platform/servers/${A}/suspend`,
    ])
      expect((await get(path, headers)).status).toBe(404);
  });

  it("lists servers with their own name and icon and the reported counts, nothing about a person", async () => {
    await seed();
    const body = (await (
      await get("/api/platform/servers", await asOperator())
    ).json()) as { csrf: string; servers: Record<string, unknown>[] };
    expect(body.csrf).toBe(csrf);
    expect(body.servers.map((s) => s.name)).toEqual([
      "Harbor Hockey",
      "North Shore",
    ]);
    const north = body.servers.find((s) => s.id === A);
    expect(north).toEqual({
      deletedAt: null,
      deletionHold: null,
      deletionWaitingAt: null,
      id: A,
      name: "North Shore",
      icon: `/guild-icons/${A}/${"a".repeat(32)}.png`,
      installedAt: 1000,
      removedAt: null,
      suspendedAt: null,
      lastActivityAt: 5000,
      summary: expect.objectContaining({ failedPosts: 2, teams: 3 }),
    });
    expect(Object.keys(body.servers[0] ?? {}).sort()).toEqual(
      Object.keys(north ?? {}).sort(),
    );
    const person = /user|member|avatar|email|nick|player|actor|operator/i;
    expect(Object.keys(north ?? {}).filter((k) => person.test(k))).toEqual([]);
    expect(
      Object.keys(north?.summary as object).filter((k) => person.test(k)),
    ).toEqual([]);
  });

  it("shows a server's live counts and league use, and 404 for an id the directory lacks", async () => {
    await seed();
    const headers = await asOperator();
    const detail = (await (
      await get(`/api/platform/servers/${A}`, headers)
    ).json()) as Record<string, unknown>;
    expect(Object.keys(detail).sort()).toEqual([
      "csrf",
      "league",
      "live",
      "recordsDue",
      "server",
    ]);
    expect(detail.league).toEqual([
      {
        id: "khl",
        name: expect.any(String),
        sent: 0,
        budget: expect.any(Number),
      },
      {
        id: "ical",
        name: expect.any(String),
        sent: 0,
        budget: expect.any(Number),
      },
    ]);
    expect(detail.live).toMatchObject({ suspended: false, teams: 0 });
    expect(
      (await get(`/api/platform/servers/100000000000000077`, headers)).status,
    ).toBe(404);
    expect(
      (await get(`/api/platform/servers/${A}/suspend`, headers)).status,
    ).toBe(404);
  });
});

describe("an operator's writes", () => {
  it("sets Hone on one server only, validates writes and audits concurrent deliveries once", async () => {
    await seed();
    const headers = await asOperator();
    const base = `/api/platform/servers/${A}`;
    const path = `${base}/hone`;
    const write = (enabled: unknown) =>
      post(path, headers, { enabled, operatorId: admin });
    expect((await namespace().getByName(A).platformSummary()).honeEnabled).toBe(
      true,
    );
    for (const invalid of [undefined, null, "false", 0])
      expect((await write(invalid)).status).toBe(400);
    expect(
      (
        await post(
          path,
          headers,
          { enabled: false },
          { "X-CSRF-Token": "wrong" },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await post("/api/platform/servers/100000000000000077/hone", headers, {
          enabled: false,
        })
      ).status,
    ).toBe(404);
    expect(await auditRows()).toEqual([]);
    for (const res of await Promise.all([write(false), write(false)]))
      expect(await res.json()).toEqual({ honeEnabled: false });
    await evictDurableObject(namespace().getByName(A));
    expect(await (await get(base, headers)).json()).toMatchObject({
      live: { honeEnabled: false, suspended: false },
    });
    expect((await namespace().getByName(B).platformSummary()).honeEnabled).toBe(
      true,
    );
    expect(await (await write(true)).json()).toEqual({ honeEnabled: true });
    expect(await auditRows()).toEqual([
      { operator_id: operator, action: "hone-off", guild_id: A },
      { operator_id: operator, action: "hone-on", guild_id: A },
    ]);
  });

  it("checks the origin, the token and the content type before it writes", async () => {
    await seed();
    const headers = await asOperator();
    const path = `/api/platform/servers/${A}/suspend`;
    for (const response of [
      await post(path, headers, {}, { Origin: "https://evil.example" }),
      await post(path, headers, {}, { "X-CSRF-Token": "wrong" }),
      await SELF.fetch(`${origin}${path}`, {
        method: "POST",
        headers: { ...headers, Origin: origin },
      }),
      await SELF.fetch(`${origin}${path}`, {
        method: "POST",
        headers: {
          ...headers,
          "X-CSRF-Token": csrf,
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
      await SELF.fetch(`${origin}${path}`, {
        method: "POST",
        headers: {
          ...headers,
          Origin: origin,
          "X-CSRF-Token": csrf,
          "Content-Type": "text/plain",
        },
        body: "{}",
      }),
    ]) {
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        error: "This page is out of date.",
      });
    }
    expect(await auditRows()).toEqual([]);
    expect((await server(A))?.suspended_at).toBeNull();
  });

  it("suspends and resumes, each audited with the signed-in operator and nobody a request names", async () => {
    await seed();
    const headers = await asOperator();
    const decoys = {
      "X-Operator": admin,
      "X-Operator-Id": admin,
      "X-Sharpen-Operator": admin,
      "X-Platform-Operators": admin,
    };
    const decoyBody = {
      name: "North Shore",
      operator: admin,
      operatorId: admin,
      operators: [admin],
      by: admin,
    };
    const base = `/api/platform/servers/${A}`;
    expect(
      await (
        await post(
          `${base}/suspend?operator=${admin}&operatorId=${admin}`,
          headers,
          decoyBody,
          decoys,
        )
      ).json(),
    ).toEqual({ suspended: true });
    expect((await server(A))?.suspended_at).toBeGreaterThan(0);
    expect(
      await (await post(`${base}/resume`, headers, decoyBody, decoys)).json(),
    ).toEqual({ suspended: false });
    expect((await server(A))?.suspended_at).toBeNull();
    expect(await auditRows()).toEqual([
      { operator_id: operator, action: "suspend", guild_id: A },
      { operator_id: operator, action: "resume", guild_id: A },
    ]);
    // A decoy does not make a server admin an operator either: the answer is an unknown path's.
    const asAdmin = { ...(await cookie(admin)), ...decoys };
    const decoyed = await get(
      `/api/platform/servers?operator=${admin}`,
      asAdmin,
    );
    const unknown = await get("/api/nothing-here", asAdmin);
    expect(decoyed.status).toBe(unknown.status);
    expect(await decoyed.text()).toBe(await unknown.text());
  });

  it("refuses a server the directory does not list, and writes nothing", async () => {
    await seed();
    const headers = await asOperator();
    for (const action of ["suspend", "remove", "retry/posts"]) {
      const response = await post(
        `/api/platform/servers/100000000000000077/${action}`,
        headers,
        { name: "Nobody" },
      );
      expect(response.status).toBe(404);
    }
    expect(await auditRows()).toEqual([]);
  });

  it("leaves the server on Remove, audits it first, and keeps the data", async () => {
    await seed();
    const calls: string[] = [];
    outbound.mockImplementation(async (input, init) => {
      if (
        String(input).endsWith(`/users/@me/guilds/${A}`) &&
        init?.method === "DELETE"
      ) {
        // The audit row exists before Sharpen leaves.
        calls.push(JSON.stringify(await auditRows()));
        return new Response(null, { status: 204 });
      }
      throw new Error("Unexpected network request");
    });
    const response = await post(
      `/api/platform/servers/${A}/remove`,
      await asOperator(),
      named(A),
    );
    expect(await response.json()).toEqual({ removed: true });
    expect(calls).toEqual([
      JSON.stringify([
        { operator_id: operator, action: "remove", guild_id: A },
      ]),
    ]);
    expect((await server(A))?.removed_at).toBeGreaterThan(0);
    expect(
      (
        await rows(
          "SELECT guild_id FROM platform_servers WHERE guild_id = ?",
          A,
        )
      ).length,
    ).toBe(1);
    const listed = (await (
      await get("/api/platform/servers", await asOperator())
    ).json()) as { servers: { id: string; removedAt: number | null }[] };
    expect(listed.servers.at(-1)).toMatchObject({ id: A });
    expect(listed.servers.at(-1)?.removedAt).toBeGreaterThan(0);
    const stale = await post(
      `/api/platform/servers/${A}/hone`,
      await asOperator(),
      { enabled: false },
    );
    expect(stale.status).toBe(404);
    expect((await auditRows()).map((row) => row.action)).toEqual(["remove"]);
  });

  it("records a failed leave and does not mark the server removed", async () => {
    expectLogs("platform_action_failed", "request_failed:input");
    await seed();
    outbound.mockImplementation(
      async () => new Response("{}", { status: 500 }),
    );
    const response = await post(
      `/api/platform/servers/${A}/remove`,
      await asOperator(),
      named(A),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "Couldn’t remove Sharpen from this server. It stays paused.",
    });
    expect((await server(A))?.removed_at).toBeNull();
    expect((await server(A))?.suspended_at).toBeGreaterThan(0);
    expect(await kvSuspended(A)).toBe(true);
    expect((await auditRows()).map((row) => row.action)).toEqual([
      "remove",
      "remove-failed",
    ]);
  });

  it("treats a server Discord no longer knows as already left", async () => {
    await seed();
    outbound.mockImplementation(
      async () => new Response("{}", { status: 404 }),
    );
    const response = await post(
      `/api/platform/servers/${B}/remove`,
      await asOperator(),
      named(B),
    );
    expect(await response.json()).toEqual({ removed: true });
    expect((await server(B))?.removed_at).toBeGreaterThan(0);
  });

  it("holds a departed server's records for a reason and lets them go, both audited", async () => {
    await seed();
    const leftAt = await runInDurableObject(directory(), (_, state) => {
      const now = Date.now();
      finishGeneration(state.storage, 1, now);
      const gen = openGeneration(state.storage, now);
      recordPage(
        state.storage,
        gen,
        [{ id: B, name: "Harbor Hockey", icon: null }],
        now,
      );
      markRemoved(state.storage, A, now);
      finishGeneration(state.storage, gen, now);
      return now;
    });
    const may = () => directory().platformDeletionAsk(A, leftAt, false);
    const hold = `/api/platform/servers/${A}/hold`;
    const release = `/api/platform/servers/${A}/release`;
    const why = { reason: " Open report " };
    for (const id of [
      admin,
      "100000000000000902", // a manager
      "100000000000000903", // a player
    ])
      for (const path of [hold, release]) {
        const headers = await cookie(id);
        const unknown = await post("/api/nothing-here", headers, why);
        expect((await post(path, headers, why)).status).toBe(unknown.status);
      }
    const headers = await asOperator();
    expect((await post(hold, headers, { reason: "  " })).status).toBe(400);
    expect((await post(hold, headers)).status).toBe(400);
    // A server the bot is still in has nothing to hold.
    expect(
      (await post(`/api/platform/servers/${B}/hold`, headers, why)).status,
    ).toBe(404);
    expect(await auditRows()).toEqual([]);
    expect(await may()).toBe(true);
    expect((await post(hold, headers, why)).status).toBe(200);
    expect(await may()).toBe(false);
    expect((await post(release, headers)).status).toBe(200);
    expect(await may()).toBe(true);
    await runInDurableObject(directory(), (_, state) => {
      state.storage.sql.exec(
        "UPDATE platform_servers SET deleted_at = ? WHERE guild_id = ?",
        leftAt,
        A,
      );
    });
    const late = await post(hold, headers, why);
    expect(late.status).toBe(400);
    expect(await late.json()).toMatchObject({
      error: "Too late to hold. Records are already being deleted.",
    });
    expect(
      await rows(
        "SELECT operator_id, action, guild_id, detail FROM platform_audit ORDER BY id",
      ),
    ).toEqual([
      {
        operator_id: operator,
        action: "deletion-hold",
        guild_id: A,
        detail: "Open report",
      },
      {
        operator_id: operator,
        action: "deletion-release",
        guild_id: A,
        detail: null,
      },
    ]);
  });

  it("lists the audit with operator ids and server names only", async () => {
    await seed();
    const headers = await asOperator();
    await post(`/api/platform/servers/${B}/suspend`, headers, named(B));
    const { audit } = (await (
      await get("/api/platform/audit", headers)
    ).json()) as { audit: Record<string, unknown>[] };
    expect(audit).toEqual([
      {
        id: expect.any(Number),
        at: expect.any(Number),
        operatorId: operator,
        action: "suspend",
        guildId: B,
        accountId: null,
        name: "Harbor Hockey",
        operatorName: "Someone",
      },
    ]);
  });

  it("needs the server's name from the request for a pause and a remove, and nothing for a resume", async () => {
    await seed();
    const headers = await asOperator();
    const base = `/api/platform/servers/${A}`;
    for (const action of ["suspend", "remove"])
      for (const body of [{}, { name: "north shore" }, { name: 7 }, null]) {
        const response = await post(`${base}/${action}`, headers, body);
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({
          error: "Type the server name.",
        });
      }
    expect(await auditRows()).toEqual([]);
    expect((await server(A))?.suspended_at).toBeNull();
    expect((await post(`${base}/suspend`, headers, named(A))).status).toBe(200);
    expect((await post(`${base}/resume`, headers, {})).status).toBe(200);
    expect((await post(`${base}/retry/posts`, headers, {})).status).toBe(200);
  });

  it("changes nothing and records nothing when the server is already in the state asked for", async () => {
    await seed();
    const headers = await asOperator();
    const base = `/api/platform/servers/${A}`;
    await post(`${base}/resume`, headers, {});
    await post(`${base}/suspend`, headers, named(A));
    const paused = (await server(A))?.suspended_at;
    await post(`${base}/suspend`, headers, named(A));
    expect((await server(A))?.suspended_at).toBe(paused);
    await post(`${base}/resume`, headers, {});
    await post(`${base}/resume`, headers, {});
    expect((await auditRows()).map((row) => row.action)).toEqual([
      "suspend",
      "resume",
    ]);
  });

  it("records one pause for two that arrive together, and ends with the directory and the server agreeing after a pause and a resume race", async () => {
    await seed();
    const headers = await asOperator();
    const base = `/api/platform/servers/${A}`;
    await Promise.all([
      post(`${base}/suspend`, headers, named(A)),
      post(`${base}/suspend`, headers, named(A)),
      post(`${base}/suspend`, headers, named(A)),
    ]);
    expect((await auditRows()).map((row) => row.action)).toEqual(["suspend"]);
    for (let round = 0; round < 5; round++) {
      await Promise.all([
        post(`${base}/resume`, headers, {}),
        post(`${base}/suspend`, headers, named(A)),
        post(`${base}/resume`, headers, {}),
        post(`${base}/suspend`, headers, named(A)),
      ]);
      expect((await server(A))?.suspended_at !== null).toBe(
        await kvSuspended(A),
      );
    }
    const actions = (await auditRows()).map((row) => row.action);
    // Every row after the first changes the state: the rows alternate.
    expect(actions).toEqual(
      actions.map((_, index) => (index % 2 ? "resume" : "suspend")),
    );
  });

  it("pauses the server before Sharpen leaves, so it does no more work", async () => {
    await seed();
    const mark: { paused?: boolean; marked?: boolean } = {};
    outbound.mockImplementation(async (_input, init) => {
      if (init?.method === "DELETE") {
        mark.paused = await kvSuspended(A);
        mark.marked = (await server(A))?.suspended_at !== null;
        return new Response(null, { status: 204 });
      }
      throw new Error("Unexpected network request");
    });
    await runInDurableObject(namespace().getByName(A), (_, state) =>
      state.storage.sql.exec(
        "INSERT INTO notices (id, user_id, message, next_attempt, attempts) VALUES ('n1', ?, '{}', 0, 0)",
        operator,
      ),
    );
    const response = await post(
      `/api/platform/servers/${A}/remove`,
      await asOperator(),
      named(A),
    );
    expect(await response.json()).toEqual({ removed: true });
    expect(mark).toEqual({ paused: true, marked: true });
    // A tick after Remove sends nothing: the queued notice stays queued.
    outbound.mockClear();
    await runInDurableObject(namespace().getByName(A), (_, state) =>
      state.storage.setAlarm(Date.now()),
    );
    await runDurableObjectAlarm(namespace().getByName(A));
    expect(outbound).not.toHaveBeenCalled();
    expect(
      await runInDurableObject(namespace().getByName(A), (_, state) =>
        state.storage.sql
          .exec<{ id: string }>("SELECT id FROM notices")
          .toArray(),
      ),
    ).toEqual([{ id: "n1" }]);
  });

  it("removes a server once: a second remove records and sends nothing", async () => {
    await seed();
    outbound.mockImplementation(
      async () => new Response(null, { status: 204 }),
    );
    const headers = await asOperator();
    const path = `/api/platform/servers/${A}/remove`;
    expect(await (await post(path, headers, named(A))).json()).toEqual({
      removed: true,
    });
    outbound.mockClear();
    expect(await (await post(path, headers, named(A))).json()).toEqual({
      removed: true,
    });
    expect(outbound).not.toHaveBeenCalled();
    expect((await auditRows()).map((row) => row.action)).toEqual(["remove"]);
  });

  it("sends one leave for removes that arrive together", async () => {
    await seed();
    outbound.mockImplementation(
      async () => new Response(null, { status: 204 }),
    );
    const headers = await asOperator();
    const path = `/api/platform/servers/${A}/remove`;
    await Promise.all([
      post(path, headers, named(A)),
      post(path, headers, named(A)),
      post(path, headers, named(A)),
    ]);
    expect(
      outbound.mock.calls.filter(([, init]) => init?.method === "DELETE"),
    ).toHaveLength(1);
    expect((await auditRows()).map((row) => row.action)).toEqual(["remove"]);
  });

  it("lists servers a page at a time, in the same order, and stops at the end", async () => {
    await runInDurableObject(directory(), (_, state) => {
      const gen = openGeneration(state.storage, 1000);
      recordPage(
        state.storage,
        gen,
        [
          { id: "100000000000000021", name: "beta", icon: null },
          { id: "100000000000000022", name: "Alpha", icon: null },
          { id: "100000000000000023", name: "gamma", icon: null },
          { id: "100000000000000024", name: "Alpha", icon: null },
          { id: "100000000000000025", name: "delta", icon: null },
          { id: "100000000000000026", name: "Echo", icon: null },
          { id: "100000000000000027", name: "zulu", icon: null },
        ],
        1000,
      );
      markRemoved(state.storage, "100000000000000023", 2000);
      const all = listServers(state.storage, null, 100);
      expect(all.servers.map((row) => row.name)).toEqual([
        "Alpha",
        "Alpha",
        "beta",
        "delta",
        "Echo",
        "zulu",
        "gamma",
      ]);
      expect(all.next).toBeNull();
      for (const limit of [1, 2, 3, 6, 7, 8]) {
        const seen: string[] = [];
        let after: string | null = null;
        let pages = 0;
        do {
          const page: ReturnType<typeof listServers> = listServers(
            state.storage,
            after,
            limit,
          );
          expect(page.servers.length).toBeLessThanOrEqual(limit);
          seen.push(...page.servers.map((row) => row.id));
          after = page.next;
          pages++;
        } while (after);
        expect(seen).toEqual(all.servers.map((row) => row.id));
        expect(pages).toBe(Math.ceil(7 / limit));
      }
      expect(() => listServers(state.storage, "nonsense", 3)).toThrow();
    });
  });

  it("pages the server list over the API", async () => {
    await seed();
    const headers = await asOperator();
    const first = (await (
      await get("/api/platform/servers?limit=1", headers)
    ).json()) as { servers: { id: string }[]; next: string | null };
    // The page size belongs to the server: a query cannot widen it.
    expect(first.servers.length).toBe(2);
    expect(first.next).toBeNull();
    expect(
      (await get("/api/platform/servers?after=nonsense", headers)).status,
    ).toBe(400);
  });

  it("queues failed posts and notices again, audited", async () => {
    await seed();
    const headers = await asOperator();
    const posts = await post(`/api/platform/servers/${A}/retry/posts`, headers);
    expect(await posts.json()).toEqual({ retried: 0 });
    const notices = await post(
      `/api/platform/servers/${A}/retry/notices`,
      headers,
    );
    expect(await notices.json()).toEqual({ retried: 0 });
    expect((await auditRows()).map((row) => row.action)).toEqual([
      "retry-posts",
      "retry-notices",
    ]);
  });

  it("forgets a player on request, audited, and refuses a missing or unknown one", async () => {
    await seed();
    const headers = await asOperator();
    const path = `/api/platform/servers/${A}/forget`;
    expectLogs("request_failed:input");
    const restore = useTeamModule(teamModule);
    try {
      const stored = () =>
        runInDurableObject(namespace().getByName(A), (_, state) =>
          state.storage.sql
            .exec("SELECT person_id FROM lineup_ratings")
            .toArray()
            .map((row) => row.person_id),
        );
      await runInDurableObject(namespace().getByName(A), (_, state) => {
        const sql = state.storage.sql;
        sql.exec(
          "INSERT INTO people (id, name) VALUES ('p1', 'P'), ('p2', 'Q')",
        );
        sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
        sql.exec(
          "INSERT INTO lineup_ratings (team_id, person_id, role, mu, n_eff) VALUES ('t1', 'p1', 'F', 0.1, 9), ('t1', 'p2', 'F', 0.1, 9)",
        );
      });
      const look = (await (await get(`${path}?person=p1`, headers)).json()) as {
        person: { counts: unknown[] };
      };
      expect(look.person.counts).toEqual([{ kind: "lineups", count: 1 }]);
      const shown = { personId: "p1", name: "P", counts: look.person.counts };
      for (const body of [
        {},
        { personId: 7 },
        { personId: "p1" },
        { ...shown, personId: "nobody" },
      ]) {
        expect((await post(path, headers, body)).status).toBe(400);
      }
      expect(await auditRows()).toEqual([]);
      expect(await stored()).toEqual(["p1", "p2"]);
      const wrong = await post(path, headers, { ...shown, name: "Q" });
      expect(wrong.status).toBe(400);
      expect(await wrong.json()).toMatchObject({ error: "Type their name." });
      const stale = await post(path, headers, { ...shown, counts: [] });
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({ code: "stale" });
      expect(await auditRows()).toEqual([]);
      expect(await stored()).toEqual(["p1", "p2"]);
      const response = await post(path, headers, shown);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        forgotten: true,
        person: { out: true, counts: [] },
      });
      expect(await auditRows()).toEqual([
        { operator_id: operator, action: "forget", guild_id: A },
      ]);
      expect(
        await rows<{ detail: string }>("SELECT detail FROM platform_audit"),
      ).toEqual([{ detail: null }]);
      expect(await stored()).toEqual(["p2"]);
      const again = await (await get(`${path}?person=p1`, headers)).json();
      expect(again).toMatchObject({ person: { out: true, counts: [] } });
    } finally {
      restore();
    }
  });

  it("takes an opponent's number out, audited without a name, in its own server alone", async () => {
    await seed();
    const headers = await asOperator();
    const path = `/api/platform/servers/${A}/forget-other`;
    expectLogs("request_failed:input");
    const restore = useTeamModule(teamModule);
    try {
      await runInDurableObject(namespace().getByName(B), (_, state) =>
        state.storage.sql.exec(
          "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Other')",
        ),
      );
      await runInDurableObject(namespace().getByName(A), (_, state) => {
        const sql = state.storage.sql;
        sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
        sql.exec(
          `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
            VALUES ('g1','t1',100,3700,'America/Los_Angeles','2030-01-01','02:00','Red','manual','final',1,1)`,
        );
        sql.exec(
          `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote)
            VALUES ('j1','t1','g1','f','own','game','p','complete',1,1,100,3700,'t1','red','Blue','Red','home','{}','{}')`,
        );
        sql.exec(
          "INSERT INTO hone_studies(team_id,source,home_color,away_color) VALUES ('t1','game-j1',1,6)",
        );
      });
      const marks = () =>
        runInDurableObject(namespace().getByName(A), (_, state) =>
          state.storage.sql
            .exec("SELECT film,number,color FROM hone_forgotten")
            .toArray(),
        );
      const listed = (await (await get(path, headers)).json()) as {
        teams: unknown;
      };
      expect(listed.teams).toEqual([
        {
          id: "t1",
          name: "Blue Team",
          games: [{ id: "g1", startsAt: 100, opponent: "Red" }],
        },
      ]);
      const body = { teamId: "t1", game: "g1", number: 12, typed: "12" };
      for (const wrong of [
        {},
        { ...body, typed: "1" },
        { ...body, number: "12" },
        { ...body, game: "nothing" },
        { ...body, teamId: "nobody" },
        { ...body, number: 100, typed: "100" },
      ])
        expect((await post(path, headers, wrong)).status).toBe(400);
      // Another server has a team of the same id, and reaches nothing here.
      const elsewhere = await post(
        `/api/platform/servers/${B}/forget-other`,
        headers,
        body,
      );
      expect(elsewhere.status).toBe(400);
      expect(await elsewhere.json()).toMatchObject({
        error: "Player not found.",
      });
      expect(await marks()).toEqual([]);
      expect(await auditRows()).toEqual([]);
      const response = await post(path, headers, body);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ done: true });
      expect(await marks()).toEqual([
        { film: "game-g1", number: 12, color: -1 },
      ]);
      expect(await auditRows()).toEqual([
        { operator_id: operator, action: "forget-other", guild_id: A },
      ]);
      expect(
        await rows<{ detail: string }>("SELECT detail FROM platform_audit"),
      ).toEqual([{ detail: null }]);
    } finally {
      restore();
    }
  });

  it("refuses a forget, and records nothing, where the server holds no lineup tables", async () => {
    await seed();
    const headers = await asOperator();
    expectLogs("request_failed:input");
    await runInDurableObject(namespace().getByName(A), (_, state) => {
      state.storage.sql.exec(
        "INSERT INTO people (id, name) VALUES ('p1', 'P')",
      );
      state.storage.sql.exec("DROP TABLE IF EXISTS lineup_dirty");
    });
    const response = await post(`/api/platform/servers/${A}/forget`, headers, {
      personId: "p1",
      name: "P",
      counts: [],
    });
    expect(response.status).toBe(400);
    expect(await auditRows()).toEqual([]);
  });

  it("finds two of one name apart, a joined record as the one that stayed, and records each search", async () => {
    await seed();
    const headers = await asOperator();
    const path = `/api/platform/servers/${A}/forget`;
    await runInDurableObject(namespace().getByName(A), (_, state) => {
      const sql = state.storage.sql;
      sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
      sql.exec(
        "INSERT INTO people (id, name, number, team_id, merged_into) VALUES ('p1', 'Sam Reed', '7', 't1', NULL), ('p2', 'Sam Reed', '19', NULL, NULL), ('p3', 'Sammy Old', '', NULL, 'p2')",
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id) VALUES ('100000000000000777', 'p1')",
      );
    });
    const find = async (word: string) =>
      (
        (await (
          await get(`${path}?find=${encodeURIComponent(word)}`, headers)
        ).json()) as { people: unknown[] }
      ).people;
    for (const word of ["", "s", "7 "]) expect(await find(word)).toEqual([]);
    expect(await find("sam reed")).toEqual(
      expect.arrayContaining([
        {
          id: "p1",
          name: "Sam Reed",
          number: "7",
          teams: ["Blue Team"],
          account: true,
        },
        {
          id: "p2",
          name: "Sam Reed",
          number: "19",
          teams: [],
          account: false,
        },
      ]),
    );
    expect(await find("Sammy")).toMatchObject([{ id: "p2" }]);
    expect(await find("100000000000000777")).toMatchObject([{ id: "p1" }]);
    expect(await find("100000000000000778")).toEqual([]);
    const look = await (await get(`${path}?person=p3`, headers)).json();
    expect(look).toMatchObject({
      person: { id: "p2", joined: ["Sammy Old"] },
    });
    const audited = await rows<{ action: string; detail: string | null }>(
      "SELECT action, detail FROM platform_audit",
    );
    expect(audited).toHaveLength(7);
    for (const row of audited) {
      expect(row.action).toBe("find-player");
      expect(row.detail || null).toBeNull();
    }
  });

  it("answers 404 for a deleted server without waking it, and refuses one whose deletion has begun", async () => {
    await seed();
    const headers = await asOperator();
    const gone = "100000000000000013";
    await runInDurableObject(directory(), (_, state) => {
      const gen = openGeneration(state.storage, 2000);
      recordPage(
        state.storage,
        gen,
        [{ id: gone, name: "Gone", icon: null }],
        2000,
      );
      state.storage.sql.exec(
        "UPDATE platform_servers SET deleted_at = 1 WHERE guild_id = ?",
        gone,
      );
    });
    const body = { personId: "p1", name: "P", counts: [] };
    for (const query of ["find=sam", "person=p1"])
      expect(
        (await get(`/api/platform/servers/${gone}/forget?${query}`, headers))
          .status,
      ).toBe(404);
    expect(
      (await post(`/api/platform/servers/${gone}/forget`, headers, body))
        .status,
    ).toBe(404);
    const woken = (await listDurableObjectIds(env.WORKSHOPS)).map(String);
    expect(woken).not.toContain(String(env.WORKSHOPS.idFromName(gone)));
    await runInDurableObject(namespace().getByName(A), (_, state) =>
      state.storage.kv.put("deletion", {
        since: 0,
        step: "files",
        files: 0,
        next: Number.MAX_SAFE_INTEGER,
      }),
    );
    expectLogs("request_failed:input");
    const path = `/api/platform/servers/${A}/forget`;
    for (const response of [
      await get(`${path}?find=sam`, headers),
      await get(`${path}?person=p1`, headers),
      await post(path, headers, body),
    ]) {
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: "This server’s records are being deleted.",
      });
    }
    expect(await auditRows()).toEqual([]);
  });
});

describe("the operator's read of who is on a team", () => {
  it("gives the operator differences and counts, and no name", async () => {
    await seed();
    const response = await get(
      `/api/platform/servers/${A}/people`,
      await asOperator(),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      differences: [],
      doubles: { likely: 0, twoAccounts: 0, twoLeaguePlayers: 0 },
    });
  });
});

describe("saying that missing servers are really gone", () => {
  it("is an operator's alone, and only for the pass that is waiting", async () => {
    await seed();
    await runInDurableObject(directory(), (_, state) =>
      state.storage.kv.put("departure-hold", { gen: 4, ids: [A, B] }),
    );
    const headers = await asOperator();
    const listed = await get("/api/platform/servers", headers);
    expect(await listed.json()).toMatchObject({
      held: { gen: 4, missing: ["Harbor Hockey", "North Shore"] },
    });
    const other = await cookie(admin);
    expect((await post("/api/platform/gone", other, { gen: 4 })).status).toBe(
      (await post("/api/nothing-here", other, { gen: 4 })).status,
    );
    const stale = await post("/api/platform/gone", headers, { gen: 3 });
    expect(stale.status).toBe(400);
    const taken = await post("/api/platform/gone", headers, { gen: 4 });
    expect(await taken.json()).toEqual({ ok: true });
    const { audit } = await (await get("/api/platform/audit", headers)).json<{
      audit: { action: string; guildId: string }[];
    }>();
    expect(
      audit.filter(({ action }) => action === "gone").map((row) => row.guildId),
    ).toEqual(expect.arrayContaining([A, B]));
  });
});
