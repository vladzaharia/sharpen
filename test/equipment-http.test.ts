import { runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { signCookie } from "../src/auth";
import { EQUIPMENT_ON_DASHBOARD } from "../src/copy";
import {
  admin,
  guildId,
  interaction,
  namespace,
  nextId,
  sessionCookie,
  userId,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";

describe("equipment pool permissions", () => {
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
          Cookie: sessionCookie(signed),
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
    sourceManager = false;
    // Role permission bits are cached for a minute.
    vi.setSystemTime(Date.now() + 61_000);
    expect((await save()).status).toBe(400);
  });
  it("answers an old pool control with the dashboard link for a manager only", async () => {
    const stored = () =>
      runInDurableObject(workshop(), (_, state) =>
        JSON.stringify([
          state.storage.sql.exec("SELECT * FROM replies").toArray(),
          state.storage.sql.exec("SELECT * FROM equipment_jobs").toArray(),
        ]),
      );
    const before = await stored();
    const ids: [number, string][] = [
      [3, "sharpen:equipment"],
      [3, "sharpen:equipment:1"],
      [3, "sharpen:equipment-select"],
      [3, "sharpen:equipment-leave:4"],
    ];
    // A sharpener, a manager role without Administrator and a Captain hold roles but no permission bits.
    for (const [permissions, roles, link] of [
      ["32", [], true],
      ["0", [], false],
      ["0", ["100000000000000041"], false],
      ["16", ["100000000000000042"], false],
      ["0", ["100000000000000043", "100000000000000044"], false],
    ] as const)
      for (const [type, custom] of ids) {
        const reply = (await workshop().handle(
          interaction({
            type,
            member: {
              user: { id: userId },
              roles: [...roles],
              permissions,
            },
            data: { custom_id: custom, values: ["own"] },
          }),
        )) as unknown as { type: number; data: { flags: number } };
        const text = JSON.stringify(reply);
        expect(reply.type, custom).toBe(4);
        expect(reply.data.flags & 64, custom).toBe(64);
        expect(text, custom).toContain(EQUIPMENT_ON_DASHBOARD);
        expect(text.includes("/settings"), custom).toBe(link);
        expect(text.includes("profile:view"), custom).toBe(!link);
        expect(text, custom).not.toContain("sharpen:equipment");
      }
    expect(await stored()).toBe(before);
    expect(outbound).not.toHaveBeenCalled();
  });
});
