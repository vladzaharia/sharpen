import { runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { EDITOR_REFUSED, SCHEDULE_REFUSED } from "../src/copy";
import type { Settings } from "../src/settings";
import {
  admin,
  channelId,
  creation,
  guildId,
  interaction,
  nextId,
  registeredHandle,
  userId,
  workshop,
} from "./helpers";
import { signedIn, type TestSession } from "./session";
import { expectLogs, outbound } from "./setup";

let session: TestSession;
const roles = { sharpener: nextId(), manager: nextId(), organizer: nextId() };
type Who = { roles: string[]; permissions: string };
const people = {
  member: { roles: [], permissions: "0" },
  sharpener: { roles: [roles.sharpener], permissions: "0" },
  manager: { roles: [roles.manager], permissions: "0" },
  serverManager: { roles: [], permissions: "32" },
  administrator: { roles: [], permissions: "8" },
  organizer: { roles: [roles.organizer], permissions: "0" },
} satisfies Record<string, Who>;
const configure = (organizerRoleId: string) =>
  workshop().mutate(admin, guildId, {
    requestId: crypto.randomUUID(),
    action: "settings",
    settings: {
      organizerRoleId,
      operatorRoleId: roles.sharpener,
      managerRoleIds: [roles.manager],
    },
  });
const stored = async () =>
  (await workshop().settingsRead(admin, guildId)).settings as Settings;
const everyoneCanCreate = (
  everyoneCanSchedule: boolean,
  organizerRoleId?: string,
) =>
  workshop().mutate(admin, guildId, {
    requestId: crypto.randomUUID(),
    action: "settings",
    settings: {
      everyoneCanSchedule,
      ...(organizerRoleId === undefined ? {} : { organizerRoleId }),
    },
  });
const sharpen = (who: Who, name = "sharpen") =>
  registeredHandle(
    interaction({
      data: { name },
      member: {
        user: { id: userId, username: "Skater" },
        roles: who.roles,
        permissions: who.permissions,
      },
    }),
  );
const upcoming = (who: Who) =>
  registeredHandle(
    interaction({
      type: 3,
      data: { custom_id: "sharpen:upcoming" },
      member: {
        user: { id: userId, username: "Skater" },
        roles: who.roles,
        permissions: who.permissions,
      },
    }),
  );
async function signIn(who: Who) {
  // Role permission bits are cached for a minute.
  vi.setSystemTime(Date.now() + 61_000);
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/users/@me/guilds"))
      return Response.json([{ id: guildId, name: "First team" }]);
    if (url.endsWith(`/members/${userId}`))
      return Response.json({
        roles: who.roles,
        user: { username: "Skater" },
      });
    if (url.endsWith("/roles"))
      return Response.json([
        // Everyone sees and writes in the channel, as Discord's defaults allow.
        {
          id: guildId,
          name: "everyone",
          permissions: String(BigInt(who.permissions) | 3072n),
        },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    if (url.endsWith("/channels"))
      return Response.json([{ id: channelId, name: "team", type: 0 }]);
    if (url.endsWith(`/channels/${channelId}`))
      return Response.json({ guild_id: guildId, type: 0 });
    throw new Error("Unexpected network request");
  });
  session = await signedIn({ id: userId, name: "Skater" });
  return session.cookie;
}

async function web(who: Who) {
  const cookie = await signIn(who);
  const schedule = await SELF.fetch("https://sharpen.example/api/action", {
    method: "POST",
    headers: {
      "X-Sharpen-Guild": guildId,
      Cookie: cookie,
      Origin: "https://sharpen.example",
      "X-CSRF-Token": session.csrf,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      requestId: crypto.randomUUID(),
      action: "schedule",
      channelId,
      daysBefore: 3,
      sessions: [
        {
          date: "2030-01-08",
          time: "18:00",
          description: "Open skate",
          slots: 4,
        },
      ],
    }),
  });
  const servers = await SELF.fetch("https://sharpen.example/api/servers", {
    headers: { Cookie: cookie },
  });
  const listed = (await servers.json<{ servers: { scheduler?: true }[] }>())
    .servers;
  return { status: schedule.status, listed };
}

