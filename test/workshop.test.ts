import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { workEndsAt } from "../src/session-state";
import { validateSettings } from "../src/settings";
import {
  action,
  admin,
  channelId,
  creation,
  due,
  failure,
  guildId,
  interaction,
  namespace,
  nextId,
  registeredHandle,
  reservations,
  userId,
  verifyPosted,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";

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
      "Reserve slot",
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
    expect(JSON.stringify(expired)).toContain("Session over");
    // The shared refusal keeps the text the web showed before; only the Discord reply is reworded.
    const refusal = await runInDurableObject(workshop(), (instance) => {
      const config = (
        instance as unknown as {
          config(id: string): import("../src/model").SessionConfig;
        }
      ).config(create.id);
      try {
        (
          instance as unknown as {
            canBook(config: unknown, actor: unknown): void;
          }
        ).canBook(config, admin);
      } catch (error) {
        return error as Error & { discord?: string };
      }
      return undefined;
    });
    expect(refusal?.message).toBe("Session complete. Reservations are closed.");
    expect(refusal?.message).not.toContain("<@");
    expect(refusal?.discord).toBe("Session over");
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
    const refusal = await runInDurableObject(workshop(), (instance) => {
      const internals = instance as unknown as {
        config(id: string): import("../src/model").SessionConfig;
        canBook(config: unknown, actor: unknown): void;
      };
      try {
        internals.canBook(
          {
            ...internals.config(create.id),
            bookingRoleId: "",
            bookingCloseAt: 1,
          },
          admin,
        );
      } catch (error) {
        return error as Error & { discord?: string };
      }
      return undefined;
    });
    expect(refusal?.message).toBe("Bookings are closed for this session.");
    expect(refusal?.message).not.toContain("<@");
    expect(refusal?.discord).toBe("Reservations closed");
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
    expect(
      await failure((i) =>
        i.mutate(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "complete",
          sessionId: create.id,
          slot: 0,
        }),
      ),
    ).toContain("already recorded");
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
    const plain = creation();
    if (plain.member) plain.member.permissions = "0";
    expect(await registeredHandle(plain)).toMatchObject({ type: 4 });
    const allowed = creation();
    if (allowed.member) {
      allowed.member.roles = [role];
      allowed.member.permissions = "0";
    }
    expect(await registeredHandle(allowed)).toEqual({ type: 5 });
  });
});

describe("durable announcements", () => {
  it("delivers later batches after earlier posts are already clean", async () => {
    outbound.mockImplementation(async () =>
      Response.json({ id: nextId(), guild_id: guildId, type: 0 }),
    );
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
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE posts SET publish_at = 0, next_attempt = 0",
      );
      verifyPosted(state.storage);
    });
    outbound.mockClear();
    await runDurableObjectAlarm(workshop());
    await runDurableObjectAlarm(workshop());
    expect(outbound).toHaveBeenCalledTimes(35);
    expect(
      (await workshop().dashboard(admin)).sessions.filter((s) => s.messageId),
    ).toHaveLength(35);
  });
  it("queues a batch three days ahead, deduplicates submissions, and posts only when due", async () => {
    outbound.mockImplementation(async () =>
      Response.json({ id: nextId(), guild_id: guildId, type: 0 }),
    );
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
    outbound.mockClear();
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
      verifyPosted(state.storage);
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
    expectLogs("discord_delivery_retry");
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

const rows = <T extends Record<string, SqlStorageValue>>(sql: string) =>
  runInDurableObject(workshop(), (_instance, state) =>
    state.storage.sql.exec<T>(sql).toArray(),
  );
const webhooks = () =>
  outbound.mock.calls.filter(([url]) => String(url).includes("/webhooks/"));
const channelPosts = () =>
  outbound.mock.calls.filter(([url]) =>
    String(url).includes(`/channels/${channelId}/messages`),
  );
const bytes = (hex: string) =>
  Uint8Array.from(hex.match(/../g) ?? [], (part) => Number.parseInt(part, 16));
async function signed(payload: object) {
  // RFC 8032 test vector. This key is used only by the isolated test Worker.
  const key = await crypto.subtle.importKey(
    "pkcs8",
    bytes(
      "302e020100300506032b6570042204209d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
    ),
    "Ed25519",
    false,
    ["sign"],
  );
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      "Ed25519",
      key,
      new TextEncoder().encode(timestamp + body),
    ),
  );
  return new Request("https://sharpen.example/interactions", {
    method: "POST",
    body,
    headers: {
      "Content-Type": "application/json",
      "X-Signature-Timestamp": timestamp,
      "X-Signature-Ed25519": Array.from(signature, (n) =>
        n.toString(16).padStart(2, "0"),
      ).join(""),
    },
  });
}

