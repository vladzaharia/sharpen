import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { guildActor, managedServers } from "../src/auth";
import { EDITOR_REFUSED } from "../src/copy";
import { computeAccess, linkedTeamRoles } from "../src/core/access";
import type { Env } from "../src/env";
import type { InputError } from "../src/errors";
import { DEFAULT_SETTINGS, validateSettings } from "../src/settings";
import { admin, guildId, nextId, workshop } from "./helpers";
import { outbound } from "./setup";

const bindings = env as unknown as Env;

const actor = (roles: string[] = [], permissions = "0") => ({
  id: nextId(),
  name: "Skater",
  roles,
  permissions,
});
const [manager, second, sharpener, organizer, captain, alternate] = [
  "100000000000000501",
  "100000000000000502",
  "100000000000000503",
  "100000000000000504",
  "100000000000000505",
  "100000000000000506",
];
const configured = {
  ...DEFAULT_SETTINGS,
  managerRoleIds: [manager, second],
  operatorRoleId: sharpener,
  organizerRoleId: organizer,
  captainRoleId: captain,
  alternateRoleId: alternate,
};

describe("access tiers", () => {
  it("makes a holder of an administrator role an administrator, besides Discord permissions", () => {
    const settings = { ...configured, administratorRoleIds: [captain] };
    const held = computeAccess(actor([captain]), settings);
    expect(held).toMatchObject({
      tier: "administrator",
      administrator: true,
      manager: true,
      sharpener: true,
      organizer: true,
    });
    expect(computeAccess(actor([], "8"), settings).tier).toBe("administrator");
    expect(computeAccess(actor([], "32"), settings).tier).toBe("administrator");
    expect(computeAccess(actor([captain]), configured).administrator).toBe(
      false,
    );
    expect(computeAccess(actor([second]), settings).tier).toBe("manager");
  });
  it("names the highest tier an actor holds", () => {
    const tier = (roles: string[], permissions = "0") =>
      computeAccess(actor(roles, permissions), configured).tier;
    expect(tier([], "8")).toBe("administrator");
    expect(tier([], "32")).toBe("administrator");
    expect(tier([second])).toBe("manager");
    expect(tier([sharpener])).toBe("sharpener");
    expect(tier([organizer])).toBe("organizer");
    expect(tier([captain, alternate])).toBe("member");
    expect(tier([])).toBe("member");
    expect(tier([manager, sharpener, organizer])).toBe("manager");
  });
  it("keeps every tier an actor holds, not only the highest", () => {
    const access = computeAccess(
      actor([manager, sharpener, captain]),
      configured,
    );
    expect(access).toMatchObject({
      administrator: false,
      manager: true,
      sharpener: true,
      organizer: true,
      captain: true,
      alternate: false,
    });
    expect(computeAccess(actor([], "8"), configured)).toMatchObject({
      manager: true,
      sharpener: true,
      organizer: true,
    });
  });
  it("leaves sharpening access as it was", () => {
    const open = { ...DEFAULT_SETTINGS };
    expect(computeAccess(actor(), open)).toMatchObject({
      tier: "member",
      sharpener: false,
      organizer: false,
    });
    expect(computeAccess(actor([manager]), configured)).toMatchObject({
      sharpener: false,
      organizer: true,
    });
  });
  it("never grants a tier from an unset role", () => {
    const access = computeAccess(actor([""]), DEFAULT_SETTINGS);
    expect(access).toMatchObject({
      manager: false,
      captain: false,
      alternate: false,
    });
  });
});

const refused = (who: typeof admin, settings: object) =>
  runInDurableObject(workshop(), (instance) =>
    instance
      .mutate(who, guildId, {
        requestId: crypto.randomUUID(),
        action: "settings",
        settings,
      })
      .then(
        () => "",
        (error: Error) => error.message,
      ),
  );

