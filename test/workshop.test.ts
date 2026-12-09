import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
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
  registeredHandle,
  reservations,
  workshop,
} from "./helpers";
import { outbound } from "./setup";

describe("reservations and ring usage", () => {
  it("publishes a completed session at game time, preserving its roster after eviction and repeated alarms", async () => {
    const create = creation();
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { bookingCloseMinutes: 60, cancellationCloseMinutes: 30 },
    });
    await registeredHandle(create);
    await registeredHandle(action(create.id, "book"));
    const session = (await workshop().dashboard(admin)).sessions[0];
    if (!session) throw new Error("Test session missing");
    outbound.mockImplementation(async () => Response.json({ id: nextId() }));
    await due();
    await runDurableObjectAlarm(workshop());
    vi.setSystemTime((session.startsAt - 60) * 1000);
    await runDurableObjectAlarm(workshop());
    expect(
      await runInDurableObject(workshop(), (_instance, state) =>
        state.storage.getAlarm(),
      ),
    ).toBe(session.startsAt * 1000);
    await evictDurableObject(workshop());
    vi.setSystemTime(session.startsAt * 1000);
    outbound.mockClear();
    await runDurableObjectAlarm(workshop());
    const edits = (text: string) =>
      outbound.mock.calls.filter(([, init]) =>
        String(init?.body).includes(text),
      );
    expect(edits("In progress")).toHaveLength(1);
    expect(edits("In progress")[0]?.[1]?.method).toBe("PATCH");
    expect(String(edits("In progress")[0]?.[1]?.body)).not.toContain(
      "Reserve Slot",
    );
    expect(edits("Session complete")).toHaveLength(0);
    const workEnd = (session.startsAt + 3 * 5 * 60 + 30 * 60) * 1000;
    expect(
      await runInDurableObject(workshop(), (_instance, state) =>
        state.storage.getAlarm(),
      ),
    ).toBe(workEnd);
    vi.setSystemTime(workEnd);
    await runDurableObjectAlarm(workshop());
    expect(edits("Session complete")).toHaveLength(1);
    const expired = await workshop().handle(
      action(create.id, "book", nextId()),
    );
    expect(JSON.stringify(expired)).toContain("Session complete");
    const saved = (await workshop().dashboard(admin)).sessions[0];
    if (!saved) throw new Error("Completed session missing");
    expect(saved.status).toBe("complete");
    expect(saved.reservations).toHaveLength(1);
    expect(saved.reservations[0]?.completed_at).toBeNull();
    expect((await workshop().dashboard(admin)).stats.ringUses).toBe(0);
    await runDurableObjectAlarm(workshop());
    expect(edits("Session complete")).toHaveLength(1);
  });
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
    await registeredHandle(eligible);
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
    await registeredHandle(create);
    await Promise.all(
      Array.from({ length: 30 }, () =>
        registeredHandle(action(create.id, "book", nextId())),
      ),
    );
    const rows = await reservations(create.id);
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.slot)).size).toBe(3);
    expect((await workshop().dashboard(admin)).stats.reservations).toBe(3);
  });
  it("deduplicates interactions, reopens cancelled slots, and preserves other times", async () => {
    const create = creation(2);
    await registeredHandle(create);
    const book = action(create.id, "book");
    await registeredHandle(book);
    await registeredHandle(book);
    const other = nextId();
    await registeredHandle(action(create.id, "book", other));
    await registeredHandle(action(create.id, "cancel"));
    await registeredHandle(book); // A delayed retry must not reclaim the cancelled reservation.
    expect(
      (await reservations(create.id)).map((r) => [r.slot, r.user_id]),
    ).toEqual([[1, other]]);
    const replacement = nextId();
    await registeredHandle(action(create.id, "book", replacement));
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
    await registeredHandle(create);
    await registeredHandle(action(create.id, "book"));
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
      (await registeredHandle(action(create.id, "cancel"))) as object,
    ).toMatchObject({ type: 4 });
  });
  it("enforces role priority and rejects a hollow disabled while the modal was open", async () => {
    const role = nextId();
    const create = creation(3, [
      { name: "priority_role", type: 8, value: role },
      { name: "public_at", type: 3, value: "2030-01-07 09:00" },
    ]);
    await registeredHandle(create);
    expect(await registeredHandle(action(create.id, "book"))).toMatchObject({
      type: 4,
    });
    const teammate = action(create.id, "book");
    if (teammate.member) teammate.member.roles = [role];
    await registeredHandle(teammate);
    expect(await reservations(create.id)).toHaveLength(1);
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "inventory",
      ids: [],
    });
    const second = action(create.id, "book", nextId());
    if (second.member) second.member.roles = [role];
    expect(await registeredHandle(second)).toMatchObject({ type: 4 });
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
    await registeredHandle(request());
    await registeredHandle(request());
    const snapshot = await workshop().dashboard(admin);
    expect(snapshot.requests).toHaveLength(1);
    expect(snapshot.requests[0]?.note).toBe("Next class");
    const otherGuild = namespace().getByName(nextId());
    expect((await otherGuild.dashboard(admin)).requests).toHaveLength(0);
  });
  it("restricts operators independently from who may create sessions", async () => {
    await registeredHandle(creation());
    expect(await workshop().authorized({ ...admin, permissions: "0" })).toBe(
      false,
    );
    const role = nextId();
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { organizerRoleId: role },
    });
    expect(await registeredHandle(creation())).toMatchObject({ type: 4 });
    const allowed = creation();
    if (allowed.member) allowed.member.roles = [role];
    expect(await registeredHandle(allowed)).toEqual({ type: 5 });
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
    await registeredHandle(creation());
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
    await registeredHandle(create);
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
  it("keeps sharpening open after the first slot until the last slot and grace end", async () => {
    const create = creation(4);
    await registeredHandle(create);
    const session = (await workshop().dashboard(admin)).sessions[0];
    if (!session) throw new Error("Test session missing");
    const ids = async () =>
      (await workshop().sharpeningSessions(admin)).map((e) => e.id);
    vi.setSystemTime((session.startsAt + 600) * 1000);
    expect(await ids()).toContain(create.id);
    vi.setSystemTime((session.startsAt + 4 * 5 * 60 + 31 * 60) * 1000);
    expect(await ids()).not.toContain(create.id);
  });
});
