import { env, SELF } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import { signOutEverywhere } from "../src/accounts/events";
import type { Env } from "../src/env";
import { signedIn, type TestSession } from "./session";

const origin = "https://sharpen.example";
const P = "100000000000000041";
const A = "100000000000000051";
const G = "100000000000000002";

const jsonWrite = (s: TestSession) => ({
  method: "POST",
  headers: {
    Cookie: s.cookie,
    Origin: origin,
    "Content-Type": "application/json",
    "X-CSRF-Token": s.csrf,
  },
  body: "{}",
});
const count = async (from: string, ...binds: string[]) =>
  (
    await env.ACCOUNTS.prepare(`SELECT count(*) AS n FROM ${from}`)
      .bind(...binds)
      .first<{ n: number }>()
  )?.n;

it("sign out everywhere ends every session at once, including an Activity bearer and a renewal racing it", async () => {
  const web = await signedIn({ id: P });
  const phone = await signedIn({ id: P });
  const bearer = await signedIn({ id: P }, { audience: "activity" });
  const actor = await signedIn({ id: A });
  // A renewal is due on the web session. It updates that row in place and never inserts one, so three sessions end however the race falls.
  vi.setSystemTime(new Date("2030-01-02T12:00:01Z"));
  const [result] = await Promise.all([
    signOutEverywhere(
      env as Env,
      { accountId: web.accountId },
      { accountId: actor.accountId, guildId: G },
    ),
    SELF.fetch(`${origin}/api/session`, { headers: { Cookie: web.cookie } }),
  ]);
  expect(result).toEqual({ ended: 3 });
  for (const s of [web, phone])
    expect(
      (await SELF.fetch(`${origin}/api/logout`, jsonWrite(s))).status,
    ).toBe(401); // a write reads the database
  expect(
    (
      await SELF.fetch(`${origin}/api/session`, {
        headers: { Authorization: bearer.authorization as string },
      })
    ).status,
  ).toBe(401);
  expect(await count(`session WHERE "userId" = ?`, web.accountId)).toBe(0);
  expect(await count(`session WHERE "userId" = ?`, actor.accountId)).toBe(1);
});

it("every sign out everywhere is recorded once, by who, where and when, and nothing else", async () => {
  const target = await signedIn({ id: P });
  const actor = await signedIn({ id: A });
  await signOutEverywhere(
    env as Env,
    { accountId: target.accountId },
    { accountId: actor.accountId, guildId: G },
  );
  expect(
    await signOutEverywhere(
      env as Env,
      { accountId: target.accountId },
      { accountId: actor.accountId, guildId: G },
    ),
  ).toEqual({ ended: 0 }); // duplicate delivery
  const rows = (
    await env.ACCOUNTS.prepare(`SELECT * FROM "account_events"`).all()
  ).results;
  expect(rows).toEqual([
    {
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      accountId: target.accountId,
      actorAccountId: actor.accountId,
      kind: "signed-out-everywhere",
      guildId: G,
      method: null,
      createdAt: "2030-01-01T12:00:00.000Z",
    },
  ]);
  const token = decodeURIComponent(target.cookie.split("=")[1] as string).split(
    ".",
  )[0] as string;
  expect(JSON.stringify(rows)).not.toContain(token);
  expect(JSON.stringify(rows)).not.toContain("@");
});

it("an account with no live session records nothing", async () => {
  const target = await signedIn({ id: P });
  const actor = await signedIn({ id: A });
  await env.ACCOUNTS.prepare(
    `UPDATE "session" SET "expiresAt" = ? WHERE "userId" = ?`,
  )
    .bind("2029-12-31T00:00:00.000Z", target.accountId)
    .run();
  expect(
    await signOutEverywhere(
      env as Env,
      { accountId: target.accountId },
      { accountId: actor.accountId, guildId: null },
    ),
  ).toEqual({ ended: 1 });
  expect(await count(`"account_events"`)).toBe(0);
});
