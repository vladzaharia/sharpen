import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { authenticate, guildActor, signCookie } from "../src/auth";
import type { Env } from "../src/env";
import { DEFAULT_SETTINGS, isAdmin } from "../src/settings";
import { namespace, sessionCookie } from "./helpers";
import { outbound } from "./setup";

const secret = "test-session-secret-at-least-32-characters";
const operator = "100000000000000950";
const other = "100000000000000951";
const withOperators = (value: string | undefined) =>
  ({ ...env, PLATFORM_OPERATORS: value }) as unknown as Env;
const trusted = withOperators(operator);
let counter = 0;
const nextGuild = () => `1000000000000009${String(60 + counter++)}`;

function guild(id: string, userId: string, permissions = "0", member = true) {
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith(`/members/${userId}`))
      return member
        ? Response.json({ roles: [], user: { id: userId, username: "Skater" } })
        : new Response(null, { status: 404 });
    if (url.endsWith("/roles"))
      return Response.json([{ id, name: "everyone", permissions }]);
    if (url.endsWith(`/guilds/${id}`))
      return Response.json({ owner_id: "100000000000000999", name: "Rink" });
    throw new Error("Unexpected network request");
  });
}
const auditRows = () =>
  runInDurableObject(namespace().getByName("member-directory"), (_, state) =>
    state.storage.sql
      .exec<{ operator_id: string; guild_id: string; action: string }>(
        "SELECT operator_id, guild_id, action FROM platform_audit WHERE action = 'admin'",
      )
      .toArray(),
  );
const request = async (guildId: string, extra: object = {}) =>
  new Request("https://sharpen.example/api/settings", {
    method: "POST",
    headers: {
      Cookie: sessionCookie(
        await signCookie(
          {
            id: operator,
            name: "Op",
            csrf: "c",
            expires: Date.now() + 600000,
            ...extra,
          },
          secret,
        ),
      ),
      "X-Sharpen-Guild": guildId,
    },
  });

describe("platform operator as administrator", () => {
  it("gives an operator administrator on a server where they hold no role", async () => {
    const id = nextGuild();
    guild(id, operator);
    const actor = await guildActor({ id: operator }, id, trusted);
    // No administrator role is named, so the grant comes from the operator bit alone.
    expect(actor && isAdmin(actor, DEFAULT_SETTINGS)).toBe(true);
  });
  it("leaves everyone else unchanged", async () => {
    const id = nextGuild();
    guild(id, other);
    const actor = await guildActor({ id: other }, id, trusted);
    expect(actor?.permissions).toBe("0");
  });
  it("grants nobody when the secret is empty or absent", async () => {
    for (const value of [undefined, "", "  ", "abc"]) {
      const id = nextGuild();
      guild(id, operator);
      const actor = await guildActor(
        { id: operator },
        id,
        withOperators(value),
      );
      expect(actor?.permissions).toBe("0");
    }
  });
  it("never grants an activity session", async () => {
    const id = nextGuild();
    guild(id, operator);
    const actor = await guildActor(
      { id: operator, audience: "activity" },
      id,
      trusted,
    );
    expect(actor?.permissions).toBe("0");
  });
  it("never grants a review session", async () => {
    const id = nextGuild();
    guild(id, operator);
    expect(
      await guildActor({ id: operator, audience: "review" }, id, trusted),
    ).toBeNull();
  });
  it("still needs membership", async () => {
    const id = nextGuild();
    guild(id, operator, "0", false);
    expect(await guildActor({ id: operator }, id, trusted)).toBeNull();
  });
  it("records one audit row however often the access is used", async () => {
    const id = nextGuild();
    guild(id, operator);
    for (let n = 0; n < 3; n++) {
      const result = await authenticate(await request(id), trusted);
      expect(result).not.toBeInstanceOf(Response);
    }
    expect((await auditRows()).filter((row) => row.guild_id === id)).toEqual([
      { operator_id: operator, guild_id: id, action: "admin" },
    ]);
  });
  it("records nothing when Discord already makes them an administrator", async () => {
    const id = nextGuild();
    guild(id, operator, "8");
    await authenticate(await request(id), trusted);
    expect((await auditRows()).filter((row) => row.guild_id === id)).toEqual(
      [],
    );
  });
});
