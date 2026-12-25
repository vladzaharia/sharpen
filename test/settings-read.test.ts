import {
  env,
  evictDurableObject,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import {
  SERVER_PAUSED,
  SETTINGS_STALE,
  SLOT_ROLE_REFUSED,
  TEAMS_UNAVAILABLE_NOTICE,
} from "../src/copy";
import { MODULE_IDS, moduleOn } from "../src/core/module-registry";
import type { Actor } from "../src/settings";
import {
  admin,
  channelId,
  failure,
  guildId,
  namespace,
  nextId,
  registerPlayer,
  userId,
  workshop,
} from "./helpers";
import { signedIn, type TestSession } from "./session";
import { expectLogs, outbound } from "./setup";
import { brokenMode, stubState } from "./team-stub";

let session: TestSession;
const [managerRole, sharpenerRole, captainRole] = [
  "100000000000000601",
  "100000000000000602",
  "100000000000000603",
];
const adminRole = "100000000000000604";
const as = (roles: string[], permissions = "0"): Actor => ({
  id: nextId(),
  name: "Someone",
  roles,
  permissions,
});
// A fresh person per member(): the server remembers a member's roles for a while.
let who = userId;
// One sign-in per person: each new session is another object to start.
const sessions = new Map<string, TestSession>();
beforeEach(() => sessions.clear());
const cookie = async () => {
  session = sessions.get(who) ?? (await signedIn({ id: who, name: "Someone" }));
  sessions.set(who, session);
  return session.cookie;
};
function member(roles: string[]) {
  who = nextId();
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/users/@me/guilds"))
      return Response.json([{ id: guildId, name: "First team" }]);
    if (url.endsWith(`/members/${who}`))
      return Response.json({ roles, user: { username: "Someone" } });
    if (url.endsWith("/roles"))
      return Response.json([
        { id: guildId, name: "everyone", permissions: "0" },
        { id: adminRole, name: "Admins", permissions: "32" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    if (url.endsWith("/channels"))
      return Response.json([{ id: channelId, name: "team", type: 0 }]);
    throw new Error("Unexpected network request");
  });
}
const configure = () =>
  workshop().mutate(admin, guildId, {
    requestId: crypto.randomUUID(),
    action: "settings",
    settings: {
      managerRoleIds: [managerRole],
      operatorRoleId: sharpenerRole,
      captainRoleId: captainRole,
    },
  });
const switchModule = (
  actor: Actor,
  module: string,
  on: boolean,
  requestId = crypto.randomUUID(),
) =>
  workshop().submitSettings(actor, guildId, {
    requestId,
    action: "module-state",
    module,
    on,
  });
const get = async (query = "") =>
  SELF.fetch(`https://sharpen.example/api/settings${query}`, {
    headers: { Cookie: await cookie(), "X-Sharpen-Guild": guildId },
  });
const post = async (body: object) =>
  SELF.fetch("https://sharpen.example/api/settings", {
    method: "POST",
    headers: {
      Cookie: await cookie(),
      "X-Sharpen-Guild": guildId,
      Origin: "https://sharpen.example",
      "X-CSRF-Token": session.csrf,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ requestId: crypto.randomUUID(), ...body }),
  });
const allOff = async () => {
  for (const id of MODULE_IDS) await switchModule(admin, id, false);
};

describe("Front Office reads", () => {
  const registered = async (search = "") =>
    SELF.fetch(`https://sharpen.example/api/profiles?registered=1${search}`, {
      headers: { Cookie: await cookie(), "X-Sharpen-Guild": guildId },
    });
  it("keeps Home independent of Sync history, equipment and the settings pickers", async () => {
    await configure();
    await allOff();
    for (const role of [managerRole, adminRole]) {
      member([role]);
      const response = await get("?home=1");
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        timeZone: "America/Los_Angeles",
        server: { modulesOn: 0, unavailable: [], roles: 1, channels: 0 },
      });
      expect((await get("?sync=1")).status).toBe(200);
      expect((await registered()).status).toBe(403);
    }
    expect(
      outbound.mock.calls.some(([input]) =>
        String(input).endsWith("/channels"),
      ),
    ).toBe(false);
    member([sharpenerRole]);
    expect((await get("?home=1")).status).toBe(403);
  });

  it("limits each read to its own grants", async () => {
    await configure();
    member([sharpenerRole]);
    const response = await get("?home=1");
    expect(response.status).toBe(200);
    const home = await response.json();
    expect(home).not.toHaveProperty("server");
    expect(home).toMatchObject({ registered: 0, sharpening: { completed: 0 } });
    expect((await get("?sync=1")).status).toBe(403);
    const rows = await registered();
    expect(rows.status).toBe(200);
    expect(await rows.json()).toMatchObject({ profiles: [], total: 0 });
    member([managerRole]);
    const manager = await get("?home=1");
    expect(manager.status).toBe(200);
    expect(await manager.json()).not.toHaveProperty("sharpening");
    expect((await registered()).status).toBe(brokenMode ? 403 : 200);
    for (const roles of [[captainRole], []]) {
      member(roles);
      expect((await get("?home=1")).status).toBe(403);
      expect((await get("?sync=1")).status).toBe(403);
      expect((await registered()).status).toBe(403);
    }
  });

  it("links registrations to the first matching page even with an invalid offset", async () => {
    await configure();
    await registerPlayer();
    member([sharpenerRole]);
    expect(await (await get("?home=1")).json()).toMatchObject({
      registered: 1,
    });
    expect(
      await (await registered("&q=Skater&offset=bad")).json(),
    ).toMatchObject({
      profiles: [{ discord_id: userId }],
      total: 1,
    });
    expect(await (await registered("&q=absent")).json()).toMatchObject({
      profiles: [],
      total: 0,
    });
  });
});

