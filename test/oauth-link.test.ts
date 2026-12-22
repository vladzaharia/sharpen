import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { issueSession } from "../src/accounts/session";
import { HANDOFF_PATH } from "../src/auth";
import { PROVIDER_ALREADY, PROVIDER_TAKEN } from "../src/copy";
import type { Env } from "../src/env";
import worker from "../src/index";
import { fakeApple } from "./fakes/apple";
import { fakeGoogle } from "./fakes/google";
import { generateKey, withCredentials } from "./fakes/oauth-keys";
import { signedIn, type TestSession } from "./session";
import { outbound } from "./setup";

const base = env as unknown as Env;
const auth = "https://auth.sharpen.here";
const PLAYER = "https://player.sharpen.here";
const APPLE = "https://appleid.apple.com";
const NEXT = "/apps/player/profile";
type Provider = "apple" | "google";
const PROVIDERS: Provider[] = ["apple", "google"];
const SESSION_COOKIE = "__Secure-sharpen.session_token";
const NAVIGATION = { "Sec-Fetch-Dest": "document", Accept: "text/html" };

let key: Awaited<ReturnType<typeof generateKey>>;
let configured: Env;
beforeAll(async () => {
  key = await generateKey();
  configured = await withCredentials(base, { apple: key.pem, google: true });
});

/** The cookies a browser holds, by name. */
class Jar {
  cookies = new Map<string, string>();
  constructor(session?: TestSession) {
    if (session) this.cookies.set(SESSION_COOKIE, session.cookie);
  }
  take(response: Response) {
    for (const line of response.headers.getSetCookie()) {
      const [pair = "", ...attributes] = line.split("; ");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at);
      if (attributes.includes("Max-Age=0") || at === pair.length - 1)
        this.cookies.delete(name);
      else this.cookies.set(name, pair);
    }
  }
  get header() {
    return [...this.cookies.values()].join("; ");
  }
}

async function call(url: string, init: RequestInit = {}, using = configured) {
  const headers = new Headers(init.headers);
  headers.set("CF-Connecting-IP", "203.0.113.9");
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(url, { redirect: "manual", ...init, headers }),
    using,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}
const get = async (path: string, jar: Jar) => {
  const response = await call(new URL(path, auth).toString(), {
    headers: { ...NAVIGATION, Cookie: jar.header },
  });
  jar.take(response);
  return response;
};
/** My Profile's Link button: a form post from the player host to the auth host. */
const start = async (
  provider: Provider,
  jar: Jar,
  fields: Record<string, string>,
  headers: Record<string, string> = {},
  using = configured,
) => {
  const response = await call(
    `${auth}/auth/link/${provider}`,
    {
      method: "POST",
      headers: {
        Origin: PLAYER,
        "Sec-Fetch-Site": "same-site",
        Cookie: jar.header,
        ...headers,
      },
      body: new URLSearchParams(fields),
    },
    using,
  );
  jar.take(response);
  return response;
};
const locationOf = (response: Response) =>
  response.headers.get("Location") ?? "";

/** The provider's side of an attempt: where the callback sends the browser. */
async function answer(provider: Provider, jar: Jar, target: URL, sub: string) {
  const state = target.searchParams.get("state") ?? "";
  if (provider === "google") {
    fakeGoogle(outbound, { sub });
    return get(`/auth/callback/google?code=google-code&state=${state}`, jar);
  }
  await fakeApple(
    outbound,
    { sub, nonce: target.searchParams.get("nonce") },
    { secretKey: key.publicKey },
  );
  const posted = await call(`${auth}/auth/callback/apple`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: APPLE,
    },
    body: new URLSearchParams({ code: "apple-code", state }),
  });
  expect(posted.status).toBe(302);
  return get(locationOf(posted), jar);
}

/** A person whose session started with Discord, or another way. */
async function via(
  id: string,
  method: "discord" | "email" = "discord",
  options: { audience?: "review" } = {},
): Promise<TestSession> {
  const session = await signedIn({ id }, options);
  const issued = await issueSession(
    base,
    "https://sharpen.example",
    session.accountId,
    options.audience,
    method,
  );
  return {
    ...session,
    cookie: `${SESSION_COOKIE}=${issued.signed}`,
    csrf: issued.session.csrf,
    key: issued.session.key,
  };
}

const one = async <T>(sql: string, ...values: unknown[]) =>
  (await env.ACCOUNTS.prepare(sql)
    .bind(...values)
    .first<T>()) as T;
const count = async (from: string, ...values: unknown[]) =>
  (await one<{ n: number }>(`SELECT count(*) AS n FROM ${from}`, ...values)).n;
/** An 18-digit Discord ID unique to the test, the provider and the person. */
const pid = (test: number, provider: Provider, person = 1) =>
  `300000000000000${test}${PROVIDERS.indexOf(provider)}${person}`;
const holder = async (provider: Provider, sub: string) =>
  (
    await one<{ userId: string } | null>(
      `SELECT "userId" FROM "account" WHERE "providerId" = ? AND "accountId" = ?`,
      provider,
      sub,
    )
  )?.userId ?? null;