describe("dashboard grants", () => {
  const read = async (cookie: string, path: string) => {
    const response = await SELF.fetch(`https://sharpen.example/api/${path}`, {
      headers: { Cookie: cookie, "X-Sharpen-Guild": guildId },
    });
    expect(response.status, path).toBe(200);
    return response;
  };
  const servers = async (cookie: string, refresh = false) =>
    (
      await (
        await read(cookie, refresh ? "servers?refresh=1" : "servers")
      ).json<{ servers: object[] }>()
    ).servers;
  const profile = async (cookie: string) =>
    (await read(cookie, "profile")).json();
  const home = async (cookie: string) =>
    (
      await (
        await read(cookie, "apps")
      ).json<{ apps: { id: string; servers: { context: string }[] }[] }>()
    ).apps.find((item) => item.id === "dashboard")?.servers[0]?.context;
  it.each([
    [people.administrator, "Administrator", true, true, true, true],
    [people.serverManager, "Administrator", true, true, true, true],
    [people.manager, "Manager", false, true, false, true],
    [people.organizer, "Organizer", false, false, false, true],
    [people.sharpener, "Sharpener", false, false, true, false],
    [
      { roles: [roles.sharpener, roles.manager], permissions: "0" },
      "Manager",
      false,
      true,
      true,
      true,
    ],
    [
      { roles: [roles.sharpener, roles.organizer], permissions: "0" },
      "Sharpener",
      false,
      false,
      true,
      true,
    ],
  ] as const)(
    "agrees on independent grants for %j",
    async (who, tier, administrator, manager, operator, scheduler) => {
      await configure(roles.organizer);
      const cookie = await signIn({ ...who, roles: [...who.roles] });
      const grants = { administrator, manager, operator, scheduler };
      expect(await servers(cookie)).toMatchObject([{ id: guildId, ...grants }]);
      expect(await profile(cookie)).toMatchObject({
        ...grants,
        settings: manager || operator,
      });
      expect(await home(cookie)).toBe(tier);
    },
  );
  it("keeps public scheduling separate from a dashboard grant on Home", async () => {
    await configure(roles.organizer);
    await everyoneCanCreate(true);
    const cookie = await signIn(people.member);
    const grants = {
      administrator: false,
      manager: false,
      operator: false,
      scheduler: true,
    };
    expect(await servers(cookie)).toMatchObject([grants]);
    expect(await profile(cookie)).toMatchObject(grants);
    expect(await home(cookie)).toBeUndefined();
  });
  it("retires live roster access when the server picker refreshes after a role loss", async () => {
    const session = creation();
    await registeredHandle(session);
    await configure(roles.organizer);
    const actor = { roles: [roles.sharpener, roles.manager], permissions: "0" };
    const cookie = await signIn(actor);
    const headers = { Cookie: cookie, "X-Sharpen-Guild": guildId };
    const poll = () =>
      SELF.fetch(
        `https://sharpen.example/api/event-roster?guild=${guildId}&event=${session.id}&live=1`,
        { headers },
      );
    expect(await servers(cookie)).toMatchObject([{ operator: true }]);
    expect((await poll()).status).toBe(200);
    const verified = outbound.mock.calls.length;
    expect((await poll()).status).toBe(200);
    expect(outbound.mock.calls.length).toBe(verified);

    actor.roles = [];
    expect(await servers(cookie, true)).toEqual([]);
    expect((await poll()).status).toBe(403);
    expect(
      (await SELF.fetch("https://sharpen.example/api/settings", { headers }))
        .status,
    ).toBe(403);
  });
  it("checks live access despite a warm server list and refreshes after module and role loss", async () => {
    await configure(roles.organizer);
    const actor = { roles: [roles.sharpener, roles.manager], permissions: "0" };
    const cookie = await signIn(actor);
    expect(await servers(cookie)).toMatchObject([
      { operator: true, manager: true, scheduler: true },
    ]);
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "module-state",
      module: "sharpening",
      on: false,
    });
    const management = { manager: true, operator: false, scheduler: false };
    expect(await profile(cookie)).toMatchObject(management);
    expect(await servers(cookie, true)).toMatchObject([management]);
    expect(await home(cookie)).toBe("Manager");
    actor.roles = [];
    expect(await profile(cookie)).toMatchObject({
      ...management,
      manager: false,
    });
    expect(await servers(cookie, true)).toEqual([]);
    expect(await home(cookie)).toBeUndefined();
  });
});

