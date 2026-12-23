import { env, runInDurableObject, SELF } from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { moduleOn } from "../src/core/module-registry";
import { recordVerified } from "../src/core/slots";
import { type Actor, validateSettings } from "../src/settings";
import { DM_HANDLERS, TEAM_ID } from "../src/team/discord";
import type { LeagueFeed } from "../src/team/league/feed";
import {
  LEAGUE_SOURCE_IDS,
  LEAGUE_SOURCES,
  type SourceDescriptor,
  type SourceId,
} from "../src/team/league/sources";
import { teamModule } from "../src/team/module";
import type { Workshop } from "../src/workshop";
import {
  admin,
  failure,
  guildId,
  interaction,
  nextId,
  turnTeamsOff,
  userId,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

// The real team module in both modes; broken mode's stub steps aside for this file.
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const role = "100000000000000031";
const text = (response: unknown) => JSON.stringify(response);
const team = (name = "Blue Team", id = "t1") =>
  runInDurableObject(workshop(), (_, state) => {
    state.storage.sql.exec(
      "INSERT INTO teams (id, name) VALUES (?, ?)",
      id,
      name,
    );
    state.storage.sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
      id,
      role,
    );
  });
/** The Teams switch on Settings; resolves to the refusal, or "" when it applied. */
const setTeams = (
  on: boolean,
  who: Actor = admin,
  requestId: string = crypto.randomUUID(),
) =>
  failure((instance) =>
    instance.mutate(who, guildId, {
      requestId,
      action: "module-state",
      module: "team",
      on,
    }),
  );
const audits = () =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.sql
      .exec<{ before: string; after: string; actor_id: string }>(
        "SELECT before, after, actor_id FROM module_audit WHERE subject = 'module:team' ORDER BY id",
      )
      .toArray(),
  );
const teamCommand = (roles: string[] = []) =>
  interaction({
    data: { name: "team" },
    member: {
      user: { id: userId, username: "Skater" },
      roles,
      permissions: "0",
    },
  });
const component = (custom_id: string) =>
  interaction({ type: 3, data: { custom_id } });
const dm = (custom_id: string) => {
  const {
    guild_id: _g,
    member: _m,
    ...rest
  } = interaction({
    type: 3,
    data: { custom_id },
  });
  return { ...rest, user: { id: userId, username: "Skater" } };
};
const dmId = (action: string, server = guildId) =>
  `tm:dm:${server}:-:${action}`;

