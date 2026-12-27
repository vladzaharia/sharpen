import { evictDurableObject, runInDurableObject, SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import {
  MODULE_OFF,
  SERVER_PAUSED,
  SETTINGS_STALE,
  SETTINGS_UNKNOWN,
  SETUP_PANEL_CHANGED,
  SETUP_RUNNING,
  SETUP_STEPS_OPEN,
  SLOT_CHANNEL_REFUSED,
  SLOT_ROLE_REFUSED,
} from "../src/copy";
import {
  INIT_STEPS,
  MODULE_IDS,
  ONBOARDING,
} from "../src/core/module-registry";
import { SECTIONS } from "../src/core/sections";
import type { Actor } from "../src/settings";
import { admin, channelId, guildId, nextId, userId, workshop } from "./helpers";
import { signedIn, type TestSession } from "./session";
import { expectLogs, outbound } from "./setup";
import { brokenMode } from "./team-stub";

let session: TestSession;
const [managerRole, sharpenerRole, captainRole, adminRole, otherRole] = [
  "100000000000000601",
  "100000000000000602",
  "100000000000000603",
  "100000000000000604",
  "100000000000000605",
];
const otherGuild = "100000000000000077";
const botRole = "100000000000000606";
const panelChannel = "100000000000000611";
const gamesChannel = "100000000000000612";
const strangerChannel = "100000000000000698";
const strangerRole = "100000000000000699";
const VIEW = 1n << 10n;
const SEND = 1n << 11n;
const PIN = 1n << 51n;

/** What Discord answers: the roles and channels of the server, and what the bot may do. */
const discord = { botPermissions: VIEW | SEND | PIN, memberSync: 200 };
const as = (roles: string[]): Actor => ({
  id: nextId(),
  name: "Someone",
  roles,
  permissions: "0",
});
let who = userId;
function member(roles: string[]) {
  who = nextId();
  discord.botPermissions = VIEW | SEND | PIN;
  answer(roles);
}
/** Discord, for the route's reads, the bot's checks and the member sync. */
function answer(roles: string[] = []) {
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/users/@me/guilds"))
      return Response.json([{ id: guildId, name: "First team" }]);
    if (url.includes(`/guilds/${otherGuild}`))
      return new Response("{}", { status: 404 });
    if (url.includes("/members?limit="))
      return discord.memberSync === 200
        ? Response.json([])
        : new Response("{}", { status: discord.memberSync });
    if (url.endsWith(`/members/${env.DISCORD_APPLICATION_ID}`))
      return Response.json({ roles: [botRole] });
    if (url.endsWith(`/members/${who}`))
      return Response.json({ roles, user: { username: "Someone" } });
    if (url.endsWith("/roles"))
      return Response.json([
        { id: guildId, name: "everyone", permissions: "0" },
        { id: adminRole, name: "Admins", permissions: "32" },
        { id: managerRole, name: "Managers", permissions: "0" },
        { id: sharpenerRole, name: "Sharpeners", permissions: "0" },
        { id: captainRole, name: "Captains", permissions: "0" },
        { id: otherRole, name: "Other", permissions: "0" },
        {
          id: botRole,
          name: "Sharpen",
          permissions: String(discord.botPermissions),
          managed: true,
        },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    if (url.endsWith("/channels"))
      return Response.json([
        { id: channelId, name: "team", type: 0 },
        { id: panelChannel, name: "service", type: 0 },
        { id: gamesChannel, name: "games", type: 0 },
      ]);
    const known = [channelId, panelChannel, gamesChannel].find((id) =>
      url.endsWith(`/channels/${id}`),
    );
    if (known)
      return Response.json({
        id: known,
        guild_id: guildId,
        type: 0,
        permission_overwrites: [],
      });
    if (url.includes("/channels/")) return new Response("{}", { status: 404 });
    throw new Error(`Unexpected network request ${url}`);
  });
}
const cookie = async () => {
  session = await signedIn({ id: who, name: "Someone" });
  return session.cookie;
};
const get = async (lists = false) =>
  SELF.fetch(`https://sharpen.example/api/setup${lists ? "?lists=1" : ""}`, {
    headers: { Cookie: await cookie(), "X-Sharpen-Guild": guildId },
  });
const post = async (body: object) =>
  SELF.fetch("https://sharpen.example/api/setup", {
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
const configure = () =>
  workshop().mutate(admin, guildId, {
    requestId: crypto.randomUUID(),
    action: "settings",
    settings: { managerRoleIds: [managerRole], operatorRoleId: sharpenerRole },
  });
const save = (
  module: string,
  step: string,
  values: object | undefined,
  options: { actor?: Actor; requestId?: string; verified?: string[] } = {},
) =>
  workshop().submitSetup(
    options.actor ?? admin,
    guildId,
    {
      requestId: options.requestId ?? crypto.randomUUID(),
      action: "setup-step",
      module,
      step,
      values,
    },
    options.verified,
  );
const skip = (module: string, step: string, requestId?: string) =>
  workshop().submitSetup(admin, guildId, {
    requestId: requestId ?? crypto.randomUUID(),
    action: "setup-step",
    module,
    step,
    skip: true,
  });
const initialise = (panel = false, requestId = crypto.randomUUID()) =>
  workshop().submitSetup(admin, guildId, {
    requestId,
    action: "setup-init",
    panel,
    panelChannelId: panel ? panelChannel : undefined,
  });
const view = () => workshop().setupRead(admin);
const statuses = async (module?: string) =>
  Object.fromEntries(
    (await view()).steps
      .filter((entry) => !module || entry.module === module)
      .map((entry) => [`${entry.module}.${entry.id}`, entry.status]),
  );
/** Everything the server keeps in kv, to prove that a repeat changed nothing. */
const kept = () =>
  runInDurableObject(workshop(), (_, state) =>
    JSON.stringify([...state.storage.kv.list()]),
  );
const panelPosts = () =>
  runInDurableObject(
    workshop(),
    (_, state) =>
      state.storage.sql
        .exec<{ id: string }>("SELECT id FROM posts WHERE kind = 'panel'")
        .toArray().length,
  );
const syncMembers = () =>
  runInDurableObject(workshop(), (instance) =>
    (
      instance as unknown as { syncMemberPage(): Promise<void> }
    ).syncMemberPage(),
  );
const finish = (requestId = crypto.randomUUID()) =>
  workshop().submitSetup(admin, guildId, { requestId, action: "setup-finish" });
/** Skips every step still to do, runs initialise, and lets the member sync answer. */
const settle = async () => {
  for (const one of (await view()).steps)
    if (one.status === "todo") await skip(one.module, one.id);
  await initialise();
  await syncMembers();
};
/** Setup is under way: a step was skipped, so the whole of it is offered. */
const begin = () => skip("core", "modules");
beforeEach(() => {
  discord.botPermissions = VIEW | SEND | PIN;
  return workshop().bootstrap(guildId);
});
const rejected = (outcome: object) =>
  "error" in outcome ? (outcome as { error: string }).error : undefined;

describe("onboarding steps", () => {
  it("names each step's fields in exactly one section", () => {
    for (const entry of ONBOARDING)
      for (const id of entry.fields)
        expect(
          SECTIONS.filter((section) =>
            section.fields.some((field) => field.id === id),
          ).length,
          `${entry.module}.${entry.id}.${id}`,
        ).toBe(1);
    expect(
      ONBOARDING.filter(({ module }) => module === "team").map(
        (entry) => entry.id,
      ),
    ).toEqual(["roles", "teams", "channels", "league"]);
  });

  it("offers every step of a fresh server, all modules on", async () => {
    const fresh = await view();
    expect(fresh.offered).toBe(true);
    expect(fresh.modules.map((entry) => [entry.id, entry.on])).toEqual(
      MODULE_IDS.map((id) => [id, true]),
    );
    expect(fresh.steps.map((entry) => `${entry.module}.${entry.id}`)).toEqual(
      ONBOARDING.map((entry) => `${entry.module}.${entry.id}`),
    );
    expect(fresh.init).toEqual([]);
  });

  it("derives completion from the data, with no step saved", async () => {
    await begin();
    // Data a save of Settings or Discord made, with no call to setup.
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: {
        managerRoleIds: [managerRole],
        operatorRoleId: sharpenerRole,
        captainRoleId: captainRole,
      },
    });
    const sharing = ["a", "b"];
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put("equipment-members", sharing);
      if (brokenMode) return;
      state.storage.sql.exec(
        "INSERT INTO teams (id, name) VALUES ('t1', 'Blue'), ('t2', 'Red')",
      );
      state.storage.sql.exec(
        "INSERT INTO team_roles VALUES ('t1', ?, 'x', 0, NULL)",
        captainRole,
      );
    });
    const now = await statuses();
    expect(now["core.basics"]).toBe("done");
    expect(now["team.roles"]).toBe("done");
    expect(now["sharpening.roles"]).toBe("done");
    expect(now["sharpening.pool"]).toBe("done");
    expect(now["sharpening.channels"]).toBe("todo");
    expect(now["team.channels"]).toBe("todo");
    expect(now["core.modules"]).toBe("skipped");
    expect(now["sharpening.rings"]).toBe("todo");
    if (!brokenMode) {
      expect(now["team.teams"]).toBe("todo");
      expect(
        (await view()).steps.find((entry) => entry.id === "teams")?.progress,
      ).toEqual({ done: 1, total: 2 });
      await runInDurableObject(workshop(), (_, state) =>
        state.storage.sql.exec(
          "INSERT INTO team_roles VALUES ('t2', ?, 'x', 0, NULL)",
          otherRole,
        ),
      );
      expect((await statuses())["team.teams"]).toBe("done");
    }
    // Clearing the data takes the step back: nothing was stored for it.
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.delete("equipment-members"),
    );
    expect((await statuses())["sharpening.pool"]).toBe("todo");
    // The Equipment step shows which pool the server is in.
    expect((await view()).equipment).toMatchObject({
      shared: false,
      exclusive: false,
      members: [],
    });
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("equipment-members", ["a", "b"]),
    );
    expect((await view()).equipment.members).toEqual(["a", "b"]);
    expect((await view()).equipment.shared).toBe(true);
  });
});

