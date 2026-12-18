import { env, runInDurableObject, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { issueSession } from "../src/accounts/session";
import {
  ACCESS_ERRORS,
  CANNOT_REMOVE,
  MAIL_REMOVED_SUBJECT,
} from "../src/copy";
import type { Env } from "../src/env";
import { fakeGuilds } from "./fakes/guilds";
import { fakeMail } from "./fakes/mail";
import { namespace } from "./helpers";
import { signedIn, type TestSession } from "./session";
import { outbound } from "./setup";

const origin = "https://sharpen.example";
const OP = "100000000000000900";
const P = "100000000000000041";
const ADMIN = "100000000000000901";
const GUILD = "100000000000000002";
const ADDRESS = "skater@example.com";

const one = async <T>(sql: string, ...binds: unknown[]) =>
  env.ACCOUNTS.prepare(sql)
    .bind(...binds)
    .first<T>();
const count = async (from: string, ...binds: unknown[]) =>
  (await one<{ n: number }>(`SELECT count(*) AS n FROM ${from}`, ...binds))?.n;
const removals = () =>
  count(`"account_events" WHERE "kind" = 'method-removed'`);

/** A person who also holds a verified email, with a session each method started. */
async function withEmail(id = P) {
  const person = await signedIn({ id, name: "skater" });
  await env.ACCOUNTS.prepare(
    `UPDATE "user" SET "email" = ?, "emailVerified" = 1 WHERE "id" = ?`,
  )
    .bind(ADDRESS, person.accountId)
    .run();
  await issueSession(env as Env, origin, person.accountId, undefined, "email");
  return person;
}
const remove = (
  s: Partial<TestSession> | null,
  id: string,
  body: unknown = { method: "email" },
  init: Partial<{ csrf: string; origin: string; type: string }> = {},
  path = `/api/platform/accounts/${id}/remove`,
) =>
  SELF.fetch(`${origin}${path}`, {
    method: "POST",
    headers: {
      ...(s?.cookie ? { Cookie: s.cookie } : {}),
      ...(s?.authorization ? { Authorization: s.authorization } : {}),
      Origin: init.origin ?? origin,
      "Content-Type": init.type ?? "application/json",
      "X-CSRF-Token": init.csrf ?? s?.csrf ?? "",
    },
    body:
      init.type === "application/x-www-form-urlencoded"
        ? "method=email"
        : JSON.stringify(body),
  });
const audit = () =>
  runInDurableObject(namespace().getByName("member-directory"), (_, state) =>
    state.storage.sql
      .exec("SELECT operator_id, action, guild_id FROM platform_audit")
      .toArray(),
  );
const emailOf = (id: string) =>
  one<{ email: string; emailVerified: number }>(
    `SELECT "email","emailVerified" FROM "user" WHERE "id" = ?`,
    id,
  );
const method = (id: string, kind: string) =>
  count(`session WHERE "userId" = ? AND "method" = ?`, id, kind);

beforeEach(() =>
  fakeGuilds(outbound, [
    {
      id: GUILD,
      roles: [{ id: "adm", permissions: "8" }],
      members: { [ADMIN]: ["adm"], [P]: [], [OP]: [] },
    },
  ]),
);

describe("operator remove", () => {
  it("two identical requests at once write one audit row and one event", async () => {
    const mail = fakeMail();
    const op = await signedIn({ id: OP, name: "boss" });
    const person = await withEmail();
    const body = { method: "email", requestId: "same-request" };
    const [first, second] = await Promise.all([
      remove(op, P, body),
      remove(op, P, body),
    ]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await removals()).toBe(1);
    expect(await audit()).toEqual([
      { operator_id: OP, action: "remove-method", guild_id: P },
    ]);
    expect((await emailOf(person.accountId))?.emailVerified).toBe(0);
    await vi.waitFor(() => expect(mail.sent).toHaveLength(1));
  });

  it("only an operator removes another person's method, and it is recorded once", async () => {
    const mail = fakeMail();
    const op = await signedIn({ id: OP, name: "boss" });
    const person = await withEmail();
    const admin = await signedIn({ id: ADMIN });
    const activity = await signedIn({ id: ADMIN }, { audience: "activity" });
    const demo = await signedIn({ id: "demo-1" }, { audience: "review" });
    // Everyone else answers as for a path nobody serves, and nothing changes.
    for (const s of [person, admin, activity, demo, null]) {
      const res = await remove(s, P);
      const base = await remove(s, P, undefined, {}, "/api/nothing-here");
      expect(res.status).toBe(base.status);
      expect(await res.text()).toBe(await base.text());
    }
    expect(await removals()).toBe(0);
    expect((await emailOf(person.accountId))?.emailVerified).toBe(1);

    const res = await remove(op, P);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ removed: true });
    expect(await emailOf(person.accountId)).toEqual({
      email: expect.stringMatching(/placeholder\.invalid$/),
      emailVerified: 0,
    });
    // The sessions the email started end; Discord's stays.
    expect(await method(person.accountId, "email")).toBe(0);
    expect(await count(`session WHERE "userId" = ?`, person.accountId)).toBe(1);
    expect(
      await one(
        `SELECT "guildId","actorAccountId","accountId","method" FROM "account_events" WHERE "kind" = 'method-removed'`,
      ),
    ).toEqual({
      guildId: null,
      actorAccountId: op.accountId,
      accountId: person.accountId,
      method: "email",
    });
    expect(await audit()).toEqual([
      { operator_id: OP, action: "remove-method", guild_id: P },
    ]);
    await vi.waitFor(() => expect(mail.sent).toHaveLength(1));
    expect(mail.sent[0]).toMatchObject({
      to: ADDRESS,
      subject: MAIL_REMOVED_SUBJECT,
    });

    // A retry changes and records nothing.
    const retry = await remove(op, P);
    expect(await retry.json()).toEqual({ removed: true });
    expect(await removals()).toBe(1);
    expect(await audit()).toHaveLength(1);
    expect(mail.sent).toHaveLength(1);
  });

  it("never removes Discord or the last method, and takes only a registry id", async () => {
    const op = await signedIn({ id: OP });
    const person = await withEmail();
    for (const body of [{ method: "discord" }]) {
      const res = await remove(op, P, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: CANNOT_REMOVE });
    }
    // Apple is a registry id the person does not hold: nothing to take off.
    expect((await remove(op, P, { method: "apple" })).status).toBe(200);
    expect((await remove(op, P, { method: "other" })).status).toBe(400);
    expect((await remove(op, P, {})).status).toBe(403);
    expect((await remove(op, P, { method: "email", extra: 1 })).status).toBe(
      403,
    );
    expect((await remove(op, "100000000000000999")).status).toBe(404);
    expect((await emailOf(person.accountId))?.emailVerified).toBe(1);
    expect(await removals()).toBe(0);
    expect(await audit()).toEqual([]);
    // A person with only Discord has no email to remove.
    const bare = await signedIn({ id: "100000000000000042" });
    const none = await remove(op, "100000000000000042");
    expect(await none.json()).toEqual({ removed: true });
    expect(await removals()).toBe(0);
    expect(await audit()).toEqual([]);
    expect(bare.accountId).toBeTruthy();
  });

  it("an operator's remove needs the operator's token", async () => {
    const mail = fakeMail();
    const op = await signedIn({ id: OP });
    const person = await withEmail();
    for (const res of await Promise.all([
      remove(op, P, undefined, { csrf: "no" }),
      remove(op, P, undefined, { origin: "https://evil.example" }),
      remove(op, P, undefined, { type: "application/x-www-form-urlencoded" }),
    ])) {
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: ACCESS_ERRORS.stale });
    }
    expect((await emailOf(person.accountId))?.emailVerified).toBe(1);
    expect(await removals()).toBe(0);
    expect(mail.sent).toHaveLength(0);
  });

  it("a remove that cannot be audited does not happen", async () => {
    const op = await signedIn({ id: OP });
    const person = await withEmail();
    await runInDurableObject(
      namespace().getByName("member-directory"),
      (_, state) => {
        state.storage.sql.exec("DROP TABLE platform_audit");
      },
    );
    expect((await remove(op, P)).status).toBe(503);
    expect((await emailOf(person.accountId))?.emailVerified).toBe(1);
    expect(await removals()).toBe(0);
  });

  it("reads the removal as the person's row in the audit", async () => {
    fakeMail();
    const op = await signedIn({ id: OP });
    await withEmail();
    await remove(op, P);
    const read = await SELF.fetch(`${origin}/api/platform/audit`, {
      headers: { Cookie: op.cookie },
    });
    const { audit: rows } = await read.json<{
      audit: Record<string, unknown>[];
    }>();
    expect(rows[0]).toMatchObject({
      action: "remove-method",
      operatorId: OP,
      guildId: null,
      accountId: P,
      name: "skater",
    });
  });
});

describe("server administrator", () => {
  it("a server administrator sees Email without the address and has no Remove", async () => {
    const admin = await signedIn({ id: ADMIN });
    const person = await withEmail();
    const read = await SELF.fetch(
      `${origin}/api/people/account?guild=${GUILD}&id=${P}`,
      { headers: { Cookie: admin.cookie } },
    );
    const text = await read.text();
    expect(JSON.parse(text)).toEqual({
      csrf: admin.csrf,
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
          { id: "email", label: "Email", removable: true },
        ],
        signedIn: true,
      },
    });
    expect(text).not.toContain("@");
    const write = await SELF.fetch(
      `${origin}/api/people/account/remove?guild=${GUILD}`,
      {
        method: "POST",
        headers: {
          Cookie: admin.cookie,
          Origin: origin,
          "Content-Type": "application/json",
          "X-CSRF-Token": admin.csrf,
        },
        body: JSON.stringify({ id: P, method: "email" }),
      },
    );
    expect(write.status).toBe(404);
    expect((await emailOf(person.accountId))?.emailVerified).toBe(1);
    expect(await removals()).toBe(0);
  });
});