describe("team module switch", () => {
  it("ships on: a fresh server has Teams on", async () => {
    const dashboard = await workshop().dashboard(admin);
    expect(moduleOn(dashboard, "team")).toBe(true);
    expect(dashboard.teamModule).toMatchObject({ broken: false });
    expect(text(await workshop().handle(teamCommand()))).not.toContain(
      "Teams are off",
    );
  });

  it.each(["off", "setup"])(
    "reads a stored legacy %s state as on",
    async (legacy) => {
      await runInDurableObject(workshop(), (_, state) => {
        const settings =
          state.storage.kv.get<Record<string, unknown>>("settings");
        state.storage.kv.put("settings", {
          ...settings,
          team: { state: legacy },
        });
      });
      expect(moduleOn(await workshop().dashboard(admin), "team")).toBe(true);
      expect(text(await workshop().handle(teamCommand()))).not.toContain(
        "Teams are off",
      );
    },
  );

  it("turning off refuses /team and tm:, and turning on restores them", async () => {
    expect(await setTeams(false)).toBe("");
    expect(text(await workshop().handle(teamCommand()))).toContain(
      "Teams are off",
    );
    expect(
      text(await workshop().handle(component("tm:game:g1:card"))),
    ).toContain("Teams are off");
    const off = await workshop().dashboard(admin);
    expect(moduleOn(off, "team")).toBe(false);
    expect(await setTeams(true)).toBe("");
    expect(text(await workshop().handle(teamCommand()))).not.toContain(
      "Teams are off",
    );
  });

  it("refuses a switch that names no module and no state to set", async () => {
    const send = (body: Record<string, unknown>) =>
      failure((instance) =>
        instance.mutate(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "module-state",
          ...body,
        }),
      );
    expect(await send({ state: "off" })).toBe(
      "Couldn’t change modules. Try again.",
    );
    expect(await send({ module: "team" })).toBe(
      "Couldn’t change modules. Try again.",
    );
    expect(moduleOn(await workshop().dashboard(admin), "team")).toBe(true);
  });

  it("Teams off turns every registered league source off for the server", async () => {
    // A second, test-only source proves "every": the code under test reads the registry, not one id.
    const second = "second-league" as SourceId;
    const sources = LEAGUE_SOURCES as Partial<
      Record<SourceId, SourceDescriptor>
    >;
    sources[second] = {
      ...LEAGUE_SOURCES[LEAGUE_SOURCE_IDS[0] as SourceId],
      id: second,
    };
    LEAGUE_SOURCE_IDS.push(second);
    const scopeOf = (id: string) =>
      runInDurableObject(env.LEAGUE_FEEDS.getByName(id), (_, state) =>
        state.storage.sql
          .exec<{ scope: string }>(
            "SELECT scope FROM servers WHERE guild_id = ?",
            guildId,
          )
          .toArray()
          .map((row) => row.scope),
      );
    try {
      expect(LEAGUE_SOURCE_IDS.length).toBeGreaterThan(1);
      for (const id of LEAGUE_SOURCE_IDS)
        await (
          env.LEAGUE_FEEDS.getByName(id) as DurableObjectStub<LeagueFeed>
        ).scope(guildId, "full");
      for (const id of LEAGUE_SOURCE_IDS)
        expect(await scopeOf(id)).toEqual(["full"]);
      expect(await setTeams(false)).toBe("");
      for (const id of LEAGUE_SOURCE_IDS)
        expect(await scopeOf(id)).toEqual(["off"]);
    } finally {
      LEAGUE_SOURCE_IDS.pop();
      delete sources[second];
      await setTeams(true);
    }
  });

  it("switches only registered modules", async () => {
    const other = (module: string) =>
      failure((instance) =>
        instance.mutate(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "module-state",
          module,
          on: false,
        }),
      );
    expect(await other("nope")).toBe("Couldn’t change modules. Try again.");
    expect(moduleOn(await workshop().dashboard(admin), "sharpening")).toBe(
      true,
    );
  });

  it("only a server administrator changes the switch, on every path", async () => {
    const sharpener = "100000000000000032";
    const managerRole = "100000000000000033";
    const captainRole = "100000000000000035";
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: {
        operatorRoleId: sharpener,
        managerRoleIds: [managerRole],
        captainRoleId: captainRole,
      },
    });
    const refusal = "Only a server administrator can change this.";
    const as = (roles: string[], permissions = "0"): Actor => ({
      ...admin,
      roles,
      permissions,
    });
    for (const who of [
      as([sharpener]),
      as([managerRole]),
      as([sharpener, managerRole]),
      as([captainRole]),
      as([]),
    ]) {
      // Anyone who is not a Sharpener is stopped earlier, at the operator gate.
      const refused = await setTeams(false, who);
      expect(refused).toMatch(
        who.roles.includes(sharpener) ? new RegExp(refusal) : /^Only /,
      );
      expect(moduleOn(await workshop().dashboard(admin), "team")).toBe(true);
      if (who.roles.includes(sharpener))
        expect(
          (await workshop().settingsRead(who)).actor.canSwitchModules,
        ).toBe(false);
    }
    expect(await audits()).toEqual([]);
    // Administrator (8) and Manage Server (32) are the server's administrators.
    expect((await workshop().dashboard(admin)).actor.canSwitchModules).toBe(
      true,
    );
    expect(await setTeams(false, as([], "32"))).toBe("");
    expect(moduleOn(await workshop().dashboard(admin), "team")).toBe(false);
    expect(await setTeams(true, as([], "8"))).toBe("");
    expect(moduleOn(await workshop().dashboard(admin), "team")).toBe(true);
  });

  it("two administrators switching at once leave one consistent state and one audit row per change", async () => {
    const results = await Promise.all([setTeams(false), setTeams(true)]);
    expect(results).toEqual(["", ""]);
    const on = moduleOn(await workshop().dashboard(admin), "team");
    const rows = await audits();
    expect(rows.length).toBeLessThanOrEqual(2);
    expect(rows.at(-1)?.after ?? "on").toBe(on ? "on" : "off");
  });

  it("audits each change once; a duplicate delivery or a repeat is a no-op", async () => {
    const requestId = crypto.randomUUID();
    expect(await setTeams(false, admin, requestId)).toBe("");
    const stored = () =>
      runInDurableObject(workshop(), (_, state) =>
        state.storage.kv.get("modules"),
      );
    const first = await stored();
    expect(first).toMatchObject({ team: { on: false, by: admin.id } });
    expect(await setTeams(false, admin, requestId)).toBe("");
    expect(await setTeams(false)).toBe("");
    expect(await stored()).toEqual(first);
    expect(await audits()).toEqual([
      { before: "on", after: "off", actor_id: admin.id },
    ]);
    expect(await setTeams(true)).toBe("");
    expect(await audits()).toHaveLength(2);
  });

  it("strips a stored legacy state where settings load, and the type refuses to read it", async () => {
    await runInDurableObject(workshop(), (_, state) => {
      const settings =
        state.storage.kv.get<Record<string, unknown>>("settings");
      state.storage.kv.put("settings", {
        ...settings,
        team: { state: "off" },
      });
    });
    const { settings, ...rest } = await workshop().dashboard(admin);
    expect(settings.team).not.toHaveProperty("state");
    expect(JSON.stringify(rest)).not.toContain('"state":"off"');
    // Every form of the old read fails to compile (checked by `npm run typecheck`).
    // @ts-expect-error state is not part of TeamSettings
    expect(settings.team.state).toBeUndefined();
    const key = "state" as const;
    // @ts-expect-error state is not part of TeamSettings
    expect(settings.team[key]).toBeUndefined();
    // @ts-expect-error state is not part of TeamSettings
    const { state } = settings.team;
    expect(state).toBeUndefined();
  });

  it("sends the client a plain list of enabled module ids", async () => {
    expect((await workshop().dashboard(admin)).enabledModules).toEqual([
      "team",
      "sharpening",
      "stick-puck",
    ]);
    expect(await setTeams(false)).toBe("");
    const dashboard = await workshop().dashboard(admin);
    expect(dashboard.enabledModules).toEqual(["sharpening", "stick-puck"]);
    expect(dashboard).not.toHaveProperty("modules");
  });

  it("a settings save keeps the switch", async () => {
    expect(await setTeams(false)).toBe("");
    const { settings } = await workshop().dashboard(admin);
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { ...settings, team: {} },
    });
    expect(moduleOn(await workshop().dashboard(admin), "team")).toBe(false);
    expect(validateSettings({}).team).not.toHaveProperty("state");
  });

  it("turning off stops unpublished team posts and keeps posted ones", async () => {
    await team();
    await runInDurableObject(workshop(), (_, state) => {
      for (const [id, message] of [
        ["queued", null],
        ["posted", "m1"],
      ])
        state.storage.sql.exec(
          "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module) VALUES (?, 'team-card', 'c', ?, ?, ?, ?, 'team')",
          id,
          message,
          Date.now() + 86_400_000,
          Date.now() + 86_400_000,
          Date.now() + 86_400_000,
        );
    });
    await runInDurableObject(workshop(), (_, state) => {
      for (const [id, module] of [
        ["game:g:gameday:1", "team"],
        ["sharpen:1", "sharpening"],
      ])
        state.storage.sql.exec(
          "INSERT INTO notices (id, user_id, message, next_attempt, module) VALUES (?, 'u', '{}', 0, ?)",
          id,
          module,
        );
    });
    expect(await setTeams(false)).toBe("");
    await runInDurableObject(workshop(), (_, state) => {
      expect(
        state.storage.sql
          .exec<{ id: string }>("SELECT id FROM notices")
          .toArray(),
      ).toEqual([{ id: "sharpen:1" }]);
      expect(
        state.storage.sql
          .exec<{ id: string; active: number }>(
            "SELECT id, active FROM posts WHERE module = 'team' ORDER BY id",
          )
          .toArray(),
      ).toEqual([
        { id: "posted", active: 1 },
        { id: "queued", active: 0 },
      ]);
      // Nothing is deleted: the team and its role stay for turning on again.
      expect(
        state.storage.sql.exec("SELECT 1 FROM team_roles").toArray(),
      ).toHaveLength(1);
    });
  });
});