describe("saving a step", () => {
  it("saves through the section rules, and the same save again changes nothing", async () => {
    const first = await save("core", "basics", {
      timeZone: "America/Chicago",
      managerRoleIds: [managerRole],
    });
    expect(first).toMatchObject({ result: { saved: true } });
    expect(
      (await workshop().settingsRead(admin, guildId)).settings,
    ).toMatchObject({
      timeZone: "America/Chicago",
      managerRoleIds: [managerRole],
    });
    const after = await kept();
    await save("core", "basics", {
      timeZone: "America/Chicago",
      managerRoleIds: [managerRole],
    });
    expect(await kept()).toBe(after);
    expect((await statuses())["core.basics"]).toBe("done");
  });

  it("refuses what the section rules refuse, and a field the step does not edit", async () => {
    expect(
      rejected(await save("core", "basics", { timeZone: "Mars/Olympus" })),
    ).toBeTruthy();
    expect(
      await save("core", "basics", { captainRoleId: captainRole }),
    ).toEqual({
      error: SETTINGS_UNKNOWN,
      field: "captainRoleId",
    });
    expect(rejected(await save("core", "nothing", {}))).toBe(SETTINGS_UNKNOWN);
    expect(
      (await workshop().settingsRead(admin, guildId)).settings.timeZone,
    ).toBe("America/Los_Angeles");
  });

  it("answers a delivery of the same request again with the first result", async () => {
    const requestId = crypto.randomUUID();
    await save("core", "basics", { timeZone: "America/Denver" }, { requestId });
    const after = await kept();
    // A later delivery carries other values; the answered request is not run again.
    const again = await save(
      "core",
      "basics",
      { timeZone: "America/Chicago" },
      { requestId },
    );
    expect(again).toMatchObject({ result: { saved: true } });
    expect(await kept()).toBe(after);
    const both = await Promise.all([
      save(
        "core",
        "basics",
        { timeZone: "America/Boise" },
        { requestId: "6f1c1d52-0000-4000-8000-000000000001" },
      ),
      save(
        "core",
        "basics",
        { timeZone: "America/Boise" },
        { requestId: "6f1c1d52-0000-4000-8000-000000000001" },
      ),
    ]);
    expect(both.map(rejected)).toEqual([undefined, undefined]);
    expect(
      (await workshop().settingsRead(admin, guildId)).settings.timeZone,
    ).toBe("America/Boise");
  });

  it("skips a step, skips it again without a change, and shows it done once its data is", async () => {
    await skip("sharpening", "channels");
    expect((await statuses())["sharpening.channels"]).toBe("skipped");
    const after = await kept();
    await skip("sharpening", "channels");
    expect(await kept()).toBe(after);
    await save(
      "sharpening",
      "channels",
      { panelChannelId: panelChannel },
      { verified: [panelChannel] },
    );
    expect((await statuses())["sharpening.channels"]).toBe("done");
  });

  it("keeps a save of a step no data can tell, and shows it done", async () => {
    expect((await statuses())["sharpening.rings"]).toBe("todo");
    await save("sharpening", "rings", { cyclesPerBlade: 15 });
    expect((await statuses())["sharpening.rings"]).toBe("done");
    const after = await kept();
    await save("sharpening", "rings", { cyclesPerBlade: 15 });
    expect(await kept()).toBe(after);
  });

  it("keeps the first steps when the server restarts between steps", async () => {
    await save("core", "basics", {
      timeZone: "America/Chicago",
      managerRoleIds: [managerRole],
    });
    await skip("sharpening", "rings");
    await evictDurableObject(workshop());
    await save("sharpening", "roles", { operatorRoleId: sharpenerRole });
    await evictDurableObject(workshop());
    expect(await statuses()).toMatchObject({
      "core.basics": "done",
      "sharpening.rings": "skipped",
      "sharpening.roles": "done",
      "sharpening.channels": "todo",
    });
  });

  it("switches modules in the Modules step, for an administrator only", async () => {
    await begin();
    await configure();
    expect(
      rejected(
        await save(
          "core",
          "modules",
          { sharpening: false },
          { actor: as([managerRole]) },
        ),
      ),
    ).toBe("Only a server administrator can change this.");
    expect(rejected(await save("core", "modules", { sharpening: "no" }))).toBe(
      SETTINGS_UNKNOWN,
    );
    expect(rejected(await save("core", "modules", { gadgets: true }))).toBe(
      SETTINGS_UNKNOWN,
    );
    expect(await save("core", "modules", { sharpening: false })).toMatchObject({
      result: { saved: true },
    });
    const state = await view();
    expect(state.modules.find((entry) => entry.id === "sharpening")?.on).toBe(
      false,
    );
    // A module that is off has no steps to save.
    expect(
      rejected(await save("sharpening", "rings", { cyclesPerBlade: 20 })),
    ).toBe(MODULE_OFF.sharpening);
    expect(state.steps.some((entry) => entry.module === "sharpening")).toBe(
      false,
    );
  });
});

