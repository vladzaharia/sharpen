import { env, runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { ACCOUNT_SEARCH_LIMIT } from "../src/accounts/directory";
import { REVIEW_USER } from "../src/review/club";
import { namespace } from "./helpers";
import { signedIn, type TestSession } from "./session";

const origin = "https://sharpen.example";
const OP = "100000000000000900";
const P = "100000000000000041";
const ADMIN = "100000000000000901";

const one = async <T>(sql: string, ...binds: unknown[]) =>
  env.ACCOUNTS.prepare(sql)
    .bind(...binds)
    .first<T>();
const count = async (from: string, ...binds: unknown[]) =>
  (await one<{ n: number }>(`SELECT count(*) AS n FROM ${from}`, ...binds))?.n;
const events = () => count(`"account_events"`);

const get = (s: Partial<TestSession> | null, path: string) =>
  SELF.fetch(`${origin}${path}`, {
    headers: {
      ...(s?.cookie ? { Cookie: s.cookie } : {}),
      ...(s?.authorization ? { Authorization: s.authorization } : {}),
    },
  });
const post = (
  s: Partial<TestSession> | null,
  path: string,
  body: unknown = {},
  extra: Record<string, string> = {},
) =>
  SELF.fetch(`${origin}${path}`, {
    method: "POST",
    headers: {
      ...(s?.cookie ? { Cookie: s.cookie } : {}),
      ...(s?.authorization ? { Authorization: s.authorization } : {}),
      Origin: origin,
      "Content-Type": "application/json",
      "X-CSRF-Token": s?.csrf ?? "",
      ...extra,
    },
    body: JSON.stringify(body),
  });
const signOut = (s: TestSession, id = P, body: unknown = {}) =>
  post(s, `/api/platform/accounts/${id}/sign-out`, body);
const search = async (s: TestSession, q: string) =>
  (await get(s, `/api/platform/accounts?q=${encodeURIComponent(q)}`)).json<{
    accounts: { discordId: string; name: string }[];
  }>();
/** What an unknown path answers: the ordinary response every refused request must equal. */
const unknown = (
  s: Partial<TestSession> | null,
  path: string,
  write: boolean,
) =>
  write
    ? post(s, "/api/nothing-here")
    : get(s, path.startsWith("/api") ? "/api/nothing-here" : "/nothing-here");
const sameAsUnknown = async (
  res: Response,
  s: Partial<TestSession> | null,
  path: string,
  write = false,
) => {
  const base = await unknown(s, path, write);
  expect(res.status).toBe(base.status);
  expect(await res.clone().text()).toBe(await base.text());
};
const audit = () =>
  runInDurableObject(namespace().getByName("member-directory"), (_, state) =>
    state.storage.sql
      .exec("SELECT operator_id, action, guild_id FROM platform_audit")
      .toArray(),
  );
const live = (id: string) => count(`session WHERE "userId" = ?`, id);

describe("platform accounts", () => {
  it("an operator signs anyone out everywhere and the record names no server", async () => {
    const op = await signedIn({ id: OP, name: "boss" });
    const p = await signedIn({ id: P, name: "skater" });
    const list = await (await get(op, "/api/platform/accounts?q=ska")).json();
    expect(list).toEqual({
      csrf: op.csrf,
      accounts: [{ discordId: P, name: "skater" }],
    });
    const read = await (await get(op, `/api/platform/accounts/${P}`)).json();
    expect(read).toEqual({
      csrf: op.csrf,
      account: {
        discordId: P,
        name: "skater",
        methods: [
          {
            id: "discord",
            label: "Discord",
            identity: "skater",
            removable: false,
          },
        ],
        signedIn: true,
      },
    });
    expect(await (await signOut(op)).json()).toEqual({ signedOut: true });
    expect(await live(p.accountId)).toBe(0);
    expect(
      await one(
        `SELECT "guildId", "actorAccountId", "kind" FROM "account_events"`,
      ),
    ).toEqual({
      guildId: null,
      actorAccountId: op.accountId,
      kind: "signed-out-everywhere",
    });
  });

  it("a sign-out is audited like the other operator actions", async () => {
    const op = await signedIn({ id: OP });
    await signedIn({ id: P });
    await signOut(op);
    expect(await audit()).toEqual([
      { operator_id: OP, action: "sign-out-everywhere", guild_id: P },
    ]);
  });

  it("reads a sign-out as an account row with the person's name, never a server", async () => {
    const op = await signedIn({ id: OP });
    await signedIn({ id: P });
    await signOut(op);
    const read = await get(op, "/api/platform/audit");
    const { audit: rows } = await read.json<{
      audit: Record<string, unknown>[];
    }>();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "sign-out-everywhere",
      operatorId: OP,
      guildId: null,
      accountId: P,
      name: expect.any(String),
    });
    expect(rows[0]?.name).not.toBeNull();
  });

  it("a sign-out that cannot be audited does not happen", async () => {
    const op = await signedIn({ id: OP });
    const target = await signedIn({ id: P });
    await runInDurableObject(
      namespace().getByName("member-directory"),
      (_, state) => {
        state.storage.sql.exec("DROP TABLE platform_audit");
      },
    );
    const res = await signOut(op);
    expect(res.status).toBe(503);
    expect(await live(target.accountId)).toBe(1);
    expect(await events()).toBe(0);
  });

  it("a signed-in person who is not an operator is refused as an unknown path, exactly like a signed-out request", async () => {
    const person = await signedIn({ id: ADMIN });
    const target = await signedIn({ id: P });
    const paths = [
      "/platform/accounts",
      "/api/platform/accounts",
      `/api/platform/accounts/${P}`,
    ];
    for (const path of paths) {
      const out = await get(null, path);
      const inn = await get(person, path);
      await sameAsUnknown(out, null, path);
      await sameAsUnknown(inn, person, path);
    }
    const out = await post(null, `/api/platform/accounts/${P}/sign-out`);
    const inn = await signOut(person);
    await sameAsUnknown(out, null, "", true);
    await sameAsUnknown(inn, person, "", true);
    expect(await live(target.accountId)).toBe(1);
    expect(await events()).toBe(0);
  });

  it("an operator's Activity bearer or demo session is refused", async () => {
    const target = await signedIn({ id: P });
    const bearer = await signedIn({ id: OP }, { audience: "activity" });
    const demo = await signedIn({ id: REVIEW_USER }, { audience: "review" });
    for (const s of [bearer, demo]) {
      for (const path of [
        "/api/platform/accounts",
        `/api/platform/accounts/${P}`,
      ])
        await sameAsUnknown(await get(s, path), s, path);
      await sameAsUnknown(await signOut(s), s, "", true);
    }
    expect(await live(target.accountId)).toBe(1);
    expect(await events()).toBe(0);
  });

  it("a write without the operator's token or from a foreign origin is refused and changes nothing", async () => {
    const op = await signedIn({ id: OP });
    const target = await signedIn({ id: P });
    const path = `/api/platform/accounts/${P}/sign-out`;
    const refused = [
      await post({ ...op, csrf: "wrong" }, path),
      await post({ ...op, csrf: "" }, path),
      await post(op, path, {}, { Origin: "https://evil.example" }),
      await post(op, path, {}, { "Content-Type": "text/plain" }),
      await SELF.fetch(`${origin}${path}`, {
        method: "POST",
        headers: {
          Cookie: op.cookie,
          Origin: origin,
          "Content-Type": "application/x-www-form-urlencoded",
          "X-CSRF-Token": op.csrf,
        },
        body: "a=b",
      }),
    ];
    for (const r of refused) expect(r.status).toBe(403);
    expect(await live(target.accountId)).toBe(1);
    expect(await events()).toBe(0);
  });

  it("search input with wildcards, quotes, NUL or too many characters neither errors nor matches everything", async () => {
    const op = await signedIn({ id: OP, name: "operator" });
    await signedIn({ id: P, name: "skater" });
    for (const q of [
      "%",
      "_",
      "\\",
      "'",
      `"`,
      "' OR 1=1 --",
      "\0",
      "s%",
      "sk_ter",
    ]) {
      const res = await get(
        op,
        `/api/platform/accounts?q=${encodeURIComponent(q)}`,
      );
      expect(res.status, JSON.stringify(q)).toBe(200);
      expect(
        (await res.json<{ accounts: unknown[] }>()).accounts,
        JSON.stringify(q),
      ).toEqual([]);
    }
    const long = await get(op, `/api/platform/accounts?q=${"a".repeat(101)}`);
    expect(long.status).toBe(400);
    expect(await long.json()).toEqual({
      error: "Search with fewer characters.",
    });
    expect(
      (await get(op, `/api/platform/accounts?q=${"a".repeat(100)}`)).status,
    ).toBe(200);
    expect((await search(op, "skater")).accounts).toHaveLength(1);
  });

  it("a result is capped at the search limit", async () => {
    const op = await signedIn({ id: OP });
    for (let i = 0; i < ACCOUNT_SEARCH_LIMIT + 5; i++)
      await signedIn({
        id: `1000000000001${String(i).padStart(5, "0")}`,
        name: `pal${i}`,
      });
    expect((await search(op, "pal")).accounts).toHaveLength(
      ACCOUNT_SEARCH_LIMIT,
    );
    expect((await search(op, "")).accounts).toHaveLength(ACCOUNT_SEARCH_LIMIT);
  });

  it("a demo account is never listed or reachable", async () => {
    const op = await signedIn({ id: OP });
    const demo = await signedIn(
      { id: REVIEW_USER, name: "Demo skater" },
      { audience: "review" },
    );
    for (const q of ["", "demo", "Demo skater", REVIEW_USER])
      expect(
        (await search(op, q)).accounts.map((a) => a.discordId),
      ).not.toContain(REVIEW_USER);
    expect(
      (await get(op, `/api/platform/accounts/${REVIEW_USER}`)).status,
    ).toBe(404);
    expect((await signOut(op, REVIEW_USER)).status).toBe(404);
    expect(await live(demo.accountId)).toBe(1);
    expect(await events()).toBe(0);
  });

  it("an account that never signed in is 404", async () => {
    const op = await signedIn({ id: OP });
    expect((await get(op, `/api/platform/accounts/${P}`)).status).toBe(404);
    expect((await signOut(op)).status).toBe(404);
    expect(await events()).toBe(0);
  });

  it("a retried sign out records once", async () => {
    const op = await signedIn({ id: OP });
    await signedIn({ id: P });
    await signedIn({ id: P });
    const body = { requestId: "retry-1" };
    expect(await (await signOut(op, P, body)).json()).toEqual({
      signedOut: true,
    });
    expect(await (await signOut(op, P, body)).json()).toEqual({
      signedOut: true,
    });
    expect(await events()).toBe(1);
  });

  it("a body other than {} or a short requestId is refused", async () => {
    const op = await signedIn({ id: OP });
    const target = await signedIn({ id: P });
    for (const body of [
      { id: P },
      { requestId: "x".repeat(65) },
      { requestId: 5 },
      [],
    ])
      expect((await signOut(op, P, body)).status).toBe(403);
    expect(await live(target.accountId)).toBe(1);
  });

  it("responses carry no email, token, hash or session id", async () => {
    const op = await signedIn({ id: OP });
    const p = await signedIn({ id: P, name: "skater" });
    const seen = [
      await (await get(op, "/api/platform/accounts?q=ska")).text(),
      await (await get(op, `/api/platform/accounts/${P}`)).text(),
      await (await signOut(op)).text(),
    ].join("\n");
    expect(seen).not.toMatch(/@/);
    expect(seen).not.toMatch(/password|token|hash|"email"/i);
    expect(seen).not.toContain(p.key);
    expect(seen).not.toContain(p.accountId);
    expect(seen).not.toContain(p.cookie.split("=")[1] as string);
  });
});
