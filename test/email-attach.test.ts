import { env, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { accountsContext } from "../src/accounts";
import { LINK_COOKIE } from "../src/accounts/link";
import { addEmail } from "../src/accounts/self-routes";
import { HANDOFF_PATH } from "../src/auth";
import { EMAIL_ALREADY, EMAIL_TAKEN, LINK_EXPIRED } from "../src/copy";
import { linkEmailTitle } from "../src/copy.ts";
import type { Env } from "../src/env";
import { fakeDiscord } from "./fakes/discord";
import { fakeMail } from "./fakes/mail";
import { guildId } from "./helpers";
import { expectNoSecrets } from "./logs";
import { outbound } from "./setup";

const origin = "https://auth.sharpen.here";
const bindings = env as unknown as Env;
const NAVIGATION = { "Sec-Fetch-Dest": "document", Accept: "text/html" };
const NEXT = `/apps/player/games/abc?guild=${guildId}`;
let visitor = 0;
let discordIds = 100000000000000700n;

/** A browser's jar: a cookie is kept by name, and Max-Age=0 removes it. */
class Jar {
  cookies = new Map<string, string>();
  take(...responses: Response[]) {
    for (const response of responses)
      for (const line of response.headers.getSetCookie()) {
        const [pair = "", ...attributes] = line.split("; ");
        const at = pair.indexOf("=");
        const domain =
          attributes.find((a) => a.startsWith("Domain="))?.slice(7) ?? "";
        const key = `${pair.slice(0, at)};${domain}`;
        if (attributes.includes("Max-Age=0") || at === pair.length - 1)
          this.cookies.delete(key);
        else this.cookies.set(key, pair);
      }
    return this;
  }
  has(name: string) {
    return [...this.cookies.keys()].some((key) => key.startsWith(`${name};`));
  }
  get header() {
    return [...this.cookies.values()].join("; ");
  }
}

const fetchAuth = (
  path: string,
  jar: Jar,
  init: { method?: string; fields?: Record<string, string> } & {
    headers?: Record<string, string>;
  } = {},
) =>
  SELF.fetch(`${origin}${path}`, {
    method: init.method ?? "GET",
    redirect: "manual",
    headers: {
      ...(init.method === "POST"
        ? { Origin: origin, "Sec-Fetch-Site": "same-origin" }
        : NAVIGATION),
      "CF-Connecting-IP": `198.51.100.${++visitor % 250}`,
      Cookie: jar.header,
      ...init.headers,
    },
    body: init.fields ? new URLSearchParams(init.fields) : undefined,
  });
const hidden = (html: string, name: string) =>
  new RegExp(`name="${name}" value="([^"]*)"`).exec(html)?.[1] ?? "";
const linkOf = (text: string) =>
  /https:\/\/auth\.sharpen\.here\/auth\/email\?token=[\w-]+/.exec(text)?.[0] ??
  "";
const linkPath = (link: string) =>
  new URL(link).pathname + new URL(link).search;

async function person(email: string) {
  const { internalAdapter } = await accountsContext(bindings, origin);
  const user = await internalAdapter.createUser(
    {
      name: "Skater",
      email,
      emailVerified: true,
      discordId: String(discordIds++),
      kind: "person",
    },
    { method: "oauth", oauth: { providerId: "discord" } },
  );
  return user.id;
}
const userOf = (id: string) =>
  env.ACCOUNTS.prepare(
    'SELECT "email", "emailVerified" FROM "user" WHERE "id" = ?',
  )
    .bind(id)
    .first<{ email: string; emailVerified: number }>();
const events = async (accountId: string) =>
  (
    await env.ACCOUNTS.prepare(
      `SELECT COUNT(*) AS n FROM "account_events" WHERE "accountId" = ? AND "kind" = 'method-added'`,
    )
      .bind(accountId)
      .first<{ n: number }>()
  )?.n;

/** Asks to sign in with an address no account has, in a browser of its own. */
async function askUnknown(address: string, mail: ReturnType<typeof fakeMail>) {
  const jar = new Jar();
  const before = mail.sent.length;
  const asked = await fetchAuth("/signin", jar, {
    method: "POST",
    fields: { step: "email", email: address, next: NEXT },
  });
  jar.take(asked);
  await vi.waitFor(() => expect(mail.sent.length).toBe(before + 1));
  const link = linkOf(mail.sent[before]?.text ?? "");
  const page = await fetchAuth(linkPath(link), jar);
  const html = await page.text();
  return { jar, link, html, token: hidden(html, "token") };
}

/** Discord's side of a sign-in that starts at `location`; ends on /auth/finish. */
async function discord(jar: Jar, location: string, id?: string) {
  const person = { id: id ?? String(discordIds++), username: "skater" };
  fakeDiscord(outbound, person);
  const start = await fetchAuth(location, jar);
  jar.take(start);
  const state = new URL(start.headers.get("Location") ?? "").searchParams.get(
    "state",
  );
  const done = await fetchAuth(
    `/auth/callback/discord?code=mock-code&state=${state}`,
    jar,
  );
  jar.take(done);
  expect(done.headers.get("Location")).toBe("/auth/finish");
  const finish = await fetchAuth("/auth/finish", jar);
  jar.take(finish);
  return { finish, discordId: person.id };
}

async function reachConfirm(address: string) {
  const mail = fakeMail();
  const asked = await askUnknown(address, mail);
  expect(asked.html).toContain('/auth/email/attach"');
  const attach = await fetchAuth("/auth/email/attach", asked.jar, {
    method: "POST",
    fields: { token: asked.token },
  });
  asked.jar.take(attach);
  const { finish } = await discord(
    asked.jar,
    attach.headers.get("Location") ?? "",
  );
  const confirm = await fetchAuth("/auth/link", asked.jar);
  const html = await confirm.text();
  return { ...asked, attach, finish, confirm, confirmHtml: html, mail };
}

const choose = (
  jar: Jar,
  fields: Record<string, string>,
  headers?: Record<string, string>,
) =>
  fetchAuth("/auth/link", jar, { method: "POST", fields, headers }).then(
    (response) => jar.take(response) && response,
  );

describe("attaching an unknown email after Discord", () => {
  it("an emailed link attaches only after a Discord sign-in and Link in the browser that asked", async () => {
    const address = "unknown-attach@example.com";
    const mail = fakeMail();
    const asked = await askUnknown(address, mail);
    expect(asked.html).toContain("This email isn’t on a Sharpen account");
    expect(asked.token).toMatch(/^[\w-]{43}$/);

    // Another browser cannot start the attach.
    const other = new Jar();
    const elsewhere = await fetchAuth("/auth/email/attach", other, {
      method: "POST",
      fields: { token: asked.token },
    });
    expect(elsewhere.status).toBe(400);
    expect(elsewhere.headers.getSetCookie().join()).not.toContain(LINK_COOKIE);
    expect(await elsewhere.text()).toContain(LINK_EXPIRED);
    const unfollowed = await fetchAuth(linkPath(asked.link), other);
    expect(await unfollowed.text()).not.toContain("/auth/email/attach");

    const attach = await fetchAuth("/auth/email/attach", asked.jar, {
      method: "POST",
      fields: { token: asked.token },
    });
    expect(attach.status).toBe(303);
    expect(attach.headers.get("Location")).toMatch(
      /^\/auth\/discord\?interactive=1&next=/,
    );
    expect(attach.headers.getSetCookie().join("\n")).toContain(LINK_COOKIE);
    asked.jar.take(attach);

    const { finish, discordId } = await discord(
      asked.jar,
      attach.headers.get("Location") ?? "",
    );
    expect(finish.status).toBe(302);
    expect(finish.headers.get("Location")).toBe("/auth/link");
    expect(finish.headers.getSetCookie().join("\n")).not.toContain(
      "__Host-sharpen_handoff=",
    );
    const accountId =
      (
        await env.ACCOUNTS.prepare(
          'SELECT "id" FROM "user" WHERE "discordId" = ?',
        )
          .bind(discordId)
          .first<{ id: string }>()
      )?.id ?? "";
    expect((await userOf(accountId))?.email).not.toBe(address);

    const confirm = await fetchAuth("/auth/link", asked.jar);
    const html = await confirm.text();
    expect(confirm.status).toBe(200);
    expect(html).toContain(linkEmailTitle(address, "skater"));
    expect(confirm.headers.get("Cache-Control")).toContain("no-store");
    const csrf = hidden(html, "csrf");
    expect(csrf).not.toBe("");
    expect((await userOf(accountId))?.email).not.toBe(address);

    const noToken = await choose(asked.jar, { choice: "link" });
    expect(noToken?.status).toBe(403);
    const wrongToken = await choose(asked.jar, {
      choice: "link",
      csrf: "x".repeat(csrf.length),
    });
    expect(wrongToken?.status).toBe(403);
    expect((await userOf(accountId))?.email).not.toBe(address);

    const linked = await choose(asked.jar, { choice: "link", csrf });
    expect(linked?.status).toBe(303);
    expect(linked?.headers.get("Location")).toBe(HANDOFF_PATH);
    expect(linked?.headers.getSetCookie().join("\n")).toMatch(
      new RegExp(`${LINK_COOKIE}=;[^\\n]*Max-Age=0`),
    );
    expect(await userOf(accountId)).toEqual({
      email: address,
      emailVerified: 1,
    });
    expect(await events(accountId)).toBe(1);
    const spent = await env.ACCOUNTS.prepare(
      `SELECT "usedAt" FROM "email_requests" WHERE "purpose" = 'not-linked' AND "addressKey" IS NOT NULL ORDER BY "createdAt" DESC LIMIT 1`,
    ).first<{ usedAt: string | null }>();
    expect(spent?.usedAt).not.toBeNull();

    const replay = await choose(asked.jar, { choice: "link", csrf });
    expect(replay?.status).not.toBe(303);
    expect(await events(accountId)).toBe(1);
    expectNoSecrets(address, asked.token, csrf);
  });

  it("cancel attaches nothing", async () => {
    const address = "cancel-attach@example.com";
    const reached = await reachConfirm(address);
    const accountId =
      (
        await env.ACCOUNTS.prepare(
          'SELECT "id" FROM "user" ORDER BY "createdAt" DESC LIMIT 1',
        ).first<{ id: string }>()
      )?.id ?? "";
    const csrf = hidden(reached.confirmHtml, "csrf");
    const cancelled = await choose(reached.jar, { choice: "cancel", csrf });
    expect(cancelled?.status).toBe(303);
    expect(cancelled?.headers.get("Location")).toBe(HANDOFF_PATH);
    expect(reached.jar.has(LINK_COOKIE)).toBe(false);
    expect((await userOf(accountId))?.email).not.toBe(address);
    expect(await events(accountId)).toBe(0);
    const after = await choose(reached.jar, { choice: "link", csrf });
    expect(after?.status).not.toBe(303);
    expect((await userOf(accountId))?.email).not.toBe(address);
  });

  it("an address on another account is refused after proof, never before", async () => {
    const address = "taken-attach@example.com";
    const reached = await reachConfirm(address);
    // The address is added to another account after the request was made.
    await person(address);
    expect(reached.confirm.status).toBe(200);
    expect(reached.confirmHtml).not.toContain(EMAIL_TAKEN);
    const csrf = hidden(reached.confirmHtml, "csrf");
    const linked = await choose(reached.jar, { choice: "link", csrf });
    expect(linked?.status).toBe(409);
    expect(await linked?.text()).toContain(EMAIL_TAKEN);
    expect(reached.jar.has(LINK_COOKIE)).toBe(false);
  });

  it("an account that already has an email is told so", async () => {
    const reached = await reachConfirm("already-attach@example.com");
    const accountId =
      (
        await env.ACCOUNTS.prepare(
          'SELECT "id" FROM "user" ORDER BY "createdAt" DESC LIMIT 1',
        ).first<{ id: string }>()
      )?.id ?? "";
    await env.ACCOUNTS.prepare(
      `UPDATE "user" SET "email" = 'other-own@example.com', "emailVerified" = 1 WHERE "id" = ?`,
    )
      .bind(accountId)
      .run();
    const linked = await choose(reached.jar, {
      choice: "link",
      csrf: hidden(reached.confirmHtml, "csrf"),
    });
    expect(linked?.status).toBe(400);
    expect(await linked?.text()).toContain(EMAIL_ALREADY);
    expect((await userOf(accountId))?.email).toBe("other-own@example.com");
  });

  it("a link cookie alone does nothing", async () => {
    const mail = fakeMail();
    const asked = await askUnknown("cookie-alone@example.com", mail);
    const attach = await fetchAuth("/auth/email/attach", asked.jar, {
      method: "POST",
      fields: { token: asked.token },
    });
    const cookies = new Jar().take(attach);
    // No session at all.
    const bare = await fetchAuth("/auth/link", cookies);
    expect(await bare.text()).toContain(LINK_EXPIRED);
    // A forged cookie.
    const forged = new Jar();
    forged.cookies.set(LINK_COOKIE, `${LINK_COOKIE}=e30.AAAA`);
    expect(await (await fetchAuth("/auth/link", forged)).text()).toContain(
      LINK_EXPIRED,
    );
    // A session that started with email, not Discord.
    const accountId = await person("holder@example.com");
    const emailAsk = await fetchAuth("/signin", new Jar(), {
      method: "POST",
      fields: { step: "email", email: "holder@example.com", next: NEXT },
    });
    const holder = new Jar().take(emailAsk);
    await vi.waitFor(() => expect(mail.sent.length).toBe(2));
    const link = linkOf(mail.sent[1]?.text ?? "");
    const token = new URL(link).searchParams.get("token") ?? "";
    const signed = await fetchAuth("/auth/email", holder, {
      method: "POST",
      fields: { token },
    });
    holder.take(signed);
    expect(signed.status).toBe(303);
    holder.take(attach);
    const viaEmail = await fetchAuth("/auth/link", holder);
    expect(await viaEmail.text()).toContain(LINK_EXPIRED);
    expect((await userOf(accountId))?.email).toBe("holder@example.com");
    const post = await choose(holder, { choice: "link", csrf: "x" });
    expect(post?.status).not.toBe(303);
    expect(
      (
        await env.ACCOUNTS.prepare(
          `SELECT COUNT(*) AS n FROM "user" WHERE "email" = 'cookie-alone@example.com'`,
        ).first<{ n: number }>()
      )?.n,
    ).toBe(0);
  });

  it("a demo account never takes an address", async () => {
    const { internalAdapter } = await accountsContext(bindings, origin);
    const demo = await internalAdapter.createUser(
      {
        name: "Demo",
        email: "review-attach@sharpen.here",
        emailVerified: false,
        username: "review-attach@sharpen.here",
        kind: "demo",
      },
      { method: "admin" },
    );
    expect(await addEmail(bindings, demo.id, "demo-attach@example.com")).toBe(
      "already",
    );
    expect((await userOf(demo.id))?.email).toBe("review-attach@sharpen.here");
    expect(await events(demo.id)).toBe(0);
  });
});
