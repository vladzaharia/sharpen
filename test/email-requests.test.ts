import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { accountsContext } from "../src/accounts";
import { clearEnded } from "../src/accounts/cleanup";
import {
  addressKey,
  askToAdd,
  askToSignIn,
  CODE_ATTEMPTS,
  EMAIL_BROWSER_COOKIE,
  fromBrowser,
  networkOf,
  normalEmail,
  peekLink,
  siteOf,
  takeCode,
  takeLink,
  takeRequest,
} from "../src/accounts/email";
import { removeMethod } from "../src/accounts/remove";
import {
  MAIL_ADD_SUBJECT,
  MAIL_NOT_LINKED_SUBJECT,
  MAIL_SIGN_IN_SUBJECT,
} from "../src/copy";
import type { Env } from "../src/env";
import { fakeMail, type SentMail } from "./fakes/mail";
import { expectNoSecrets } from "./logs";
import { expectLogs } from "./setup";

const testEnv = env as Env;
const origin = "https://auth.sharpen.here";
const appOrigin = "https://stride.sharpen.here";
const B = "b".repeat(43);
const C = "c".repeat(43);
const IP = "203.0.113.1";
const MINUTE = 60_000;
const DAY = 86_400_000;

let nextDiscordId = 100000000000000100n;
async function personWithEmail(
  email: string,
  options: {
    verified?: boolean;
    kind?: "person" | "demo";
    disabled?: boolean;
  } = {},
) {
  const { internalAdapter } = await accountsContext(testEnv, origin);
  const discordId = String(nextDiscordId++);
  const user = await internalAdapter.createUser(
    {
      name: "Skater",
      email,
      emailVerified: options.verified ?? true,
      discordId,
      kind: "person",
    },
    { method: "oauth", oauth: { providerId: "discord" } },
  );
  if (options.kind === "demo")
    await testEnv.ACCOUNTS.prepare(
      `UPDATE "user" SET "kind" = 'demo', "discordId" = NULL WHERE "id" = ?`,
    )
      .bind(user.id)
      .run();
  if (options.disabled)
    await testEnv.ACCOUNTS.prepare(
      `UPDATE "user" SET "disabledAt" = ? WHERE "id" = ?`,
    )
      .bind(new Date().toISOString(), user.id)
      .run();
  return { accountId: user.id };
}

async function ask(
  address: string,
  options: {
    ip?: string;
    browser?: string;
    native?: boolean;
    next?: string;
  } = {},
) {
  const ctx = createExecutionContext();
  const result = await askToSignIn(testEnv, ctx, {
    address,
    ip: options.ip ?? IP,
    browser: options.browser ?? B,
    native: options.native ?? false,
    next: options.next ?? "/apps/player",
    origin,
  });
  await waitOnExecutionContext(ctx);
  return result;
}

async function add(address: string, accountId: string, ip = IP) {
  const ctx = createExecutionContext();
  const result = await askToAdd(testEnv, ctx, {
    address,
    ip,
    accountId,
    origin: appOrigin,
  });
  await waitOnExecutionContext(ctx);
  return result;
}

function idOf(result: { id: string } | { limited: true }): string {
  if (!("id" in result)) throw new Error("limited");
  return result.id;
}

function fromMail(mail: SentMail | undefined) {
  const code = /Your code is (\d{8})\./.exec(mail?.text ?? "")?.[1];
  const token = /\?token=([A-Za-z0-9]{43})$/m.exec(mail?.text ?? "")?.[1];
  if (!token) throw new Error("no link in the mail");
  return { code: code as string, token };
}

/** Another eight digits than the right ones. */
const wrong = (code: string, n = 1) =>
  String((Number(code) + n) % 1_000_000).padStart(6, "0");

const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

const count = async (table: string) =>
  (
    await testEnv.ACCOUNTS.prepare(
      `SELECT count(*) AS n FROM "${table}"`,
    ).first<{ n: number }>()
  )?.n;

const rowOf = (id: string) =>
  testEnv.ACCOUNTS.prepare(`SELECT * FROM "email_requests" WHERE "id" = ?`)
    .bind(id)
    .first<Record<string, unknown>>();

