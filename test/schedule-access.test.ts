import { runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { signCookie } from "../src/auth";
import {
  EDITOR_REFUSED,
  EVERY_MEMBER_CAN_SCHEDULE,
  SCHEDULE_REFUSED,
} from "../src/copy";
import { computeAccess } from "../src/core/access";
import type { Settings } from "../src/settings";
import { settingsMessage } from "../src/settings-card";
import {
  admin,
  channelId,
  guildId,
  interaction,
  nextId,
  registeredHandle,
  userId,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";

const csrf = "test-schedule-csrf";
const secret = "test-session-secret-at-least-32-characters";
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
const settingsCommand = (who: Who, options: Record<string, string | boolean>) =>
  registeredHandle(
    interaction({
      data: {
        name: "sharpen-settings",
        options: Object.entries(options).map(([name, value]) => ({
          name,
          type: typeof value === "boolean" ? 5 : 8,
          value,
        })),
      },
      member: {
        user: { id: userId, username: "Skater" },
        roles: who.roles,
        permissions: who.permissions,
      },
    }),
  );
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
async function web(who: Who) {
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
        { id: guildId, name: "everyone", permissions: who.permissions },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    if (url.endsWith("/channels"))
      return Response.json([{ id: channelId, name: "team", type: 0 }]);
    if (url.endsWith(`/channels/${channelId}`))
      return Response.json({ guild_id: guildId, type: 0 });
    throw new Error("Unexpected network request");
  });
  const cookie = `sharpen_session=${await signCookie({ id: userId, name: "Skater", csrf, expires: Date.now() + 600000 }, secret)}`;
  const schedule = await SELF.fetch("https://sharpen.example/api/action", {
    method: "POST",
    headers: {
      "X-Sharpen-Guild": guildId,
      Cookie: cookie,
      Origin: "https://sharpen.example",
      "X-CSRF-Token": csrf,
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
      await settingsCommand(people.serverManager, {
        everyone_can_create: true,
      });
      const settings = await stored();
      const card = settingsMessage(settings, "sharpening", {
        access: computeAccess(admin, settings),
        modules: null,
      });
      expect(JSON.stringify(card)).toContain(EVERY_MEMBER_CAN_SCHEDULE);
      expect(JSON.stringify(card)).toContain("On");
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
      await settingsCommand(people.serverManager, {
        everyone_can_create: true,
      });
      expect((await stored()).organizerRoleId).toBe(roles.organizer);
      expect(JSON.stringify(await sharpen(people.member))).not.toContain(
        SCHEDULE_REFUSED,
      );
      await settingsCommand(people.serverManager, {
        organizer_role: roles.organizer,
      });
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
      for (const who of [people.member, people.sharpener, people.manager])
        expect(
          JSON.stringify(
            await settingsCommand(who, { everyone_can_create: true }),
          ),
        ).toMatch(/Only an? (administrator|manager) can (change|open) this/);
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
      await settingsCommand(people.serverManager, {
        everyone_can_create: true,
      });
      await configure("");
      expect(JSON.stringify(await sharpen(people.member))).not.toContain(
        SCHEDULE_REFUSED,
      );
    });
  });
});
