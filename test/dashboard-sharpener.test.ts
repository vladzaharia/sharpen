import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { signCookie } from "../src/auth";
import {
  admin,
  channelId,
  guildId,
  nextId,
  sessionCookie,
  userId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";

const secret = "test-session-secret-at-least-32-characters";
const csrf = "test-csrf-token";
const [sharpenerRole, organizerRole, managerRole] = [
  "100000000000000701",
  "100000000000000702",
  "100000000000000703",
];
const privateChannel = "100000000000000710";
const VIEW = "1024";

let who = userId;
const cookie = async () =>
  sessionCookie(
    await signCookie(
      { id: who, name: "Someone", csrf, expires: Date.now() + 600000 },
      secret,
    ),
  );
/** A member holding these roles; one public channel and one only managers' role can see. */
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
        { id: guildId, name: "everyone", permissions: VIEW },
        { id: sharpenerRole, name: "Sharpeners", permissions: "0" },
        { id: organizerRole, name: "Organizers", permissions: "0" },
        { id: managerRole, name: "Managers", permissions: "0" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    if (url.endsWith("/channels"))
      return Response.json([
        { id: channelId, name: "public", type: 0, permission_overwrites: [] },
        {
          id: privateChannel,
          name: "managers-only",
          type: 0,
          permission_overwrites: [
            { id: guildId, type: 0, allow: "0", deny: VIEW },
            { id: managerRole, type: 0, allow: VIEW, deny: "0" },
          ],
        },
      ]);
    throw new Error("Unexpected network request");
  });
}
const configure = (settings: Record<string, unknown> = {}) =>
  workshop().mutate(admin, guildId, {
    requestId: crypto.randomUUID(),
    action: "settings",
    settings: {
      managerRoleIds: [managerRole],
      operatorRoleId: sharpenerRole,
      organizerRoleId: organizerRole,
      ...settings,
    },
  });
const dashboard = async () =>
  SELF.fetch("https://sharpen.example/api/dashboard", {
    headers: { Cookie: await cookie(), "X-Sharpen-Guild": guildId },
  });
const names = (body: { channels: { name: string }[] }) =>
  body.channels.map((channel) => channel.name);

describe("GET /api/dashboard below manager", () => {
  it("sends a sharpener only what the pages read, and only channels they can see", async () => {
    await configure();
    member([sharpenerRole]);
    const response = await dashboard();
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown> & {
      channels: { name: string }[];
    };
    expect(Object.keys(body).sort()).toEqual(
      [
        "channels",
        "csrf",
        "enabledModules",
        "equipment",
        "hollows",
        "people",
        "requests",
        "ringHistory",
        "roles",
        "sessions",
        "settings",
        "stats",
      ].sort(),
    );
    expect(names(body)).toEqual(["public"]);
    // A manager reads every channel and every section.
    member([managerRole]);
    const managed = (await (await dashboard()).json()) as {
      channels: { name: string }[];
    } & Record<string, unknown>;
    expect(names(managed)).toEqual(["public", "managers-only"]);
  });

  it("sends a member with the organizer role only the channels they can see", async () => {
    await configure();
    member([organizerRole]);
    const response = await dashboard();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { channels: { name: string }[] };
    expect(names(body)).toEqual(["public"]);
  });
});
