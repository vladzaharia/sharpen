import { runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { signCookie } from "../src/auth";
import { canSchedule, type Settings } from "../src/settings";
import { Workshop } from "../src/workshop";
import {
  admin,
  guildId,
  interaction,
  namespace,
  nextId,
  sessionCookie,
  userId,
} from "./helpers";
import { expectLogs, outbound } from "./setup";

const secret = "test-session-secret-at-least-32-characters";
const other = "100000000000000555";
type Private = { settings(): Settings; serverId(): string };
const peek = <T>(
  name: string,
  run: (shop: Private, kv: DurableObjectStorage["kv"]) => T,
) =>
  runInDurableObject(namespace().getByName(name), (shop: Workshop, state) =>
    run(shop as unknown as Private, state.storage.kv),
  );

describe("no single-server environment", () => {
  it("refuses a request that names no server, never defaulting to one", async () => {
    const cookie = sessionCookie(
      await signCookie(
        {
          id: userId,
          name: "Operator",
          csrf: "c",
          expires: Date.now() + 600000,
        },
        secret,
      ),
    );
    const response = await SELF.fetch("https://sharpen.example/api/dashboard", {
      headers: { Cookie: cookie },
    });
    expect(response.status).toBe(403);
    const profile = await SELF.fetch("https://sharpen.example/api/labels", {
      headers: { Cookie: cookie },
    });
    expect(profile.status).toBe(400);
  });

  it("does not seed a fresh server object from the environment", async () => {
    await peek(guildId, (shop, kv) => {
      expect(kv.get("guild-id")).toBeUndefined();
      expect(shop.settings().organizerRoleId).toBe("");
    });
    await peek("member-directory", (shop) => {
      expect(() => shop.serverId()).toThrow("Choose a Discord server.");
    });
  });

  it("gives each server its own organizer role", async () => {
    const [roleA, roleB] = [nextId(), nextId()];
    for (const [name, role] of [
      [guildId, roleA],
      [other, roleB],
    ] as const)
      await peek(name, (_s, kv) =>
        kv.put("settings", { organizerRoleId: role }),
      );
    const may = (name: string, role: string) =>
      peek(name, (shop) =>
        canSchedule(
          { ...admin, permissions: "0", roles: [role] },
          shop.settings() as Settings,
        ),
      );
    expect(await may(guildId, roleA)).toBe(true);
    expect(await may(guildId, roleB)).toBe(false);
    expect(await may(other, roleB)).toBe(true);
    expect(await may(other, roleA)).toBe(false);
  });

  it("refuses an interaction that names another server", async () => {
    expectLogs("dm_interaction_refused");
    const {
      guild_id: _g,
      member: _m,
      ...rest
    } = interaction({
      type: 3,
      data: { custom_id: `tm:dm:${guildId}:-:check` },
    });
    const reply = JSON.stringify(
      await namespace()
        .getByName(other)
        .handleDm({ ...rest, user: { id: userId, username: "Skater" } }),
    );
    expect(reply).toContain("Use Sharpen in a server channel");
  });

  it("refuses a direct-message button for a server that never used Sharpen, before any member read", async () => {
    expectLogs("dm_interaction_refused");
    const fresh = nextId();
    const {
      guild_id: _g,
      member: _m,
      ...rest
    } = interaction({
      type: 3,
      data: { custom_id: `tm:dm:${fresh}:-:check` },
    });
    const reply = JSON.stringify(
      await namespace()
        .getByName(fresh)
        .handleDm({ ...rest, user: { id: userId, username: "Skater" } }),
    );
    expect(reply).toContain("Use Sharpen in a server channel");
    expect(outbound).not.toHaveBeenCalled();
  });

  it("does not ask a server about a live roster before the person is known to belong", async () => {
    const fresh = nextId();
    const cookie = sessionCookie(
      await signCookie(
        { id: userId, name: "Skater", csrf: "c", expires: Date.now() + 600000 },
        secret,
      ),
    );
    const asked = vi.spyOn(Workshop.prototype, "liveRoster");
    outbound.mockResolvedValue(new Response(null, { status: 404 }));
    const response = await SELF.fetch(
      `https://sharpen.example/api/event-roster?guild=${fresh}&event=x&live=1`,
      { headers: { Cookie: cookie } },
    );
    expect(response.status).toBe(403);
    expect(asked).not.toHaveBeenCalled();
    asked.mockRestore();
  });
});
