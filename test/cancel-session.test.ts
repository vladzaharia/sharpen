import { runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  action,
  admin,
  creation,
  guildId,
  interaction,
  nextId,
  registeredHandle,
  registerPlayer,
  userId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";

beforeEach(() => {
  vi.setSystemTime(new Date("2030-01-01T20:00:00Z"));
  outbound.mockImplementation(async () =>
    Response.json({ id: nextId(), guild_id: guildId, type: 0 }),
  );
});

const operator = {
  ...admin,
  id: nextId(),
  permissions: "0",
  roles: [nextId()],
};
const stored = <T extends Record<string, SqlStorageValue>>(query: string) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.sql.exec<T>(query).toArray(),
  );
const told = async () =>
  (
    await stored<{ user_id: string; message: string }>(
      "SELECT user_id, message FROM notices WHERE id LIKE 'cancelled:%'",
    )
  ).map((row) => row.user_id);

async function club(pairs: number) {
  const event = creation(8);
  await registeredHandle(event);
  await workshop().mutate(admin, guildId, {
    action: "settings",
    requestId: crypto.randomUUID(),
    settings: { operatorRoleId: operator.roles[0] },
  });
  const players: string[] = [];
  for (let at = 0; at < pairs; at++) {
    const id = at ? nextId() : userId;
    await registerPlayer(id, "radius-1_2");
    await registeredHandle(action(event.id, "book", id, "radius-1_2"));
    players.push(id);
  }
  return { session: event.id, players };
}
async function press(custom_id: string) {
  const input = interaction({
    type: 3,
    member: {
      user: { id: operator.id, username: "Sharpener" },
      roles: operator.roles,
      permissions: "0",
    },
    data: { custom_id },
  });
  await registeredHandle(input);
  const [reply] = await stored<{ response: string }>(
    `SELECT response FROM replies WHERE id = '${input.id}'`,
  );
  return reply?.response ?? "";
}

describe("cancelling a session", () => {
  it("tells everybody whose pair is not settled, once", async () => {
    const { session, players } = await club(3);
    await press(`sharpen:done:${session}:${players[0]}`);
    const shown = await press(`sharpen:confirm-close:${session}`);
    await press(`sharpen:confirm-close:${session}`);
    expect((await told()).sort()).toEqual(players.slice(1).sort());
    expect(shown.match(/Skater /g)).toHaveLength(2);
    expect(shown).toContain("were told");
  });

  it("names on the post who had a slot", async () => {
    const { session, players } = await club(3);
    await press(`sharpen:done:${session}:${players[0]}`);
    await press(`sharpen:confirm-close:${session}`);
    const post = await press(`sharpen:view:${session}`);
    for (const id of players) expect(post).toContain(`Skater ${id.slice(-3)}`);
    expect(post).toContain("had slots");
  });

  it("tells them when it is cancelled on the web", async () => {
    const { session, players } = await club(2);
    const payload = {
      action: "cancel-session",
      requestId: crypto.randomUUID(),
      sessionId: session,
      scope: "one",
    };
    await workshop().mutate(admin, guildId, payload);
    await workshop().mutate(admin, guildId, payload);
    expect((await told()).sort()).toEqual([...players].sort());
  });
});

const cancelled = async () =>
  (await stored<{ config: string }>("SELECT config FROM sessions")).map(
    (row) => !!JSON.parse(row.config).cancelled,
  )[0];

describe("cancelling a running session", () => {
  // Eight 5 minute slots from 18:00 in Los Angeles, then half an hour to finish.
  const running = new Date("2030-01-09T02:05:00Z");
  const lastMoment = new Date("2030-01-09T03:09:59Z");
  const over = new Date("2030-01-09T03:10:00Z");

  it("is allowed while pairs wait, told at once, and keeps what was done", async () => {
    const { session, players } = await club(2);
    await workshop().mutate(admin, guildId, {
      action: "settings",
      requestId: crypto.randomUUID(),
      settings: { quietStart: "17:00", quietEnd: "07:00" },
    });
    vi.setSystemTime(running);
    await press(`sharpen:done:${session}:${players[0]}`);
    const [done] = await stored<{ completed_at: number }>(
      "SELECT completed_at FROM reservations WHERE completed_at IS NOT NULL",
    );
    const asked = await press(`sharpen:close:${session}`);
    await press(`sharpen:confirm-close:${session}`);
    expect(await cancelled()).toBe(true);
    const notices = await stored<{ starts_at: number }>(
      "SELECT starts_at FROM notices WHERE id LIKE 'cancelled:%'",
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]?.starts_at).toBeGreaterThan(running.getTime() / 1000);
    expect(asked).not.toContain("Undo");
    await press(`sharpen:undo:${session}:${players[0]}:${done?.completed_at}`);
    expect(await stored("SELECT id FROM usage_log")).toHaveLength(1);
  });

  it("is refused once every pair is settled", async () => {
    const { session, players } = await club(1);
    vi.setSystemTime(running);
    await press(`sharpen:done:${session}:${players[0]}`);
    await press(`sharpen:confirm-close:${session}`);
    expect(await cancelled()).toBe(false);
  });

  it("is open until the work window closes", async () => {
    const { session } = await club(1);
    vi.setSystemTime(over);
    await press(`sharpen:confirm-close:${session}`);
    expect(await cancelled()).toBe(false);
    vi.setSystemTime(lastMoment);
    await workshop().mutate(admin, guildId, {
      action: "cancel-session",
      requestId: crypto.randomUUID(),
      sessionId: session,
      scope: "one",
    });
    expect(await cancelled()).toBe(true);
  });
});