const rowsOf = (accountId: string, provider: Provider) =>
  count(
    `"account" WHERE "userId" = ? AND "providerId" = ?`,
    accountId,
    provider,
  );
const events = (accountId: string, kind: string, provider: Provider) =>
  count(
    `"account_events" WHERE "accountId" = ? AND "kind" = ? AND "method" = ?`,
    accountId,
    kind,
    provider,
  );
const hold = (accountId: string, provider: Provider, sub: string) =>
  env.ACCOUNTS.prepare(
    `INSERT INTO "account" ("id","accountId","providerId","userId","createdAt","updatedAt") VALUES (?,?,?,?,?,?)`,
  )
    .bind(
      crypto.randomUUID(),
      sub,
      provider,
      accountId,
      new Date().toISOString(),
      new Date().toISOString(),
    )
    .run();

/** Link through My Profile and the provider's answer, up to the handoff. */
async function link(person: TestSession, provider: Provider, sub: string) {
  const jar = new Jar(person);
  const started = await start(provider, jar, {
    csrf: person.csrf,
    next: NEXT,
  });
  expect(started.status).toBe(303);
  const target = new URL(locationOf(started));
  expect(target.origin).toBe(
    provider === "apple" ? APPLE : "https://accounts.google.com",
  );
  const back = await answer(provider, jar, target, sub);
  return { jar, started, target, back };
}

