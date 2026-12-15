import { runInDurableObject, SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { signCookie } from "../src/auth";
import type { Env } from "../src/env";
import { connectEquipment } from "../src/equipment-controls";
import type { Actor } from "../src/settings";
import { namespace, nextId, sessionCookie } from "./helpers";
import { expectLogs, outbound } from "./setup";

const secret = "test-session-secret-at-least-32-characters";
// The operator the test worker is configured with (vitest.config.ts).
const configured = "100000000000000900";
const withOperators = (value: string) =>
  ({ ...env, PLATFORM_OPERATORS: value }) as unknown as Env;

/** Discord answers for the person in a target server they hold `own` in and a source server they hold `source` in. */
function servers(
  userId: string,
  target: { id: string; permissions: string },
  source: { id: string; permissions: string },
) {
  outbound.mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname;
    const guild = path.includes(source.id) ? source : target;
    if (path.endsWith(`/members/${userId}`))
      return Response.json({
        roles: [],
        user: { id: userId, username: "Skater" },
      });
    if (path.endsWith("/roles"))
      return Response.json([{ id: guild.id, permissions: guild.permissions }]);
    if (path.endsWith(`/guilds/${guild.id}`))
      return Response.json({ owner_id: nextId() });
    throw new Error("Unexpected network request");
  });
}
const actorIn = (_id: string, userId: string): Actor => ({
  id: userId,
  name: "Skater",
  roles: [],
  permissions: "8",
});
const rows = () =>
  runInDurableObject(namespace().getByName("member-directory"), (_, state) =>
    state.storage.sql
      .exec<{ operator_id: string; guild_id: string }>(
        "SELECT operator_id, guild_id FROM platform_audit WHERE action = 'admin'",
      )
      .toArray(),
  );
const poolOf = async (id: string) =>
  (await namespace().getByName(id).equipmentDescriptor(actorIn(id, "1"), id))
    .id;
async function pair(userId: string, source: string, target: string) {
  const ids = { target: nextId(), source: nextId() };
  servers(
    userId,
    { id: ids.target, permissions: target },
    { id: ids.source, permissions: source },
  );
  await namespace().getByName(ids.target).ensureBootstrapped(ids.target);
  await namespace().getByName(ids.source).ensureBootstrapped(ids.source);
  return ids;
}
const attach = (
  userId: string,
  audience: "activity" | "review" | undefined,
  ids: { target: string; source: string },
  environment: Env,
) =>
  connectEquipment(
    actorIn(ids.target, userId),
    { audience },
    ids.target,
    ids.source,
    environment,
    crypto.randomUUID(),
  );

describe("equipment pool source server and the platform operator", () => {
  it("lets an operator who is only a member of the source attach, and records the source", async () => {
    const operator = nextId();
    const ids = await pair(operator, "0", "8");
    const before = await poolOf(ids.target);
    await attach(operator, undefined, ids, withOperators(operator));
    expect(await poolOf(ids.target)).toBe(await poolOf(ids.source));
    expect(await poolOf(ids.target)).not.toBe(before);
    expect((await rows()).filter((row) => row.guild_id === ids.source)).toEqual(
      [{ operator_id: operator, guild_id: ids.source }],
    );
    expect((await rows()).filter((row) => row.guild_id === ids.target)).toEqual(
      [],
    );
  });
  it("denies the attach when the audit write fails", async () => {
    expectLogs();
    const operator = nextId();
    const ids = await pair(operator, "0", "8");
    const before = await poolOf(ids.target);
    const failing = {
      ...withOperators(operator),
      WORKSHOPS: {
        getByName: (name: string) =>
          name === "member-directory"
            ? {
                recordOperatorAdmin: () => {
                  throw new Error("audit unavailable");
                },
              }
            : env.WORKSHOPS.getByName(name),
      },
    } as unknown as Env;
    await expect(attach(operator, undefined, ids, failing)).rejects.toThrow();
    expect(await poolOf(ids.target)).toBe(before);
    expect(await poolOf(ids.target)).not.toBe(await poolOf(ids.source));
    expect((await rows()).filter((row) => row.guild_id === ids.source)).toEqual(
      [],
    );
  });
  for (const audience of ["activity", "review"] as const)
    it(`never gives an ${audience} session the grant on the source`, async () => {
      const operator = nextId();
      const ids = await pair(operator, "0", "8");
      const before = await poolOf(ids.target);
      await expect(
        attach(operator, audience, ids, withOperators(operator)),
      ).rejects.toThrow("You must manage both servers");
      expect(await poolOf(ids.target)).toBe(before);
      expect(
        (await rows()).filter((row) => row.guild_id === ids.source),
      ).toEqual([]);
    });
  it("leaves a non-operator without the grant and without a row", async () => {
    const person = nextId();
    const ids = await pair(person, "0", "8");
    await expect(
      attach(person, undefined, ids, withOperators(nextId())),
    ).rejects.toThrow("You must manage both servers");
    expect((await rows()).filter((row) => row.guild_id === ids.source)).toEqual(
      [],
    );
  });
  it("records nothing for an operator who already manages the source", async () => {
    const operator = nextId();
    const ids = await pair(operator, "32", "8");
    await attach(operator, undefined, ids, withOperators(operator));
    expect(await poolOf(ids.target)).toBe(await poolOf(ids.source));
    expect((await rows()).filter((row) => row.guild_id === ids.source)).toEqual(
      [],
    );
  });
  for (const audience of [undefined, "activity"] as const)
    it(`${audience ? "refuses" : "allows"} the dashboard route for ${audience ?? "a dashboard"} session`, async () => {
      if (audience) expectLogs("request_failed:input");
      const ids = await pair(configured, "0", "8");
      const csrf = "pool-csrf";
      const signed = await signCookie(
        {
          id: configured,
          name: "Operator",
          csrf,
          expires: Date.now() + 600_000,
          ...(audience && { audience }),
        },
        secret,
      );
      const response = await SELF.fetch("https://sharpen.example/api/action", {
        method: "POST",
        headers: {
          // An Activity session travels as a Bearer token, never a cookie.
          ...(audience
            ? { Authorization: `Bearer ${signed}` }
            : { Cookie: sessionCookie(signed) }),
          Origin: "https://sharpen.example",
          "Content-Type": "application/json",
          "X-CSRF-Token": csrf,
          "X-Sharpen-Guild": ids.target,
        },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          action: "equipment-pool",
          sourceGuildId: ids.source,
        }),
      });
      const linked = (await poolOf(ids.target)) === (await poolOf(ids.source));
      if (audience) {
        expect(response.status).toBe(400);
        expect(linked).toBe(false);
        expect(
          (await rows()).filter((row) => row.guild_id === ids.source),
        ).toEqual([]);
      } else {
        expect(response.status).toBe(200);
        expect(linked).toBe(true);
        expect(
          (await rows()).filter((row) => row.guild_id === ids.source),
        ).toEqual([{ operator_id: configured, guild_id: ids.source }]);
      }
    });
});
