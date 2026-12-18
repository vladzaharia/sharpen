import {
  createExecutionContext,
  env,
  SELF,
  waitOnExecutionContext,
} from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { accountsContext } from "../src/accounts";
import { PLACEHOLDER_EMAIL_DOMAIN } from "../src/accounts/lifetimes";
import { ACCOUNT_METHODS } from "../src/accounts/methods";
import { hashPassword } from "../src/accounts/password";
import { issueSession } from "../src/accounts/session";
import { isDemoUsername } from "../src/accounts/username";
import { randomToken, signIns } from "../src/auth";
import type { Env } from "../src/env";
import worker from "../src/index";
import { nativeKey, pkce } from "../src/native-auth";
import { fakeDiscord } from "./fakes/discord";
import { signedIn } from "./session";
import { outbound } from "./setup";

const bindings = env as unknown as Env;
const origin = "https://sharpen.example";
const authOrigin = "https://auth.sharpen.here";
const P = "100000000000000051";
const Q = "100000000000000052";

const one = async <T>(sql: string, ...values: unknown[]) =>
  (await env.ACCOUNTS.prepare(sql)
    .bind(...values)
    .first<T>()) as T;
const methodOf = async (token: string) =>
  (
    await one<{ method: string | null }>(
      `SELECT "method" FROM "session" WHERE "token" = ?`,
      token,
    )
  ).method;

let visitor = 0;
const visit = (input: string, init: RequestInit = {}) => {
  const headers = new Headers(init.headers);
  headers.set("CF-Connecting-IP", `198.51.100.${++visitor % 250}`);
  return SELF.fetch(input, { redirect: "manual", ...init, headers });
};
const cookies = (...responses: Response[]) =>
  responses
    .flatMap((r) => r.headers.getSetCookie())
    .map((line) => line.split(";")[0])
    .join("; ");

/** Start Discord sign-in, answer as `id`, and run the library's callback. Returns the callback and the session token it set. */
async function discordCallbackFor(
  id: string,
  username = "Skater",
  email?: string,
) {
  const start = await visit(`${authOrigin}/auth/discord?interactive=0`);
  const state = new URL(start.headers.get("Location") ?? "").searchParams.get(
    "state",
  );
  fakeDiscord(outbound, { id, username, email });
  const callback = await visit(
    `${authOrigin}/auth/callback/discord?code=c&state=${state}`,
    { headers: { Cookie: cookies(start) } },
  );
  return callback;
}