describe("initialise", () => {
  it("runs the steps, shows a failed one, and resumes at it", async () => {
    answer();
    await save(
      "sharpening",
      "channels",
      { panelChannelId: panelChannel },
      { verified: [panelChannel] },
    );
    discord.botPermissions = VIEW | SEND;
    const first = await initialise(true);
    expect(first).toMatchObject({ result: { saved: true, failed: ["panel"] } });
    const failed = await view();
    expect(failed.finishedAt).toBeNull();
    expect(failed.offered).toBe(true);
    expect(
      Object.fromEntries(
        failed.init.map((entry) => [entry.step, entry.status]),
      ),
    ).toMatchObject({ members: "queued", check: "done", panel: "failed" });
    expect(failed.init.find((entry) => entry.step === "panel")?.error).toMatch(
      /Pin Messages/,
    );
    expect(await panelPosts()).toBe(0);
    // The check reports the slot as one the bot cannot pin in.
    // Every slot a chosen module needs is there: unset ones, roles included, are missing.
    expect(failed.init.find((entry) => entry.step === "check")).toMatchObject({
      slots: {
        "sharpening.panel": "cant-post",
        "sharpening.sessions": "missing",
        "core.announcements": "missing",
      },
      roles: { "core.managers": "missing", "sharpening.sharpeners": "missing" },
      destinations: { "sharpening.panel": panelChannel },
    });

    discord.botPermissions = VIEW | SEND | PIN;
    const second = await initialise(true);
    expect(second).toMatchObject({ result: { saved: true, failed: [] } });
    const done = await view();
    // Initialise never finishes setup by itself.
    expect(done.finishedAt).toBeNull();
    expect(done.steps.length).toBeGreaterThan(0);
    expect(done.init.find((entry) => entry.step === "panel")?.status).toBe(
      "done",
    );
    expect(done.init.find((entry) => entry.step === "check")).toMatchObject({
      slots: { "sharpening.panel": "ok" },
      roles: { "core.managers": "missing" },
      destinations: {},
    });
    expect(await panelPosts()).toBe(1);
  });

  it("rechecks Discord permissions after a restart without opting in to post a panel", async () => {
    answer();
    await save(
      "sharpening",
      "channels",
      { panelChannelId: panelChannel },
      { verified: [panelChannel] },
    );
    discord.botPermissions = VIEW | SEND;
    await initialise(false);
    expect(
      (await view()).init.find((item) => item.step === "check"),
    ).toMatchObject({
      slots: { "sharpening.panel": "cant-post" },
      destinations: { "sharpening.panel": panelChannel },
    });
    await evictDurableObject(workshop());
    discord.botPermissions = VIEW | SEND | PIN;
    const refresh = { action: "setup-init", requestId: crypto.randomUUID() };
    await workshop().submitSetup(admin, guildId, refresh);
    await workshop().submitSetup(admin, guildId, refresh);
    const checked = await view();
    expect(checked.init.find((item) => item.step === "check")).toMatchObject({
      slots: { "sharpening.panel": "ok" },
      destinations: {},
    });
    expect(checked.init.find((item) => item.step === "panel")).toBeUndefined();
    expect(await panelPosts()).toBe(0);
  });

  it("keeps the captain channel check independent from the captain role", async () => {
    answer();
    await save("team", "roles", { captainRoleId: captainRole });
    await initialise();
    expect(
      (await view()).init.find((entry) => entry.step === "check"),
    ).toMatchObject({
      slots: { "team.captains": "missing" },
      roles: { "team.captains": "ok" },
    });
  });

  it("changes nothing when it is run again, and does not post the panel twice", async () => {
    answer();
    await save(
      "sharpening",
      "channels",
      { panelChannelId: panelChannel },
      { verified: [panelChannel] },
    );
    await initialise(true);
    const after = await kept();
    await initialise(true);
    expect(await kept()).toBe(after);
    expect(await panelPosts()).toBe(1);
    const pending = await view();
    expect(pending.init.find((entry) => entry.step === "members")?.status).toBe(
      "queued",
    );
  });

  it("answers a delivery of the same request again without asking Discord", async () => {
    answer();
    const requestId = crypto.randomUUID();
    const first = await initialise(false, requestId);
    const calls = outbound.mock.calls.length;
    const after = await kept();
    const again = await initialise(false, requestId);
    expect(outbound.mock.calls.length).toBe(calls);
    expect(await kept()).toBe(after);
    expect((again as { result: { saved: boolean } }).result.saved).toBe(
      (first as { result: { saved: boolean } }).result.saved,
    );
  });

  it("finishes the member step when the sync gets its first page, and fails it with the sync", async () => {
    answer();
    await initialise();
    discord.memberSync = 500;
    await syncMembers();
    const failed = (await view()).init.find(
      (entry) => entry.step === "members",
    );
    expect(failed).toMatchObject({
      status: "failed",
      error: "Discord member sync failed. Try the sync again.",
    });
    // Running it again starts the job at once, and the step waits for it.
    await initialise();
    expect(
      (await view()).init.find((entry) => entry.step === "members")?.status,
    ).toBe("queued");
    discord.memberSync = 200;
    await syncMembers();
    expect(
      (await view()).init.find((entry) => entry.step === "members")?.status,
    ).toBe("done");
    expect(INIT_STEPS).toContain("members");
    discord.memberSync = 200;
  });

  it("keeps its state through a restart", async () => {
    answer();
    await initialise();
    await evictDurableObject(workshop());
    const after = await view();
    expect(after.init.map((entry) => entry.step)).toEqual([
      "members",
      ...(brokenMode ? [] : ["league"]),
      "check",
    ]);
    expect(after.finishedAt).toBeNull();
    expect(after.offered).toBe(true);
  });
});

