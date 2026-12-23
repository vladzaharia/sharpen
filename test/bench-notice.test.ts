import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  action,
  admin,
  creation,
  guildId,
  nextId,
  registeredHandle,
  registerPlayer,
  userId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";

const sent: { to: string; content: string }[] = [];
beforeEach(() => {
  vi.setSystemTime(new Date("2030-01-01T20:00:00Z"));
  sent.length = 0;
  outbound.mockImplementation(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input as RequestInfo, init);
      if (request.url.endsWith("/users/@me/channels")) {
        const { recipient_id } = (await request.json()) as {
          recipient_id: string;
        };
        return Response.json({ id: `9${recipient_id.slice(1)}` });
      }
      if (request.method === "POST" && request.url.endsWith("/messages"))
        sent.push({
          to: request.url.split("/").at(-2) ?? "",
          content: await request.text(),
        });
      return Response.json({ id: nextId(), guild_id: guildId, type: 0 });
    },
  );
});

const role = nextId();
const lists = () => sent.filter((m) => m.content.includes("Open the list"));
const inside = <T>(run: (state: DurableObjectState) => T) =>
  runInDurableObject(workshop(), (_, state) => run(state));

async function club({ booked = true } = {}) {
  const event = creation(8);
  await registeredHandle(event);
  await workshop().mutate(admin, guildId, {
    action: "settings",
    requestId: crypto.randomUUID(),
    settings: { operatorRoleId: role },
  });
  const sharpener = nextId();
  await registerPlayer(sharpener, "radius-1_2");
  await inside((state) =>
    state.storage.sql.exec(
      "UPDATE profiles SET roles = ? WHERE discord_id = ?",
      JSON.stringify([role]),
      sharpener,
    ),
  );
  if (booked) {
    await registerPlayer(userId, "radius-1_2");
    await registeredHandle(action(event.id, "book", userId, "radius-1_2"));
  }
  const startsAt = await inside(
    (state) =>
      JSON.parse(
        state.storage.sql
          .exec<{ config: string }>(
            "SELECT config FROM sessions WHERE id = ?",
            event.id,
          )
          .one().config,
      ).startsAt as number,
  );
  return { session: event.id, sharpener, startsAt };
}
const at = async (seconds: number) => {
  vi.setSystemTime(new Date(seconds * 1000));
  await runDurableObjectAlarm(workshop());
};
const change = (session: string, set: string, value: unknown) =>
  inside((state) =>
    state.storage.sql.exec(
      `UPDATE sessions SET config = json_set(config, '$.${set}', json(?)) WHERE id = ?`,
      JSON.stringify(value),
      session,
    ),
  );

describe("the sharpener's list an hour before a session", () => {
  it("goes once, an hour before, also across a restart", async () => {
    const { startsAt } = await club();
    await at(startsAt - 3601);
    expect(lists()).toHaveLength(0);
    await evictDurableObject(workshop());
    await at(startsAt - 3600);
    expect(lists()).toHaveLength(1);
    expect(lists()[0]?.content).toContain("1 pair");
    await evictDurableObject(workshop());
    await at(startsAt - 1800);
    expect(lists()).toHaveLength(1);
  });

  it("is not sent for a cancelled session", async () => {
    const { session, startsAt } = await club();
    await change(session, "cancelled", true);
    await at(startsAt - 3600);
    expect(lists()).toHaveLength(0);
  });

  it("moves with the session", async () => {
    const { session, startsAt } = await club();
    await change(session, "startsAt", startsAt + 86400);
    await at(startsAt - 3600);
    expect(lists()).toHaveLength(0);
    await at(startsAt + 86400 - 3600);
    expect(lists()).toHaveLength(1);
  });

  it("goes again when the session is moved after it went", async () => {
    const { session, startsAt } = await club();
    await at(startsAt - 3600);
    await change(session, "startsAt", startsAt + 86400);
    await at(startsAt - 1800);
    expect(lists()).toHaveLength(1);
    await at(startsAt + 86400 - 3600);
    expect(lists()).toHaveLength(2);
  });

  it("never reaches a sharpener who turned it off", async () => {
    const { sharpener, startsAt } = await club();
    await inside((state) =>
      state.storage.sql.exec(
        "UPDATE profiles SET reminders = 'essentials' WHERE discord_id = ?",
        sharpener,
      ),
    );
    await at(startsAt - 3600);
    expect(lists()).toHaveLength(0);
  });

  it("says nothing when nobody has a slot", async () => {
    const { startsAt } = await club({ booked: false });
    await at(startsAt - 3600);
    expect(lists()).toHaveLength(0);
  });
});