describe("normalEmail", () => {
  it("trims, lower-cases and composes an address, and refuses what is not one or is ours", () => {
    expect(normalEmail("  P.Skater@Example.COM ")).toBe("p.skater@example.com");
    expect(normalEmail("René@example.com")).toBe("rené@example.com");
    expect(normalEmail("p+rink@mail.example.co.uk")).toBe(
      "p+rink@mail.example.co.uk",
    );
    for (const refused of [
      undefined,
      null,
      42,
      ["p@example.com"],
      "",
      "p",
      "p@",
      "@example.com",
      "p@example",
      "p@@example.com",
      "p q@example.com",
      "p@exa mple.com",
      "p@-example.com",
      "p@example..com",
      `${"a".repeat(65)}@example.com`,
      `p@${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(60)}.com`,
      "100000000000000041@discord.placeholder.invalid",
      "x@apple.placeholder.invalid",
      "signin@sharpen.here",
      "p@Mail.Sharpen.Here",
    ])
      expect(normalEmail(refused), String(refused)).toBeNull();
  });

  it("keys an address and its plus aliases alike, and never by the address itself", async () => {
    const key = await addressKey(testEnv, "p@example.com");
    expect(await addressKey(testEnv, "p+rink@example.com")).toBe(key);
    expect(await addressKey(testEnv, "p+a+b@example.com")).toBe(key);
    expect(await addressKey(testEnv, "q@example.com")).not.toBe(key);
    expect(await addressKey(testEnv, "p@example.org")).not.toBe(key);
    expect(key).not.toContain("example");
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe("limit keys", () => {
  it("keys Gmail by one mailbox, ignoring dots, plus tags and the googlemail name, and no other domain", async () => {
    const key = await addressKey(testEnv, "ab@gmail.com");
    for (const same of [
      "a.b@gmail.com",
      "a.b+rink@gmail.com",
      "a..b@gmail.com",
      "ab@googlemail.com",
      "a.b+x@googlemail.com",
    ])
      expect(await addressKey(testEnv, same), same).toBe(key);
    for (const other of ["a.b@example.com", "ab@gmail.org", "abc@gmail.com"])
      expect(await addressKey(testEnv, other), other).not.toBe(key);
    // Another domain keeps its dots.
    expect(await addressKey(testEnv, "a.b@example.com")).not.toBe(
      await addressKey(testEnv, "ab@example.com"),
    );
    // Only the key forgets the dots; the stored address is the one typed.
    fakeMail();
    const id = idOf(await ask("a.b@gmail.com"));
    expect((await rowOf(id))?.address).toBe("a.b@gmail.com");
    for (const alias of ["ab@gmail.com", "a.b+1@gmail.com"])
      expect(await ask(alias), alias).toEqual({ id: expect.any(String) });
    expect(await ask("a.b+2@googlemail.com")).toEqual({ limited: true });
  });

  it("takes an IPv6 address as its /64 and an IPv4 address whole", () => {
    expect(networkOf("203.0.113.1")).toBe("203.0.113.1");
    expect(networkOf("::ffff:203.0.113.1")).toBe("203.0.113.1");
    const net = "2001:0db8:0001:0002::/64";
    for (const same of [
      "2001:db8:1:2::1",
      "2001:0DB8:0001:0002:ffff:ffff:ffff:ffff",
      "2001:db8:1:2:3:4:5:6",
      "2001:db8:1:2::",
    ])
      expect(networkOf(same), same).toBe(net);
    for (const other of ["2001:db8:1:3::1", "2001:db8:2:2::1", "::1"])
      expect(networkOf(other), other).not.toBe(net);
    expect(networkOf("unknown")).toBe("unknown");
  });

  it("puts an IPv6 address in its /48 and an IPv4 address in none", () => {
    expect(siteOf("2001:DB8:a:b:c::1")).toBe("2001:0db8:000a::/48");
    expect(siteOf("2001:db8:a:ffff::")).toBe("2001:0db8:000a::/48");
    for (const ip of ["203.0.113.9", "::ffff:203.0.113.9", "unknown", ""])
      expect(siteOf(ip)).toBeNull();
  });

  it("one IPv6 /64 shares the IP limit however many addresses it rotates through", async () => {
    fakeMail();
    for (let n = 0; n < 20; n++)
      expect(
        await ask(`rot${n}@rink.example`, { ip: `2001:db8:1:2::${n + 1}` }),
      ).toEqual({ id: expect.any(String) });
    expect(
      await ask("rot20@rink.example", { ip: "2001:db8:1:2:dead:beef::1" }),
    ).toEqual({ limited: true });
    expect(await ask("rot20@rink.example", { ip: "2001:db8:1:3::1" })).toEqual({
      id: expect.any(String),
    });
  });

  it("one network sends at most 100 a day, well under the service's 1,000", async () => {
    const mail = fakeMail();
    const net = (n: number) => `2001:db8:9:9::${n + 1}`;
    for (let round = 0; round < 5; round++) {
      for (let n = 0; n < 20; n++)
        expect(
          await ask(`day${round}x${n}@rink.example`, {
            ip: net(round * 20 + n),
          }),
        ).toEqual({ id: expect.any(String) });
      later(11 * MINUTE);
    }
    expect(await ask("day-more@rink.example", { ip: net(500) })).toEqual({
      limited: true,
    });
    // Another network is unaffected, and so is the same one a day on.
    expect(await ask("day-more@rink.example", { ip: "198.51.100.3" })).toEqual({
      id: expect.any(String),
    });
    later(DAY);
    expect(await ask("day-more@rink.example", { ip: net(500) })).toEqual({
      id: expect.any(String),
    });
    expect(mail.sent).toHaveLength(102);
  });

  it("removing an email keeps the IP, address and account counts its requests made", async () => {
    fakeMail();
    const shared = "198.51.100.40";
    const actor = { accountId: "actor", guildId: null };
    for (let who = 0; who < 4; who++) {
      const p = await personWithEmail(`mine${who}@example.com`);
      const { internalAdapter } = await accountsContext(testEnv, origin);
      await internalAdapter.linkAccount({
        userId: p.accountId,
        providerId: "discord",
        accountId: `1000000000000009${who}`,
      });
      for (let n = 0; n < 5; n++)
        expect(
          await add(`cycle${who}x${n}@add.example`, p.accountId, shared),
        ).toEqual({ id: expect.any(String) });
      const ctx = createExecutionContext();
      expect(await removeMethod(testEnv, ctx, p, "email", actor)).toEqual({
        removed: true,
      });
      await waitOnExecutionContext(ctx);
      // Voided: nothing left to spend or mail, only the counts.
      expect(
        (
          await testEnv.ACCOUNTS.prepare(
            `SELECT count(*) AS n FROM "email_requests" WHERE "accountId" = ? AND "usedAt" IS NOT NULL AND "address" IS NULL`,
          )
            .bind(p.accountId)
            .first<{ n: number }>()
        )?.n,
      ).toBe(5);
    }
    // The shared IP made 20 asks in the last ten minutes; the removals did not forget them.
    expect(await ask("fresh@rink.example", { ip: shared })).toEqual({
      limited: true,
    });
    // An address asked three times stays full across removals too.
    expect(await ask("fresh@rink.example", { ip: "198.51.100.41" })).toEqual({
      id: expect.any(String),
    });
  });

  it("deleting an account takes its email requests with it", async () => {
    fakeMail();
    const p = await personWithEmail("gone@example.com");
    expect(await add("new@add.example", p.accountId)).toEqual({
      id: expect.any(String),
    });
    const rows = () =>
      testEnv.ACCOUNTS.prepare(
        `SELECT count(*) AS n FROM "email_requests" WHERE "accountId" = ?`,
      )
        .bind(p.accountId)
        .first<{ n: number }>();
    expect((await rows())?.n).toBe(1);
    await testEnv.ACCOUNTS.prepare(`DELETE FROM "user" WHERE "id" = ?`)
      .bind(p.accountId)
      .run();
    expect((await rows())?.n).toBe(0);
  });
});

describe("email requests", () => {
  it("a code or link works once, for 10 minutes, and a request dies after five wrong codes", async () => {
    const mail = fakeMail();
    const known = await personWithEmail("p@example.com");

    const id = idOf(await ask("P@Example.com"));
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]?.to).toBe("p@example.com");
    expect(mail.sent[0]?.subject).toBe(MAIL_SIGN_IN_SUBJECT);
    const { code, token } = fromMail(mail.sent[0]);
    expect(code).toMatch(/^\d{8}$/);
    expect(mail.sent[0]?.text).toContain(
      `https://auth.sharpen.here/auth/email?token=${token}`,
    );
    expect(
      await takeCode(testEnv, { id, code, bound: { browser: B } }),
    ).toEqual({
      request: {
        id,
        purpose: "sign-in",
        accountId: known.accountId,
        address: null,
        browserKey: expect.stringMatching(/^[a-f0-9]{64}$/),
        native: false,
        next: "/apps/player",
        expiresAt: Date.now() + 600_000,
      },
    });
    expect(
      await takeCode(testEnv, { id, code, bound: { browser: B } }),
    ).toEqual({ error: "expired" });
    // Spent by the code.
    expect(
      await takeLink(testEnv, { token, bound: { browser: B } }),
    ).toBeNull();
    expect(await peekLink(testEnv, token)).toBeNull();

    // Five wrong codes end a request; the right one after them is too late.
    const second = idOf(await ask("p@example.com"));
    const two = fromMail(mail.sent[1]);
    for (let n = 1; n <= CODE_ATTEMPTS; n++)
      expect(
        await takeCode(testEnv, {
          id: second,
          code: wrong(two.code, n),
          bound: { browser: B },
        }),
      ).toEqual({ error: n === CODE_ATTEMPTS ? "tries" : "wrong" });
    expect(
      await takeCode(testEnv, {
        id: second,
        code: two.code,
        bound: { browser: B },
      }),
    ).toEqual({ error: "expired" });
    expect(
      await takeLink(testEnv, { token: two.token, bound: { browser: B } }),
    ).toBeNull();
    expect((await rowOf(second))?.attempts).toBe(CODE_ATTEMPTS);

    // Ten minutes, and not a moment more.
    const third = idOf(await ask("p@example.com"));
    const three = fromMail(mail.sent[2]);
    expect(await peekLink(testEnv, three.token)).toMatchObject({
      id: third,
      purpose: "sign-in",
    });
    later(600_001);
    expect(
      await takeCode(testEnv, {
        id: third,
        code: three.code,
        bound: { browser: B },
      }),
    ).toEqual({ error: "expired" });
    expect(
      await takeLink(testEnv, { token: three.token, bound: { browser: B } }),
    ).toBeNull();
    expect(await peekLink(testEnv, three.token)).toBeNull();

    // Another browser: its code is wrong and counts, its link spends nothing.
    later(15 * MINUTE);
    const fourth = idOf(await ask("p@example.com"));
    const four = fromMail(mail.sent[3]);
    expect(
      await takeCode(testEnv, {
        id: fourth,
        code: four.code,
        bound: { browser: C },
      }),
    ).toEqual({ error: "wrong" });
    expect((await rowOf(fourth))?.attempts).toBe(1);
    expect(
      await takeLink(testEnv, { token: four.token, bound: { browser: C } }),
    ).toBeNull();
    // A sign-in request is never spent by the account binding an add uses.
    expect(
      await takeLink(testEnv, {
        token: four.token,
        bound: { accountId: known.accountId },
      }),
    ).toBeNull();
    expect(
      await takeCode(testEnv, {
        id: fourth,
        code: four.code,
        bound: { accountId: known.accountId },
      }),
    ).toEqual({ error: "wrong" });
    expect(
      await takeLink(testEnv, { token: four.token, bound: { browser: B } }),
    ).toMatchObject({ id: fourth, accountId: known.accountId });
    expect(
      await takeLink(testEnv, { token: four.token, bound: { browser: B } }),
    ).toBeNull();
    expect(
      await takeCode(testEnv, {
        id: fourth,
        code: four.code,
        bound: { browser: B },
      }),
    ).toEqual({ error: "expired" });
  });

  it("two attempts at once spend a code or a link only once", async () => {
    const mail = fakeMail();
    await personWithEmail("race@example.com");
    const take = (id: string, code: string) =>
      takeCode(testEnv, { id, code, bound: { browser: B } });

    const first = idOf(await ask("race@example.com"));
    const one = fromMail(mail.sent[0]);
    const codes = await Promise.all(
      [1, 2, 3, 4].map(() => take(first, one.code)),
    );
    expect(codes.filter((r) => "request" in r)).toHaveLength(1);
    expect(
      codes.filter((r) => "error" in r && r.error === "expired"),
    ).toHaveLength(3);

    const second = idOf(await ask("race@example.com"));
    const two = fromMail(mail.sent[1]);
    const links = await Promise.all(
      [1, 2, 3, 4].map(() =>
        takeLink(testEnv, { token: two.token, bound: { browser: B } }),
      ),
    );
    expect(links.filter(Boolean)).toHaveLength(1);
    expect(await take(second, two.code), "the link spent the request").toEqual({
      error: "expired",
    });

    const third = idOf(await ask("race@example.com"));
    const three = fromMail(mail.sent[2]);
    const both = await Promise.all([
      take(third, three.code),
      takeLink(testEnv, { token: three.token, bound: { browser: B } }),
      take(third, three.code),
      takeLink(testEnv, { token: three.token, bound: { browser: B } }),
    ]);
    expect(both.filter((r) => r !== null && !("error" in r))).toHaveLength(1);

    // Wrong codes at once never count past the fifth.
    later(15 * MINUTE);
    const fourth = idOf(await ask("race@example.com"));
    const four = fromMail(mail.sent[3]);
    const guesses = await Promise.all(
      [1, 2, 3, 4, 5, 6, 7, 8].map((n) => take(fourth, wrong(four.code, n))),
    );
    const told = (error: string) =>
      guesses.filter((r) => "error" in r && r.error === error);
    expect(told("wrong")).toHaveLength(CODE_ATTEMPTS - 1);
    expect(told("tries")).toHaveLength(1);
    expect((await rowOf(fourth))?.attempts).toBe(CODE_ATTEMPTS);
    expect(await take(fourth, four.code)).toEqual({ error: "expired" });
  });

  it("a sign-in for an address no person has verified creates nothing and sends the not-linked mail", async () => {
    const mail = fakeMail();
    await personWithEmail("unverified@example.com", { verified: false });
    await personWithEmail("demo@example.com", { kind: "demo" });
    await personWithEmail("gone@example.com", { disabled: true });
    const users = await count("user");
    const accounts = await count("account");

    for (const address of [
      "nobody@example.com",
      "unverified@example.com",
      "demo@example.com",
      "gone@example.com",
    ]) {
      const before = mail.sent.length;
      const id = idOf(await ask(address));
      expect(mail.sent.length - before, address).toBe(1);
      const sent = mail.sent[before];
      expect(sent?.to).toBe(address);
      expect(sent?.subject).toBe(MAIL_NOT_LINKED_SUBJECT);
      expect(sent?.text).not.toMatch(/\d{8}/);
      const { token } = fromMail(sent);
      expect(sent?.text).toContain(
        `https://auth.sharpen.here/auth/email?token=${token}`,
      );
      expect(await peekLink(testEnv, token)).toMatchObject({
        id,
        purpose: "not-linked",
        accountId: null,
        address,
        next: "/apps/player",
      });
      for (const code of ["00000000", "12345678", "99999999"])
        expect(
          await takeCode(testEnv, { id, code, bound: { browser: B } }),
          address,
        ).toEqual({ error: "wrong" });
      // A not-linked link is never spent as a sign-in.
      expect(
        await takeLink(testEnv, { token, bound: { browser: B } }),
      ).toBeNull();
    }
    expect(await count("user")).toBe(users);
    expect(await count("account")).toBe(accounts);
    expect(await count("session")).toBe(0);
  });

  it("a not-linked request is taken once, in the browser that asked, before it expires", async () => {
    const mail = fakeMail();
    const id = idOf(await ask("new@example.com", { next: "/apps/gameday" }));
    const { token } = fromMail(mail.sent[0]);
    const peeked = await peekLink(testEnv, token);
    expect(peeked && (await fromBrowser(peeked, B))).toBe(true);
    expect(peeked && (await fromBrowser(peeked, C))).toBe(false);
    expect(peeked && (await fromBrowser(peeked, undefined))).toBe(false);
    expect(peeked && (await fromBrowser(peeked, ""))).toBe(false);

    expect(
      await takeRequest(testEnv, { id, browser: C, purpose: "not-linked" }),
    ).toBeNull();
    const taken = await Promise.all([
      takeRequest(testEnv, { id, browser: B, purpose: "not-linked" }),
      takeRequest(testEnv, { id, browser: B, purpose: "not-linked" }),
    ]);
    expect(taken.filter(Boolean)).toHaveLength(1);
    expect(taken.find(Boolean)).toMatchObject({
      id,
      purpose: "not-linked",
      address: "new@example.com",
      next: "/apps/gameday",
    });
    expect(await peekLink(testEnv, token)).toBeNull();

    const late = idOf(await ask("new@example.com"));
    later(600_001);
    expect(
      await takeRequest(testEnv, {
        id: late,
        browser: B,
        purpose: "not-linked",
      }),
    ).toBeNull();

    // A sign-in request is never taken as a not-linked one.
    later(15 * MINUTE);
    await personWithEmail("known@example.com");
    const signIn = idOf(await ask("known@example.com"));
    expect(
      await takeRequest(testEnv, {
        id: signIn,
        browser: B,
        purpose: "not-linked",
      }),
    ).toBeNull();
  });

  it("an add request is spent only by the account that asked, whether or not another account has the address", async () => {
    const mail = fakeMail();
    const asker = await personWithEmail("asker@example.com");
    const other = await personWithEmail("taken@example.com");

    const free = idOf(await add("Free@Example.com", asker.accountId));
    const taken = idOf(await add("taken@example.com", asker.accountId));
    expect(mail.sent.map((m) => [m.to, m.subject])).toEqual([
      ["free@example.com", MAIL_ADD_SUBJECT],
      ["taken@example.com", MAIL_ADD_SUBJECT],
    ]);
    const one = fromMail(mail.sent[0]);
    const two = fromMail(mail.sent[1]);
    expect(mail.sent[0]?.text).toContain(
      `https://auth.sharpen.here/auth/email/add?token=${one.token}`,
    );
    expect(await rowOf(free)).toMatchObject({ browserKey: null, native: 0 });

    // Another account, or a browser binding, is a wrong code and spends nothing.
    expect(
      await takeCode(testEnv, {
        id: free,
        code: one.code,
        bound: { accountId: other.accountId },
      }),
    ).toEqual({ error: "wrong" });
    expect(
      await takeCode(testEnv, {
        id: free,
        code: one.code,
        bound: { browser: B },
      }),
    ).toEqual({ error: "wrong" });
    expect(
      await takeLink(testEnv, {
        token: one.token,
        bound: { accountId: other.accountId },
      }),
    ).toBeNull();
    expect(
      await takeCode(testEnv, {
        id: free,
        code: one.code,
        bound: { accountId: asker.accountId },
      }),
    ).toEqual({
      request: expect.objectContaining({
        id: free,
        purpose: "add",
        accountId: asker.accountId,
        address: "free@example.com",
      }),
    });
    expect(
      await takeLink(testEnv, {
        token: two.token,
        bound: { accountId: asker.accountId },
      }),
    ).toMatchObject({
      id: taken,
      purpose: "add",
      address: "taken@example.com",
    });
  });

  it("an address and its plus aliases, an IP, an account and the whole service each have a send limit", async () => {
    const mail = fakeMail();
    const sent = () => mail.sent.length;

    // An address: 3 in 15 minutes, counting its plus aliases.
    for (const alias of ["p@x.example", "p+1@x.example", "P+2@X.example"])
      expect(await ask(alias), alias).toEqual({ id: expect.any(String) });
    expect(await ask("p+3@x.example")).toEqual({ limited: true });
    expect(
      await add(
        "p+4@x.example",
        (await personWithEmail("a@y.example")).accountId,
      ),
    ).toEqual({
      limited: true,
    });
    expect(sent()).toBe(3);
    // …and 10 in 24 hours.
    for (let round = 0; round < 2; round++) {
      later(15 * MINUTE);
      for (let n = 0; n < 3; n++)
        expect(await ask(`p+r${round}n${n}@x.example`)).toEqual({
          id: expect.any(String),
        });
      expect(await ask("p@x.example")).toEqual({ limited: true });
    }
    later(15 * MINUTE);
    expect(await ask("p@x.example")).toEqual({ id: expect.any(String) });
    later(15 * MINUTE);
    expect(await ask("p@x.example")).toEqual({ limited: true });
    expect(sent()).toBe(10);
    later(DAY - 45 * MINUTE);
    expect(await ask("p@x.example")).toEqual({ id: expect.any(String) });
    expect(sent()).toBe(11);

    // An IP: 20 in 10 minutes, whatever the address.
    const rink = "198.51.100.7";
    for (let n = 0; n < 20; n++)
      expect(await ask(`skater${n}@rink.example`, { ip: rink })).toEqual({
        id: expect.any(String),
      });
    expect(await ask("skater20@rink.example", { ip: rink })).toEqual({
      limited: true,
    });
    expect(await ask("skater20@rink.example", { ip: "198.51.100.70" })).toEqual(
      {
        id: expect.any(String),
      },
    );
    expect(sent()).toBe(32);

    // An IP: 30 wrong codes in 10 minutes.
    later(15 * MINUTE);
    const guesser = "198.51.100.8";
    const asked: string[] = [];
    for (let n = 0; n < 6; n++)
      asked.push(idOf(await ask(`guess${n}@g.example`, { ip: guesser })));
    for (const [i, id] of asked.entries())
      for (let n = 0; n < (i === 5 ? 4 : 5); n++)
        await takeCode(testEnv, { id, code: "abcdef", bound: { browser: B } });
    expect(await ask("guess6@g.example", { ip: guesser })).toEqual({
      id: expect.any(String),
    });
    await takeCode(testEnv, {
      id: asked[5] as string,
      code: "abcdef",
      bound: { browser: B },
    });
    expect(await ask("guess7@g.example", { ip: guesser })).toEqual({
      limited: true,
    });
    later(10 * MINUTE);
    expect(await ask("guess7@g.example", { ip: guesser })).toEqual({
      id: expect.any(String),
    });

    // An account: 5 adds in 24 hours.
    later(15 * MINUTE);
    const adder = await personWithEmail("adder@example.com");
    for (let n = 0; n < 5; n++)
      expect(await add(`new${n}@add.example`, adder.accountId)).toEqual({
        id: expect.any(String),
      });
    expect(await add("new5@add.example", adder.accountId)).toEqual({
      limited: true,
    });
    const another = await personWithEmail("another@example.com");
    expect(await add("new5@add.example", another.accountId)).toEqual({
      id: expect.any(String),
    });
  });

  it("the whole service sends at most 1,000 a day to people who asked to sign in or add", async () => {
    const mail = fakeMail();
    const now = new Date().toISOString();
    await testEnv.ACCOUNTS.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 999)
       INSERT INTO "email_requests" ("id","purpose","addressKey","address","accountId","ipKey","browserKey","codeHash","linkHash","native","next","attempts","createdAt","expiresAt")
       SELECT 'seed-' || i, 'sign-in', 'address-' || i, NULL, NULL, 'ip-' || i, NULL, 'code', 'link-' || i, 0, '/', 0, ?1, ?1 FROM n`,
    )
      .bind(now)
      .run();
    await personWithEmail("one@example.com");
    await personWithEmail("two@example.com");
    expect(await ask("one@example.com")).toEqual({ id: expect.any(String) });
    // A known and an unknown address are told the same once it is spent.
    for (const address of ["two@example.com", "nobody@example.com"])
      expect(await ask(address, { ip: "192.0.2.9" })).toEqual({
        limited: true,
      });
    expect(mail.sent).toHaveLength(1);
    later(DAY);
    expect(await ask("two@example.com", { ip: "192.0.2.9" })).toEqual({
      id: expect.any(String),
    });
  });

  it("mail to addresses no account uses stops at 200 a day, and sign-ins and adds go on", async () => {
    const mail = fakeMail();
    const now = new Date().toISOString();
    await testEnv.ACCOUNTS.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1199)
       INSERT INTO "email_requests" ("id","purpose","addressKey","address","accountId","ipKey","browserKey","codeHash","linkHash","native","next","attempts","createdAt","expiresAt")
       SELECT 'seed-' || i, 'not-linked', 'address-' || i, NULL, NULL, 'ip-' || i, NULL, 'code', 'link-' || i, 0, '/', 0, CASE WHEN i < 200 THEN ?1 ELSE ?2 END, ?1 FROM n`,
    )
      .bind(now, new Date(Date.now() - 2 * DAY).toISOString())
      .run();
    const known = await personWithEmail("known@example.com");
    const last = idOf(await ask("last@example.com"));
    expect(mail.sent).toHaveLength(1);
    const unsent = idOf(await ask("unsent@example.com"));
    expect(mail.sent).toHaveLength(1);
    // The unsent ask is stored like any other, so what follows it is the same.
    const shape = async (id: string) => Object.keys((await rowOf(id)) ?? {});
    expect(await shape(unsent)).toEqual(await shape(last));
    expect(await rowOf(unsent)).toMatchObject({ purpose: "not-linked" });
    expect(
      await takeCode(testEnv, {
        id: unsent,
        code: "00000000",
        bound: { browser: B },
      }),
    ).toEqual({ error: "wrong" });
    expect(await ask("known@example.com")).toEqual({ id: expect.any(String) });
    expect(await add("extra@example.com", known.accountId)).toEqual({
      id: expect.any(String),
    });
    expect(mail.sent).toHaveLength(3);
  });

  it("asks for unknown addresses never use the share sign-ins need", async () => {
    fakeMail();
    const now = new Date().toISOString();
    await testEnv.ACCOUNTS.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1100)
       INSERT INTO "email_requests" ("id","purpose","addressKey","address","accountId","ipKey","browserKey","codeHash","linkHash","native","next","attempts","createdAt","expiresAt")
       SELECT 'seed-' || i, 'not-linked', 'address-' || i, NULL, NULL, 'ip-' || i, NULL, 'code', 'link-' || i, 0, '/', 0, ?1, ?1 FROM n`,
    )
      .bind(now)
      .run();
    await personWithEmail("known@example.com");
    for (const address of ["known@example.com", "nobody@example.com"])
      expect(await ask(address)).toEqual({ id: expect.any(String) });
  });

  it("one IPv6 /48 sends at most 300 a day, however many /64s it uses", async () => {
    fakeMail();
    const from = (site: string, n: number) =>
      ask(`p${n}@${site}.example.com`, {
        ip: `2001:db8:${site}:${Math.floor(n / 15).toString(16)}::1`,
      });
    for (let n = 0; n < 300; n++)
      expect(await from("a", n)).toEqual({ id: expect.any(String) });
    expect(await from("a", 300)).toEqual({ limited: true });
    expect(await from("b", 300)).toEqual({ id: expect.any(String) });
    expect(await ask("four@example.com")).toEqual({ id: expect.any(String) });
  });

  it("a request keeps only hashes of its code, link, browser and IP", async () => {
    const mail = fakeMail();
    await personWithEmail("p@example.com");
    const signIn = idOf(await ask("p@example.com"));
    const notLinked = idOf(await ask("q@example.com"));
    const { code, token } = fromMail(mail.sent[0]);
    const other = fromMail(mail.sent[1]);
    const rows = JSON.stringify([await rowOf(signIn), await rowOf(notLinked)]);
    for (const secret of [code, token, other.token, B, IP, "p@example.com"])
      expect(rows).not.toContain(secret);
    expect(await rowOf(notLinked)).toMatchObject({ address: "q@example.com" });
    expect(EMAIL_BROWSER_COOKIE).toBe("__Host-sharpen_email");
  });

  it("refuses an address that is not normal, or a browser nonce that is not one", async () => {
    fakeMail();
    await expect(ask("x@discord.placeholder.invalid")).rejects.toThrow();
    await expect(ask("p@example.com", { browser: "" })).rejects.toThrow();
    await expect(ask("p@example.com", { browser: "short" })).rejects.toThrow();
    expect(await count("email_requests")).toBe(0);
  });

  it("no log line carries an address, code or token", async () => {
    expectLogs("mail_failed");
    const mail = fakeMail();
    const person = await personWithEmail("secret@example.com");
    const id = idOf(await ask("secret@example.com"));
    const { code, token } = fromMail(mail.sent[0]);
    await takeCode(testEnv, { id, code: wrong(code), bound: { browser: C } });
    await takeLink(testEnv, { token, bound: { browser: C } });
    await peekLink(testEnv, token);
    await takeCode(testEnv, { id, code, bound: { browser: B } });
    const unknown = idOf(await ask("unknown-secret@example.com"));
    const notLinked = fromMail(mail.sent[1]);
    await takeRequest(testEnv, {
      id: unknown,
      browser: B,
      purpose: "not-linked",
    });
    const added = idOf(await add("added-secret@example.com", person.accountId));
    const adding = fromMail(mail.sent[2]);
    await takeCode(testEnv, {
      id: added,
      code: adding.code,
      bound: { accountId: person.accountId },
    });
    mail.fail("E_SENDING_FAILED");
    await ask("failing-secret@example.com", { ip: "192.0.2.44" });
    await add("failing-add@example.com", person.accountId);
    expect(mail.sent).toHaveLength(3);
    expectNoSecrets(
      "secret@example.com",
      "unknown-secret@example.com",
      "added-secret@example.com",
      "failing-secret@example.com",
      "failing-add@example.com",
      code,
      token,
      notLinked.token,
      adding.code,
      adding.token,
      B,
      IP,
      "192.0.2.44",
    );
  });

  it("cleanup keeps 24 hours of counts and forgets addresses at expiry", async () => {
    fakeMail();
    const person = await personWithEmail("p@example.com");
    const signIn = idOf(await ask("p@example.com"));
    const notLinked = idOf(await ask("q@example.com"));
    const adding = idOf(await add("r@example.com", person.accountId));
    const asked = Date.now();
    const addresses = async () =>
      (
        await testEnv.ACCOUNTS.prepare(
          `SELECT "id", "address" FROM "email_requests" ORDER BY "createdAt", "id"`,
        ).all<{ id: string; address: string | null }>()
      ).results;

    await clearEnded(testEnv, asked + 9 * MINUTE);
    expect(await addresses()).toEqual(
      expect.arrayContaining([
        { id: signIn, address: null },
        { id: notLinked, address: "q@example.com" },
        { id: adding, address: "r@example.com" },
      ]),
    );
    await clearEnded(testEnv, asked + 11 * MINUTE);
    expect(await addresses()).toEqual(
      expect.arrayContaining([
        { id: signIn, address: null },
        { id: notLinked, address: null },
        { id: adding, address: null },
      ]),
    );
    expect(await addresses()).toHaveLength(3);
    // Counted for the day's limits until the day is over.
    await clearEnded(testEnv, asked + DAY - 1);
    expect(await addresses()).toHaveLength(3);
    await clearEnded(testEnv, asked + DAY + 1);
    expect(await addresses()).toEqual([]);
  });
});