describe("a module turned on later", () => {
  it("offers only its own steps, and not again once it is finished", async () => {
    answer();
    await save("core", "modules", { "stick-puck": false });
    await settle();
    expect((await finish()) as object).toMatchObject({
      result: { saved: true },
    });
    const finished = await view();
    expect(finished.offered).toBe(false);
    expect(finished.steps).toEqual([]);

    await workshop().submitSettings(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "module-state",
      module: "stick-puck",
      on: true,
    });
    const later = await view();
    expect(later.offered).toBe(false);
    expect(later.steps.map((entry) => `${entry.module}.${entry.id}`)).toEqual(
      ONBOARDING.filter(({ module }) => module === "stick-puck").map(
        (entry) => `stick-puck.${entry.id}`,
      ),
    );
    expect(
      later.modules.filter((entry) => entry.offered).map((entry) => entry.id),
    ).toEqual(["stick-puck"]);
    await skip("stick-puck", "channels");
    expect((await statuses())["stick-puck.channels"]).toBe("skipped");
    // Finishing waits for every step of the module.
    expect(rejected(await finish())).toBe(SETUP_STEPS_OPEN);
    await skip("stick-puck", "schedule");

    await initialise();
    await syncMembers();
    expect((await finish()) as object).toMatchObject({
      result: { saved: true },
    });
    const again = await view();
    expect(again.steps).toEqual([]);
    expect(again.modules.every((entry) => !entry.offered)).toBe(true);
  });

  it("offers only that module's steps on a server that saved settings before setup", async () => {
    await configure();
    const before = await view();
    expect(before.offered).toBe(false);
    expect(before.steps).toEqual([]);
    await workshop().submitSettings(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "module-state",
      module: "sharpening",
      on: false,
    });
    await workshop().submitSettings(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "module-state",
      module: "sharpening",
      on: true,
    });
    const after = await view();
    expect(after.offered).toBe(false);
    expect(after.steps.map((entry) => entry.module)).toEqual([
      "sharpening",
      "sharpening",
      "sharpening",
      "sharpening",
    ]);
  });

  it("does not offer a step of a module that was never turned on again", async () => {
    answer();
    await save("core", "basics", { timeZone: "America/Chicago" });
    // Setup is under way: every step of every module that is on is offered.
    expect((await view()).offered).toBe(true);
    await settle();
    await finish();
    expect((await view()).offered).toBe(false);
  });
});

