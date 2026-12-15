import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_ADMIN_ONLY, ACCOUNT_NOT_IN_SERVER } from "../src/copy";
import { originOf } from "../src/hosts";
import { fakeGuilds } from "./fakes/guilds";
import { signedIn, type TestSession } from "./session";
import { expectLogs, outbound } from "./setup";

const origin = "https://sharpen.example";
const A = "100000000000000002";
const B = "100000000000000012";
const ADMIN = "100000000000000061";
const PA = "100000000000000062";
const PB = "100000000000000063";
const MGR = "100000000000000064";
const GHOST = "100000000000000065";
const SHARPENER = "100000000000000066";
const NOBODY = "100000000000000067";
const MS = "100000000000000068";
const OPERATOR = "100000000000000900";

const read = (s: TestSession, guild: string, id: string, base = origin) =>
  SELF.fetch(`${base}/api/people/account?guild=${guild}&id=${id}`, {
    headers: { Cookie: s.cookie },
  });
const signOut = (
  s: TestSession,
  guild: string,
  id: string,
  init: Partial<{ csrf: string; origin: string; type: string }> = {},
) =>
  SELF.fetch(`${origin}/api/people/account/sign-out?guild=${guild}`, {
    method: "POST",
    headers: {
      Cookie: s.cookie,
      Origin: init.origin ?? origin,
      "Content-Type": init.type ?? "application/json",
      "X-CSRF-Token": init.csrf ?? s.csrf,
    },
    body: JSON.stringify({ id }),
  });
const count = async (from: string, ...binds: string[]) =>
  (
    await env.ACCOUNTS.prepare(`SELECT count(*) AS n FROM ${from}`)
      .bind(...binds)
      .first<{ n: number }>()
  )?.n;
const sessions = (s: TestSession) =>
  count(`session WHERE "userId" = ?`, s.accountId);

/** The sign-in helper makes the user only; sign-in through Discord also leaves this linked account row. */
const linkDiscord = (s: TestSession) =>
  env.ACCOUNTS.prepare(
    `INSERT INTO "account" ("id","accountId","providerId","userId","createdAt","updatedAt") VALUES (?1,?2,'discord',?3,?4,?4)`,
  )
    .bind(crypto.randomUUID(), "unused", s.accountId, new Date().toISOString())
    .run();

beforeEach(() =>
  fakeGuilds(outbound, [
    {
      id: A,
      roles: [
        { id: "adm", permissions: "8" },
        { id: "mgr", permissions: "0" },
        { id: "shp", permissions: "0" },
        { id: "ms", permissions: "32" },
      ],
      members: {
        [ADMIN]: ["adm"],
        [PA]: [],
        [MGR]: ["mgr"],
        [SHARPENER]: ["shp"],
        [GHOST]: [],
        [MS]: ["ms"],
        [OPERATOR]: [],
      },
    },
    { id: B, members: { [ADMIN]: [], [PB]: [] } },
  ]),
);

