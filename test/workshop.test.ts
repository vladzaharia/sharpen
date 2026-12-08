import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  action,
  admin,
  channelId,
  creation,
  due,
  guildId,
  interaction,
  namespace,
  nextId,
  reservations,
  workshop,
} from "./helpers";
import { outbound } from "./setup";

describe("reservations and ring usage", () => {
  it("restricts bookings to the configured role and still lets a former role holder cancel", async () => {
    const role = nextId();
    const create = creation();
    await workshop().handle(create);
    expect(await workshop().handle(action(create.id, "reserve"))).toMatchObject(
      { type: 9 },
    );
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { bookingRoleId: role },
    });
    expect(await workshop().handle(action(create.id, "reserve"))).toMatchObject(
      { type: 4 },
    );
    expect(await workshop().handle(action(create.id, "book"))).toMatchObject({
      type: 4,
    });
    expect(await reservations(create.id)).toHaveLength(0);
    const eligible = action(create.id, "book");
    if (eligible.member) eligible.member.roles = [role];
    await workshop().handle(eligible);
    expect(await reservations(create.id)).toHaveLength(1);
    await workshop().handle(action(create.id, "cancel"));
    expect(await reservations(create.id)).toHaveLength(0);
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { bookingRoleId: "" },
    });
    await workshop().handle(action(create.id, "book"));
    expect(await reservations(create.id)).toHaveLength(1);
  });
  it("accepts only capacity reservations under simultaneous requests", async () => {
    const create = creation(3);
    await workshop().handle(create);
    await Promise.all(
      Array.from({ length: 30 }, () =>
        workshop().handle(action(create.id, "book", nextId())),
      ),
    );
    const rows = await reservations(create.id);
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.slot)).size).toBe(3);
    expect((await workshop().dashboard(admin)).stats.reservations).toBe(3);
  });
  it("deduplicates interactions, reopens cancelled slots, and preserves other times", async () => {
    const create = creation(2);
    await workshop().handle(create);
    const book = action(create.id, "book");
    await workshop().handle(book);
    await workshop().handle(book);
    const other = nextId();
    await workshop().handle(action(create.id, "book", other));
    await workshop().handle(action(create.id, "cancel"));
    await workshop().handle(book); // A delayed retry must not reclaim the cancelled reservation.
    expect(
      (await reservations(create.id)).map((r) => [r.slot, r.user_id]),
    ).toEqual([[1, other]]);
    const replacement = nextId();
    await workshop().handle(action(create.id, "book", replacement));
    expect(
      (await reservations(create.id)).map((r) => [r.slot, r.user_id]),
    ).toEqual([
      [0, replacement],
      [1, other],
    ]);
    expect((await workshop().dashboard(admin)).stats.ringUses).toBe(0);
  });
  it("counts completed sharpenings once, including after eviction", async () => {
    const create = creation();
    await workshop().handle(create);
    await workshop().handle(action(create.id, "book"));
    await evictDurableObject(workshop());
    expect(await reservations(create.id)).toHaveLength(1);
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "complete",
      sessionId: create.id,
      slot: 0,
    });
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "complete",
      sessionId: create.id,
      slot: 0,
    });
    const snapshot = await workshop().dashboard(admin);
    expect(snapshot.stats.completed).toBe(1);
    expect(snapshot.hollows.find((h) => h.id === "radius-1_2")?.uses).toBe(1);
    expect(
      (await workshop().handle(action(create.id, "cancel"))) as object,
    ).toMatchObject({ type: 4 });
  });
  it("enforces role priority and rejects a hollow disabled while the modal was open", async () => {
    const role = nextId();
    const create = creation(3, [
      { name: "priority_role", type: 8, value: role },
      { name: "public_at", type: 3, value: "2030-01-07 09:00" },
    ]);
    await workshop().handle(create);
    expect(await workshop().handle(action(create.id, "book"))).toMatchObject({
      type: 4,
    });
    const teammate = action(create.id, "book");
    if (teammate.member) teammate.member.roles = [role];
    await workshop().handle(teammate);
    expect(await reservations(create.id)).toHaveLength(1);
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "inventory",
      ids: [],
    });
    const second = action(create.id, "book", nextId());
    if (second.member) second.member.roles = [role];
    expect(await workshop().handle(second)).toMatchObject({ type: 4 });
    expect(await reservations(create.id)).toHaveLength(1);
  });
  it("keeps requests distinct by member and hollow across sessions", async () => {
    const request = () =>
      interaction({
        type: 5,
        data: {
          custom_id: "hollows:request-submit",
          components: [
            {
              type: 18,
              component: {
                type: 3,
                custom_id: "hollow",
                values: ["radius-3_8"],
              },
            },
            {
              type: 18,
              component: { type: 4, custom_id: "note", value: "Next class" },
            },
          ],
        },
      });
    await workshop().handle(request());
    await workshop().handle(request());
    const snapshot = await workshop().dashboard(admin);
    expect(snapshot.requests).toHaveLength(1);
    expect(snapshot.requests[0]?.note).toBe("Next class");
    const otherGuild = namespace().getByName(nextId());
    expect((await otherGuild.dashboard(admin)).requests).toHaveLength(0);
  });
  it("restricts operators independently from who may create sessions", async () => {
    await workshop().handle(creation());
    expect(await workshop().authorized({ ...admin, permissions: "0" })).toBe(
      false,
    );
    const role = nextId();
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { organizerRoleId: role },
    });
    expect(await workshop().handle(creation())).toMatchObject({ type: 4 });
    const allowed = creation();
    if (allowed.member) allowed.member.roles = [role];
    expect(await workshop().handle(allowed)).toEqual({ type: 5 });
  });
});