describe("finishing setup", () => {
  it("refuses while a step is to do, then while the member step waits or failed", async () => {
    answer();
    expect(rejected(await finish())).toBe(SETUP_STEPS_OPEN);
    for (const one of (await view()).steps)
      if (one.status === "todo") await skip(one.module, one.id);
    await initialise();
    expect(rejected(await finish())).toBe(SETUP_RUNNING);
    discord.memberSync = 500;
    await syncMembers();
    expect(rejected(await finish())).toBe(SETUP_RUNNING);
    expect((await view()).finishedAt).toBeNull();
    discord.memberSync = 200;
    await initialise();
    await syncMembers();
    expect(await finish()).toMatchObject({ result: { saved: true } });
  });

  it("ends the offer, and the same request again answers the first", async () => {
    answer();
    await settle();
    const requestId = crypto.randomUUID();
    const done = await finish(requestId);
    expect(done).toMatchObject({ result: { saved: true } });
    const finished = await view();
    expect(finished.offered).toBe(false);
    expect(finished.steps).toEqual([]);
    expect(finished.finishedAt).toBe(Date.now());
    const after = await kept();
    expect(await finish(requestId)).toEqual(done);
    expect(await kept()).toBe(after);
    await evictDurableObject(workshop());
    expect((await view()).offered).toBe(false);
    // With nothing offered there is nothing to finish.
    expect(rejected(await finish())).toBe(SETTINGS_UNKNOWN);
  });

  it("finishes once for two requests at the same time", async () => {
    answer();
    await settle();
    const both = await Promise.all([finish(), finish()]);
    expect(both.filter((one) => !rejected(one))).toHaveLength(1);
    expect((await view()).offered).toBe(false);
  });
});

