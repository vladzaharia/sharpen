import { env, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { accountsContext } from "../src/accounts";
import { hashPassword } from "../src/accounts/password";
import { HANDOFF_PATH, randomToken } from "../src/auth";
import {
  CODE_EXPIRED,
  CODE_WRONG,
  EMAIL_LIMITED,
  GET_NEW_CODE,
} from "../src/copy";
import type { Env } from "../src/env";
import { publicUrl } from "../src/hosts";
import { pkce } from "../src/native-auth";
import { fakeMail } from "./fakes/mail";
import { guildId } from "./helpers";
import { expectNoSecrets } from "./logs";
import { expectMoved } from "./moved";
import { signedIn } from "./session";

const origin = "https://auth.sharpen.here";
const bindings = env as unknown as Env;
const NAVIGATION = { "Sec-Fetch-Dest": "document", Accept: "text/html" };
const NEXT = `/apps/player/games/abc?guild=${guildId}`;
const demoName = "review@sharpen.here";
const demoPassword = "correct horse battery staple";
let visitor = 0;
let discordIds = 100000000000000500n;

const post = (
  fields: Record<string, string>,
  cookie = "",
  headers: Record<string, string> = {},
  ip = `198.51.100.${++visitor % 250}`,
  path = "/signin",
) =>
  SELF.fetch(`${origin}${path}`, {
    method: "POST",
    redirect: "manual",
    headers: {
      Origin: origin,
      "Sec-Fetch-Site": "same-origin",
      "CF-Connecting-IP": ip,
      Cookie: cookie,
      ...headers,
    },
    body: new URLSearchParams(fields),
  });
const postLink = (token: string, cookie = "") =>
  SELF.fetch(`${origin}/auth/email`, {
    method: "POST",
    redirect: "manual",
    headers: {
      Origin: origin,
      "Sec-Fetch-Site": "same-origin",
      "CF-Connecting-IP": `198.51.100.${++visitor % 250}`,
      Cookie: cookie,
    },
    body: new URLSearchParams({ token }),
  });
const get = (path: string, cookie = "", headers: Record<string, string> = {}) =>
  SELF.fetch(`${origin}${path}`, {
    redirect: "manual",
    headers: {
      ...NAVIGATION,
      "CF-Connecting-IP": `198.51.100.${++visitor % 250}`,
      Cookie: cookie,
      ...headers,
    },
  });
const jarOf = (...responses: Response[]) =>
  responses
    .flatMap((r) => r.headers.getSetCookie())
    .filter((line) => !/Max-Age=0/i.test(line))
    .map((line) => line.split(";")[0])
    .join("; ");
const hidden = (html: string, name: string) =>
  new RegExp(`name="${name}" value="([^"]*)"`).exec(html)?.[1] ?? "";
const codeOf = (text: string) => /Your code is (\d{8})/.exec(text)?.[1] ?? "";
const linkOf = (text: string) =>
  /https:\/\/auth\.sharpen\.here\/auth\/email\?token=[\w-]+/.exec(text)?.[0] ??
  "";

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
async function demo() {
  const { internalAdapter } = await accountsContext(bindings, origin);
  const user = await internalAdapter.createUser(
    {
      name: "Demo",
      email: demoName,
      emailVerified: false,
      username: demoName,
      kind: "demo",
    },
    { method: "admin" },
  );
  await internalAdapter.linkAccount({
    userId: user.id,
    providerId: "credential",
    accountId: user.id,
    password: await hashPassword(demoPassword),
  });
}
const sessions = async (accountId: string) =>
  (
    await env.ACCOUNTS.prepare(
      'SELECT COUNT(*) AS n FROM "session" WHERE userId = ?',
    )
      .bind(accountId)
      .first<{ n: number }>()
  )?.n;

/** Asks for a code the way the page does and returns what the browser then holds. */
async function ask(address: string, mail: ReturnType<typeof fakeMail>) {
  const before = mail.sent.length;
  const response = await post({ step: "email", email: address, next: NEXT });
  const html = await response.text();
  await vi.waitFor(() => expect(mail.sent.length).toBe(before + 1));
  const sent = mail.sent[before];
  return {
    response,
    html,
    cookie: jarOf(response),
    request: hidden(html, "request"),
    code: codeOf(sent?.text ?? ""),
    link: linkOf(sent?.text ?? ""),
    sent,
  };
}

describe("sign-in by email", () => {
  it("mail sent by code reached through SELF.fetch is seen by the test fake", async () => {
    const mail = fakeMail();
    await person("seen@example.com");
    const asked = await ask("seen@example.com", mail);
    expect(asked.sent?.to).toBe("seen@example.com");
    expect(asked.code).toMatch(/^\d{8}$/);
  });

  it("a known and an unknown address get the same page, the same cookies and one mail each", async () => {
    const mail = fakeMail();
    await person("known@example.com");
    const known = await ask("known@example.com", mail);
    const unknown = await ask("unknown@example.com", mail);
    expect(known.response.status).toBe(200);
    expect(unknown.response.status).toBe(known.response.status);
    const scrub = (html: string, address: string) =>
      html
        .replaceAll("<wbr>", "")
        .replaceAll(address, "ADDRESS")
        .replace(/name="request" value="[^"]*"/g, 'name="request" value=""');
    expect(scrub(unknown.html, "unknown@example.com")).toBe(
      scrub(known.html, "known@example.com"),
    );
    const names = (r: Response) =>
      r.headers
        .getSetCookie()
        .map((line) =>
          line
            .split(";")
            .map((part, i) => (i === 0 ? part.split("=")[0] : part)),
        );
    expect(names(unknown.response)).toEqual(names(known.response));
    expect(mail.sent.map((m) => m.to)).toEqual([
      "known@example.com",
      "unknown@example.com",
    ]);
    expect(known.sent?.subject).not.toBe(unknown.sent?.subject);
  });

  it("says a new code was sent for a known and for an unknown address alike", async () => {
    const mail = fakeMail();
    await person("known@example.com");
    for (const email of ["known@example.com", "nobody@example.com"]) {
      const first = await ask(email, mail);
      expect(first.html).toMatch(/<span>Sent to<\/span> <bdi/);
      const again = await post(
        {
          step: "email",
          email,
          next: NEXT,
          request: hidden(first.html, "request"),
        },
        first.cookie,
      );
      expect(again.status).toBe(200);
      expect(await again.text()).toContain(
        `<span>New code sent to</span> <bdi title="${email}">`,
      );
      await vi.waitFor(() => expect(mail.sent.length % 2).toBe(0));
    }
  });

  it("a refused Send again stays on the code step, where the last code still works", async () => {
    const mail = fakeMail();
    await person("again@example.com");
    const sendAgain = (html: string, cookie: string) =>
      post(
        {
          step: "email",
          email: "again@example.com",
          next: NEXT,
          request: hidden(html, "request"),
        },
        cookie,
      );
    let last = await ask("again@example.com", mail);
    let refused = await sendAgain(last.html, last.cookie);
    while (refused.status === 200) {
      await vi.waitFor(() => expect(mail.sent.length).toBeGreaterThan(0));
      const html = await refused.text();
      const sent = mail.sent.at(-1);
      last = {
        ...last,
        html,
        request: hidden(html, "request"),
        code: codeOf(sent?.text ?? ""),
      };
      refused = await sendAgain(html, last.cookie);
    }
    const html = await refused.text();
    expect(refused.status).toBe(429);
    expect(html).toContain("Too many tries. Wait a few minutes.");
    expect(html).toContain('autocomplete="one-time-code"');
    expect(hidden(html, "request")).toBe(last.request);
    const signed = await post(
      {
        step: "code",
        email: "again@example.com",
        next: NEXT,
        request: last.request,
        code: last.code,
      },
      last.cookie,
    );
    expect(signed.status).toBeLessThan(400);
  });

  it.each([
    ["iOS Stride", "/apps/player"],
    ["Android Rally play", "/apps/gameday"],
  ])(
    "an unlinked address in %s gets the account path without a browser-only link",
    async (client, next) => {
      const mail = fakeMail();
      const response = await post(
        { step: "email", email: "unlinked-mobile@example.com", next },
        "",
        { "User-Agent": `Mozilla/5.0 SharpenAuth/2 SharpenNative/1 ${client}` },
      );
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain('autocomplete="one-time-code"');
      expect(html).not.toContain("Add email");
      await vi.waitFor(() => expect(mail.sent.length).toBe(1));
      const message = mail.sent[0]?.text ?? "";
      expect(message).toContain("Discord");
      expect(message).toContain("Open My account, then Account.");
      expect(message).toContain("Under Sign-in methods, add this email.");
      expect(message).not.toContain("token=");
      expect(codeOf(message)).toBe("");
    },
  );

  it("a demo address gets the password step and no mail", async () => {
    const mail = fakeMail();
    await demo();
    const response = await post({
      step: "email",
      email: demoName,
      next: "/apps/player",
    });
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain('name="password"');
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(mail.sent).toEqual([]);
    const signedInResponse = await post({
      step: "password",
      username: demoName,
      password: demoPassword,
      next: "/apps/player",
    });
    expect(signedInResponse.status).toBe(303);
    expect(signedInResponse.headers.get("Location")).toContain(HANDOFF_PATH);
  });

  it("shows the same page whichever limit refused, so it tells nothing about an address", async () => {
    fakeMail();
    const refused = async (email: (n: number) => string, ip: string) => {
      for (let n = 0; n < 30; n++) {
        const response = await post(
          { step: "email", email: email(n), next: NEXT },
          "",
          {},
          ip,
        );
        if (response.status === 429)
          return (await response.text()).replaceAll(email(n), "");
      }
      throw new Error("never refused");
    };
    // Three of one address in a quarter of an hour, then twenty from one visitor.
    const address = await refused(() => "same@example.com", "203.0.113.81");
    const visitor = await refused((n) => `v${n}@example.com`, "203.0.113.82");
    expect(address).toContain('data-wait="900"');
    expect(visitor).toBe(address);
  });

  it("asking whether an address is a demo address is limited per visitor", async () => {
    await demo();
    const ip = "203.0.113.77";
    const ask = (email: string) =>
      post({ step: "email", email, next: "/apps/player" }, "", {}, ip);
    let last: Response | undefined;
    for (let tried = 0; tried < 25; tried++)
      last = await ask(`probe${tried}@sharpen.here`);
    expect(await last?.text()).toContain('data-scene="limited"');
    const other = await post(
      { step: "email", email: demoName, next: "/apps/player" },
      "",
      {},
      "203.0.113.78",
    );
    expect(await other.text()).toContain('name="password"');
  });

  it("a code signs in, and an email sign-in issues a new session and never keeps one the browser held", async () => {
    const mail = fakeMail();
    const accountId = await person("code@example.com");
    const held = await signedIn({ id: "100000000000000901" });
    const asked = await ask("code@example.com", mail);
    const fields = {
      step: "code",
      request: asked.request,
      email: "code@example.com",
      code: asked.code,
      next: NEXT,
    };
    const refused = await post(fields, `${held.cookie}; ${asked.cookie}`);
    // Back to sign-in, which moves the signed-in person on to where they were going.
    expect(expectMoved(refused)).toBe(`/?next=${encodeURIComponent(NEXT)}`);
    expect(await sessions(accountId)).toBe(0);
    const response = await post(fields, asked.cookie);
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toContain(HANDOFF_PATH);
    const session = await env.ACCOUNTS.prepare(
      'SELECT method FROM "session" WHERE userId = ?',
    )
      .bind(accountId)
      .first<{ method: string }>();
    expect(session?.method).toBe("email");
    expect(response.headers.getSetCookie().join("\n")).toMatch(
      /__Host-sharpen_email=;[^\n]*Max-Age=0/,
    );
    const again = await post(fields, asked.cookie);
    expect(again.status).not.toBe(303);
    expect(await sessions(accountId)).toBe(1);
  });

  it("an expired code keeps the typed address", async () => {
    const mail = fakeMail();
    await person("late@example.com");
    const asked = await ask("late@example.com", mail);
    await env.ACCOUNTS.prepare('UPDATE "email_requests" SET "expiresAt" = ?')
      .bind(new Date(0).toISOString())
      .run();
    const response = await post(
      {
        step: "code",
        request: asked.request,
        email: "late@example.com",
        code: asked.code,
        next: NEXT,
      },
      asked.cookie,
    );
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('value="late@example.com"');
  });

  it("a code pasted with a space or a dash signs in, with no script to strip it", async () => {
    const mail = fakeMail();
    await person("spaced@example.com");
    const asked = await ask("spaced@example.com", mail);
    expect(asked.html).toContain('maxlength="20"');
    // The browser itself must let it through.
    const pattern = /name="code"[^>]* pattern="([^"]+)"/.exec(asked.html)?.[1];
    expect(`${asked.code.slice(0, 4)} - ${asked.code.slice(4)}`).toMatch(
      new RegExp(`^(?:${pattern})$`, "v"),
    );
    const response = await post(
      {
        step: "code",
        request: asked.request,
        email: "spaced@example.com",
        code: ` ${asked.code.slice(0, 4)} - ${asked.code.slice(4)} `,
        next: NEXT,
      },
      asked.cookie,
    );
    expect(response.headers.get("Location")).toContain(HANDOFF_PATH);
  });

  it("a mailed link pressed when already signed in goes to the page that asked, and only for the browser that asked", async () => {
    const mail = fakeMail();
    await person("twice@example.com");
    const asked = await ask("twice@example.com", mail);
    const token = new URL(asked.link).searchParams.get("token") ?? "";
    const held = await signedIn({ id: "100000000000000902" });
    const stranger = await postLink(token, held.cookie);
    expect(stranger.headers.get("Location")).toBe(`${origin}/`);
    const response = await postLink(token, `${held.cookie}; ${asked.cookie}`);
    expect(expectMoved(response)).toBe(`/?next=${encodeURIComponent(NEXT)}`);
  });

  it("the report's sign-in button leads back to the report", async () => {
    const report = "/signin?report=abuse";
    const page = await (await get("/?report=abuse")).text();
    const way = publicUrl(`/signin?next=${encodeURIComponent(report)}`, origin);
    expect(page).toContain(`href="${way}"`);
    const signIn = await (await get(way.slice(origin.length))).text();
    expect(signIn).toContain(encodeURIComponent(report));
    const held = await signedIn({ id: "100000000000000903" });
    const onward = await get(way.slice(origin.length), held.cookie);
    expect(onward.headers.get("Location")).toBe(publicUrl(report, origin));
  });

  it("a wrong code keeps the step, and another browser's code is refused", async () => {
    const mail = fakeMail();
    await person("wrong@example.com");
    const asked = await ask("wrong@example.com", mail);
    const fields = {
      step: "code",
      request: asked.request,
      email: "wrong@example.com",
      next: NEXT,
    };
    const wrong = await post(
      { ...fields, code: "00000000" === asked.code ? "00000001" : "00000000" },
      asked.cookie,
    );
    expect(wrong.status).toBe(401);
    const again = await wrong.text();
    expect(again).toContain('name="code"');
    expect(hidden(again, "request")).toBe(asked.request);
    const other = await post({ ...fields, code: asked.code }, "");
    expect(other.status).not.toBe(303);
    const right = await post({ ...fields, code: asked.code }, asked.cookie);
    expect(right.status).toBe(303);
  });

  it("five wrong codes and a sixth are answered alike for a known and an unknown address", async () => {
    const mail = fakeMail();
    await person("five-known@example.com");
    const known = await ask("five-known@example.com", mail);
    const unknown = await ask("five-nobody@example.com", mail);
    const wrong = ["00000000", "11111111", "22222222"].find(
      (code) => code !== known.code && code !== unknown.code,
    ) as string;
    const answers = async (asked: typeof known, email: string) => {
      const told = [];
      for (let n = 1; n <= 6; n++) {
        const answer = await post(
          {
            step: "code",
            request: asked.request,
            email,
            next: NEXT,
            code: wrong,
          },
          asked.cookie,
        );
        told.push({
          status: answer.status,
          headers: [...answer.headers],
          html: (await answer.text())
            .replaceAll("<wbr>", "")
            .replaceAll(email, "ADDRESS")
            .replaceAll(asked.request, "REQUEST"),
        });
      }
      return told;
    };
    const one = await answers(known, "five-known@example.com");
    expect(await answers(unknown, "five-nobody@example.com")).toEqual(one);
    expect(one.map(({ status }) => status)).toEqual([
      401, 401, 401, 401, 400, 400,
    ]);
    const says = [CODE_WRONG, GET_NEW_CODE, CODE_EXPIRED];
    expect(
      one.map(({ html }) => says.filter((words) => html.includes(words))),
    ).toEqual([...Array(4).fill([CODE_WRONG]), [GET_NEW_CODE], [CODE_EXPIRED]]);
  });

  it("a link opened without the asking browser's cookie, or prefetched, spends nothing and signs nobody in", async () => {
    const mail = fakeMail();
    const accountId = await person("link@example.com");
    const asked = await ask("link@example.com", mail);
    const path = new URL(asked.link).pathname + new URL(asked.link).search;
    const token = new URL(asked.link).searchParams.get("token") ?? "";

    const prefetch = await get(path, asked.cookie, {
      "Sec-Purpose": "prefetch",
    });
    expect(prefetch.status).toBe(400);
    const elsewhere = await get(path);
    expect(elsewhere.status).toBe(200);
    expect(await elsewhere.text()).not.toContain('name="token"');
    const bare = await postLink(token);
    expect(bare.status).toBe(400);
    expect(bare.headers.getSetCookie().join()).not.toContain("session_token");

    const asking = await get(path, asked.cookie);
    expect(asking.status).toBe(200);
    const continuePage = await asking.text();
    expect(hidden(continuePage, "token")).toBe(token);
    expect(await sessions(accountId)).toBe(0);

    const signedInResponse = await postLink(token, asked.cookie);
    expect(signedInResponse.status).toBe(303);
    expect(signedInResponse.headers.get("Location")).toContain(HANDOFF_PATH);
    expect(await sessions(accountId)).toBe(1);
    const second = await postLink(token, asked.cookie);
    expect(second.status).toBe(400);
    expect(await sessions(accountId)).toBe(1);
  });

  it.each(["stride", "rally"] as const)(
    "binds %s codes to the exact browser sheet and exchanges only that approval",
    async (app) => {
      const mail = fakeMail();
      const email = `${app}-sheet@example.com`;
      const accountId = await person(email);
      const next = app === "stride" ? NEXT : `/apps/gameday?guild=${guildId}`;
      const verifier = randomToken();
      const query = new URLSearchParams({
        app,
        via: "/auth/methods",
        next,
        state: randomToken(),
        code_challenge: await pkce(verifier),
      });
      const startSheet = async () => {
        const start = await SELF.fetch(`${origin}/auth/native/start?${query}`, {
          redirect: "manual",
          headers: { "CF-Connecting-IP": "203.0.113.77" },
        });
        expect(start.status).toBe(302);
        const url = new URL(start.headers.get("Location") ?? "", origin);
        const attempt = url.searchParams.get("sheet") ?? "";
        expect(attempt).toBeTruthy();
        const page = await get(url.pathname + url.search, jarOf(start));
        expect(await page.text()).toContain(
          `action="${origin}/signin?sheet=${attempt}"`,
        );
        return { cookie: jarOf(start), attempt };
      };
      const first = await startSheet();
      const send = (
        fields: Record<string, string>,
        cookie: string,
        attempt: string,
      ) => post(fields, cookie, {}, undefined, `/signin?sheet=${attempt}`);
      const response = await send(
        { step: "email", email, next },
        first.cookie,
        first.attempt,
      );
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain(
        'name="code" inputmode="numeric" autocomplete="one-time-code"',
      );
      expect(html).toContain(
        `action="${origin}/signin?sheet=${first.attempt}"`,
      );
      // "Use another email" stays in the sheet that asked.
      expect(html).toContain(`&#38;sheet=${first.attempt}"`);
      await vi.waitFor(() => expect(mail.sent.length).toBe(1));
      const message = mail.sent[0];
      const product = app === "stride" ? "Stride" : "Rally";
      expect(message?.subject).toBe(`Your ${product} sign-in code`);
      for (const copy of [message?.text, message?.html]) {
        expect(copy).toContain(`Enter it in ${product} within 10 minutes.`);
        expect(copy).not.toContain("Or sign in with this link");
        expect(copy).not.toContain(guildId);
      }
      const link = new URL(linkOf(message?.text ?? ""));
      expect(message?.html).toContain(`href="${link.href}">Sign-in help</a>`);
      const cookie = `${first.cookie}; ${jarOf(response)}`;
      const opened = await get(link.pathname + link.search, cookie);
      expect(opened.status).toBe(200);
      expect(await opened.text()).not.toContain('name="token"');
      const token = link.searchParams.get("token") ?? "";
      expect((await postLink(token, cookie)).status).toBe(400);
      const fields = {
        step: "code",
        request: hidden(html, "request"),
        email,
        code: codeOf(mail.sent[0]?.text ?? ""),
        next,
      };
      const second = await startSheet();
      const other = `${second.cookie}; ${jarOf(response)}`;
      expect((await send(fields, other, first.attempt)).status).toBe(400);
      expect((await send(fields, other, second.attempt)).status).toBe(401);
      expect((await post(fields, cookie)).status).toBe(401);
      expect(await sessions(accountId)).toBe(0);
      const finished = await send(fields, cookie, first.attempt);
      const target = expectMoved(finished);
      expect(jarOf(finished)).not.toContain("session_token");
      expect(target).toBe(`/auth/finish?sheet=${first.attempt}`);
      const result = await get(target, jarOf(finished));
      expect(result.status).toBe(302);
      const callback = new URL(result.headers.get("Location") ?? "");
      expect(callback.pathname).toBe("/native/callback");
      expect(callback.searchParams.size).toBe(2);
      expect(callback.searchParams.get("state")).toBe(query.get("state"));
      const code = callback.searchParams.get("code") ?? "";
      expect(code).toMatch(/^[a-zA-Z0-9_-]{43}$/);
      expect(await sessions(accountId)).toBe(0);
      const swap = () =>
        SELF.fetch(`${origin}/auth/native/exchange`, {
          redirect: "manual",
          method: "POST",
          headers: {
            ...NAVIGATION,
            "Sec-Fetch-Mode": "navigate",
            "Sec-Fetch-Site": "none",
            Origin: "null",
            "User-Agent": `Mozilla/5.0 SharpenAuth/2 SharpenNative/1 ${app === "stride" ? "iOS Stride" : "Android Rally play"}`,
          },
          body: new URLSearchParams({
            app,
            state: query.get("state") ?? "",
            code,
            code_verifier: verifier,
          }),
        });
      expect((await swap()).status).toBe(303);
      expect((await swap()).status).toBe(400);
      expect(await sessions(accountId)).toBe(1);
      const row = await env.ACCOUNTS.prepare(
        'SELECT method FROM "session" WHERE userId = ?',
      )
        .bind(accountId)
        .first();
      expect(row?.method).toBe("email");
    },
  );
  it.each(["iOS Stride", "Android Rally play"])(
    "keeps a code entry inside the requesting %s web view",
    async (suffix) => {
      const mail = fakeMail();
      const email = "appview@example.com";
      const accountId = await person(email);
      const next = suffix.startsWith("iOS") ? NEXT : "/apps/gameday";
      const ua = {
        "User-Agent": `Mozilla/5.0 SharpenAuth/2 SharpenNative/1 ${suffix}`,
      };
      const response = await post({ step: "email", email, next }, "", ua);
      const html = await response.text();
      await vi.waitFor(() => expect(mail.sent.length).toBe(1));
      const product = suffix.startsWith("iOS") ? "Stride" : "Rally";
      expect(mail.sent[0]?.subject).toBe(`Your ${product} sign-in code`);
      const link = new URL(linkOf(mail.sent[0]?.text ?? ""));
      const outside = await get(link.pathname + link.search);
      expect(await outside.text()).toContain("Enter the code in the app");
      const finish = await post(
        {
          step: "code",
          email,
          next,
          code: codeOf(mail.sent[0]?.text ?? ""),
          request: hidden(html, "request"),
        },
        jarOf(response),
        ua,
      );
      expect(finish.status).toBe(303);
      expect(finish.headers.get("Location")).toBe(HANDOFF_PATH);
      expect(await sessions(accountId)).toBe(1);
    },
  );
  it("every step posts to /signin, and every sign-in step refuses a foreign origin or a non-form body", async () => {
    const mail = fakeMail();
    await person("forms@example.com");
    await demo();
    const email = await get(`/signin?next=${encodeURIComponent(NEXT)}`);
    const code = await ask("forms@example.com", mail);
    const password = await post({
      step: "email",
      email: demoName,
      next: "/apps/player",
    });
    for (const html of [await email.text(), code.html, await password.text()]) {
      const actions = [
        ...html.matchAll(/<form[^>]*sign-in-form[^>]*action="([^"]+)"/g),
      ].map((m) => new URL(m[1] ?? "").pathname);
      expect(actions.length).toBeGreaterThan(0);
      expect(actions).toEqual(actions.map(() => "/signin"));
    }
    for (const step of ["email", "code", "password"]) {
      const foreign = await post(
        { step, email: "forms@example.com", next: NEXT },
        "",
        { Origin: "https://evil.example" },
      );
      expect(foreign.status).toBe(403);
      const json = await SELF.fetch(`${origin}/signin`, {
        method: "POST",
        redirect: "manual",
        headers: {
          Origin: origin,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ step, email: "forms@example.com", next: NEXT }),
      });
      expect(json.status).toBe(400);
    }
    expect(mail.sent).toHaveLength(1);
  });

  it("answers a page left open too long with the typed address and one press to go on", async () => {
    const fields = { step: "email", email: "kept@example.com", next: NEXT };
    const stale = await post({ ...fields, old: "1" });
    expect(stale.status).toBe(400);
    const html = await stale.text();
    expect(html).toContain("This page is out of date");
    expect(hidden(html, "email")).toBe("kept@example.com");
    expect(hidden(html, "step")).toBe("email");
    const sheet = await post(
      fields,
      "",
      {},
      "198.51.100.9",
      "/signin?sheet=gone",
    );
    expect(sheet.status).toBe(400);
    expect(await sheet.text()).not.toContain('<form class="stack sign-in');
    const link = await SELF.fetch(`${origin}/auth/email`, {
      method: "POST",
      headers: { Origin: "https://evil.example" },
      body: new URLSearchParams({ token: "x" }),
    });
    expect(link.status).toBe(403);
    expect(await link.text()).toContain("This page is out of date");
  });

  it("the link page sets the no-referrer header and a same-origin meta, is never cached, points only at our own hosts, and no log line carries a token, code or address", async () => {
    const mail = fakeMail();
    await person("quiet@example.com");
    const asked = await ask("quiet@example.com", mail);
    const token = new URL(asked.link).searchParams.get("token") ?? "";
    const page = await get(
      new URL(asked.link).pathname + new URL(asked.link).search,
      asked.cookie,
    );
    const html = await page.text();
    // The header is the site's no-referrer; the page's own tag lets the browser send an Origin on the one POST and nothing leaves the site.
    expect(page.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(page.headers.get("Cache-Control")).toContain("no-store");
    expect(html).toContain('name="referrer" content="same-origin"');
    expect(html).toContain('action="https://auth.sharpen.here/auth/email"');
    // Every absolute URL on the page, compared by parsed host: `sharpen.here.evil.com` is not ours.
    const ours = (u: string) => {
      const { hostname } = new URL(u);
      return hostname === "sharpen.here" || hostname.endsWith(".sharpen.here");
    };
    expect(ours("https://sharpen.here.evil.com/x")).toBe(false);
    expect(ours("https://evilsharpen.here/x")).toBe(false);
    const urls = [
      ...html.matchAll(/(?:src|href|action)="(https?:\/\/[^"]*)"/g),
    ].map((match) => match[1] as string);
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.filter((u) => !ours(u))).toEqual([]);
    await post(
      {
        step: "code",
        request: asked.request,
        email: "quiet@example.com",
        code: "99999999" === asked.code ? "99999998" : "99999999",
        next: NEXT,
      },
      asked.cookie,
    );
    expectNoSecrets(token, asked.code, "quiet@example.com");
  });

  it("too many requests answer the limit page and send nothing", async () => {
    const mail = fakeMail();
    const address = "limit@example.com";
    let last: Response | undefined;
    for (let i = 0; i < 6; i++) {
      last = await post({ step: "email", email: address, next: NEXT });
      if (last.status === 429) break;
    }
    expect(last?.status).toBe(429);
    expect(await last?.text()).toContain('data-scene="limited"');
    await vi.waitFor(() => expect(mail.sent.length).toBeGreaterThan(0));
    const count = mail.sent.length;
    await post({ step: "email", email: address, next: NEXT });
    expect(mail.sent.length).toBe(count);
  });

  it("keeps the code page when Send again is limited", async () => {
    const mail = fakeMail();
    const email = "again@example.com";
    const asked = await ask(email, mail);
    let last: Response | undefined;
    for (let i = 0; i < 6 && last?.status !== 429; i++)
      last = await post(
        { step: "email", email, next: NEXT, request: asked.request },
        asked.cookie,
      );
    expect(last?.status).toBe(429);
    const html = (await last?.text()) ?? "";
    expect(html).toContain(EMAIL_LIMITED);
    expect(html).toContain('name="code"');
    expect(hidden(html, "request")).toBe(asked.request);
    // A made-up request never gets a code page.
    const foreign = await post({
      step: "email",
      email,
      next: NEXT,
      request: "../../made-up",
    });
    expect(foreign.status).toBe(429);
    expect(await foreign.text()).not.toContain('name="code"');
  });
});