describe("linking Apple or Google from My Profile on the web", () => {
  it("starting a link needs the session's token", async () => {
    for (const provider of PROVIDERS) {
      const person = await via(pid(0, provider, 1));
      const fields = { csrf: person.csrf, next: NEXT };
      const refused = async (
        response: Response | Promise<Response>,
        status: number,
      ) => {
        const out = await response;
        expect(out.status).toBe(status);
        expect(locationOf(out)).toBe("");
        expect(out.headers.getSetCookie().join("\n")).not.toContain(
          "sharpen_link",
        );
      };
      // No token, a wrong token, a foreign origin, a cross-site fetch and a wrong body type.
      await refused(start(provider, new Jar(person), { next: NEXT }), 403);
      await refused(
        start(provider, new Jar(person), { ...fields, csrf: "x".repeat(43) }),
        403,
      );
      await refused(
        start(provider, new Jar(person), fields, {
          Origin: "https://evil.example",
        }),
        403,
      );
      await refused(
        start(provider, new Jar(person), fields, {
          "Sec-Fetch-Site": "cross-site",
        }),
        403,
      );
      await refused(
        start(provider, new Jar(person), fields, {
          "Content-Type": "application/json",
        }),
        403,
      );
      // No session at all.
      await refused(start(provider, new Jar(), fields), 401);
      // A session an email sign-in started cannot add a method, even with its own token.
      const byEmail = await via(pid(0, provider, 2), "email");
      await refused(
        start(provider, new Jar(byEmail), { csrf: byEmail.csrf, next: NEXT }),
        403,
      );
      // A provider without credentials has no start.
      await refused(start(provider, new Jar(person), fields, {}, base), 404);
      expect(await rowsOf(person.accountId, provider)).toBe(0);
      // The same request with the token goes to the provider.
      const ok = await start(provider, new Jar(person), fields);
      expect(ok.status).toBe(303);
      expect(locationOf(ok)).toContain(
        provider === "apple" ? APPLE : "accounts.google.com",
      );
      expect(await rowsOf(person.accountId, provider)).toBe(0);
    }
  });

  it("links once, on the account that asked, and records it once", async () => {
    for (const provider of PROVIDERS) {
      const person = await via(pid(1, provider, 1));
      const sub = `${provider}-sub-mine`;
      const { jar, back } = await link(person, provider, sub);
      expect(locationOf(back)).toBe("/auth/linked");
      const done = await get("/auth/linked", jar);
      expect(done.status).toBe(303);
      expect(locationOf(done)).toBe(HANDOFF_PATH);
      expect(await holder(provider, sub)).toBe(person.accountId);
      expect(await events(person.accountId, "method-added", provider)).toBe(1);
    }
  });

  it("an Apple or Google identity already on another account is refused, and a second of the same provider is refused", async () => {
    for (const provider of PROVIDERS) {
      // Another account holds the identity.
      const owner = await via(pid(2, provider, 1));
      const sub = `${provider}-sub-taken`;
      await hold(owner.accountId, provider, sub);
      const other = await via(pid(2, provider, 2));
      const taken = await link(other, provider, sub);
      expect(locationOf(taken.back)).toBe(
        "/auth/linked?error=account_already_linked_to_different_user",
      );
      const page = await get(locationOf(taken.back), taken.jar);
      expect(page.status).toBe(409);
      expect(await page.text()).toContain(PROVIDER_TAKEN);
      expect(await holder(provider, sub)).toBe(owner.accountId);
      expect(await rowsOf(other.accountId, provider)).toBe(0);
      expect(await events(other.accountId, "method-added", provider)).toBe(0);

      // A second of the same provider is refused at the start, with no redirect.
      const again = await start(provider, new Jar(owner), {
        csrf: owner.csrf,
        next: NEXT,
      });
      expect(again.status).toBe(400);
      expect(locationOf(again)).toBe("");
      expect(await again.text()).toContain(PROVIDER_ALREADY);

      // And if the callback is reached anyway: a link started before the first one landed.
      const racer = await via(pid(2, provider, 3));
      const jar = new Jar(racer);
      const started = await start(provider, jar, {
        csrf: racer.csrf,
        next: NEXT,
      });
      expect(started.status).toBe(303);
      await hold(racer.accountId, provider, `${provider}-sub-first`);
      const late = await answer(
        provider,
        jar,
        new URL(locationOf(started)),
        `${provider}-sub-second`,
      );
      expect(locationOf(late)).toMatch(/^\/auth\/linked\?error=/);
      expect(await holder(provider, `${provider}-sub-second`)).toBeNull();
      expect(await rowsOf(racer.accountId, provider)).toBe(1);
      expect(await events(racer.accountId, "method-added", provider)).toBe(0);
    }
  });

  it("a demo account and an administrator can add no method", async () => {
    for (const provider of PROVIDERS) {
      const demo = await via(`demo-link-${provider}`, "discord", {
        audience: "review",
      });
      const refused = await start(provider, new Jar(demo), {
        csrf: demo.csrf,
        next: NEXT,
      });
      expect(refused.status).toBe(401);
      expect(locationOf(refused)).toBe("");
      expect(await rowsOf(demo.accountId, provider)).toBe(0);
    }
    // No route adds or links a method to another person's account, for anyone.
    const admin = await via("200000000000030011");
    const target = await via("200000000000030021");
    const attempt = (session: TestSession | null, path: string) =>
      call(`https://sharpen.here${path}`, {
        method: "POST",
        headers: {
          Origin: "https://sharpen.here",
          "Content-Type": "application/json",
          "X-CSRF-Token": session?.csrf ?? "",
          ...(session ? { Cookie: session.cookie } : {}),
        },
        body: JSON.stringify({ method: "apple" }),
      });
    for (const session of [admin, null]) {
      const nothing = await attempt(session, "/api/platform/accounts/none");
      const unserved = await attempt(session, "/api/nothing");
      for (const path of [
        `/api/people/account/${target.accountId}/link`,
        `/api/people/account/${target.accountId}/add`,
        `/api/platform/accounts/${target.accountId}/add`,
        `/api/platform/accounts/${target.accountId}/link`,
      ]) {
        // Answered as a path nobody serves, and never as a success.
        const response = await attempt(session, path);
        expect(response.status, path).toBeGreaterThanOrEqual(400);
        expect(response.status, path).toBe(
          path.startsWith("/api/people") ? unserved.status : nothing.status,
        );
      }
    }
    for (const provider of PROVIDERS)
      expect(await rowsOf(target.accountId, provider)).toBe(0);
  });

  it("removing Apple ends its sessions and records once", async () => {
    for (const provider of PROVIDERS) {
      const person = await via(pid(4, provider, 1));
      await hold(person.accountId, provider, `${provider}-sub-remove`);
      const through = await issueSession(
        base,
        "https://sharpen.example",
        person.accountId,
        undefined,
        "email",
      );
      await env.ACCOUNTS.prepare(
        `UPDATE "session" SET "method" = ? WHERE "token" = ?`,
      )
        .bind(provider, through.token)
        .run();
      const sessions = (method: string) =>
        count(
          `"session" WHERE "userId" = ? AND "method" = ?`,
          person.accountId,
          method,
        );
      expect(await sessions(provider)).toBe(1);
      const remove = () =>
        call(`https://sharpen.here/api/account/methods/remove`, {
          method: "POST",
          headers: {
            Cookie: person.cookie,
            Origin: "https://sharpen.here",
            "Content-Type": "application/json",
            "X-CSRF-Token": person.csrf,
          },
          body: JSON.stringify({ method: provider }),
        });
      // The session the provider started cannot remove it; Discord's can, twice at once.
      const refused = await call(
        `https://sharpen.here/api/account/methods/remove`,
        {
          method: "POST",
          headers: {
            Cookie: `${SESSION_COOKIE}=${through.signed}`,
            Origin: "https://sharpen.here",
            "Content-Type": "application/json",
            "X-CSRF-Token": through.session.csrf,
          },
          body: JSON.stringify({ method: provider }),
        },
      );
      expect(refused.status).toBe(403);
      expect(await rowsOf(person.accountId, provider)).toBe(1);

      const [first, second] = await Promise.all([remove(), remove()]);
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(await first.json()).toEqual({ removed: true });
      expect(await rowsOf(person.accountId, provider)).toBe(0);
      expect(await sessions(provider)).toBe(0);
      // Discord stays, with its session.
      expect(await sessions("discord")).toBeGreaterThan(0);
      expect(await events(person.accountId, "method-removed", provider)).toBe(
        1,
      );
    }
  });
});