describe("a server set up before onboarding", () => {
  it("is not reopened by a step save, a skip or initialise", async () => {
    await configure();
    const after = await kept();
    expect(rejected(await skip("core", "basics"))).toBe(SETTINGS_UNKNOWN);
    expect(
      rejected(await save("core", "basics", { timeZone: "America/Denver" })),
    ).toBe(SETTINGS_UNKNOWN);
    expect(rejected(await initialise())).toBe(SETTINGS_UNKNOWN);
    expect(rejected(await finish())).toBe(SETTINGS_UNKNOWN);
    expect(await kept()).toBe(after);
    expect((await view()).offered).toBe(false);
  });
});

describe("a stale step save", () => {
  const withBase = (zone: string, base: Record<string, string>) =>
    workshop().submitSetup(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "setup-step",
      module: "core",
      step: "basics",
      values: { timeZone: zone },
      base,
    });

  it("is refused when the value changed since the page opened, and saves when it did not", async () => {
    await save("core", "basics", { timeZone: "America/Denver" });
    expect(
      await withBase("America/Chicago", { timeZone: "America/Los_Angeles" }),
    ).toEqual({ error: SETTINGS_STALE, field: "timeZone" });
    expect(
      (await workshop().settingsRead(admin, guildId)).settings.timeZone,
    ).toBe("America/Denver");
    expect(
      await withBase("America/Chicago", { timeZone: "America/Denver" }),
    ).toMatchObject({ result: { saved: true } });
  });
});