/** The guild's roles as Discord returns them; the cached details expire after a minute. */
function guildRoles(roles: { id: string; managed?: boolean }[]) {
  vi.setSystemTime(Date.now() + 61_000);
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith("/roles"))
      return Response.json(
        roles.map((r) => ({ ...r, name: "r", permissions: "0" })),
      );
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected network request in test");
  });
}

describe("Teams switch counts", () => {
  it("counts only links to a role the guild has and can give", async () => {
    await team();
    guildRoles([]);
    expect(
      (await workshop().dashboard(admin, guildId)).teamModule.withRole,
    ).toBe(0);
    guildRoles([{ id: role, managed: true }]);
    expect(
      (await workshop().dashboard(admin, guildId)).teamModule.withRole,
    ).toBe(0);
    guildRoles([{ id: role }]);
    expect(
      (await workshop().dashboard(admin, guildId)).teamModule,
    ).toMatchObject({
      withRole: 1,
      noChannel: ["Blue Team"],
    });
  });
});

describe("team link access", () => {
  const sharpener = "100000000000000061";
  const managerRole = "100000000000000062";
  const as = (roles: string[]): Actor => ({
    ...admin,
    roles,
    permissions: "0",
  });
  const link = async (
    who: Actor,
    instance: Pick<Workshop, "teamLinks" | "profileMutation"> = workshop(),
  ) => {
    const page = await instance.teamLinks(who);
    return instance.profileMutation(who, {
      requestId: crypto.randomUUID(),
      action: "team-link-roles",
      teamId: "t1",
      roleIds: [role],
      expected: page.links.find((l) => l.id === "t1")?.stamp,
    });
  };
  const settle = async () => {
    await team("Blue Team", "t1");
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec("DELETE FROM team_roles"),
    );
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { operatorRoleId: sharpener, managerRoleIds: [managerRole] },
    });
  };

  it("lets a member with only a Manager role read and link", async () => {
    await settle();
    const who = as([managerRole]);
    expect((await workshop().teamLinks(who)).links).toHaveLength(1);
    expect((await workshop().teams(who)).length).toBe(1);
    await link(who);
    expect((await workshop().teamLinks(who)).links[0]?.roles).toHaveLength(1);
  });

  it("lets a sharpener read but not link", async () => {
    await settle();
    const who = as([sharpener]);
    expect((await workshop().teamLinks(who)).links).toHaveLength(1);
    expect(await failure((w) => link(who, w))).toContain("Only a manager");
  });

  it("refuses an ordinary member", async () => {
    await settle();
    const who = as([]);
    const refusal = "Only server managers and the operator role can do that.";
    expect(await failure((w) => w.teamLinks(who))).toBe(refusal);
    expect(await failure((w) => w.teams(who))).toBe(refusal);
    expect(
      await failure((w) =>
        w.profileMutation(who, {
          requestId: crypto.randomUUID(),
          action: "team-link-roles",
          teamId: "t1",
          roleIds: [role],
        }),
      ),
    ).toContain("Only a manager");
  });
});