describe("how a session started", () => {
  it("a Discord sign-in keeps the person's email", async () => {
    const p = await signedIn({ id: P });
    await env.ACCOUNTS.prepare(
      `UPDATE "user" SET "email" = 'p@example.com', "emailVerified" = 1 WHERE "id" = ?`,
    )
      .bind(p.accountId)
      .run();
    // Discord reports another verified address; it must not replace the person's.
    await discordCallbackFor(P, "renamed", "discord-says@example.com");
    expect(
      await one(
        `SELECT "email","emailVerified","name" FROM "user" WHERE "id" = ?`,
        p.accountId,
      ),
    ).toEqual({ email: "p@example.com", emailVerified: 1, name: "renamed" });
  });

  it("each session records the method that started it", async () => {
    // Discord callback.
    const callback = await discordCallbackFor(Q);
    const person = await one<{ id: string }>(
      `SELECT "id" FROM "user" WHERE "discordId" = ?`,
      Q,
    );
    expect(
      (
        await one<{ method: string }>(
          `SELECT "method" FROM "session" WHERE "userId" = ?`,
          person.id,
        )
      ).method,
    ).toBe("discord");
    expect(callback.status).toBe(302);

    // Demo password sign-in.
    const { internalAdapter } = await accountsContext(bindings, authOrigin);
    const demo = await internalAdapter.createUser(
      {
        name: "Demo",
        email: "review@sharpen.here",
        emailVerified: false,
        username: "review@sharpen.here",
        kind: "demo",
      },
      { method: "admin" },
    );
    await internalAdapter.linkAccount({
      userId: demo.id,
      providerId: "credential",
      accountId: demo.id,
      password: await hashPassword("d".repeat(32)),
    });
    const ctx = createExecutionContext();
    const signedInDemo = await worker.fetch(
      new Request(`${authOrigin}/signin`, {
        method: "POST",
        headers: {
          Origin: authOrigin,
          "Sec-Fetch-Site": "same-origin",
          "CF-Connecting-IP": "203.0.113.200",
        },
        body: new URLSearchParams({
          step: "password",
          username: "review@sharpen.here",
          password: "d".repeat(32),
          next: "/apps/player",
        }),
      }),
      bindings,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(signedInDemo.status).toBe(303);
    expect(
      (
        await one<{ method: string }>(
          `SELECT "method" FROM "session" WHERE "userId" = ?`,
          demo.id,
        )
      ).method,
    ).toBe("password");

    // The server's own sessions.
    const emailed = await issueSession(
      bindings,
      origin,
      person.id,
      undefined,
      "email",
    );
    expect(await methodOf(emailed.token)).toBe("email");
    expect(emailed.session.method).toBe("email");
    const activity = await issueSession(
      bindings,
      origin,
      person.id,
      "activity",
      "discord",
    );
    expect(await methodOf(activity.token)).toBe("discord");
    const old = await issueSession(bindings, origin, person.id);
    expect(await methodOf(old.token)).toBeNull();
    expect(old.session.method).toBeNull();
    for (const invalid of ["password", "unregistered"]) {
      await expect(
        issueSession(
          bindings,
          origin,
          person.id,
          undefined,
          invalid as "email",
        ),
      ).rejects.toThrow();
    }
  });

  it.each(ACCOUNT_METHODS)("handoff for $id", async ({ id: provider }) => {
    const person = await signedIn({ id: "100000000000000053" });
    const host = authOrigin;
    let step = 0;
    // Advance the recorded event times so the last approval follows the earlier removal.
    const issued = (offset = 0) => new Date(step * 1000 + offset).toISOString();
    const approve = async () => {
      step += 1;
      const state = randomToken();
      const code = randomToken();
      const verifier = randomToken();
      const challenge = await pkce(verifier);
      const proof = await nativeKey({ app: "stride", state, challenge }, code);
      const issuedAt = issued();
      await signIns(bindings, proof.row).saveNativeApproval(
        proof.row,
        await proof.seal({
          accountId: person.accountId,
          issuedAt,
          next: "/apps/player",
          method: provider,
        }),
      );
      const fields = {
        app: "stride",
        state,
        code,
        code_verifier: verifier,
      };
      return { issuedAt, fields };
    };
    const exchange = (fields: Record<string, string>) =>
      SELF.fetch(`${host}/auth/native/exchange`, {
        redirect: "manual",
        method: "POST",
        body: new URLSearchParams(fields).toString(),
        headers: {
          "User-Agent": "Mozilla/5.0 SharpenNative/1 Android Stride direct",
          Origin: "null",
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Site": "none",
          "Sec-Fetch-Dest": "document",
          "Content-Type": "application/x-www-form-urlencoded",
          "CF-Connecting-IP": `192.0.2.${step + 1}`,
        },
      });
    const event = async (kind: string, method: string | null, at: string) =>
      env.ACCOUNTS.prepare(
        `INSERT INTO "account_events" ("id","accountId","actorAccountId","kind","guildId","method","createdAt") VALUES (?1,?2,?2,?3,NULL,?4,?5)`,
      )
        .bind(crypto.randomUUID(), person.accountId, kind, method, at)
        .run();
    const later = () => issued(1);

    let sealed = await approve();
    await event("method-added", provider, later());
    const added = await exchange(sealed.fields);
    expect(added.status).toBe(303);
    expect(
      await methodOf(
        decodeURIComponent(
          cookieValue(added, "__Secure-sharpen.session_token"),
        ).split(".")[0] ?? "",
      ),
    ).toBe(provider);
    expect((await exchange(sealed.fields)).status).toBe(400);

    sealed = await approve();
    await event(
      "method-removed",
      provider === "discord" ? "email" : "discord",
      later(),
    );
    expect((await exchange(sealed.fields)).status).toBe(303);

    sealed = await approve();
    await event("method-removed", provider, later());
    expect((await exchange(sealed.fields)).status).toBe(400);

    sealed = await approve();
    await event("signed-out-everywhere", null, later());
    expect((await exchange(sealed.fields)).status).toBe(400);
  });

  it("a demo username is email-shaped", () => {
    expect(isDemoUsername("review@sharpen.here")).toBe(true);
    for (const bad of ["review", "a@b", `1@${PLACEHOLDER_EMAIL_DOMAIN}`])
      expect(isDemoUsername(bad)).toBe(false);
  });

  it("a real email never takes part in Discord's account recovery", async () => {
    const first = await signedIn({ id: "100000000000000054" });
    await env.ACCOUNTS.prepare(
      `UPDATE "user" SET "email" = 'p@example.com', "emailVerified" = 1 WHERE "id" = ?`,
    )
      .bind(first.accountId)
      .run();
    await env.ACCOUNTS.prepare(`DELETE FROM "account" WHERE "userId" = ?`)
      .bind(first.accountId)
      .run();
    await discordCallbackFor("100000000000000055", "Skater", "p@example.com");
    const second = await one<{ id: string }>(
      `SELECT "id" FROM "user" WHERE "discordId" = ?`,
      "100000000000000055",
    );
    expect(second.id).not.toBe(first.accountId);
    // Discord's address is never taken as the new account's, and the first account keeps its own.
    expect(
      (
        await one<{ email: string; emailVerified: number }>(
          `SELECT "email","emailVerified" FROM "user" WHERE "id" = ?`,
          second.id,
        )
      ).email,
    ).toBe(`100000000000000055@${PLACEHOLDER_EMAIL_DOMAIN}`);
    expect(
      await one(
        `SELECT "email","emailVerified" FROM "user" WHERE "id" = ?`,
        first.accountId,
      ),
    ).toEqual({ email: "p@example.com", emailVerified: 1 });
    expect(
      await one(
        `SELECT count(*) AS n FROM "account" WHERE "userId" = ?`,
        first.accountId,
      ),
    ).toEqual({ n: 0 });
  });
});

function cookieValue(response: Response, name: string) {
  const line = response.headers
    .getSetCookie()
    .find((c) => c.startsWith(`${name}=`));
  return line?.split(";")[0]?.slice(name.length + 1) ?? "";
}