describe("role settings", () => {
  it("stores Manager roles, Captain and Alternate, and defaults them empty", () => {
    expect(validateSettings({})).toMatchObject({
      managerRoleIds: [],
      captainRoleId: "",
      alternateRoleId: "",
    });
    expect(validateSettings(configured, guildId)).toMatchObject({
      managerRoleIds: [manager, second],
      captainRoleId: captain,
      alternateRoleId: alternate,
    });
  });
  it("accepts up to 5 distinct Manager roles", () => {
    const ids = [1, 2, 3, 4, 5, 6].map((n) => `10000000000000060${n}`);
    expect(
      validateSettings({ managerRoleIds: ids.slice(0, 5) }).managerRoleIds,
    ).toHaveLength(5);
    for (const managerRoleIds of [ids, [manager, manager], ["x"], "role"])
      expect(() => validateSettings({ managerRoleIds })).toThrow(
        "Choose up to 5 roles from the list.",
      );
  });
  it("refuses @everyone for every new role", () => {
    for (const key of ["captainRoleId", "alternateRoleId"])
      expect(() => validateSettings({ [key]: guildId }, guildId)).toThrow(
        "Choose a role other than @everyone.",
      );
    expect(() =>
      validateSettings({ managerRoleIds: [guildId] }, guildId),
    ).toThrow("Choose up to 5 roles from the list.");
  });
  it("refuses the same role as Captain and Alternate", () => {
    expect(() =>
      validateSettings({ captainRoleId: captain, alternateRoleId: captain }),
    ).toThrow("Captain and Alternate need different roles");
  });
  it("refuses a rank role linked to a team", () => {
    const linked = new Map([[captain, "Blue Team"]]);
    for (const patch of [
      { captainRoleId: captain },
      { alternateRoleId: captain },
      { operatorRoleId: captain },
      { managerRoleIds: [captain] },
    ])
      expect(() => validateSettings(patch, guildId, linked)).toThrow(
        "Linked to Blue Team.",
      );
    expect(
      validateSettings({ captainRoleId: alternate }, guildId, linked)
        .captainRoleId,
    ).toBe(alternate);
    // Organizer is not a rank role.
    expect(
      validateSettings({ organizerRoleId: captain }, guildId, linked)
        .organizerRoleId,
    ).toBe(captain);
  });
  it("refuses a team-linked role only when the setting changes", () => {
    const linked = new Map([[captain, "Blue Team"]]);
    const previous = validateSettings({ captainRoleId: captain });
    expect(
      validateSettings({ ...previous, maxSlots: 7 }, guildId, linked, previous)
        .maxSlots,
    ).toBe(7);
    expect(() =>
      validateSettings(
        { ...previous, operatorRoleId: captain },
        guildId,
        linked,
        previous,
      ),
    ).toThrow("Linked to Blue Team.");
    const managers = validateSettings({ managerRoleIds: [captain] });
    expect(
      validateSettings(managers, guildId, linked, managers).managerRoleIds,
    ).toEqual([captain]);
  });
  it("names the field that caused a refusal", async () => {
    const field = (patch: object) => {
      try {
        validateSettings(patch, guildId);
      } catch (error) {
        return (error as InputError).field;
      }
    };
    expect(field({ captainRoleId: guildId })).toBe("captainRoleId");
    expect(field({ managerRoleIds: [guildId] })).toBe("managerRoleIds");
    expect(field({ captainRoleId: captain, alternateRoleId: captain })).toBe(
      "alternateRoleId",
    );
    expect(
      await workshop().submit(admin, guildId, {
        requestId: crypto.randomUUID(),
        action: "settings",
        settings: { alternateRoleId: "x" },
      }),
    ).toMatchObject({ field: "alternateRoleId" });
  });
  it("reads team role links from the team roles table", async () => {
    await runInDurableObject(workshop(), (_, state) => {
      expect(linkedTeamRoles(state.storage.sql).size).toBe(0);
      state.storage.sql.exec(
        "INSERT INTO teams (id, name) VALUES ('t', 'Blue Team')",
      );
      state.storage.sql.exec(
        "INSERT INTO team_roles VALUES ('t', ?, 'x', 0, NULL)",
        captain,
      );
      expect([...linkedTeamRoles(state.storage.sql)]).toEqual([
        [captain, "Blue Team"],
      ]);
    });
    expect(await refused(admin, { captainRoleId: captain })).toBe(
      "Linked to Blue Team.",
    );
  });
  it("lets only administrators change them and reports tiers from live roles", async () => {
    expect(await refused(actor([manager]), { managerRoleIds: [manager] })).toBe(
      EDITOR_REFUSED.manager,
    );
    // A Sharpener who is not an administrator cannot widen tiers.
    const sharpening = { ...actor([sharpener]) };
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { operatorRoleId: sharpener },
    });
    expect(await refused(sharpening, { managerRoleIds: [sharpener] })).toBe(
      EDITOR_REFUSED.admin,
    );
    expect(await refused(sharpening, { captainRoleId: sharpener })).toBe(
      EDITOR_REFUSED.manager,
    );
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { managerRoleIds: [manager], captainRoleId: captain },
    });
    const holder = actor([manager, captain]);
    expect(await workshop().accessTiers(holder)).toMatchObject({
      manager: true,
      captain: true,
    });
    expect(
      await workshop().accessTiers({ ...holder, roles: [] }),
    ).toMatchObject({ manager: false, captain: false });
  });
});

describe("managedServers", () => {
  it("marks servers reached only through a team tier as member", async () => {
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { captainRoleId: captain },
    });
    const user = nextId();
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/users/@me/guilds"))
        return Response.json([
          {
            id: guildId,
            name: "Rink",
            icon: null,
            grants: { administrator: true },
          },
        ]);
      if (url.endsWith(`/members/${user}`))
        return Response.json({
          roles: [captain],
          user: { id: user, username: "Skater" },
        });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "0" },
        ]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: nextId(), name: "Rink" });
      throw new Error("Unexpected network request");
    });
    // Membership alone never projects staff grants from the guild list.
    expect(await managedServers({ id: user }, bindings, true)).toEqual([
      { id: guildId, name: "Rink", icon: null },
    ]);
    expect(await managedServers({ id: user }, bindings)).toEqual([
      {
        id: guildId,
        name: "Rink",
        icon: null,
        administrator: false,
        manager: false,
        operator: false,
        scheduler: false,
        member: true,
      },
    ]);
  });
});

