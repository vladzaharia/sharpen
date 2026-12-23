import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { originOf } from "../src/hosts";
import { fakeGuilds } from "./fakes/guilds";
import { signedIn } from "./session";
import { outbound } from "./setup";

const origin = "https://sharpen.example";
const A = "100000000000000002";
const ADMIN = "100000000000000061";
const PA = "100000000000000062";

beforeEach(() =>
  fakeGuilds(outbound, [
    {
      id: A,
      roles: [{ id: "adm", permissions: "8" }],
      members: { [ADMIN]: ["adm"], [PA]: [] },
    },
  ]),
);

describe("another person’s account", () => {
  it("is not readable or writable by a server administrator", async () => {
    const admin = await signedIn({ id: ADMIN });
    const pa = await signedIn({ id: PA });
    for (const base of [origin, originOf("https://sharpen.here", "admin")])
      for (const method of ["GET", "POST"] as const) {
        const call = (path: string) =>
          SELF.fetch(`${base}${path}?guild=${A}&id=${PA}`, {
            method,
            headers: {
              Cookie: admin.cookie,
              Origin: base,
              "Content-Type": "application/json",
              "X-CSRF-Token": admin.csrf,
            },
            body: method === "POST" ? JSON.stringify({ id: PA }) : undefined,
          });
        // Answered as a path nobody serves.
        const nothing = await call("/api/nothing");
        expect(nothing.status).toBeGreaterThanOrEqual(400);
        const unserved = await nothing.text();
        for (const path of [
          "/api/people/account",
          "/api/people/account/sign-out",
          "/api/people/account/add",
          "/api/people/account/remove",
        ]) {
          const response = await call(path);
          expect(response.status, `${method} ${base}${path}`).toBe(
            nothing.status,
          );
          expect(await response.text()).toBe(unserved);
        }
      }
    expect(
      await env.ACCOUNTS.prepare(
        `SELECT count(*) AS n FROM session WHERE "userId" = ?`,
      )
        .bind(pa.accountId)
        .first(),
    ).toEqual({ n: 1 });
  });
});