describe("GET /api/settings", () => {
  it("answers administrators and managers, and refuses a Captain and a player", async () => {
    await configure();
    member([adminRole]);
    expect((await get()).status).toBe(200);
    member([managerRole]);
    const manager = await get();
    expect(manager.status).toBe(200);
    expect(await manager.json()).toMatchObject({
      actor: { manager: true, canSwitchModules: false },
      csrf: session.csrf,
    });
    member([captainRole]);
    expect((await get()).status).toBe(403);
    member([]);
    expect((await get()).status).toBe(403);
  });

  it("loads with every module off, does no equipment sync and lists every registered module", async () => {
    await configure();
    await allOff();
    member([managerRole]);
    const response = await get();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { enabledModules: string[] };
    expect(body.enabledModules).toEqual([]);
    for (const id of MODULE_IDS)
      expect(moduleOn(body as never, id)).toBe(false);
    const syncs = outbound.mock.calls.filter(([input]) =>
      String(input).includes("/equipment"),
    );
    expect(syncs).toEqual([]);
    await runInDurableObject(workshop(), async (instance) => {
      expect(
        await instance.settingsRead(as([managerRole]), guildId),
      ).toMatchObject({ enabledModules: [] });
    });
    await switchModule(admin, "team", true);
    await switchModule(admin, "sharpening", true);
    await switchModule(admin, "stick-puck", true);
  });

  it("states the server's facts to a manager and not to a sharpener", async () => {
    await configure();
    await runInDurableObject(workshop(), async (instance) => {
      expect(
        await instance.settingsRead(as([managerRole]), guildId),
      ).toHaveProperty("facts.league");
      expect(
        await instance.settingsRead(as([sharpenerRole]), guildId),
      ).not.toHaveProperty("facts");
    });
  });

  it("refuses a sharpener once Sharpening is off, who then holds no rank", async () => {
    await configure();
    await switchModule(admin, "sharpening", false);
    member([sharpenerRole]);
    expect((await get()).status).toBe(403);
    await switchModule(admin, "sharpening", true);
    member([sharpenerRole]);
    expect((await get()).status).toBe(200);
  });
});