describe("the panel step", () => {
  const withPanel = () =>
    save(
      "sharpening",
      "channels",
      { panelChannelId: panelChannel },
      { verified: [panelChannel] },
    );
  const panelRow = () =>
    runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.sql
          .exec<{ active: number; message_id: string | null }>(
            "SELECT active, message_id FROM posts WHERE kind = 'panel'",
          )
          .toArray()[0],
    );
  /** Sets the panel row as a withdrawn or earlier one, and lets initialise run the panel step again. */
  const reopenPanelStep = (sets: string) =>
    runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(`UPDATE posts SET ${sets} WHERE kind = 'panel'`);
      state.storage.kv.delete("init:panel");
    });

  it("binds opt-in to the resolved announcement channel and refuses stale or missing consent", async () => {
    answer();
    await save(
      "core",
      "basics",
      { announcementsChannelId: gamesChannel },
      { verified: [gamesChannel] },
    );
    expect((await view()).panelChannelId).toBe(gamesChannel);
    await save(
      "sharpening",
      "channels",
      { announcementChannelId: panelChannel },
      { verified: [panelChannel] },
    );
    expect((await view()).panelChannelId).toBe(panelChannel);
    for (const id of [gamesChannel, undefined]) {
      const outcome = await workshop().submitSetup(admin, guildId, {
        action: "setup-init",
        requestId: crypto.randomUUID(),
        panel: true,
        panelChannelId: id,
      });
      expect(rejected(outcome)).toBe(SETUP_PANEL_CHANGED);
    }
    expect(await panelPosts()).toBe(0);
    await initialise(true);
    expect(await panelPosts()).toBe(1);
    await initialise(false);
    expect(
      (await view()).init.find((entry) => entry.step === "panel")?.status,
    ).toBe("done");
  });

  it("lets the administrator withdraw a failed panel request without losing completed checks", async () => {
    answer();
    await withPanel();
    discord.botPermissions = VIEW | SEND;
    await initialise(true);
    expect(
      (await view()).init.find((entry) => entry.step === "panel")?.status,
    ).toBe("failed");
    await initialise(false);
    expect(
      (await view()).init.find((entry) => entry.step === "panel"),
    ).toBeUndefined();
    expect(
      (await view()).init.find((entry) => entry.step === "check")?.status,
    ).toBe("done");
    expect(await panelPosts()).toBe(0);
  });

  it("posts once for two initialises at the same time", async () => {
    answer();
    await withPanel();
    const both = await Promise.all([initialise(true), initialise(true)]);
    expect(both.map(rejected)).toEqual([undefined, undefined]);
    expect(await panelPosts()).toBe(1);
    const same = crypto.randomUUID();
    const twice = await Promise.all([
      initialise(true, same),
      initialise(true, same),
    ]);
    expect(twice[0]).toEqual(twice[1]);
    expect(await panelPosts()).toBe(1);
  });

  it("queues the panel again when its row is inactive, as the panel action does", async () => {
    answer();
    await withPanel();
    await initialise(true);
    await reopenPanelStep("active = 0, message_id = '100000000000000999'");
    await initialise(true);
    expect(await panelPosts()).toBe(1);
    expect(await panelRow()).toEqual({ active: 1, message_id: null });
    expect(
      (await view()).init.find((entry) => entry.step === "panel")?.status,
    ).toBe("done");
  });

  it("refreshes an active panel instead of posting another", async () => {
    answer();
    await withPanel();
    await initialise(true);
    await reopenPanelStep("message_id = '100000000000000999'");
    await initialise(true);
    expect(await panelPosts()).toBe(1);
    expect(await panelRow()).toEqual({
      active: 1,
      message_id: "100000000000000999",
    });
  });

  it("rechecks a pause before starting an approved post or member sync", async () => {
    answer();
    await withPanel();
    const reads = outbound.getMockImplementation() as (
      input: string,
    ) => Promise<Response>;
    let changed = false;
    outbound.mockImplementation(async (input) => {
      if (!changed && String(input).endsWith(`/channels/${panelChannel}`)) {
        changed = true;
        await runInDurableObject(workshop(), (_, state) =>
          state.storage.kv.put("suspended", { at: 0 }),
        );
      }
      return reads(String(input));
    });
    expect(rejected(await initialise(true))).toBe(`${SERVER_PAUSED}.`);
    expect((await view()).init).toHaveLength(0);
    expect(await panelPosts()).toBe(0);
  });

  it("fails when the panel channel changed while it was checked", async () => {
    answer();
    await withPanel();
    const reads = outbound.getMockImplementation() as (
      input: string,
    ) => Promise<Response>;
    let changed = false;
    outbound.mockImplementation(async (input) => {
      if (!changed && String(input).endsWith(`/channels/${panelChannel}`)) {
        changed = true;
        await save(
          "sharpening",
          "channels",
          { panelChannelId: gamesChannel },
          { verified: [gamesChannel] },
        );
      }
      return reads(String(input));
    });
    expect(await initialise(true)).toMatchObject({
      result: { failed: ["panel"] },
    });
    expect(
      (await view()).init.find((entry) => entry.step === "panel"),
    ).toMatchObject({ status: "failed", error: SETUP_PANEL_CHANGED });
    expect(await panelPosts()).toBe(0);
  });
});

