import { evictDurableObject, runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { signCookie } from "../src/auth";
import { sessionEditBase } from "../src/session-state";
import {
  action,
  admin,
  creation,
  guildId,
  nextId,
  registeredHandle,
  sessionCookie,
  userId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";

const sendOnly = (1n << 10n) | (1n << 11n);
const grant = () =>
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/members/")) return Response.json({ roles: [] });
    if (url.endsWith("/roles"))
      return Response.json([{ id: guildId, permissions: String(sendOnly) }]);
    return Response.json({ guild_id: guildId, permission_overwrites: [] });
  });
const edit = (payload: Record<string, unknown>) =>
  workshop().mutate(admin, guildId, {
    requestId: crypto.randomUUID(),
    action: "session-edit",
    ...payload,
  });
const fails = async (payload: Record<string, unknown>) => {
  try {
    // In-object call: a rejection over RPC would surface as an uncaught exception.
    await runInDurableObject(workshop(), (i) =>
      i.mutate(admin, guildId, {
        requestId: crypto.randomUUID(),
        action: "session-edit",
        ...payload,
      }),
    );
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};
const sql = <T>(query: string, ...values: unknown[]) =>
  runInDurableObject(workshop(), (_i, s) =>
    s.storage.sql.exec(query, ...values).toArray(),
  ) as Promise<T[]>;
const first = async () => (await workshop().dashboard(admin)).sessions[0];
const fields = (id: string, extra: Record<string, unknown> = {}) => ({
  sessionId: id,
  description: "Friday game",
  date: "2030-01-08",
  time: "18:00",
  slots: 3,
  ...extra,
});

describe("session edit", () => {
  it("binds changing channel and cancellation to the reviewed session across retries", async () => {
    const session = creation();
    await registeredHandle(session);
    await registeredHandle(action(session.id, "book"));
    const snapshot = await workshop().dashboard(admin);
    const original = snapshot.sessions[0];
    if (!original) throw new Error("Session missing");
    const expectedSession = sessionEditBase(
      original,
      snapshot.settings.timeZone,
    );
    const move = {
      action: "post-channel",
      sessionId: session.id,
      channelId: nextId(),
      expectedSession,
      requestId: crypto.randomUUID(),
    };
    const cancel = {
      action: "cancel-session",
      sessionId: session.id,
      expectedSession,
      requestId: crypto.randomUUID(),
    };
    grant();
    const accepted = await edit(move);
    const moved = await first();
    if (!moved) throw new Error("Session missing");
    expect(moved.channelId).toBe(move.channelId);
    expect(
      await fails({
        ...move,
        channelId: nextId(),
        requestId: crypto.randomUUID(),
      }),
    ).toContain("session changed");
    expect(await fails(cancel)).toContain("session changed");
    expect(await first()).toEqual(moved);
    await evictDurableObject(workshop());
    expect(await edit(move)).toEqual(accepted);
    const current = {
      ...cancel,
      expectedSession: sessionEditBase(moved, snapshot.settings.timeZone),
    };
    const cancelled = await edit(current);
    expect(await first()).toMatchObject({ cancelled: true, reservations: [] });
    expect(await edit(current)).toEqual(cancelled);
  });

  it("rejects concurrent changes and replays the winning request after a restart", async () => {
    const session = creation();
    await registeredHandle(session);
    const snapshot = await workshop().dashboard(admin);
    const original = snapshot.sessions[0];
    if (!original) throw new Error("Session missing");
    const expectedSession = sessionEditBase(
      original,
      snapshot.settings.timeZone,
    );
    const request = fields(session.id, {
      requestId: crypto.randomUUID(),
      description: "Winter skate",
      expectedSession,
    });
    const result = await edit(request);
    const stale = fields(session.id, { slots: 4, expectedSession });
    expect(await fails(stale)).toContain("session changed");
    await evictDurableObject(workshop());
    expect(await edit(request)).toEqual(result);
    expect(await first()).toMatchObject({
      description: "Winter skate",
      capacity: 3,
    });
  });
  it("holds an edit for review when an announcement was published in the meantime", async () => {
    const session = creation();
    await registeredHandle(session);
    const snapshot = await workshop().dashboard(admin);
    const original = snapshot.sessions[0];
    if (!original) throw new Error("Session missing");
    const expectedSession = sessionEditBase(
      original,
      snapshot.settings.timeZone,
    );
    await sql(
      "UPDATE posts SET message_id='100000000000000555', published_revision=revision WHERE id=?",
      session.id,
    );
    expect(await fails(fields(session.id, { expectedSession }))).toContain(
      "session changed",
    );
  });
  it("changes name, time and slots, and queues the posted message for an update", async () => {
    const session = creation();
    await registeredHandle(session);
    await sql(
      "UPDATE posts SET message_id='100000000000000555', published_revision=revision WHERE id=?",
      session.id,
    );
    const before = (
      await sql<{ revision: number }>(
        "SELECT revision FROM posts WHERE id=?",
        session.id,
      )
    )[0]?.revision;
    await edit(
      fields(session.id, {
        description: "  Saturday game ",
        date: "2030-01-09",
        time: "19:30",
        slots: 6,
      }),
    );
    const after = await first();
    expect(after).toMatchObject({
      description: "Saturday game",
      capacity: 6,
      messageId: "100000000000000555",
    });
    expect(after?.startsAt).toBe(
      Date.parse("2030-01-09T19:30:00-08:00") / 1000,
    );
    const [post] = await sql<{ revision: number; published_revision: number }>(
      "SELECT revision, published_revision FROM posts WHERE id=?",
      session.id,
    );
    expect(post?.revision).toBe((before ?? 0) + 1);
    expect(post?.revision).not.toBe(post?.published_revision);
  });
  it("keeps the stored channel when a sharpener edits without sending one", async () => {
    const session = creation();
    await registeredHandle(session);
    const role = nextId();
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { operatorRoleId: role },
    });
    const sharpener = {
      id: nextId(),
      name: "Sharpener",
      roles: [role],
      permissions: "0",
    };
    await workshop().mutate(sharpener, guildId, {
      requestId: crypto.randomUUID(),
      action: "session-edit",
      ...fields(session.id, { description: "Renamed", slots: 4 }),
    });
    const after = await first();
    expect(after).toMatchObject({ description: "Renamed", capacity: 4 });
    expect(after?.channelId).toBe(session.channel_id);
  });
  it("rejects the same invalid input as scheduling", async () => {
    const session = creation();
    await registeredHandle(session);
    const id = session.id;
    expect(await fails(fields(id, { description: " " }))).toContain(
      "description",
    );
    expect(await fails(fields(id, { slots: 0 }))).toContain("slots");
    expect(await fails(fields(id, { slots: 99 }))).toContain("slots");
    expect(await fails(fields(id, { date: "2029-12-01" }))).toContain("future");
    expect(
      await fails(fields(id, { date: "2030-03-10", time: "02:30" })),
    ).not.toBe("");
    expect(await fails(fields("missing"))).toContain("not found");
    expect((await first())?.capacity).toBe(3);
  });
  it("refuses a change that would drop a reservation", async () => {
    const session = creation(4);
    await registeredHandle(session);
    await registeredHandle(action(session.id, "book"));
    await registeredHandle(action(session.id, "book", nextId()));
    const top = Math.max(
      ...((await first())?.reservations.map((r) => r.slot) ?? [0]),
    );
    expect(top).toBeGreaterThan(0);
    expect(await fails(fields(session.id, { slots: top }))).toContain(
      "is booked",
    );
    await edit(fields(session.id, { slots: top + 1 }));
    expect(await first()).toMatchObject({ capacity: top + 1 });
    expect((await first())?.reservations).toHaveLength(2);
  });
  it("refuses cancelled and finished sessions", async () => {
    const cancelled = creation();
    await registeredHandle(cancelled);
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "cancel-session",
      sessionId: cancelled.id,
    });
    expect(await fails(fields(cancelled.id))).toContain("upcoming");
    const done = creation();
    await registeredHandle(done);
    vi.setSystemTime(new Date("2030-01-10T00:00:00Z"));
    expect(await fails(fields(done.id))).toContain("upcoming");
  });
  it("moves an unposted announcement with the session and changes its channel", async () => {
    const session = creation();
    await registeredHandle(session);
    const later = Date.now() + 3 * 86400_000;
    await sql(
      "UPDATE posts SET message_id=NULL, last_error='Denied.', attempts=3, publish_at=? WHERE id=?",
      later,
      session.id,
    );
    const other = nextId();
    grant();
    await edit(fields(session.id, { channelId: other }));
    expect(await first()).toMatchObject({
      channelId: other,
      deliveryActive: 1,
      deliveryError: null,
      deliveryAttempts: 0,
    });
    expect(
      (
        await sql<{ channel_id: string }>(
          "SELECT channel_id FROM posts WHERE id=?",
          session.id,
        )
      )[0]?.channel_id,
    ).toBe(other);
  });
  it("keeps the channel of a posted announcement and refuses a change", async () => {
    const session = creation();
    await registeredHandle(session);
    await sql(
      "UPDATE posts SET message_id='100000000000000555' WHERE id=?",
      session.id,
    );
    grant();
    expect(await fails(fields(session.id, { channelId: nextId() }))).toContain(
      "already posted",
    );
  });
  it("refuses a channel the bot cannot send in and replays a recorded edit once", async () => {
    const session = creation();
    await registeredHandle(session);
    await sql("UPDATE posts SET message_id=NULL WHERE id=?", session.id);
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/members/")) return Response.json({ roles: [] });
      if (url.endsWith("/roles"))
        return Response.json([{ id: guildId, permissions: String(1n << 10n) }]);
      return Response.json({ guild_id: guildId, permission_overwrites: [] });
    });
    expect(await fails(fields(session.id, { channelId: nextId() }))).toContain(
      "Send Messages",
    );
    const payload = {
      requestId: crypto.randomUUID(),
      action: "session-edit",
      ...fields(session.id, { slots: 5 }),
    };
    await workshop().mutate(admin, guildId, payload);
    await workshop().mutate(admin, guildId, payload);
    expect((await first())?.capacity).toBe(5);
  });
  it("serializes concurrent edits and bookings so no reservation is dropped", async () => {
    const session = creation(4);
    await registeredHandle(session);
    await registeredHandle(action(session.id, "book"));
    const slot = (await first())?.reservations[0]?.slot ?? 0;
    const results = await Promise.allSettled([
      edit(fields(session.id, { slots: 2 })),
      edit(fields(session.id, { slots: 3 })),
    ]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(slot < 2);
    expect((await first())?.reservations).toHaveLength(1);
  });
});