describe("Discord delivery", () => {
  const settingsCommand = () =>
    interaction({
      data: {
        name: "sharpen-settings",
        options: [{ name: "everyone_can_create", type: 5, value: true }],
      },
      member: {
        user: { id: userId, username: "Operator" },
        roles: [],
        permissions: "32",
      },
    });
  it("delivers queued replies and posts when the equipment pool is down, then retries the sync", async () => {
    await registeredHandle(creation());
    await workshop().handle(settingsCommand());
    await runInDurableObject(workshop(), (instance) => {
      (
        instance as unknown as { syncEquipment: () => Promise<void> }
      ).syncEquipment = async () => {
        throw new Error("pool down");
      };
    });
    outbound.mockImplementation(async () => Response.json({ id: nextId() }));
    await due();
    await runDurableObjectAlarm(workshop());
    expect(webhooks().length).toBeGreaterThan(0);
    expect(
      await rows<{ token: string | null }>("SELECT token FROM replies"),
    ).toEqual([{ token: null }]);
    expect(
      (
        await rows<{ message_id: string | null }>(
          "SELECT message_id FROM posts",
        )
      )[0]?.message_id,
    ).toBeTruthy();
    expect(
      await runInDurableObject(workshop(), async (_instance, state) => [
        state.storage.kv.get("equipment-retry"),
        await state.storage.getAlarm(),
      ]),
    ).toEqual([expect.any(Number), expect.any(Number)]);
  });
  it("rejects @everyone as an access role on the Discord and dashboard paths", async () => {
    const command = interaction({
      data: {
        name: "sharpen-settings",
        options: [{ name: "organizer_role", type: 8, value: guildId }],
      },
      member: {
        user: { id: userId, username: "Operator" },
        roles: [],
        permissions: "32",
      },
    });
    expect(JSON.stringify(await workshop().handle(command))).toContain(
      "other than @everyone",
    );
    expect(() => validateSettings({ bookingRoleId: guildId }, guildId)).toThrow(
      "other than @everyone",
    );
    const manager = {
      user: { id: userId, username: "Operator" },
      roles: [],
      permissions: "32",
    };
    expect(
      JSON.stringify(
        await workshop().handle(
          interaction({
            type: 5,
            data: {
              custom_id: "sharpen:settings-submit:access",
              components: [
                {
                  type: 18,
                  component: {
                    type: 6,
                    custom_id: "operator",
                    values: [guildId],
                  },
                },
              ],
            },
            member: manager,
          }),
        ),
      ),
    ).toContain("other than @everyone");
    expect(
      JSON.stringify(
        await workshop().submit(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "settings",
          settings: { priorityRoleId: guildId },
        }),
      ),
    ).toContain("other than @everyone");
    expect(
      JSON.stringify(
        await workshop().handle(
          creation(3, [
            { name: "priority_role", type: 8, value: guildId },
            { name: "public_at", type: 3, value: "2030-01-05 18:00" },
          ]),
        ),
      ),
    ).toContain("@everyone");
    expect((await workshop().dashboard(admin)).settings.priorityRoleId).toBe(
      "",
    );
  });
  it("reads an @everyone role stored before validation as unset", async () => {
    const create = creation();
    await registeredHandle(create);
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.kv.put("guild-id", guildId);
      state.storage.kv.put("settings", {
        ...validateSettings({}),
        bookingRoleId: guildId,
        priorityRoleId: guildId,
        organizerRoleId: guildId,
      });
      state.storage.sql.exec(
        "UPDATE sessions SET config = json_set(config, '$.bookingRoleId', ?)",
        guildId,
      );
    });
    await registeredHandle(action(create.id, "book"));
    expect(await reservations(create.id)).toHaveLength(1);
    const saved = await workshop().handle(
      interaction({
        type: 5,
        data: {
          custom_id: "sharpen:settings-submit:equipment",
          components: [
            {
              type: 18,
              component: { type: 3, custom_id: "cycles", values: ["5"] },
            },
            {
              type: 18,
              component: { type: 4, custom_id: "lowRingPercent", value: "20" },
            },
          ],
        },
        member: {
          user: { id: userId, username: "Operator" },
          roles: [],
          permissions: "32",
        },
      }),
    );
    expect(JSON.stringify(saved)).not.toContain("@everyone");
    const settings = (await workshop().dashboard(admin)).settings;
    expect(settings).toMatchObject({
      cyclesPerBlade: 5,
      bookingRoleId: "",
      priorityRoleId: "",
      organizerRoleId: "",
    });
    expect(JSON.stringify(await workshop().handle(creation()))).not.toContain(
      "Only the organizer",
    );
  });
  it("sends a DiscordBot user agent", async () => {
    await registeredHandle(creation());
    outbound.mockImplementation(async () => Response.json({ id: nextId() }));
    await due();
    await runDurableObjectAlarm(workshop());
    const headers = new Headers(webhooks()[0]?.[1]?.headers);
    expect(headers.get("User-Agent")).toMatch(/^DiscordBot \(/);
  });
  it("replaces a rejected reply with an error card instead of retrying", async () => {
    expectLogs("reply_rejected");
    await workshop().handle(settingsCommand());
    outbound.mockImplementation(async (url, init) =>
      String(url).includes("/webhooks/") &&
      !String(init?.body).includes("Couldn’t")
        ? new Response("{}", { status: 400 })
        : Response.json({ id: nextId() }),
    );
    await due();
    await runDurableObjectAlarm(workshop());
    const sent = webhooks().length;
    expect(
      webhooks().some(([, init]) =>
        String(init?.body).includes("Couldn’t complete"),
      ),
    ).toBe(true);
    expect(
      await rows<{ token: string | null }>("SELECT token FROM replies"),
    ).toEqual([{ token: null }]);
    await due();
    await runDurableObjectAlarm(workshop());
    expect(webhooks()).toHaveLength(sent);
  });
  it("deactivates a first post the channel rejects instead of retrying", async () => {
    expectLogs("post_unavailable");
    await registeredHandle(creation());
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec("DELETE FROM replies");
      state.storage.sql.exec("UPDATE posts SET original = NULL");
    });
    outbound.mockImplementation(async (url) =>
      String(url).includes(`/channels/${channelId}/messages`)
        ? new Response("{}", { status: 403 })
        : Response.json({ id: nextId() }),
    );
    await due();
    await runDurableObjectAlarm(workshop());
    expect(channelPosts()).toHaveLength(1);
    expect(await rows<{ active: number }>("SELECT active FROM posts")).toEqual([
      { active: 0 },
    ]);
    await due();
    await runDurableObjectAlarm(workshop());
    expect(channelPosts()).toHaveLength(1);
  });
  it("tells the requester when the first post is rejected", async () => {
    expectLogs("post_unavailable");
    await registeredHandle(creation());
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql.exec("DELETE FROM replies"),
    );
    outbound.mockImplementation(async (_url, init) =>
      String(init?.body).includes("Couldn’t")
        ? Response.json({ id: nextId() })
        : new Response("{}", { status: 403 }),
    );
    await due();
    await runDurableObjectAlarm(workshop());
    expect(webhooks()).toHaveLength(2);
    expect(String(webhooks()[1]?.[1]?.body)).toContain("Couldn’t post");
    expect(await rows<{ active: number }>("SELECT active FROM posts")).toEqual([
      { active: 0 },
    ]);
  });
  it("dead-letters a reply that keeps failing once its token expires", async () => {
    expectLogs("discord_delivery_retry");
    await workshop().handle(settingsCommand());
    outbound.mockImplementation(
      async () => new Response("{}", { status: 500 }),
    );
    for (let attempt = 0; attempt < 5; attempt++) {
      await due();
      await runDurableObjectAlarm(workshop());
    }
    expect(
      (await rows<{ attempts: number }>("SELECT attempts FROM replies"))[0]
        ?.attempts,
    ).toBe(5);
    expect(webhooks()).toHaveLength(5);
    vi.setSystemTime(Date.now() + 15 * 60 * 1000);
    await runDurableObjectAlarm(workshop());
    expect(await rows("SELECT id FROM replies")).toHaveLength(0);
  });
  it("delivers a queued reply once across duplicate alarms and a restart", async () => {
    await workshop().handle(settingsCommand());
    outbound.mockImplementation(async () => Response.json({ id: nextId() }));
    await evictDurableObject(workshop());
    await due();
    await Promise.all([
      runDurableObjectAlarm(workshop()),
      runDurableObjectAlarm(workshop()),
    ]);
    await evictDurableObject(workshop());
    await runDurableObjectAlarm(workshop());
    expect(
      webhooks().filter(([, init]) => init?.method === "PATCH"),
    ).toHaveLength(1);
  });
  it("honours a non-JSON global 429 and stops sending to other routes", async () => {
    expectLogs("discord_delivery_retry");
    await workshop().handle(settingsCommand());
    await workshop().handle(settingsCommand());
    outbound.mockImplementation(
      async () =>
        new Response("<html>banned</html>", {
          status: 429,
          headers: { "Retry-After": "30" },
        }),
    );
    await due();
    await runDurableObjectAlarm(workshop());
    expect(outbound).toHaveBeenCalledTimes(1);
    const alarm = await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.getAlarm(),
    );
    expect(alarm).toBeGreaterThanOrEqual(Date.now() + 30_000);
  });
  it("waits a second on a global 429 that gives no delay", async () => {
    expectLogs("discord_delivery_retry");
    await workshop().handle(settingsCommand());
    outbound.mockImplementation(async () =>
      Response.json({ global: true }, { status: 429 }),
    );
    await due();
    await runDurableObjectAlarm(workshop());
    expect(
      await runInDurableObject(workshop(), (_instance, state) =>
        state.storage.kv.get<number>("discord-hold"),
      ),
    ).toBe(Date.now() + 1000);
  });
  it("acknowledges another channel before checking it, then answers a channel the bot cannot see", async () => {
    outbound.mockImplementation(async (url) =>
      String(url).includes("/webhooks/")
        ? Response.json({ id: nextId() })
        : new Response("{}", { status: 403 }),
    );
    const response = await SELF.fetch(
      await signed(
        interaction({
          data: {
            name: "sharpen-setup",
            options: [{ name: "channel", type: 7, value: nextId() }],
          },
        }),
      ),
    );
    expect(await response.json()).toEqual({ type: 5, data: { flags: 64 } });
    expect(outbound).not.toHaveBeenCalled();
    await due();
    await runDurableObjectAlarm(workshop());
    expect(webhooks()).toHaveLength(1);
    expect(String(webhooks()[0]?.[1]?.body)).toContain(
      "Choose a text channel in this server",
    );
    expect(String(webhooks()[0]?.[1]?.body)).toContain("sharpen:upcoming");
  });
  it("routes a checked channel once across duplicate delivery, concurrent alarms and a restart", async () => {
    const other = nextId();
    const create = creation(3, [{ name: "channel", type: 7, value: other }]);
    const [first, second] = await Promise.all([
      workshop().handle(create),
      workshop().handle(create),
    ]);
    expect(first).toEqual({ type: 5, data: { flags: 64 } });
    expect(second).toEqual(first);
    expect((await workshop().dashboard(admin)).sessions).toHaveLength(0);
    await evictDurableObject(workshop());
    outbound.mockImplementation(async (url, init) =>
      init?.method === "GET" && String(url).endsWith(`/channels/${other}`)
        ? Response.json({ id: other, guild_id: guildId, type: 0 })
        : Response.json({ id: nextId() }),
    );
    await due();
    await Promise.all([
      runDurableObjectAlarm(workshop()),
      runDurableObjectAlarm(workshop()),
    ]);
    await evictDurableObject(workshop());
    await workshop().handle(create);
    await due();
    await runDurableObjectAlarm(workshop());
    const sessions = (await workshop().dashboard(admin)).sessions;
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.channelId).toBe(other);
    expect(
      outbound.mock.calls.filter(([, init]) => init?.method === "GET"),
    ).toHaveLength(1);
    expect(
      webhooks().filter(([, init]) => init?.method === "PATCH"),
    ).toHaveLength(1);
  });
  it("retries the channel check when Discord fails, without routing twice", async () => {
    expectLogs("discord_delivery_retry");
    const other = nextId();
    const create = creation(3, [{ name: "channel", type: 7, value: other }]);
    await workshop().handle(create);
    outbound.mockImplementation(
      async () => new Response("{}", { status: 500 }),
    );
    await due();
    await runDurableObjectAlarm(workshop());
    expect((await workshop().dashboard(admin)).sessions).toHaveLength(0);
    expect(
      await rows<{ attempts: number }>("SELECT attempts FROM replies"),
    ).toEqual([{ attempts: 1 }]);
    outbound.mockImplementation(async (_url, init) =>
      init?.method === "GET"
        ? Response.json({ id: other, guild_id: guildId, type: 0 })
        : Response.json({ id: nextId() }),
    );
    await due();
    await runDurableObjectAlarm(workshop());
    await due();
    await runDurableObjectAlarm(workshop());
    expect((await workshop().dashboard(admin)).sessions).toHaveLength(1);
  });
  it("holds the member, server and equipment syncs during a global rate limit", async () => {
    let syncs = 0;
    await runInDurableObject(workshop(), (instance, state) => {
      (
        instance as unknown as { syncEquipment: () => Promise<void> }
      ).syncEquipment = async () => {
        syncs++;
      };
      state.storage.kv.put("guild-id", guildId);
      state.storage.kv.put("guild-sync", { after: "", next: 0, error: null });
      state.storage.kv.put("member-sync", {
        after: "0",
        count: 0,
        next: 0,
        completedAt: null,
        error: null,
      });
      state.storage.kv.put("discord-hold", Date.now() + 30_000);
      return state.storage.setAlarm(Date.now());
    });
    outbound.mockImplementation(async () => Response.json([]));
    await runDurableObjectAlarm(workshop());
    expect(outbound).not.toHaveBeenCalled();
    expect(syncs).toBe(0);
    expect(
      await runInDurableObject(workshop(), (_instance, state) =>
        state.storage.getAlarm(),
      ),
    ).toBeGreaterThanOrEqual(Date.now() + 30_000);
    vi.setSystemTime(Date.now() + 30_000);
    await runDurableObjectAlarm(workshop());
    expect(
      outbound.mock.calls.some(([url]) => String(url).includes("/@me/guilds")),
    ).toBe(true);
    expect(
      outbound.mock.calls.some(([url]) => String(url).includes("/members?")),
    ).toBe(true);
    expect(syncs).toBe(1);
  });
  it("retires a cancelled session's published post from the delivery scan", async () => {
    const create = creation();
    await workshop().handle(create);
    outbound.mockImplementation(async () => Response.json({ id: nextId() }));
    await due();
    await runDurableObjectAlarm(workshop());
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "cancel-session",
      sessionId: create.id,
    });
    await due();
    await runDurableObjectAlarm(workshop());
    expect(
      await rows<{ published_phase: string }>(
        "SELECT published_phase FROM posts",
      ),
    ).toEqual([{ published_phase: "complete" }]);
    outbound.mockClear();
    await due();
    await runDurableObjectAlarm(workshop());
    expect(outbound).not.toHaveBeenCalled();
  });
  it("dead-letters a first post after repeated failures and keeps a full pin list from stopping the panel", async () => {
    expectLogs(
      "discord_delivery_retry",
      "panel_pin_failed",
      "post_unavailable",
    );
    await registeredHandle(creation());
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec("DELETE FROM replies");
      state.storage.sql.exec("UPDATE posts SET original = NULL");
    });
    outbound.mockImplementation(
      async () => new Response("{}", { status: 503 }),
    );
    for (let attempt = 0; attempt < 25; attempt++) {
      await due();
      await runDurableObjectAlarm(workshop());
    }
    expect(channelPosts()).toHaveLength(20);
    expect(
      await rows<{ active: number; last_error: string }>(
        "SELECT active, last_error FROM posts",
      ),
    ).toEqual([{ active: 0, last_error: expect.stringContaining("Repost") }]);
    outbound.mockReset();
    await workshop().handle(
      interaction({
        data: { name: "sharpen-setup" },
        app_permissions: String(1n << 51n),
        member: {
          user: { id: userId, username: "Operator" },
          roles: [],
          permissions: "32",
        },
      }),
    );
    outbound.mockImplementation(async (url) =>
      String(url).includes("/pins/")
        ? new Response('{"code":30003}', { status: 400 })
        : Response.json({ id: nextId() }),
    );
    await due();
    await runDurableObjectAlarm(workshop());
    expect(
      await rows<{ active: number; pin: number }>(
        "SELECT active, pin FROM posts WHERE kind = 'panel'",
      ),
    ).toEqual([{ active: 1, pin: -1 }]);
  });
  it("retires published completed sessions from the delivery scan", async () => {
    const create = creation();
    await workshop().handle(create);
    outbound.mockImplementation(async () => Response.json({ id: nextId() }));
    await due();
    await runDurableObjectAlarm(workshop());
    const session = (await workshop().dashboard(admin)).sessions[0];
    if (!session) throw new Error("Test session missing");
    vi.setSystemTime(session.startsAt * 1000);
    await runDurableObjectAlarm(workshop());
    vi.setSystemTime(workEndsAt(session) * 1000);
    await runDurableObjectAlarm(workshop());
    outbound.mockClear();
    await runDurableObjectAlarm(workshop());
    expect(outbound).not.toHaveBeenCalled();
    expect(
      await runInDurableObject(workshop(), (_instance, state) =>
        state.storage.getAlarm(),
      ),
    ).toBeNull();
  });
});
