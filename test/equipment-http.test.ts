import {
  evictDurableObject,
  runDurableObjectAlarm,
  SELF,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { signCookie } from "../src/auth";
import type { Env } from "../src/env";
import { equipmentInteraction } from "../src/equipment-controls";
import {
  admin,
  due,
  guildId,
  interaction,
  namespace,
  nextId,
  userId,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";

describe("equipment pool permissions", () => {
  it("acknowledges native controls without network access and resumes their private reply after a restart", async () => {
    const control = interaction({
      type: 3,
      member: { user: { id: userId }, roles: [], permissions: "32" },
      data: { custom_id: "sharpen:equipment" },
    });
    expect(await workshop().deferEquipment(control)).toEqual({
      type: 5,
      data: { flags: 64 },
    });
    expect(outbound).not.toHaveBeenCalled();
    await evictDurableObject(workshop());
    let reply: { method?: string; body: string } | undefined;
    outbound.mockImplementation(async (input, options) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith(`/members/${userId}`))
        return Response.json({ roles: [], user: { username: "Manager" } });
      if (path.endsWith("/roles"))
        return Response.json([{ id: guildId, permissions: "32" }]);
      if (path.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: userId });
      if (path.endsWith("/users/@me/guilds"))
        return Response.json([{ id: guildId, name: "Team" }]);
      if (path.endsWith("/messages/@original")) {
        reply = { method: options?.method, body: String(options?.body) };
        return Response.json({ id: nextId() });
      }
      throw new Error("Unexpected network request");
    });
    await due();
    await runDurableObjectAlarm(workshop());
    expect(
      outbound.mock.calls.some(([input]) =>
        String(input).endsWith("/messages/@original"),
      ),
    ).toBe(true);
    expect(reply?.method).toBe("PATCH");
    expect(reply?.body).toContain("Equipment pool");
    expect(reply?.body).not.toContain("equipmentControl");
  });
  it("requires current management permission in both servers before linking their equipment", async () => {
    expectLogs("request_failed:input");
    const secondId = nextId();
    let sourceManager = false;
    outbound.mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      const guild = path.includes(secondId) ? secondId : guildId;
      if (path.endsWith(`/members/${userId}`))
        return Response.json({ roles: [], user: { username: "Manager" } });
      if (path.endsWith("/roles"))
        return Response.json([
          {
            id: guild,
            permissions: guild === secondId || sourceManager ? "32" : "0",
          },
        ]);
      if (path.endsWith(`/guilds/${guild}`))
        return Response.json({ owner_id: nextId() });
      if (path.endsWith("/users/@me/guilds"))
        return Response.json([
          { id: guildId, name: "First team" },
          { id: secondId, name: "Second team" },
        ]);
      throw new Error("Unexpected network request");
    });
    const csrf = "pool-csrf";
    const signed = await signCookie(
      { id: userId, name: "Manager", csrf, expires: Date.now() + 600_000 },
      "test-session-secret-at-least-32-characters",
    );
    const save = () =>
      SELF.fetch("https://sharpen.example/api/action", {
        method: "POST",
        headers: {
          Cookie: `sharpen_session=${signed}`,
          Origin: "https://sharpen.example",
          "Content-Type": "application/json",
          "X-CSRF-Token": csrf,
          "X-Sharpen-Guild": secondId,
        },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          action: "equipment-pool",
          sourceGuildId: guildId,
        }),
      });
    expect((await save()).status).toBe(400);
    expect(
      (
        await namespace()
          .getByName(secondId)
          .equipmentDescriptor(admin, secondId)
      ).id,
    ).not.toBe((await workshop().equipmentDescriptor(admin, guildId)).id);
    sourceManager = true;
    // Role permission bits are cached for a minute.
    vi.setSystemTime(Date.now() + 61_000);
    expect((await save()).status).toBe(200);
    const shared = await namespace()
      .getByName(secondId)
      .equipmentDescriptor(admin, secondId);
    expect(shared.id).toBe(
      (await workshop().equipmentDescriptor(admin, guildId)).id,
    );
    expect(shared.members).toHaveLength(2);
    const native = await equipmentInteraction(
      interaction({
        type: 3,
        guild_id: secondId,
        member: { user: { id: userId }, roles: [], permissions: "32" },
        message: { id: nextId(), flags: 64 },
        data: { custom_id: "sharpen:equipment" },
      }),
      env as unknown as Env,
    );
    expect(native).toMatchObject({ type: 7 });
    expect(JSON.stringify(native)).toContain("Shared · 2 servers");
    const choose = (custom: string, values?: string[]) =>
      equipmentInteraction(
        interaction({
          type: 3,
          guild_id: secondId,
          member: { user: { id: userId }, roles: [], permissions: "32" },
          message: { id: nextId(), flags: 64 },
          data: { custom_id: custom, values },
        }),
        env as unknown as Env,
      );
    const prompt = await choose("sharpen:equipment-select", ["own"]);
    expect(JSON.stringify(prompt)).toContain("Leave permanently");
    expect(
      (
        await namespace()
          .getByName(secondId)
          .equipmentDescriptor(admin, secondId)
      ).exclusive,
    ).toBe(false);
    const result = await choose(`sharpen:equipment-leave:${shared.epoch}`);
    expect(JSON.stringify(result)).toContain("Sharing permanently disabled");
    expect(JSON.stringify(result)).toContain("Equipment settings");
    expect(JSON.stringify(result)).not.toContain("sharpen:settings");
    expect(
      (
        await namespace()
          .getByName(secondId)
          .equipmentDescriptor(admin, secondId)
      ).exclusive,
    ).toBe(true);
    sourceManager = false;
    // Role permission bits are cached for a minute.
    vi.setSystemTime(Date.now() + 61_000);
    expect((await save()).status).toBe(400);
  });
  it("does not fetch other servers when a member without management permission opens pool controls", async () => {
    const refusal = await equipmentInteraction(
      interaction({ type: 3, data: { custom_id: "sharpen:equipment" } }),
      env as unknown as Env,
    );
    expect(refusal).toMatchObject({ type: 4 });
    expect(JSON.stringify(refusal)).not.toContain("Equipment settings");
    expect(outbound).not.toHaveBeenCalled();
  });
});