describe("POST and GET /api/setup", () => {
  const managerOnly = {
    error: "Only managers and server admins can set up this server.",
  };

  const ready = async () => {
    await begin();
    await configure();
  };
  const step = {
    action: "setup-step",
    module: "sharpening",
    step: "rings",
    skip: true,
  };
  const init = { action: "setup-init" };
  const channels = {
    action: "setup-step",
    module: "sharpening",
    step: "channels",
    values: { panelChannelId: panelChannel },
  };

  it("reads for an administrator, with the server's channels and roles", async () => {
    await ready();
    member([adminRole]);
    const asAdmin = await get(true);
    expect(asAdmin.status).toBe(200);
    const body = (await asAdmin.json()) as {
      csrf: string;
      channels: unknown[];
      roles: { id: string }[];
      steps: unknown[];
    };
    expect(body.csrf).toBe(session.csrf);
    expect(body.channels).toHaveLength(3);
    // A poll without `lists` makes no read of the server's channels or roles.
    const before = outbound.mock.calls.length;
    member([adminRole]);
    const poll = (await (await get()).json()) as Record<string, unknown>;
    expect(poll).not.toHaveProperty("channels");
    expect(poll).not.toHaveProperty("roles");
    expect(
      outbound.mock.calls
        .slice(before)
        .some(([input]) =>
          /\/guilds\/\d+\/(channels|roles)$/.test(String(input)),
        ),
    ).toBe(false);
    expect(body.roles.map((role) => role.id)).not.toContain(botRole);
    expect(body.steps.length).toBeGreaterThan(0);
  });

  it("reads for a manager", async () => {
    await ready();
    member([managerRole]);
    expect((await get()).status).toBe(200);
  });

  it("refuses a sharpener on read with the manager message", async () => {
    await ready();
    expectLogs("request_failed:input");
    member([sharpenerRole]);
    const sharpener = await get();
    expect(sharpener.status).toBe(400);
    expect(await sharpener.json()).toEqual(managerOnly);
  });

  it.each([
    ["a Captain", [captainRole]],
    ["a player", []],
  ])("refuses %s on read", async (_, roles) => {
    await ready();
    member(roles);
    const refused = await get();
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual(managerOnly);
  });

  it("saves and initialises for a manager", async () => {
    await ready();
    member([managerRole]);
    const saved = await post(step);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      saved: true,
      setup: { steps: expect.any(Array) },
    });
    member([managerRole]);
    expect((await post(init)).status).toBe(200);
  });

  it("refuses a sharpener on both writes, before Discord is asked about the channel", async () => {
    await ready();
    expectLogs("request_failed:input");
    member([sharpenerRole]);
    const before = outbound.mock.calls.length;
    const saved = await post(channels);
    expect(saved.status).toBe(400);
    expect(await saved.json()).toEqual(managerOnly);
    expect(
      outbound.mock.calls
        .slice(before)
        .some(([input]) => String(input).includes(`/channels/${panelChannel}`)),
    ).toBe(false);
    member([sharpenerRole]);
    const started = await post(init);
    expect(started.status).toBe(400);
    expect(await started.json()).toEqual(managerOnly);
  });

  it.each([
    ["a Captain", [captainRole]],
    ["a player", []],
  ])("refuses %s on both writes", async (_, roles) => {
    await ready();
    for (const body of [step, init]) {
      member(roles);
      const refused = await post(body);
      expect(refused.status).toBe(403);
      expect(await refused.json()).toEqual(managerOnly);
    }
  });

  it("refuses a manager of another server", async () => {
    await ready();
    member([managerRole]);
    expect((await get()).status).toBe(200);
    const other = await SELF.fetch("https://sharpen.example/api/setup", {
      headers: { Cookie: await cookie(), "X-Sharpen-Guild": otherGuild },
    });
    expect(other.status).toBe(403);
    expect(await other.json()).toEqual({
      error:
        "You don’t have access to this server. Check your Discord account or ask a server admin.",
      code: "not-member",
    });
  });

  it("refuses a role or a channel that is not in the server, and saves nothing", async () => {
    expectLogs("request_failed:input");
    member([adminRole]);
    const channel = await post({
      action: "setup-step",
      module: "sharpening",
      step: "channels",
      values: { panelChannelId: strangerChannel },
    });
    expect(channel.status).toBe(400);
    expect(await channel.json()).toEqual({
      error: SLOT_CHANNEL_REFUSED,
      field: "panelChannelId",
    });
    member([adminRole]);
    const role = await post({
      action: "setup-step",
      module: "sharpening",
      step: "roles",
      values: { operatorRoleId: strangerRole },
    });
    expect(role.status).toBe(400);
    expect(await role.json()).toEqual({
      error: SLOT_ROLE_REFUSED,
      field: "operatorRoleId",
    });
    member([adminRole]);
    const managers = await post({
      action: "setup-step",
      module: "core",
      step: "basics",
      values: { managerRoleIds: [managerRole, strangerRole] },
    });
    expect(await managers.json()).toEqual({
      error: SLOT_ROLE_REFUSED,
      field: "managerRoleIds",
    });
    expect((await view()).offered).toBe(true);
    expect(await statuses()).toMatchObject({
      "sharpening.channels": "todo",
      "sharpening.roles": "todo",
      "core.basics": "todo",
    });
    // A channel and a role of the server are saved.
    member([adminRole]);
    expect(
      (
        await post({
          action: "setup-step",
          module: "sharpening",
          step: "channels",
          values: { panelChannelId: panelChannel },
        })
      ).status,
    ).toBe(200);
    expect((await statuses())["sharpening.channels"]).toBe("done");
  });

  it("refuses an unknown action and a stale request id", async () => {
    expectLogs("request_failed:input");
    member([adminRole]);
    const unknown = await post({ action: "setup-nothing" });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toEqual({ error: "Unknown action." });
    member([adminRole]);
    const stale = await SELF.fetch("https://sharpen.example/api/setup", {
      method: "POST",
      headers: {
        Cookie: await cookie(),
        "X-Sharpen-Guild": guildId,
        Origin: "https://sharpen.example",
        "X-CSRF-Token": session.csrf,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action: "setup-init", requestId: "nope" }),
    });
    expect(await stale.json()).toEqual({
      error: "This request is out of date.",
    });
  });

  const pause = () =>
    runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("suspended", { at: 0 }),
    );
  const paused = { error: `${SERVER_PAUSED}.` };

  it("reads while the server is paused, as Settings does", async () => {
    await pause();
    member([adminRole]);
    const read = await get();
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ offered: true, paused: true });
  });

  it("refuses a write while the server is paused, and saves nothing", async () => {
    expectLogs("request_failed:input");
    await pause();
    member([adminRole]);
    const write = await post(init);
    expect(write.status).toBe(400);
    expect(await write.json()).toEqual(paused);
    await runInDurableObject(workshop(), (_, state) => {
      expect(state.storage.kv.get("onboarding")).toBeUndefined();
    });
  });
});