describe("administrator reach", () => {
  it("an administrator acts only on members of a server they administer", async () => {
    const admin = await signedIn({ id: ADMIN });
    const pa = await signedIn({ id: PA, name: "skater" });
    const pb = await signedIn({ id: PB });
    await linkDiscord(pa);
    expect((await read(admin, A, PB)).status).toBe(404);
    expect((await signOut(admin, A, PB)).status).toBe(404);
    expect((await signOut(admin, B, PB)).status).toBe(403);
    expect(await sessions(pb)).toBe(1);
    expect(await (await read(admin, A, PA)).json()).toEqual({
      csrf: admin.csrf,
      account: {
        discordId: PA,
        name: "skater",
        methods: [{ id: "discord", label: "Discord", identity: "skater" }],
        signedIn: true,
      },
    });
    expect(await (await signOut(admin, A, PA)).json()).toEqual({
      signedOut: true,
    });
    expect(await sessions(pa)).toBe(0);
    expect(
      await env.ACCOUNTS.prepare(
        `SELECT "guildId", "actorAccountId" FROM "account_events"`,
      ).first(),
    ).toEqual({ guildId: A, actorAccountId: admin.accountId });
  });

  it("a person in another server answers the same as a person who does not exist", async () => {
    const admin = await signedIn({ id: ADMIN });
    await signedIn({ id: PB });
    const elsewhere = await read(admin, A, PB);
    const missing = await read(admin, A, NOBODY);
    expect(elsewhere.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(await elsewhere.json()).toEqual(await missing.json());
    const a = await signOut(admin, A, PB);
    const b = await signOut(admin, A, NOBODY);
    expect(a.status).toBe(b.status);
    expect(await a.json()).toEqual(await b.json());
    expect(await count("account_events")).toBe(0);
  });

  it("a demo account is never found", async () => {
    const admin = await signedIn({ id: ADMIN });
    const demo = await signedIn({ id: "demo-1" }, { audience: "review" });
    await env.ACCOUNTS.prepare(
      `UPDATE "user" SET "discordId" = ? WHERE "id" = ?`,
    )
      .bind(PA, demo.accountId)
      .run();
    expect(await (await read(admin, A, PA)).json()).toEqual({
      csrf: admin.csrf,
      account: null,
    });
    expect((await signOut(admin, A, PA)).status).toBe(404);
    expect(await sessions(demo)).toBe(1);
    expect(await count("account_events")).toBe(0);
  });
});

describe("who may act", () => {
  it("a manager, sharpener, captain or member who is not an administrator is refused", async () => {
    const pa = await signedIn({ id: PA });
    expect(await sessions(pa)).toBe(1);
    for (const id of [MGR, SHARPENER, PA, GHOST]) {
      const who = id === PA ? pa : await signedIn({ id });
      for (const response of [
        await read(who, A, PA),
        await signOut(who, A, PA),
      ]) {
        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({ error: ACCOUNT_ADMIN_ONLY });
      }
    }
    expect(await sessions(pa)).toBe(1);
    expect(await count("account_events")).toBe(0);
  });

  it("an Activity bearer and a demo session are refused", async () => {
    const pa = await signedIn({ id: PA });
    const bearer = await signedIn({ id: ADMIN }, { audience: "activity" });
    const authorization = bearer.authorization as string;
    expect(
      (
        await SELF.fetch(`${origin}/api/people/account?guild=${A}&id=${PA}`, {
          headers: { Authorization: authorization },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await SELF.fetch(`${origin}/api/people/account/sign-out?guild=${A}`, {
          method: "POST",
          headers: {
            Authorization: authorization,
            Origin: origin,
            "Content-Type": "application/json",
            "X-CSRF-Token": bearer.csrf,
          },
          body: JSON.stringify({ id: PA }),
        })
      ).status,
    ).toBe(401);
    const demo = await signedIn({ id: "demo-1" }, { audience: "review" });
    expect((await read(demo, A, PA)).status).toBe(401);
    expect((await signOut(demo, A, PA)).status).toBe(401);
    expect(await sessions(pa)).toBe(1);
    expect(await count("account_events")).toBe(0);
  });
});

describe("writes", () => {
  it("a missing or wrong token, a foreign Origin and a form body are refused and change nothing", async () => {
    const admin = await signedIn({ id: ADMIN });
    const pa = await signedIn({ id: PA });
    expect((await signOut(admin, A, PA, { csrf: "x".repeat(43) })).status).toBe(
      403,
    );
    expect((await signOut(admin, A, PA, { csrf: "" })).status).toBe(403);
    expect(
      (await signOut(admin, A, PA, { origin: "https://evil.example" })).status,
    ).toBe(403);
    expect(
      (
        await signOut(admin, A, PA, {
          type: "application/x-www-form-urlencoded",
        })
      ).status,
    ).toBe(403);
    const noHeader = await SELF.fetch(
      `${origin}/api/people/account/sign-out?guild=${A}`,
      {
        method: "POST",
        headers: {
          Cookie: admin.cookie,
          Origin: origin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id: PA }),
      },
    );
    expect(noHeader.status).toBe(403);
    const extra = await SELF.fetch(
      `${origin}/api/people/account/sign-out?guild=${A}`,
      {
        method: "POST",
        headers: {
          Cookie: admin.cookie,
          Origin: origin,
          "Content-Type": "application/json",
          "X-CSRF-Token": admin.csrf,
        },
        body: JSON.stringify({ id: PA, method: "discord" }),
      },
    );
    expect(extra.status).toBe(403);
    expect(await sessions(pa)).toBe(1);
    expect(await count("account_events")).toBe(0);
  });

  it("a session reads at most ten times a minute", async () => {
    const admin = await signedIn({ id: ADMIN });
    for (let n = 0; n < 10; n++)
      expect((await read(admin, A, PA)).status).toBe(200);
    expect((await read(admin, A, PA)).status).toBe(429);
    vi.setSystemTime(Date.now() + 61_000);
    expect((await read(admin, A, PA)).status).toBe(200);
  });

  it("a GET never changes anything", async () => {
    const admin = await signedIn({ id: ADMIN });
    const pa = await signedIn({ id: PA });
    for (const path of [
      `/api/people/account?guild=${A}&id=${PA}`,
      `/api/people/account/sign-out?guild=${A}&id=${PA}`,
    ])
      await SELF.fetch(`${origin}${path}`, {
        headers: { Cookie: admin.cookie },
      });
    expect(await sessions(pa)).toBe(1);
    expect(await count("account_events")).toBe(0);
  });

  it("nothing adds or removes a method", async () => {
    const admin = await signedIn({ id: ADMIN });
    const pa = await signedIn({ id: PA });
    for (const path of [
      "/api/people/account/add",
      "/api/people/account/link",
      "/api/people/account/remove",
      "/api/people/account/methods",
    ]) {
      expect(
        (
          await SELF.fetch(`${origin}${path}?guild=${A}`, {
            method: "POST",
            headers: {
              Cookie: admin.cookie,
              Origin: origin,
              "Content-Type": "application/json",
              "X-CSRF-Token": admin.csrf,
            },
            body: JSON.stringify({ id: PA, method: "discord" }),
          })
        ).status,
      ).toBe(404);
    }
    for (const path of [
      "/auth/link-social",
      "/auth/unlink-account",
      "/auth/list-accounts",
    ])
      expect(
        (
          await SELF.fetch(`https://auth.sharpen.here${path}`, {
            method: "POST",
            headers: {
              Cookie: admin.cookie,
              Origin: "https://auth.sharpen.here",
              "Content-Type": "application/json",
            },
            body: "{}",
          })
        ).status,
      ).toBe(404);
    expect(await sessions(pa)).toBe(1);
    expect(await count("account_events")).toBe(0);
  });
});

describe("sign out everywhere", () => {
  it("ends every session, records once with who, where and when, and a retry records nothing", async () => {
    const admin = await signedIn({ id: ADMIN });
    const pa = await signedIn({ id: PA });
    await signedIn({ id: PA });
    await signedIn({ id: PA }, { audience: "activity" });
    expect(await sessions(pa)).toBe(3);
    const before = Date.now();
    expect((await signOut(admin, A, PA)).status).toBe(200);
    expect(await sessions(pa)).toBe(0);
    expect((await signOut(admin, A, PA)).status).toBe(200);
    const { results } = await env.ACCOUNTS.prepare(
      `SELECT * FROM "account_events"`,
    ).all<Record<string, string | null>>();
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      accountId: pa.accountId,
      actorAccountId: admin.accountId,
      kind: "signed-out-everywhere",
      guildId: A,
    });
    expect(Date.parse(results[0]?.createdAt as string)).toBeGreaterThanOrEqual(
      before - 1000,
    );
    expect(await sessions(admin)).toBe(1);
  });

  it("the acting administrator can sign themself out and their next write is refused", async () => {
    const admin = await signedIn({ id: ADMIN });
    expect((await signOut(admin, A, ADMIN)).status).toBe(200);
    expect(await sessions(admin)).toBe(0);
    expect((await signOut(admin, A, ADMIN)).status).toBe(401);
    expect(await count("account_events")).toBe(1);
  });

  it("a platform operator is not signed out by a server administrator", async () => {
    const admin = await signedIn({ id: ADMIN });
    const operator = await signedIn({ id: OPERATOR });
    expect((await signOut(admin, A, OPERATOR)).status).toBe(403);
    expect(await sessions(operator)).toBe(1);
    expect(await count("account_events")).toBe(0);
  });

  it("only an administrator signs out an administrator", async () => {
    const admin = await signedIn({ id: ADMIN });
    const manager = await signedIn({ id: MS });
    expect((await signOut(manager, A, ADMIN)).status).toBe(403);
    expect(await sessions(admin)).toBe(1);
    expect((await signOut(admin, A, MS)).status).toBe(200);
    expect(await sessions(manager)).toBe(0);
  });

  it("one sign-out per administrator and person every ten minutes", async () => {
    const admin = await signedIn({ id: ADMIN });
    const other = await signedIn({ id: MS });
    const pa = await signedIn({ id: PA });
    expect((await signOut(admin, A, PA)).status).toBe(200);
    await signedIn({ id: PA });
    const again = await signOut(admin, A, PA);
    expect(again.status).toBe(429);
    expect(again.headers.get("Retry-After")).toBeTruthy();
    expect(await sessions(pa)).toBe(1);
    expect((await signOut(other, A, PA)).status).toBe(200);
    vi.setSystemTime(Date.now() + 10 * 60_000 + 1000);
    const later = await signedIn({ id: PA });
    expect((await signOut(admin, A, PA)).status).toBe(200);
    expect(await sessions(later)).toBe(0);
  });

  it("a database failure is not reported as Discord being unavailable", async () => {
    const admin = await signedIn({ id: ADMIN });
    await signedIn({ id: PA });
    await env.ACCOUNTS.prepare(
      `ALTER TABLE "account_events" RENAME TO "account_events_off"`,
    ).run();
    expectLogs("request_failed:internal");
    const response = await signOut(admin, A, PA);
    expect(response.status).not.toBe(503);
    expect(response.status).toBeGreaterThanOrEqual(500);
  });

  it("a response never carries an email address, token or session id", async () => {
    const admin = await signedIn({ id: ADMIN });
    const pa = await signedIn({ id: PA, name: "skater" });
    const bodies = [
      await (await read(admin, A, PA)).text(),
      await (await signOut(admin, A, PA)).text(),
    ];
    for (const text of bodies) {
      expect(text).not.toMatch(/@/);
      expect(text).not.toContain(pa.key);
      expect(text).not.toContain(pa.accountId);
      expect(text).not.toContain(pa.cookie.split("=")[1] as string);
      expect(text).not.toMatch(/token|email|sessionId/i);
    }
  });

  it("a member who never signed in has no account to show", async () => {
    const admin = await signedIn({ id: ADMIN });
    expect(await (await read(admin, A, GHOST)).json()).toEqual({
      csrf: admin.csrf,
      account: null,
    });
    const response = await signOut(admin, A, GHOST);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: ACCOUNT_NOT_IN_SERVER });
    expect(await count("account_events")).toBe(0);
  });

  it("Discord being unavailable refuses without changing anything", async () => {
    const admin = await signedIn({ id: ADMIN });
    const pa = await signedIn({ id: PA });
    const answer = outbound.getMockImplementation() as typeof fetch;
    outbound.mockImplementation(async (input, init) =>
      String(input).includes(`/members/${PA}`)
        ? Response.json({ message: "down" }, { status: 500 })
        : answer(input, init),
    );
    const response = await signOut(admin, A, PA);
    expect(response.status).toBe(503);
    expect(await sessions(pa)).toBe(1);
    expect(await count("account_events")).toBe(0);
  });
});

describe("hosts", () => {
  it("answers on the host that serves the person view, and on the admin host rejects an unknown path", async () => {
    const admin = await signedIn({ id: ADMIN });
    await signedIn({ id: PA, name: "skater" });
    const adminOrigin = originOf("https://sharpen.here", "admin");
    const response = await read(admin, A, PA, adminOrigin);
    expect(response.status).toBe(200);
    expect(
      ((await response.json()) as { account: { discordId: string } }).account
        .discordId,
    ).toBe(PA);
    const other = await SELF.fetch(
      `${adminOrigin}/api/people/account/nope?guild=${A}`,
      {
        headers: { Cookie: admin.cookie },
      },
    );
    expect(other.status).toBe(404);
  });
});