describe("POST /api/settings", () => {
  it("keeps settings editable while paused, without restoring operational permissions after a restart", async () => {
    await configure();
    await workshop().bootstrap(guildId);
    const operator = nextId();
    await namespace().getByName("member-directory").reportSummary(guildId, {});
    await workshop().platformSuspend(true, operator);
    await evictDurableObject(workshop());
    expect(await workshop().settingsRead(admin)).toMatchObject({
      paused: true,
      scope: "manager",
    });
    expect(await workshop().settingsRead(as([sharpenerRole]))).toMatchObject({
      paused: true,
      scope: "posts",
    });
    expect(await switchModule(admin, "stick-puck", false)).toMatchObject({
      error: `${SERVER_PAUSED}.`,
    });
    const fields = {
      action: "settings-section",
      section: "time",
      values: { timeZone: "UTC" },
    };
    await expect(
      workshop().submitSettings(as([managerRole]), guildId, {
        ...fields,
        requestId: crypto.randomUUID(),
      }),
    ).resolves.toHaveProperty("error");
    expect((await workshop().settingsRead(admin)).settings.timeZone).toBe(
      "America/Los_Angeles",
    );
    const request = { ...fields, requestId: crypto.randomUUID() };
    expect(
      await workshop().submitSettings(admin, guildId, request),
    ).toHaveProperty("result");
    await evictDurableObject(workshop());
    expect(await workshop().settingsRead(admin)).toMatchObject({
      paused: true,
      settings: { timeZone: "UTC" },
    });
    expect(
      await workshop().submitSettings(admin, guildId, request),
    ).toHaveProperty("result");
    await workshop().platformSuspend(false, operator);
    expect(await workshop().settingsRead(admin)).toMatchObject({
      paused: false,
    });
    expect(await switchModule(admin, "stick-puck", false)).toHaveProperty(
      "result",
    );
  });

  it("offers setup only for a newly enabled module, only to an administrator", async () => {
    await configure();
    expect(await workshop().settingsRead(admin)).toMatchObject({
      setupModules: [],
    });
    await switchModule(admin, "stick-puck", false);
    await switchModule(admin, "stick-puck", true);
    await evictDurableObject(workshop());
    const left = (await workshop().setupRead(admin)).steps.filter(
      (step) => step.module === "stick-puck" && step.status === "todo",
    ).length;
    expect(left).toBeGreaterThan(0);
    expect(await workshop().settingsRead(admin)).toMatchObject({
      setupModules: ["stick-puck"],
      setupLeft: { "stick-puck": left },
    });
    expect(await workshop().settingsRead(as([managerRole]))).toMatchObject({
      setupModules: [],
      setupLeft: {},
    });
    await switchModule(admin, "stick-puck", false);
    expect(await workshop().settingsRead(admin)).toMatchObject({
      setupModules: [],
    });
  });

  it("preserves unrelated message defaults and refuses stale or unavailable fields", async () => {
    await configure();
    const opened = await workshop().settingsRead(admin);
    if (opened.scope !== "manager")
      throw new Error("Manager settings required");
    const base = opened.messageDefaults;
    const write = (messages: object) =>
      workshop().submitSettings(as([managerRole]), guildId, {
        action: "settings-section",
        requestId: crypto.randomUUID(),
        section: "teams",
        values: { messages },
        base: { messages: base },
      });
    if (brokenMode) {
      expect(base).toBeNull();
      expect(await write({ open_days: 3 })).toMatchObject({
        error: TEAMS_UNAVAILABLE_NOTICE,
      });
      return;
    }
    if (!base) throw new Error("Missing defaults");
    const open_days = base.open_days === 3 ? 5 : 3;
    expect(await write({ open_days })).toHaveProperty("result");
    await evictDurableObject(workshop());
    expect(await write({ ping_role: !base.ping_role })).toHaveProperty(
      "result",
    );
    expect(
      await write({ open_days: 6, ping_role: base.ping_role }),
    ).toMatchObject({ error: SETTINGS_STALE, field: "messages" });
    expect(await workshop().settingsRead(admin)).toMatchObject({
      messageDefaults: { open_days, ping_role: !base.ping_role },
    });
  });

  it("lets an administrator switch a module and refuses everyone else", async () => {
    await configure();
    expectLogs("request_failed:input");
    member([managerRole]);
    expect(
      (await post({ action: "module-state", module: "team", on: false }))
        .status,
    ).toBe(400);
    member([sharpenerRole]);
    expect(
      (await post({ action: "module-state", module: "team", on: false }))
        .status,
    ).toBe(400);
    member([captainRole]);
    expect(
      (await post({ action: "module-state", module: "team", on: false }))
        .status,
    ).toBe(403);
    member([adminRole]);
    const response = await post({
      action: "module-state",
      module: "stick-puck",
      on: false,
    });
    expect(response.status).toBe(200);
    expect(
      (await workshop().settingsRead(admin, guildId)).enabledModules,
    ).not.toContain("stick-puck");
    await switchModule(admin, "stick-puck", true);
  });

  it("refuses any other action", async () => {
    expectLogs("request_failed:input");
    member([adminRole]);
    expect((await post({ action: "settings", settings: {} })).status).toBe(400);
  });

  it("checks a section's new roles with Discord before saving, and saves one that fits", async () => {
    await configure();
    expectLogs("request_failed:input");
    member([adminRole]);
    const unknown = await post({
      action: "settings-section",
      section: "roles",
      values: { managerRoleIds: [nextId()] },
    });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toMatchObject({ error: SLOT_ROLE_REFUSED });
    member([adminRole]);
    expect(
      (
        await post({
          action: "settings-section",
          section: "roles",
          values: { managerRoleIds: [managerRole, adminRole] },
        })
      ).status,
    ).toBe(200);
    expect(
      (await workshop().settingsRead(admin, guildId)).settings,
    ).toMatchObject({ managerRoleIds: [managerRole, adminRole] });
  });

  it("saves and reads administrator roles, and keeps them through a save that omits them", async () => {
    await configure();
    member([adminRole]);
    expect(
      (
        await post({
          action: "settings-section",
          section: "roles",
          values: { administratorRoleIds: [adminRole] },
        })
      ).status,
    ).toBe(200);
    expect(
      (await workshop().settingsRead(admin, guildId)).settings,
    ).toMatchObject({ administratorRoleIds: [adminRole] });
    member([adminRole]);
    expect(
      (
        await post({
          action: "settings-section",
          section: "roles",
          values: { managerRoleIds: [adminRole] },
        })
      ).status,
    ).toBe(200);
    expect(
      (await workshop().settingsRead(admin, guildId)).settings,
    ).toMatchObject({
      administratorRoleIds: [adminRole],
      managerRoleIds: [adminRole],
    });
  });

  it("serialises concurrent switches and treats a duplicate delivery as one", async () => {
    const requestId = crypto.randomUUID();
    const results = await Promise.all([
      switchModule(admin, "team", false, requestId),
      switchModule(admin, "team", false, requestId),
      switchModule(admin, "sharpening", false),
      switchModule(admin, "stick-puck", false),
    ]);
    for (const result of results) expect(result).toHaveProperty("result");
    expect(
      (await workshop().settingsRead(admin, guildId)).enabledModules,
    ).toEqual([]);
    // The duplicate delivery answers with the first result.
    expect(results[1]).toEqual(results[0]);
    await Promise.all(MODULE_IDS.map((id) => switchModule(admin, id, true)));
    expect(
      (await workshop().settingsRead(admin, guildId)).enabledModules,
    ).toEqual(expect.arrayContaining(["sharpening", "stick-puck"]));
  });

  it("rejects a switch from a manager inside the Workshop", async () => {
    await configure();
    expect(
      await failure((instance) =>
        instance.mutate(as([managerRole]), guildId, {
          requestId: crypto.randomUUID(),
          action: "module-state",
          module: "team",
          on: false,
        }),
      ),
    ).toBe("Only a server administrator can change this.");
  });
});