describe("durable announcements", () => {
  it("delivers later batches after earlier posts are already clean", async () => {
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "schedule",
      channelId,
      daysBefore: 0,
      sessions: Array.from({ length: 35 }, (_, i) => ({
        date: "2030-01-08",
        time: "18:00",
        description: `Game ${i + 1}`,
        slots: 3,
      })),
    });
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql.exec(
        "UPDATE posts SET publish_at = 0, next_attempt = 0",
      ),
    );
    outbound.mockImplementation(async () => Response.json({ id: nextId() }));
    await runDurableObjectAlarm(workshop());
    await runDurableObjectAlarm(workshop());
    expect(outbound).toHaveBeenCalledTimes(35);
    expect(
      (await workshop().dashboard(admin)).sessions.filter((s) => s.messageId),
    ).toHaveLength(35);
  });
  it("queues a batch three days ahead, deduplicates submissions, and posts only when due", async () => {
    const payload = {
      requestId: crypto.randomUUID(),
      action: "schedule",
      channelId,
      daysBefore: 3,
      sessions: [
        {
          date: "2030-01-08",
          time: "18:00",
          description: "Team game",
          slots: 5,
        },
      ],
    };
    await workshop().mutate(admin, guildId, payload);
    await workshop().mutate(admin, guildId, payload);
    const snapshot = await workshop().dashboard(admin);
    expect(snapshot.sessions).toHaveLength(1);
    const session = snapshot.sessions[0];
    expect((session?.startsAt ?? 0) - (session?.publishAt ?? 0)).toBe(
      3 * 86400,
    );
    await runDurableObjectAlarm(workshop());
    expect(outbound).not.toHaveBeenCalled();
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE posts SET publish_at = 0, next_attempt = 0",
      );
    });
    outbound.mockImplementation(async () => Response.json({ id: nextId() }));
    await runDurableObjectAlarm(workshop());
    expect(outbound).toHaveBeenCalledTimes(1);
    const [, init] = outbound.mock.calls[0] ?? [];
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      enforce_nonce: true,
    });
  });
  it("respects Discord rate limits and retains a pending post through eviction", async () => {
    await workshop().handle(creation());
    await due();
    outbound.mockImplementationOnce(async () =>
      Response.json({ retry_after: 12 }, { status: 429 }),
    );
    await runDurableObjectAlarm(workshop());
    const post = await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql
        .exec<{ next_attempt: number; attempts: number }>(
          "SELECT next_attempt, attempts FROM posts",
        )
        .one(),
    );
    expect(post.attempts).toBe(1);
    expect(post.next_attempt).toBe(Date.now() + 12000);
    await evictDurableObject(workshop());
    await due();
    outbound.mockImplementationOnce(async () =>
      Response.json({ id: nextId() }),
    );
    await runDurableObjectAlarm(workshop());
    expect(
      (await workshop().dashboard(admin)).sessions[0]?.messageId,
    ).toBeTruthy();
  });
  it("cancels a future announcement without sending a Discord message", async () => {
    const create = creation(3, [
      { name: "post_days_before", type: 4, value: 3 },
    ]);
    await workshop().handle(create);
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "cancel-session",
      sessionId: create.id,
    });
    await due();
    outbound.mockImplementation(async () => Response.json({ id: nextId() }));
    await runDurableObjectAlarm(workshop());
    expect(
      outbound.mock.calls.filter(([url]) =>
        String(url).includes(`/channels/${channelId}/messages`),
      ),
    ).toHaveLength(0);
    expect((await workshop().dashboard(admin)).sessions[0]?.cancelled).toBe(
      true,
    );
  });
});
