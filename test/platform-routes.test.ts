import { env, runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { signCookie } from "../src/auth";
import {
  openGeneration,
  recordPage,
  recordSummary,
} from "../src/core/platform";
import type { Env } from "../src/env";
import {
  platformOperators,
  platformRoute,
  requirePlatformOperator,
} from "../src/platform-routes";
import { namespace } from "./helpers";
import { expectLogs, outbound } from "./setup";

const secret = "test-session-secret-at-least-32-characters";
const operator = "100000000000000900";
const admin = "100000000000000901";
const A = "100000000000000011";
const B = "100000000000000012";
const csrf = "operator-csrf-token";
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
const server = (id: string) =>
  rows<{ removed_at: number | null; suspended_at: number | null }>(
    "SELECT removed_at, suspended_at FROM platform_servers WHERE guild_id = ?",
    id,
  ).then((found) => found[0]);

const session = async (id: string, extra: object = {}) =>
  signCookie(
    { id, name: "Someone", csrf, expires: Date.now() + 600000, ...extra },
    secret,
  );
const cookie = async (id: string) => ({
  Cookie: `sharpen_session=${await session(id)}`,
});
const asOperator = () => cookie(operator);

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
  "/api/platform/servers",
  "/api/platform/audit",
  `/api/platform/servers/${A}`,
];
const pagePaths = ["/platform", "/platform/audit", `/platform/servers/${A}`];

describe("platform routes answer only operators", () => {
  const visitors = async () =>
    [
      ["a signed-out visitor", {}],
      ["a server admin", await cookie(admin)],
      [
        "an Activity token of an operator",
        {
          Authorization: `Bearer ${await session(operator, { audience: "activity" })}`,
        },
      ],
      [
        "an Activity token beside an operator's cookie",
        {
          ...(await asOperator()),
          Authorization: `Bearer ${await session(operator, { audience: "activity" })}`,
        },
      ],
      ["a forged cookie", { Cookie: "sharpen_session=forged.value" }],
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

  it("answers 404 on every API path and method, before it looks at the origin or the token", async () => {
    await seed();
    for (const [, headers] of await visitors()) {
      for (const path of apiPaths) {
        const response = await get(path, headers);
        expect(response.status).toBe(404);
        expect(await response.json()).toEqual({ error: "Not found." });
      }
      for (const action of ["suspend", "resume", "remove", "retry/posts"]) {
        // A valid origin and token do not change the answer; nor does a missing one.
        for (const write of [
          await post(`/api/platform/servers/${A}/${action}`, headers),
          await SELF.fetch(`${origin}/api/platform/servers/${A}/${action}`, {
            method: "POST",
            headers,
          }),
        ]) {
          expect(write.status).toBe(404);
          expect(await write.json()).toEqual({ error: "Not found." });
        }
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
    const gone = await platformRoute(await request(), withOperators(admin));
    expect(gone?.status).toBe(404);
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
    expect((await get("/api/platform/servers", headers)).status).toBe(404);
    expect((await get("/platform", headers)).status).toBe(404);
  });
});

describe("an operator's pages and API", () => {
  it("serves the app at the platform pages and nowhere else under them", async () => {
    const headers = await asOperator();
    for (const path of pagePaths) {
      const response = await get(path, headers);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("<title>Sharpen</title>");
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
      "server",
    ]);
    expect(detail.league).toEqual({ sent: 0, budget: expect.any(Number) });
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
        error: "Invalid request origin or CSRF token.",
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
    const named = {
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
          named,
          decoys,
        )
      ).json(),
    ).toEqual({ suspended: true });
    expect((await server(A))?.suspended_at).toBeGreaterThan(0);
    expect(
      await (await post(`${base}/resume`, headers, named, decoys)).json(),
    ).toEqual({ suspended: false });
    expect((await server(A))?.suspended_at).toBeNull();
    expect(await auditRows()).toEqual([
      { operator_id: operator, action: "suspend", guild_id: A },
      { operator_id: operator, action: "resume", guild_id: A },
    ]);
    // A decoy does not make a server admin an operator either.
    expect(
      (
        await get(`/api/platform/servers?operator=${admin}`, {
          ...(await cookie(admin)),
          ...decoys,
        })
      ).status,
    ).toBe(404);
  });

  it("refuses a server the directory does not list, and writes nothing", async () => {
    await seed();
    const headers = await asOperator();
    for (const action of ["suspend", "remove", "retry/posts"]) {
      const response = await post(
        `/api/platform/servers/100000000000000077/${action}`,
        headers,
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
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "Couldn’t remove Sharpen from this server.",
    });
    expect((await server(A))?.removed_at).toBeNull();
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
    );
    expect(await response.json()).toEqual({ removed: true });
    expect((await server(B))?.removed_at).toBeGreaterThan(0);
  });

  it("lists the audit with operator ids and server names only", async () => {
    await seed();
    const headers = await asOperator();
    await post(`/api/platform/servers/${B}/suspend`, headers);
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
        name: "Harbor Hockey",
      },
    ]);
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
});