describe("guild details cache and role loss", () => {
  const member = (id: string, roles: string[]) => ({
    roles,
    user: { id, username: "Skater" },
  });
  function guild(id: string, userId: string, roles: () => string[]) {
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/members/${userId}`))
        return Response.json(member(userId, roles()));
      if (url.endsWith("/roles"))
        return Response.json([{ id, name: "everyone", permissions: "0" }]);
      if (url.endsWith(`/guilds/${id}`))
        return Response.json({ owner_id: nextId(), name: "Rink" });
      throw new Error("Unexpected network request");
    });
  }
  const detailCalls = () =>
    outbound.mock.calls.filter(([input]) => {
      const url = String(input);
      return !url.includes("/members/");
    }).length;
  const memberCalls = () =>
    outbound.mock.calls.filter(([input]) => String(input).includes("/members/"))
      .length;

  it("shares only concurrent checks for the same member and server", async () => {
    const id = nextId();
    const user = nextId();
    guild(id, user, () => []);
    await runInDurableObject(workshop(), async (instance) => {
      const results = await Promise.all(
        Array.from({ length: 8 }, () => instance.readGuildActor(user, id)),
      );
      expect(results).toEqual(
        results.map(() => expect.objectContaining({ id: user })),
      );
      expect(results).toHaveLength(8);
      expect(memberCalls()).toBe(1);
      outbound.mockResolvedValueOnce(new Response(null, { status: 404 }));
      expect(await instance.readGuildActor(user, id)).toBeNull();
      expect(memberCalls()).toBe(2);
    });
  });

  it("stops after one short Discord retry and skips long waits", async () => {
    for (const [seconds, calls] of [
      [0, 2],
      [60, 1],
    ] as const) {
      outbound
        .mockClear()
        .mockImplementation(async () =>
          Response.json({ retry_after: seconds }, { status: 429 }),
        );
      await expect(
        guildActor({ id: nextId() }, nextId(), bindings),
      ).rejects.toMatchObject({ status: 429 });
      expect(memberCalls()).toBe(calls);
    }
  });
  it("fetches roles and owner once a minute per guild", async () => {
    const id = nextId();
    const user = nextId();
    guild(id, user, () => []);
    for (let n = 0; n < 3; n++)
      expect(await guildActor({ id: user }, id, bindings)).toMatchObject({
        id: user,
        permissions: "0",
      });
    expect(detailCalls()).toBe(2);
    expect(memberCalls()).toBe(3);
    vi.setSystemTime(Date.now() + 59_000);
    await guildActor({ id: user }, id, bindings);
    expect(detailCalls()).toBe(2);
    vi.setSystemTime(Date.now() + 2_000);
    await guildActor({ id: user }, id, bindings);
    expect(detailCalls()).toBe(4);
  });
  it("keeps guilds apart", async () => {
    const [one, two] = [nextId(), nextId()];
    const user = nextId();
    guild(one, user, () => []);
    await guildActor({ id: user }, one, bindings);
    guild(two, user, () => []);
    await guildActor({ id: user }, two, bindings);
    expect(detailCalls()).toBe(4);
  });
  it("never caches a failed lookup: the details are fetched again", async () => {
    // A guild id no other test uses, so the shared cache cannot answer for it.
    const missing = nextId();
    const user = nextId();
    outbound
      .mockReset()
      .mockImplementation(async (input) =>
        String(input).includes("/members/")
          ? Response.json(member(user, []))
          : new Response("{}", { status: 500 }),
      );
    await expect(guildActor({ id: user }, missing, bindings)).rejects.toThrow();
    const failed = detailCalls();
    expect(failed).toBeGreaterThan(0);
    await expect(guildActor({ id: user }, missing, bindings)).rejects.toThrow();
    expect(detailCalls()).toBeGreaterThan(failed);
    guild(missing, user, () => []);
    outbound.mockClear();
    expect(await guildActor({ id: user }, missing, bindings)).toMatchObject({
      id: user,
    });
    expect(detailCalls()).toBe(2);
  });
  it("never caches an empty result: the details are fetched again", async () => {
    const empty = nextId();
    const user = nextId();
    outbound
      .mockReset()
      .mockImplementation(async (input) =>
        String(input).includes("/members/")
          ? Response.json(member(user, []))
          : new Response(null, { status: 204 }),
      );
    expect(await guildActor({ id: user }, empty, bindings)).toBeNull();
    const first = detailCalls();
    expect(first).toBeGreaterThan(0);
    expect(await guildActor({ id: user }, empty, bindings)).toBeNull();
    expect(detailCalls()).toBe(first * 2);
  });
  it("applies a lost role on the next request despite the cache", async () => {
    const id = nextId();
    const user = nextId();
    let roles = [manager];
    guild(id, user, () => roles);
    expect((await guildActor({ id: user }, id, bindings))?.roles).toEqual([
      manager,
    ]);
    roles = [];
    const next = await guildActor({ id: user }, id, bindings);
    expect(next?.roles).toEqual([]);
    expect(detailCalls()).toBe(2);
    expect(computeAccess(next ?? actor(), configured).manager).toBe(false);
  });
});