describe("No thread", () => {
  const channel = "100000000000000071";
  const thread = "100000000000000072";
  const NEEDED = (1n << 10n) | (1n << 11n) | (1n << 36n) | (1n << 38n);
  const sharpener = "100000000000000034";
  const calls: { method: string; path: string }[] = [];
  const discord = (permissions: bigint) => {
    calls.length = 0;
    outbound.mockImplementation(async (url, init) => {
      const target = String(url).replace("https://discord.com/api/v10", "");
      const method = init?.method ?? "GET";
      calls.push({ method, path: target });
      if (/^\/guilds\/\d+\/members\//.test(target))
        return Response.json({ roles: [] });
      if (target.endsWith("/roles"))
        return Response.json([
          { id: guildId, permissions: String(permissions) },
        ]);
      if (target === `/channels/${channel}`)
        return Response.json({
          guild_id: guildId,
          type: 0,
          permission_overwrites: [],
        });
      if (method === "POST" && target === `/channels/${channel}/threads`)
        return Response.json({ id: thread });
      throw new Error(`Unexpected network request in test: ${target}`);
    });
  };
  const check = (who: Actor = admin) =>
    workshop().submitTeam(who, {
      requestId: crypto.randomUUID(),
      action: "thread-check",
      teamId: "t1",
    });
  const note = async () => (await workshop().teamLinks(admin)).links[0]?.thread;
  const setup = async () => {
    await team();
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "UPDATE teams SET channel_id = ?, channel_confirmed_at = 1 WHERE id = 't1'",
        channel,
      );
      recordVerified(state.storage, [channel]);
      state.storage.kv.put("ca-thread-state:t1", { note: "permission", at: 1 });
    });
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { operatorRoleId: sharpener },
    });
  };

  it("shows why a team has no Captains thread, and only a manager can check again", async () => {
    await setup();
    discord(NEEDED);
    expect(await note()).toBe("permission");
    expect(
      await check({ ...admin, roles: [sharpener], permissions: "0" }),
    ).toMatchObject({ error: "Only a manager can do this." });
    expect(await note()).toBe("permission");
    expect(calls).toEqual([]);
  });

  it("Check again keeps the badge while the permission is still missing, with one Discord round", async () => {
    await setup();
    discord(1n << 10n);
    vi.setSystemTime(Date.now() + 61_000);
    expect(await check()).not.toHaveProperty("error");
    expect(await note()).toBe("permission");
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
    expect(calls.length).toBeLessThanOrEqual(3);
    const stored = await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.get<{ at: number }>("ca-thread-state:t1"),
    );
    // The note is fresh, not the seeded one.
    expect(stored?.at).toBeGreaterThan(1);
  });

  it("refuses a second Check again within a minute without asking Discord", async () => {
    await setup();
    discord(1n << 10n);
    vi.setSystemTime(Date.now() + 61_000);
    await check();
    const first = calls.length;
    expect(await check()).not.toHaveProperty("error");
    expect(calls).toHaveLength(first);
    expect(await note()).toBe("permission");
    vi.setSystemTime(Date.now() + 61_000);
    await check();
    expect(calls.length).toBeGreaterThan(first);
  });

  it("makes the thread and clears the badge once the permission is granted", async () => {
    await setup();
    discord(NEEDED);
    vi.setSystemTime(Date.now() + 61_000);
    expect(await check()).not.toHaveProperty("error");
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(await note()).toBeNull();
  });
});