describe("who may schedule", () => {
  describe("no organizer role stored", () => {
    it("refuses a member with no roles on /sharpen, hides the control", async () => {
      await configure("");
      expect(JSON.stringify(await sharpen(people.member))).toContain(
        SCHEDULE_REFUSED,
      );
      expect(JSON.stringify(await upcoming(people.member))).not.toContain(
        "sharpen:new",
      );
      expect(JSON.stringify(await upcoming(people.sharpener))).toContain(
        "sharpen:new",
      );
    });
    it("refuses a member with no roles on the web schedule action, hides the control", async () => {
      await configure("");
      const { status, listed } = await web(people.member);
      expect(status).toBe(403);
      expect(listed).toEqual([]);
      expect((await workshop().dashboard(admin)).sessions).toHaveLength(0);
    });
    it("lets a Sharpener, a manager and a server admin schedule on both surfaces", async () => {
      await configure("");
      for (const who of [
        people.sharpener,
        people.manager,
        people.serverManager,
        people.administrator,
      ]) {
        expect(JSON.stringify(await sharpen(who))).not.toContain(
          SCHEDULE_REFUSED,
        );
        expect((await web(who)).status, JSON.stringify(who)).toBe(200);
      }
    });
  });
  describe("organizer role stored", () => {
    it("lets its holder schedule, and refuses a Sharpener without it", async () => {
      expectLogs("request_failed:input");
      await configure(roles.organizer);
      expect(JSON.stringify(await sharpen(people.organizer))).not.toContain(
        SCHEDULE_REFUSED,
      );
      expect((await web(people.organizer)).status).toBe(200);
      expect(JSON.stringify(await sharpen(people.sharpener))).toContain(
        SCHEDULE_REFUSED,
      );
      expect((await web(people.sharpener)).status).toBe(400);
      expect(JSON.stringify(await sharpen(people.member))).toContain(
        SCHEDULE_REFUSED,
      );
    });
    it("still lets managers and server admins schedule", async () => {
      await configure(roles.organizer);
      for (const who of [
        people.manager,
        people.serverManager,
        people.administrator,
      ])
        expect(JSON.stringify(await sharpen(who))).not.toContain(
          SCHEDULE_REFUSED,
        );
    });
  });
  describe("every member allowed", () => {
    it("lets a member with no roles schedule and see the control on both surfaces", async () => {
      await configure("");
      await everyoneCanCreate(true);
      expect(JSON.stringify(await sharpen(people.member))).not.toContain(
        SCHEDULE_REFUSED,
      );
      expect(JSON.stringify(await upcoming(people.member))).toContain(
        "sharpen:new",
      );
      const { status, listed } = await web(people.member);
      expect(status).toBe(200);
      expect(listed).toHaveLength(1);
    });
    it("keeps the stored role when turned on, and choosing a role turns it off", async () => {
      await configure(roles.organizer);
      await everyoneCanCreate(true);
      expect((await stored()).organizerRoleId).toBe(roles.organizer);
      expect(JSON.stringify(await sharpen(people.member))).not.toContain(
        SCHEDULE_REFUSED,
      );
      await everyoneCanCreate(false, roles.organizer);
      expect(JSON.stringify(await sharpen(people.member))).toContain(
        SCHEDULE_REFUSED,
      );
      expect(JSON.stringify(await upcoming(people.member))).not.toContain(
        "sharpen:new",
      );
      expect((await stored()).everyoneCanSchedule).toBe(false);
    });
    it("is set only by someone who may change settings", async () => {
      await configure("");
      await runInDurableObject(workshop(), (instance) =>
        expect(
          instance.mutate(
            { ...admin, permissions: "0", roles: [roles.sharpener] },
            guildId,
            {
              requestId: crypto.randomUUID(),
              action: "settings",
              settings: { everyoneCanSchedule: true },
            },
          ),
        ).rejects.toThrow(EDITOR_REFUSED.admin),
      );
      expect(JSON.stringify(await sharpen(people.member))).toContain(
        SCHEDULE_REFUSED,
      );
    });
    it("reads a server with only an empty stored role as closed", async () => {
      await runInDurableObject(workshop(), async (_instance, state) =>
        state.storage.kv.put("settings", { organizerRoleId: "" }),
      );
      expect(JSON.stringify(await sharpen(people.member))).toContain(
        SCHEDULE_REFUSED,
      );
      expect((await stored()).everyoneCanSchedule).toBe(false);
    });
    it("keeps the choice through a settings save that does not name it", async () => {
      await configure("");
      await everyoneCanCreate(true);
      await configure("");
      expect(JSON.stringify(await sharpen(people.member))).not.toContain(
        SCHEDULE_REFUSED,
      );
    });
  });
});
