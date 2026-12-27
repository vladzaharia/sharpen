import {
  createExecutionContext,
  env,
  SELF,
  waitOnExecutionContext,
} from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { askToSignIn } from "../src/accounts/email";
import type { SignInMethodUsed } from "../src/accounts/lifetimes";
import { issueSession } from "../src/accounts/session";
import {
  ACCESS_ERRORS,
  ADD_ELSEWHERE,
  addContinue,
  CANNOT_REMOVE,
  CHANGE_NEEDS_DISCORD,
  CODE_EXPIRED,
  CODE_TRIES,
  CODE_WRONG,
  EMAIL_INVALID,
  LINK_EXPIRED,
  MAIL_ADD_SUBJECT,
  MAIL_NOT_LINKED_SUBJECT,
  MAIL_REMOVED_SUBJECT,
} from "../src/copy";
import type { Env } from "../src/env";
import { publicUrl } from "../src/hosts";
import { fakeMail } from "./fakes/mail";
import { expectNoSecrets } from "./logs";
import { signedIn, type TestSession } from "./session";

const testEnv = env as Env;
const origin = "https://sharpen.example";
const authOrigin = "https://auth.sharpen.here";
const playerOrigin = "https://player.sharpen.here";
const A = "100000000000000201";
const B = "100000000000000202";
const V = "100000000000000203";
const ADDRESS = "a@example.com";

/** A signed-in person whose session started this way. */
async function person(
  id: string,
  method: SignInMethodUsed | null = "discord",
  base = origin,
): Promise<TestSession> {
  const session = await signedIn({ id, name: `skater${id.slice(-3)}` });
  if (!method) return session;
  const issued = await issueSession(
    testEnv,
    base,
    session.accountId,
    undefined,
    method,
  );
  return {
    ...session,
    cookie: `__Secure-sharpen.session_token=${issued.signed}`,
    csrf: issued.session.csrf,
    key: issued.session.key,
  };
}