const cookie = async () =>
  sessionCookie(
    await signCookie(
      { id: userId, name: "Skater", csrf: "c", expires: Date.now() + 600000 },
      "test-session-secret-at-least-32-characters",
    ),
  );
const discord = () =>
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/users/@me/guilds"))
      return Response.json([{ id: guildId, name: "First team" }]);
    if (url.endsWith(`/members/${userId}`))
      return Response.json({ roles: [], user: { username: "Skater" } });
    if (url.endsWith("/roles"))
      return Response.json([
        { id: guildId, name: "everyone", permissions: "32" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected network request");
  });

describe("live event roster", () => {
  it("polls from the Workshop without calling Discord, and re-verifies after the trust window", async () => {
    const session = creation();
    await registeredHandle(session);
    await registeredHandle(action(session.id, "book"));
    const headers = { Cookie: await cookie() };
    const url = (live: boolean) =>
      `https://sharpen.example/api/event-roster?guild=${guildId}&event=${session.id}${live ? "&live=1" : ""}`;
    discord();
    await SELF.fetch("https://sharpen.example/api/servers", { headers });
    const full = await SELF.fetch(url(true), { headers });
    expect(full.status).toBe(200);
    const verified = outbound.mock.calls.length;
    expect(verified).toBeGreaterThan(0);
    for (let tick = 0; tick < 3; tick++) {
      const poll = await SELF.fetch(url(true), { headers });
      expect(poll.status).toBe(200);
      expect(await poll.json()).toMatchObject({ id: session.id });
    }
    expect(outbound.mock.calls.length).toBe(verified);
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "cancel-session",
      sessionId: session.id,
    });
    const changed = await SELF.fetch(url(true), { headers });
    expect(await changed.json()).toMatchObject({
      status: "cancelled",
      reservations: [],
    });
    expect(outbound.mock.calls.length).toBe(verified);
    vi.setSystemTime(Date.now() + 30_000);
    await SELF.fetch(url(true), { headers });
    expect(outbound.mock.calls.length).toBeGreaterThan(verified);
  });
  it("stops live polling at once when the operator's role is revoked", async () => {
    const session = creation();
    await registeredHandle(session);
    const headers = { Cookie: await cookie() };
    const url = `https://sharpen.example/api/event-roster?guild=${guildId}&event=${session.id}&live=1`;
    discord();
    await SELF.fetch("https://sharpen.example/api/servers", { headers });
    expect((await SELF.fetch(url, { headers })).status).toBe(200);
    const verified = outbound.mock.calls.length;
    expect((await SELF.fetch(url, { headers })).status).toBe(200);
    expect(outbound.mock.calls.length).toBe(verified);
    // The server list refresh checks access with the member's current roles.
    outbound.mockImplementation(async (input) => {
      const target = String(input);
      if (target.endsWith(`/members/${userId}`))
        return Response.json({ roles: [], user: { username: "Skater" } });
      if (target.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "0" },
        ]);
      if (target.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      throw new Error("Unexpected network request");
    });
    // Role permission bits are cached for a minute.
    vi.setSystemTime(Date.now() + 61_000);
    await workshop().access({
      id: userId,
      name: "Skater",
      roles: [],
      permissions: "0",
    });
    const next = await SELF.fetch(url, { headers });
    expect(next.status).toBe(403);
    expect(outbound.mock.calls.length).toBeGreaterThan(verified);
  });
  it("refuses a live poll from a caller never verified as an operator", async () => {
    const session = creation();
    await registeredHandle(session);
    outbound.mockRejectedValue(new Error("Discord unavailable"));
    const response = await SELF.fetch(
      `https://sharpen.example/api/event-roster?guild=${guildId}&event=${session.id}&live=1`,
      { headers: { Cookie: await cookie() } },
    );
    expect(response.status).not.toBe(200);
  });
});