describe("tm: custom ids", () => {
  it("never accepts an id past Discord's 100 character limit", () => {
    const longest = `tm:${"a".repeat(20)}:${"b".repeat(40)}:${"c".repeat(20)}:${"d".repeat(14)}`;
    expect(longest).toHaveLength(100);
    expect(TEAM_ID.test(longest)).toBe(true);
    expect(TEAM_ID.test(`${longest}d`)).toBe(false);
    expect(TEAM_ID.test("tm:game:g1:card:arg")).toBe(true);
  });
});

describe("/team and tm: routing", () => {
  const on = () => team();

  it("shows the member's team when on", async () => {
    await on();
    expect(text(await workshop().handle(teamCommand()))).toContain(
      "No team access yet",
    );
    const card = text(await workshop().handle(teamCommand([role])));
    expect(card).toContain("No games yet");
  });

  it("answers an unknown scope or an unhandled control with the unknown-interaction reply", async () => {
    await on();
    for (const id of ["tm:zzz:x", "tm:game:g1:card", "tm:offer:o1", "tm:"])
      expect(text(await workshop().handle(component(id)))).toContain(
        "That button is out of date. Nothing was saved",
      );
    // A direct-message id pressed in a server is not a control there.
    expect(text(await workshop().handle(component(dmId("open"))))).toContain(
      "That button is out of date. Nothing was saved",
    );
  });

  it("answers that teams are unavailable while the module is broken", async () => {
    await on();
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put("module-broken:team", "team-0002-links");
    });
    expect(text(await workshop().handle(teamCommand([role])))).toContain(
      "Teams are unavailable",
    );
    expect(
      text(await workshop().handle(component("tm:game:g1:card"))),
    ).toContain("Teams are unavailable");
    expect(await setTeams(false)).toBe("");
    expect(await setTeams(true)).toBe("Teams are unavailable on this server.");
  });
});