const post = (
  s: TestSession,
  path: string,
  body: unknown,
  init: Partial<{
    csrf: string;
    origin: string;
    type: string;
    base: string;
  }> = {},
) =>
  SELF.fetch(`${init.base ?? origin}${path}`, {
    method: "POST",
    headers: {
      Cookie: s.cookie,
      Origin: init.origin ?? init.base ?? origin,
      "Content-Type": init.type ?? "application/json",
      "X-CSRF-Token": init.csrf ?? s.csrf,
      "CF-Connecting-IP": "203.0.113.7",
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const ask = (s: TestSession, address: string, base?: string) =>
  post(s, "/api/account/email", { address }, { base });
const verify = (s: TestSession, request: string, code: string, base?: string) =>
  post(s, "/api/account/email/verify", { request, code }, { base });
const remove = (s: TestSession, method: string) =>
  post(s, "/api/account/methods/remove", { method });
const methods = (s: TestSession, base = origin) =>
  SELF.fetch(`${base}/api/account/methods`, { headers: { Cookie: s.cookie } });

const one = async <T>(sql: string, ...values: unknown[]) =>
  (await env.ACCOUNTS.prepare(sql)
    .bind(...values)
    .first<T>()) as T;
const count = async (from: string, ...binds: unknown[]) =>
  (await one<{ n: number }>(`SELECT count(*) AS n FROM ${from}`, ...binds)).n;
const emailOf = async (accountId: string) =>
  one<{ email: string; emailVerified: number }>(
    `SELECT "email","emailVerified" FROM "user" WHERE "id" = ?`,
    accountId,
  );
const events = (accountId: string) =>
  env.ACCOUNTS.prepare(
    `SELECT "kind","method","actorAccountId","guildId" FROM "account_events" WHERE "accountId" = ? ORDER BY "createdAt"`,
  )
    .bind(accountId)
    .all<{ kind: string; method: string | null; actorAccountId: string }>();

/** Mail sent from inside the worker, seen through the fake once the response is out. */
async function mailed(mail: ReturnType<typeof fakeMail>, n: number) {
  await vi.waitFor(() => expect(mail.sent).toHaveLength(n));
  return mail.sent[n - 1] as (typeof mail.sent)[number];
}
const codeOf = (text: string) => /Your code is (\d{8})\./.exec(text)?.[1] ?? "";
const linkOf = (text: string) => /(https:\/\/\S+)/.exec(text)?.[1] ?? "";

/** Asks to add `address` as `s` and returns the request id and the mail. */
async function asked(
  mail: ReturnType<typeof fakeMail>,
  s: TestSession,
  address = ADDRESS,
  base?: string,
) {
  const before = mail.sent.length;
  const response = await ask(s, address, base);
  expect(response.status).toBe(200);
  const { request } = (await response.json()) as { request: string };
  const message = await mailed(mail, before + 1);
  return {
    request,
    code: codeOf(message.text),
    link: linkOf(message.text),
    message,
  };
}

const formPost = (url: string, s: TestSession | null, fields: object) =>
  SELF.fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: {
      ...(s ? { Cookie: s.cookie } : {}),
      Origin: new URL(url).origin,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(fields as Record<string, string>).toString(),
  });
const linkPage = (link: string, s: TestSession | null) =>
  SELF.fetch(link, { headers: s ? { Cookie: s.cookie } : {} });

describe("adding an email", () => {
  it("is mailed by code reached through the worker, and the fake sees it", async () => {
    const mail = fakeMail();
    const a = await person(A);
    const { message, code } = await asked(mail, a);
    expect(message.to).toBe(ADDRESS);
    expect(message.subject).toBe(MAIL_ADD_SUBJECT);
    expect(code).toMatch(/^\d{8}$/);
  });

  it("an email is added only by its code or by its link opened while signed in to the account that asked", async () => {
    const mail = fakeMail();
    const a = await person(A);
    const b = await person(B);
    const first = await asked(mail, a);
    // B cannot spend A's request, with the right code.
    const wrong = await verify(b, first.request, first.code);
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toEqual({ error: CODE_WRONG });
    expect((await emailOf(a.accountId)).email).toMatch(/placeholder\.invalid$/);
    // A's own wrong code is wrong too.
    const miss = await verify(a, first.request, "00000000");
    expect(await miss.json()).toEqual({ error: CODE_WRONG });
    // A, with the code, adds it.
    const ok = await verify(
      a,
      first.request,
      `${first.code.slice(0, 4)} ${first.code.slice(4)}`,
    );
    expect(await ok.json()).toEqual({ added: true });
    expect(await emailOf(a.accountId)).toEqual({
      email: ADDRESS,
      emailVerified: 1,
    });
    expect((await events(a.accountId)).results).toEqual([
      expect.objectContaining({
        kind: "method-added",
        method: "email",
        actorAccountId: a.accountId,
      }),
    ]);
    expect(await count(`"account_events" WHERE "kind" = 'method-added'`)).toBe(
      1,
    );
    // The code works once.
    expect((await verify(a, first.request, first.code)).status).toBe(400);
  });

  it("the fifth wrong code for an added email asks for a new one, and the sixth try finds it gone", async () => {
    const mail = fakeMail();
    const a = await person(A);
    const { request, code } = await asked(mail, a);
    const said = [];
    for (let n = 0; n < 5; n++) {
      const miss = await verify(
        a,
        request,
        code === "00000000" ? "1".repeat(8) : "00000000",
      );
      expect(miss.status).toBe(400);
      said.push(((await miss.json()) as { error: string }).error);
    }
    expect(said).toEqual([...Array(4).fill(CODE_WRONG), CODE_TRIES]);
    const late = await verify(a, request, code);
    expect(await late.json()).toEqual({ error: CODE_EXPIRED });
  });

  it("its link, opened while signed in to the account that asked, adds it", async () => {
    const mail = fakeMail();
    const a = await person(A);
    const b = await person(B);
    const { link, request } = await asked(mail, a, ADDRESS, authOrigin);
    expect(link.startsWith(`${authOrigin}/auth/email/add?token=`)).toBe(true);
    for (const stranger of [null, b]) {
      const page = await linkPage(link, stranger);
      const html = await page.text();
      expect(html).toContain(ADD_ELSEWHERE);
      expect(html).not.toContain('name="token"');
      expect(html).not.toContain(ADDRESS);
      expect(page.headers.get("Referrer-Policy")).toBe("no-referrer");
      expect(page.headers.get("Cache-Control")).toContain("no-store");
    }
    const page = await linkPage(link, a);
    const html = await page.text();
    expect(html).toContain(addContinue(ADDRESS));
    expect(html).toContain('name="token"');
    expect(html).toContain(`value="${a.csrf}"`);
    // The theme picker saves at sign-in: this address takes no theme.
    expect(html).toContain(
      `<form class="me-form" method="post" action="${publicUrl("/signin", authOrigin)}">`,
    );
    const themed = await formPost(publicUrl("/signin", authOrigin), a, {
      theme: "team",
    });
    expect(themed.status).toBe(303);
    // Opening it spends nothing.
    const token = new URL(link).searchParams.get("token") ?? "";
    // A form without the session's token, from another session, or from a foreign origin changes nothing.
    expect(
      (await formPost(`${authOrigin}/auth/email/add`, a, { token, csrf: "x" }))
        .status,
    ).toBe(403);
    expect(
      (
        await formPost(`${authOrigin}/auth/email/add`, b, {
          token,
          csrf: b.csrf,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await SELF.fetch(`${authOrigin}/auth/email/add`, {
          method: "POST",
          headers: {
            Cookie: a.cookie,
            Origin: "https://evil.example",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({ token, csrf: a.csrf }).toString(),
        })
      ).status,
    ).toBe(403);
    expect((await emailOf(a.accountId)).email).toMatch(/placeholder\.invalid$/);
    // Signed out before pressing Add: a whole page with a way to sign in.
    const out = await formPost(`${authOrigin}/auth/email/add`, null, {
      token,
      csrf: a.csrf,
    });
    expect(out.status).toBe(403);
    expect(out.headers.get("Content-Type")).toContain("text/html");
    expect(await out.text()).toContain(`href="${publicUrl("/", authOrigin)}"`);
    const done = await formPost(`${authOrigin}/auth/email/add`, a, {
      token,
      csrf: a.csrf,
    });
    expect(done.status).toBe(303);
    // The account page, on the same host, lists the address.
    const added = done.headers.get("Location") ?? "";
    expect(added).toBe(publicUrl("/signin", authOrigin));
    expect(new URL(added).origin).toBe(authOrigin);
    expect((await emailOf(a.accountId)).email).toBe(ADDRESS);
    // Spent: the page and a second post say it expired; the request's code is spent too.
    expect(await (await linkPage(link, a)).text()).toContain(LINK_EXPIRED);
    expect(
      (
        await formPost(`${authOrigin}/auth/email/add`, a, {
          token,
          csrf: a.csrf,
        })
      ).status,
    ).toBe(400);
    expect((await verify(a, request, "12345678")).status).toBe(400);
  });

  it("an unverified address is stored nowhere a sign-in reads, and its owner can still add it", async () => {
    const mail = fakeMail();
    const attacker = await person(A);
    const victim = await person(V);
    await asked(mail, attacker, "v@example.com");
    expect((await emailOf(attacker.accountId)).email).toMatch(
      /placeholder\.invalid$/,
    );
    expect(await count(`"user" WHERE "email" = 'v@example.com'`)).toBe(0);
    // The victim asks for a sign-in with it: no account has it, so a not-linked mail goes out.
    const ctx = createExecutionContext();
    await askToSignIn(testEnv, ctx, {
      address: "v@example.com",
      ip: "203.0.113.9",
      browser: "b".repeat(43),
      native: false,
      next: "/apps/player",
      origin: authOrigin,
    });
    await waitOnExecutionContext(ctx);
    expect(mail.sent.at(-1)?.subject).toBe(MAIL_NOT_LINKED_SUBJECT);
    // Their own code adds it, though the attacker asked first.
    const theirs = await asked(mail, victim, "v@example.com");
    expect((await verify(victim, theirs.request, theirs.code)).status).toBe(
      200,
    );
    expect((await emailOf(victim.accountId)).email).toBe("v@example.com");
    expect((await emailOf(attacker.accountId)).email).toMatch(
      /placeholder\.invalid$/,
    );
  });

  it("answers the same whether or not another account has the address", async () => {
    const mail = fakeMail();
    const a = await person(A);
    const b = await person(B);
    const held = await asked(mail, b, "taken@example.com");
    await verify(b, held.request, held.code);
    expect((await emailOf(b.accountId)).email).toBe("taken@example.com");
    const taken = await ask(a, "taken@example.com");
    const free = await ask(a, "free@example.com");
    expect(taken.status).toBe(free.status);
    const [t, f] = [await taken.json(), await free.json()] as {
      request: string;
    }[];
    expect(Object.keys(t as object)).toEqual(Object.keys(f as object));
    await mailed(mail, 3);
    expect(mail.sent.slice(1).map((m) => m.to)).toEqual([
      "taken@example.com",
      "free@example.com",
    ]);
    // Only its code, proved, reveals the clash.
    const text = mail.sent[1]?.text ?? "";
    const clash = await verify(
      a,
      (t as { request: string }).request,
      codeOf(text),
    );
    expect(clash.status).toBe(409);
  });

  it("refuses an address that cannot be mailed and a second email", async () => {
    const mail = fakeMail();
    const a = await person(A);
    for (const address of ["nope", "x@discord.placeholder.invalid", 7, null]) {
      const response = await post(a, "/api/account/email", { address });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: EMAIL_INVALID });
    }
    const first = await asked(mail, a);
    await verify(a, first.request, first.code);
    const again = await ask(a, "other@example.com");
    expect(again.status).toBe(400);
    expect(await again.json()).toEqual({ error: expect.any(String) });
    expect(mail.sent).toHaveLength(1);
  });

  it("only a session that started with Discord changes sign-in methods", async () => {
    const mail = fakeMail();
    for (const method of ["email", null] as const) {
      const id = method ? A : B;
      const s = await person(id, method);
      const read = await methods(s);
      expect(((await read.json()) as { canChange: boolean }).canChange).toBe(
        false,
      );
      for (const response of [
        await ask(s, ADDRESS),
        await verify(s, "x", "12345678"),
        await remove(s, "email"),
      ]) {
        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({ error: CHANGE_NEEDS_DISCORD });
      }
    }
    expect(mail.sent).toHaveLength(0);
    expect(await count(`"email_requests"`)).toBe(0);
    const discord = await person(V, "discord");
    expect(
      ((await (await methods(discord)).json()) as { canChange: boolean })
        .canChange,
    ).toBe(true);
  });

  it("a demo account sees no methods and cannot add an email", async () => {
    const mail = fakeMail();
    const demo = await signedIn({ id: "demo-1" }, { audience: "review" });
    const read = await methods(demo);
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual({
      csrf: demo.csrf,
      methods: [],
      canChange: false,
    });
    for (const response of [
      await ask(demo, ADDRESS),
      await verify(demo, "x", "12345678"),
      await remove(demo, "email"),
    ])
      expect(response.status).toBe(401);
    expect(mail.sent).toHaveLength(0);
    const activity = await signedIn({ id: A }, { audience: "activity" });
    const viaActivity = await SELF.fetch(`${origin}/api/account/methods`, {
      headers: { Authorization: activity.authorization ?? "" },
    });
    expect(viaActivity.status).toBe(401);
    expect(
      (
        await SELF.fetch(`${origin}/api/account/methods`, {
          headers: { Authorization: "Bearer x" },
        })
      ).status,
    ).toBe(401);
    expect((await SELF.fetch(`${origin}/api/account/other`)).status).toBe(404);
  });

  it("no method change without the session's token", async () => {
    const mail = fakeMail();
    const a = await person(A);
    const first = await asked(mail, a);
    const attempts = [
      post(
        a,
        "/api/account/email",
        { address: "x@example.com" },
        { csrf: "no" },
      ),
      post(
        a,
        "/api/account/email",
        { address: "x@example.com" },
        { origin: "https://evil.example" },
      ),
      post(a, "/api/account/email", "address=x@example.com", {
        type: "application/x-www-form-urlencoded",
      }),
      post(
        a,
        "/api/account/email/verify",
        { request: first.request, code: first.code },
        { csrf: "no" },
      ),
      post(
        a,
        "/api/account/email/verify",
        { request: first.request, code: first.code },
        { origin: "https://evil.example" },
      ),
      post(
        a,
        "/api/account/methods/remove",
        { method: "email" },
        { csrf: "no" },
      ),
    ];
    for (const response of await Promise.all(attempts)) {
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: ACCESS_ERRORS.stale });
    }
    expect(mail.sent).toHaveLength(1);
    expect((await emailOf(a.accountId)).email).toMatch(/placeholder\.invalid$/);
    // Bodies are exact key sets.
    expect(
      (
        await post(a, "/api/account/email", {
          address: "x@example.com",
          extra: 1,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(a, "/api/account/email", {
          address: "x@example.com",
          requestId: "r".repeat(65),
        })
      ).status,
    ).toBe(400);
    // Then it still works with the code.
    expect((await verify(a, first.request, first.code)).status).toBe(200);
  });

  it("in the app, an email is added in the web view with its own session", async () => {
    const mail = fakeMail();
    const a = await person(A, "discord", playerOrigin);
    const read = await (await methods(a, playerOrigin)).json();
    expect(read).toMatchObject({ canChange: true });
    const first = await asked(mail, a, ADDRESS, playerOrigin);
    expect(first.link.startsWith(`${authOrigin}/auth/email/add`)).toBe(true);
    const done = await verify(a, first.request, first.code, playerOrigin);
    expect(await done.json()).toEqual({ added: true });
    expect((await emailOf(a.accountId)).email).toBe(ADDRESS);
    const again = (await (await methods(a, playerOrigin)).json()) as {
      methods: { id: string; action: string | null }[];
    };
    expect(again.methods.at(-1)).toMatchObject({
      id: "email",
      action: "remove",
    });
  });
});

describe("on Home's address", () => {
  it("answers the account there, and no other origin", async () => {
    const home = new URL(publicUrl("/apps", authOrigin)).origin;
    const mail = fakeMail();
    const a = await person(A, "discord", home);
    expect(await (await methods(a, home)).json()).toMatchObject({
      canChange: true,
    });
    const first = await asked(mail, a, ADDRESS, home);
    expect((await verify(a, first.request, first.code, home)).status).toBe(200);
    const remove = (from: string) =>
      post(
        a,
        "/api/account/methods/remove",
        { method: "email" },
        { base: home, origin: from },
      );
    expect((await remove("https://evil.example")).status).toBe(403);
    expect((await emailOf(a.accountId)).email).toBe(ADDRESS);
    expect((await remove(home)).status).toBe(200);
  });
});

describe("removing a method", () => {
  async function withEmail(id = A) {
    const mail = fakeMail();
    const s = await person(id, "discord");
    const first = await asked(mail, s);
    expect((await verify(s, first.request, first.code)).status).toBe(200);
    return { mail, s };
  }

  it("lists the methods in registry order with the action each has", async () => {
    const mail = fakeMail();
    const s = await person(A);
    const before = (await (await methods(s)).json()) as {
      csrf: string;
      methods: object[];
    };
    expect(before.csrf).toBe(s.csrf);
    expect(before.methods).toEqual([
      expect.objectContaining({
        id: "discord",
        action: null,
        removable: false,
      }),
      { id: "email", label: "Email", removable: true, action: "add" },
    ]);
    const first = await asked(mail, s);
    await verify(s, first.request, first.code);
    const after = (await (await methods(s)).json()) as { methods: object[] };
    expect(after.methods).toEqual([
      expect.objectContaining({ id: "discord", action: null }),
      {
        id: "email",
        label: "Email",
        identity: ADDRESS,
        removable: true,
        action: "remove",
      },
    ]);
  });

  it("Discord and the last method cannot be removed", async () => {
    const { s } = await withEmail();
    const discord = await remove(s, "discord");
    expect(discord.status).toBe(400);
    expect(await discord.json()).toEqual({ error: CANNOT_REMOVE });
    expect((await remove(s, "github")).status).toBe(400);
    await env.ACCOUNTS.prepare(
      `DELETE FROM "account" WHERE "userId" = ? AND "providerId" = 'discord'`,
    )
      .bind(s.accountId)
      .run();
    const last = await remove(s, "email");
    expect(last.status).toBe(400);
    expect(await last.json()).toEqual({ error: CANNOT_REMOVE });
    expect((await emailOf(s.accountId)).email).toBe(ADDRESS);
    expect(
      await count(`"account_events" WHERE "kind" = 'method-removed'`),
    ).toBe(0);
  });

  it("removing an email ends the sessions it started, voids its requests, records once and mails the old address", async () => {
    const { mail, s } = await withEmail();
    const viaEmail = await issueSession(
      testEnv,
      origin,
      s.accountId,
      undefined,
      "email",
    );
    const ctx = createExecutionContext();
    await askToSignIn(testEnv, ctx, {
      address: ADDRESS,
      ip: "203.0.113.9",
      browser: "b".repeat(43),
      native: false,
      next: "/apps/player",
      origin: authOrigin,
    });
    await waitOnExecutionContext(ctx);
    const sentBefore = mail.sent.length;
    expect(
      await count(`"email_requests" WHERE "accountId" = ?`, s.accountId),
    ).toBeGreaterThan(0);
    const before = await count(`"session" WHERE "userId" = ?`, s.accountId);
    const done = await remove(s, "email");
    expect(await done.json()).toEqual({ removed: true });
    // Email session gone, Discord kept.
    expect(await count(`"session" WHERE "token" = ?`, viaEmail.token)).toBe(0);
    expect(await count(`"session" WHERE "userId" = ?`, s.accountId)).toBe(
      before - 1,
    );
    expect(
      await count(
        `"session" WHERE "userId" = ? AND "method" = 'email'`,
        s.accountId,
      ),
    ).toBe(0);
    // The rows stay for the limits to count, but nothing in them can be spent or mailed.
    expect(
      await count(`"email_requests" WHERE "accountId" = ?`, s.accountId),
    ).toBeGreaterThan(0);
    expect(
      await count(
        `"email_requests" WHERE "accountId" = ? AND ("usedAt" IS NULL OR "address" IS NOT NULL)`,
        s.accountId,
      ),
    ).toBe(0);
    const removed = (await events(s.accountId)).results.filter(
      (e) => e.kind === "method-removed",
    );
    expect(removed).toEqual([
      expect.objectContaining({ method: "email", actorAccountId: s.accountId }),
    ]);
    const note = await mailed(mail, sentBefore + 1);
    expect(note.to).toBe(ADDRESS);
    expect(note.subject).toBe(MAIL_REMOVED_SUBJECT);
    // The placeholder is back and nothing signs in with the address.
    const user = await one<{
      email: string;
      emailVerified: number;
      discordId: string;
    }>(
      `SELECT "email","emailVerified","discordId" FROM "user" WHERE "id" = ?`,
      s.accountId,
    );
    expect(user.email).toBe(`${user.discordId}@discord.placeholder.invalid`);
    expect(user.emailVerified).toBe(0);
    // A retry is idempotent.
    const retry = await remove(s, "email");
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ removed: true });
    expect(
      (await events(s.accountId)).results.filter(
        (e) => e.kind === "method-removed",
      ),
    ).toHaveLength(1);
    expect(mail.sent).toHaveLength(sentBefore + 1);
    expectNoSecrets(ADDRESS);
  });

  it("adding and removing an email does not reset the send limits", async () => {
    const mail = fakeMail();
    const s = await person(A, "discord");
    const sendsTo = (address: string) =>
      mail.sent.filter(({ to }) => to === address).length;
    const limited = async (address: string) => {
      const response = await ask(s, address);
      expect(response.status).toBe(429);
    };
    // Three asks fill the victim's address for 15 minutes.
    for (let n = 0; n < 3; n++) await asked(mail, s, "victim@x.example");
    await limited("victim@x.example");
    // The fourth add is the person's own address: verified, then removed.
    const own = await asked(mail, s);
    expect((await verify(s, own.request, own.code)).status).toBe(200);
    expect((await remove(s, "email")).status).toBe(200);
    // The victim's address is still full; the removal did not forget those asks.
    await limited("victim@x.example");
    expect(sendsTo("victim@x.example")).toBe(3);
    // The account has one add left of its five a day, and after it none, with or without an email.
    await asked(mail, s, "fifth@x.example");
    await limited("sixth@x.example");
    expect(sendsTo("sixth@x.example")).toBe(0);
  });
});