describe("settings across servers and deliveries", () => {
  const other = "100000000000000777";
  // A member of A only, unless `both`: Discord answers B's member lookup with 404.
  function memberOf(roles: string[], both = false) {
    who = nextId();
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/users/@me/guilds"))
        return Response.json([{ id: guildId, name: "First team" }]);
      if (url.endsWith(`/guilds/${other}/members/${who}`))
        return both
          ? Response.json({ roles, user: { username: "Someone" } })
          : new Response("{}", { status: 404 });
      if (url.endsWith(`/members/${who}`))
        return Response.json({ roles, user: { username: "Someone" } });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "0" },
          { id: adminRole, name: "Admins", permissions: "32" },
        ]);
      if (/\/guilds\/\d+$/.test(url))
        return Response.json({ owner_id: "100000000000000099" });
      if (url.endsWith("/channels"))
        return Response.json([{ id: channelId, name: "team", type: 0 }]);
      throw new Error("Unexpected network request");
    });
  }
  const read = async (headers: Record<string, string> = {}, query = "") =>
    SELF.fetch(`https://sharpen.example/api/settings${query}`, {
      headers: {
        Cookie: await cookie(),
        "X-Sharpen-Guild": guildId,
        ...headers,
      },
    });

  it("reads the server from the session, never from ?guild=, and refuses another server", async () => {
    await configure();
    await switchModule(admin, "team", false);
    memberOf([adminRole]);
    for (const query of ["?home=1", "?sync=1"]) {
      expect((await read({ "X-Sharpen-Guild": other }, query)).status).toBe(
        403,
      );
    }
    expect((await read({ "X-Sharpen-Guild": other })).status).toBe(403);
    expect(
      (
        await SELF.fetch("https://sharpen.example/api/settings", {
          method: "POST",
          headers: {
            Cookie: await cookie(),
            "X-Sharpen-Guild": other,
            Origin: "https://sharpen.example",
            "X-CSRF-Token": session.csrf,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            action: "module-state",
            module: "team",
            on: true,
          }),
        })
      ).status,
    ).toBe(403);
    const own = await read({}, `?guild=${other}`);
    expect(own.status).toBe(200);
    const body = (await own.json()) as {
      enabledModules: string[];
      equipment: { id: string };
    };
    expect(body.enabledModules).not.toContain("team");
    expect(body.equipment.id).toBe(`private:${guildId}`);
    await switchModule(admin, "team", true);
  });

  it("keeps a module on when an earlier switch is delivered again", async () => {
    const first = crypto.randomUUID();
    await switchModule(admin, "sharpening", false, first);
    await switchModule(admin, "sharpening", true);
    await switchModule(admin, "sharpening", false, first);
    expect(
      (await workshop().settingsRead(admin, guildId)).enabledModules,
    ).toContain("sharpening");
  });

  it("keeps Teams on when an earlier switch is delivered again", async () => {
    // The broken stub's enabled() throws unless told to answer; its migration stays broken, so Teams cannot be turned back on there.
    stubState.enabled = true;
    try {
      const first = crypto.randomUUID();
      await switchModule(admin, "team", false, first);
      const back = await switchModule(admin, "team", true);
      await switchModule(admin, "team", false, first);
      const on = (await workshop().settingsRead(admin, guildId)).enabledModules;
      if (brokenMode) {
        expect(back).toHaveProperty("error", TEAMS_UNAVAILABLE_NOTICE);
        expect(on).not.toContain("team");
      } else expect(on).toContain("team");
    } finally {
      stubState.enabled = false;
    }
  });

  it("names a fresh server's own pool on its first read, and remembers the server", async () => {
    memberOf([adminRole], true);
    const response = await read({ "X-Sharpen-Guild": other });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { equipment: { id: string } };
    expect(body.equipment.id).toBe(`private:${other}`);
    await runInDurableObject(
      env.WORKSHOPS.getByName(other),
      async (_, state) => {
        expect(state.storage.kv.get("guild-id")).toBe(other);
      },
    );
    expect(
      outbound.mock.calls.filter(([input]) =>
        String(input).includes("/equipment"),
      ),
    ).toEqual([]);
  });

  it("resolves the posting channel for a sharpener and the panel default for an operator", async () => {
    await configure();
    const save = (values: object, verified: string[] = []) =>
      workshop().submitSettings(
        admin,
        guildId,
        {
          requestId: crypto.randomUUID(),
          action: "settings-section",
          section: "channels",
          values,
        },
        verified,
      );
    expect(await save({ announcementsChannelId: channelId })).toHaveProperty(
      "result",
    );
    expect(await workshop().settingsRead(as([sharpenerRole]))).toMatchObject({
      settings: { announcementChannelId: "" },
    });
    expect(await workshop().settingsRead(admin)).toMatchObject({
      panelChannelId: null,
    });
    expect(
      await save({ announcementsChannelId: channelId }, [channelId]),
    ).toHaveProperty("result");
    const read = await workshop().settingsRead(as([sharpenerRole]));
    expect(read).toMatchObject({
      scope: "posts",
      settings: { announcementChannelId: channelId },
    });
    expect(read.settings).not.toHaveProperty("announcementsChannelId");
    expect(await workshop().settingsRead(admin)).toMatchObject({
      panelChannelId: channelId,
    });
    expect(await workshop().settingsRead(as([managerRole]))).toMatchObject({
      panelChannelId: null,
    });
  });

  it("gives a sharpener the Posts subset only", async () => {
    await configure();
    memberOf([sharpenerRole]);
    const response = await read();
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(
      [
        "access",
        "actor",
        "channels",
        "csrf",
        "enabledModules",
        "panels",
        "paused",
        "scope",
        "settings",
      ].sort(),
    );
    expect(body.scope).toBe("posts");
    expect(Object.keys(body.settings as object).sort()).toEqual(
      ["announcementChannelId", "announcementDaysBefore", "timeZone"].sort(),
    );
    expect(body.actor).toMatchObject({
      manager: false,
      canSwitchModules: false,
    });
  });

  it("does not sync equipment before a module switch", async () => {
    await runInDurableObject(workshop(), async (instance) => {
      let synced = 0;
      const sync = (instance as unknown as { syncEquipment: () => unknown })
        .syncEquipment;
      (instance as unknown as { syncEquipment: () => unknown }).syncEquipment =
        () => {
          synced++;
          return sync.call(instance);
        };
      await instance.submitSettings(admin, guildId, {
        requestId: crypto.randomUUID(),
        action: "module-state",
        module: "stick-puck",
        on: true,
      });
      expect(synced).toBe(0);
    });
  });
});