describe("direct messages", () => {
  beforeEach(() => workshop().bootstrap(guildId));
  const on = async () => {
    await team();
    outbound.mockClear();
  };
  const member = (roles: string[]) =>
    outbound.mockImplementation(async () => Response.json({ roles }));

  it("routes a tm:dm: press with the member's live roles", async () => {
    await on();
    const seen: string[][] = [];
    DM_HANDLERS.check = ({ actor, target }) => {
      seen.push([...actor.roles, target.subject]);
      return { type: 6 };
    };
    try {
      member([role]);
      const press = dm(dmId("check"));
      expect(
        await workshop().handleDm(press, "https://sharpen.example"),
      ).toEqual({ type: 6 });
      expect(seen).toEqual([[role, "-"]]);
      expect(outbound).toHaveBeenCalledTimes(1);
      expect(String(outbound.mock.calls[0]?.[0])).toContain(
        `/guilds/${guildId}/members/${userId}`,
      );
    } finally {
      delete DM_HANDLERS.check;
    }
  });

  it("refuses a press for another server without calling Discord", async () => {
    expectLogs("dm_interaction_refused");
    await on();
    const press = dm(dmId("check", "100000000000000099"));
    const refusal = text(await workshop().handleDm(press));
    expect(refusal).toContain("Use Sharpen in a server channel");
    // The link of a refusal never opens the server the button names.
    expect(refusal).toContain("https://go.sharpen.here/");
    expect(refusal).not.toContain("guild=");
    expect(outbound).not.toHaveBeenCalled();
  });

  it("answers a member who left the server and a failed member check", async () => {
    expectLogs("dm_interaction_refused");
    await on();
    const press = dm(dmId("check"));
    outbound.mockImplementation(
      async () => new Response("{}", { status: 404 }),
    );
    const notMember = text(await workshop().handleDm(press));
    expect(notMember).toContain("Not in this server");
    // Someone who is not a member is never given a link that names the server.
    expect(notMember).toContain("https://go.sharpen.here/");
    expect(notMember).not.toContain("guild=");
    expect(notMember).not.toContain("sig=");
    expect(outbound).toHaveBeenCalledTimes(1);
    outbound.mockImplementation(
      async () => new Response("{}", { status: 500 }),
    );
    expect(
      text(await workshop().handleDm({ ...press, id: nextId() })),
    ).toContain("Couldn’t check your team");
  });

  it("answers a duplicate delivery from the ledger without routing again", async () => {
    await on();
    const press = dm(dmId("check"));
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "INSERT INTO replies (id, application_id, token, response, expires_at, next_attempt, in_place) VALUES (?, 'a', 't', '{}', ?, ?, 1)",
        press.id,
        Date.now() + 60_000,
        Date.now() + 60_000,
      );
    });
    expect(await workshop().handleDm(press)).toEqual({ type: 6 });
    expect(outbound).not.toHaveBeenCalled();
  });

  it("answers teams are off and an unknown DM action", async () => {
    const press = dm(dmId("check"));
    member([role]);
    expect(await setTeams(false)).toBe("");
    expect(text(await workshop().handleDm(press))).toContain("Teams are off");
    expect(await setTeams(true)).toBe("");
    await on();
    member([role]);
    expect(
      text(await workshop().handleDm({ ...press, id: nextId() })),
    ).toContain("That button is out of date. Nothing was saved");
  });
});

const bytes = (hex: string) =>
  Uint8Array.from(hex.match(/../g) ?? [], (part) => Number.parseInt(part, 16));
async function signed(payload: object) {
  // RFC 8032 test vector, as in http.test.ts.
  const key = await crypto.subtle.importKey(
    "pkcs8",
    bytes(
      "302e020100300506032b6570042204209d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
    ),
    "Ed25519",
    false,
    ["sign"],
  );
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      "Ed25519",
      key,
      new TextEncoder().encode(timestamp + body),
    ),
  );
  return new Request("https://sharpen.example/interactions", {
    method: "POST",
    body,
    headers: {
      "Content-Type": "application/json",
      "X-Signature-Timestamp": timestamp,
      "X-Signature-Ed25519": Array.from(signature, (n) =>
        n.toString(16).padStart(2, "0"),
      ).join(""),
    },
  });
}

describe("direct-message entry", () => {
  beforeEach(() => workshop().bootstrap(guildId));
  it("sends a tm:dm: press to its server and keeps every other DM refused", async () => {
    await runInDurableObject(workshop(), (_, state) =>
      turnTeamsOff(state.storage),
    );
    const press = dm(dmId("check"));
    outbound.mockImplementation(async () => Response.json({ roles: [] }));
    const routed = await SELF.fetch(await signed(press));
    expect(await routed.text()).toContain("Teams are off");
    const other = dm("sharpen:upcoming");
    const refused = await SELF.fetch(await signed(other));
    const body = await refused.text();
    expect(body).toContain("Open Sharpen");
    expect(body).not.toContain("Teams are off");
  });

  it("speaks of sessions outside a server only when a session was pressed", async () => {
    const said = async (id: string) =>
      (await SELF.fetch(await signed(dm(id)))).text();
    expect(await said("sharpen:new")).toContain("Sessions live in the server");
    const other = await said("roles:pick");
    expect(other).toContain("That only works in the server");
    expect(other).not.toContain("Sessions");
  });

  it("opens Sharpen, with no server, when the press cannot be completed", async () => {
    expectLogs("interaction_failed");
    const spy = vi.spyOn(env.WORKSHOPS, "getByName").mockReturnValue({
      handleDm: async () => {
        throw new Error("down");
      },
    } as never);
    try {
      const body = await (
        await SELF.fetch(await signed(dm(dmId("check"))))
      ).text();
      expect(body).toContain("Something broke on our end");
      expect(body).toContain('"url":"https://sharpen.example/"');
      expect(body).not.toContain("guild=");
    } finally {
      spy.mockRestore();
    }
  });
});
