import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { CHANNEL_MEMBER_REFUSED } from "../src/copy";
import {
  admin,
  creation,
  guildId,
  interaction,
  nextId,
  userId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";

const VIEW = 1n << 10n;
const SEND = 1n << 11n;
const PIN = 1n << 51n;
const botId = "100000000000000001";
const operatorRole = "100000000000000050";
const member = {
  id: userId,
  name: "Sharpener",
  roles: [operatorRole],
  permissions: "0",
};
let usual = "";
let open = "";
let hidden = "";
let readOnly = "";
let replies: string[] = [];

/** A channel everyone but the bot is kept out of, in part or altogether. */
const closedTo = (deny: bigint) => [
  { id: guildId, type: 0, allow: "0", deny: String(deny) },
  { id: botId, type: 1, allow: String(VIEW | SEND | PIN), deny: "0" },
];

beforeEach(async () => {
  usual = nextId();
  open = nextId();
  hidden = nextId();
  readOnly = nextId();
  replies = [];
  outbound.mockImplementation(async (input, init) => {
    const url = String(input);
    const channel = url.match(/\/channels\/(\d+)$/)?.[1];
    if (channel)
      return Response.json({
        id: channel,
        guild_id: guildId,
        type: 0,
        permission_overwrites:
          channel === hidden || channel === usual
            ? closedTo(VIEW)
            : channel === readOnly
              ? closedTo(SEND)
              : [],
      });
    if (url.includes("/webhooks/")) replies.push(String(init?.body));
    if (url.endsWith("/roles"))
      return Response.json([
        { id: guildId, permissions: String(VIEW | SEND | PIN) },
      ]);
    if (url.includes("/members/")) return Response.json({ roles: [] });
    return Response.json({ id: nextId() });
  });
  await workshop().mutate(
    admin,
    guildId,
    {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: {
        announcementChannelId: usual,
        operatorRoleId: operatorRole,
        everyoneCanSchedule: true,
      },
    },
    [usual],
  );
});

const session = {
  date: "2030-01-08",
  time: "18:00",
  description: "Game",
  slots: 3,
};
/** The refusal a web write answers, or "" when it saved. */
const write = (actor: typeof member, payload: Record<string, unknown>) =>
  runInDurableObject(workshop(), async (instance) => {
    try {
      await instance.mutate(actor, guildId, {
        requestId: crypto.randomUUID(),
        ...payload,
      });
      return "";
    } catch (error) {
      return (error as Error).message;
    }
  });
const schedule = (channelId: string, actor = member) =>
  write(actor, {
    action: "schedule",
    channelId,
    daysBefore: 3,
    sessions: [session],
  });
const scheduled = async () => {
  await schedule("");
  return (await workshop().dashboard(admin)).sessions[0]?.id ?? "";
};

describe("choosing a channel on the web", () => {
  it("takes a channel the person can see and write in", async () => {
    expect(await schedule(open)).toBe("");
  });

  it("takes the server's usual channel", async () => {
    expect(await schedule(usual)).toBe("");
    expect(await schedule("")).toBe("");
  });

  it("refuses a schedule into a channel the person cannot see or write in", async () => {
    expect(await schedule(hidden)).toBe(CHANNEL_MEMBER_REFUSED);
    expect(await schedule(readOnly)).toBe(CHANNEL_MEMBER_REFUSED);
    expect((await workshop().dashboard(admin)).sessions).toHaveLength(0);
  });

  it("applies the same rule to the panel, a moved post and an edit", async () => {
    const sessionId = await scheduled();
    expect(await write(member, { action: "panel", channelId: hidden })).toBe(
      CHANNEL_MEMBER_REFUSED,
    );
    expect(
      await write(member, {
        action: "post-channel",
        sessionId,
        channelId: readOnly,
      }),
    ).toBe(CHANNEL_MEMBER_REFUSED);
    expect(
      await write(member, {
        action: "session-edit",
        sessionId,
        channelId: hidden,
        ...session,
      }),
    ).toBe(CHANNEL_MEMBER_REFUSED);
  });

  it("keeps an edit of a session in its own channel, and nothing else there", async () => {
    await schedule(hidden, admin);
    const sessionId = (await workshop().dashboard(admin)).sessions[0]?.id;
    const edit = { action: "session-edit", sessionId, channelId: hidden };
    expect(await write(member, { ...edit, ...session })).toBe("");
    expect(
      await write(member, {
        action: "schedule",
        sessionId,
        channelId: hidden,
        sessions: [session],
      }),
    ).toBe(CHANNEL_MEMBER_REFUSED);
  });

  it("keeps every channel open to a manager", async () => {
    expect(await schedule(hidden, admin)).toBe("");
    expect(await write(admin, { action: "panel", channelId: readOnly })).toBe(
      "",
    );
  });
});

describe("choosing a channel in Discord", () => {
  const create = async (channel: string, permissions = "0") => {
    const command = creation(3, [{ name: "channel", type: 7, value: channel }]);
    await workshop().handle(
      interaction({
        ...command,
        member: {
          user: { id: userId, username: "Skater" },
          roles: [],
          permissions,
        },
      }),
    );
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql.exec("UPDATE replies SET next_attempt = 0"),
    );
    await runDurableObjectAlarm(workshop());
    return (await workshop().dashboard(admin)).sessions.map(
      (entry) => entry.channelId,
    );
  };

  it("refuses a channel the person cannot see or write in", async () => {
    expect(await create(hidden)).toEqual([]);
    expect(await create(readOnly)).toEqual([]);
    expect(replies.join()).toContain(CHANNEL_MEMBER_REFUSED.slice(0, -1));
  });

  it("holds the channel the command ran in to the same rule", async () => {
    // View Channel alone, in the channel the command ran in.
    const here = interaction(creation(3)).channel_id as string;
    const run = async (
      options: { name: string; type: number; value: string }[],
    ) => {
      await workshop().handle(
        interaction({
          ...creation(3, options),
          id: nextId(),
          member: {
            user: { id: userId, username: "Skater" },
            roles: [],
            permissions: "1024",
          },
        }),
      );
      return (await workshop().dashboard(admin)).sessions.length;
    };
    expect(await run([{ name: "channel", type: 7, value: here }])).toBe(0);
  });

  it("takes a channel the person can post in, and any channel from a manager", async () => {
    expect(await create(open)).toEqual([open]);
    expect(await create(hidden, "32")).toContain(hidden);
  });
});
