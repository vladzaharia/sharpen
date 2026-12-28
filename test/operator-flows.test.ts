import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { Workshop } from "../src/workshop";
import {
  action,
  admin,
  creation,
  guildId,
  nextId,
  registeredHandle,
  userId,
  verifyPosted,
  workshop,
} from "./helpers";
import { outbound } from "./setup";

const attempt = (run: (instance: Workshop) => Promise<unknown>) =>
  runInDurableObject(workshop(), async (instance) => {
    try {
      await run(instance);
      return "";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  });
const completion = (payload: Record<string, unknown>) => ({
  requestId: crypto.randomUUID(),
  action: "profile-complete",
  profileId: "100000000000000004",
  slot: 0,
  ...payload,
});
const complete = (payload: Record<string, unknown>) =>
  workshop().profileMutation(admin, completion(payload));
const tryComplete = (payload: Record<string, unknown>) =>
  attempt((i) => i.profileMutation(admin, completion(payload)));
async function booked() {
  const session = creation();
  await registeredHandle(session);
  await registeredHandle(action(session.id, "book"));
  return session;
}
const grant = (perms: bigint) =>
  outbound.mockImplementation(async (input, init) => {
    const url = String(input);
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    if (url.includes("/members/")) return Response.json({ roles: [] });
    if (url.endsWith("/roles"))
      return Response.json([{ id: guildId, permissions: String(perms) }]);
    return Response.json({ guild_id: guildId, permission_overwrites: [] });
  });
const sendOnly = (1n << 10n) | (1n << 11n);
const sql = <T>(query: string, ...values: unknown[]) =>
  runInDurableObject(workshop(), (_i, s) =>
    s.storage.sql.exec(query, ...values).toArray(),
  ) as Promise<T[]>;
const usageRows = () =>
  runInDurableObject(workshop(), (_i, s) =>
    s.storage.sql.exec("SELECT id FROM usage_log").toArray(),
  );

describe("operator flows", () => {
  it("records a no-show from the scanner without hollows or ring usage, then corrects it", async () => {
    const session = await booked();
    await complete({ sessionId: session.id, pairs: 0 });
    let row = (await workshop().dashboard(admin)).sessions[0]?.reservations[0];
    expect(row).toMatchObject({ outcome: "not-sharpened", actual_pairs: 0 });
    expect(await usageRows()).toHaveLength(0);
    expect(
      await tryComplete({
        sessionId: session.id,
        hollow: "radius-1_2",
        cyclesPerBlade: 10,
      }),
    ).toContain("already recorded");
    await complete({
      sessionId: session.id,
      hollow: "radius-1_2",
      cyclesPerBlade: 4,
      correct: true,
    });
    row = (await workshop().dashboard(admin)).sessions[0]?.reservations[0];
    expect(row).toMatchObject({ outcome: "sharpened", actual_pairs: 1 });
    expect(await usageRows()).toHaveLength(1);
  });
  it("completes without confirming both hollows", async () => {
    const session = await booked();
    await complete({
      sessionId: session.id,
      hollow: "radius-1_2",
      cyclesPerBlade: 4,
    });
    expect(
      (await workshop().dashboard(admin)).sessions[0]?.reservations[0],
    ).toMatchObject({ outcome: "sharpened" });
  });
  it("counts concurrent completion of one reservation once and rejects the second", async () => {
    const session = await booked();
    const results = await Promise.all(
      [1, 2].map(() =>
        tryComplete({
          sessionId: session.id,
          hollow: "radius-1_2",
          cyclesPerBlade: 4,
        }),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await usageRows()).toHaveLength(1);
  });
  it("lists walk-ups in the event roster", async () => {
    const session = creation();
    await registeredHandle(session);
    await workshop().profileMutation(admin, {
      requestId: crypto.randomUUID(),
      action: "profile-sharpen",
      profileId: "100000000000000004",
      eventId: session.id,
      hollow: "radius-1_2",
      cyclesPerBlade: 10,
      hollowChangeConfirmed: true,
    });
    const roster = await workshop().eventRoster(admin, session.id);
    expect(roster.reservations).toHaveLength(0);
    expect(roster.walkups).toMatchObject([
      { user_id: "100000000000000004", hollow_id: "radius-1_2" },
    ]);
  });
  it("schedules to the default channel when none is chosen", async () => {
    await workshop().mutate(
      admin,
      guildId,
      {
        requestId: crypto.randomUUID(),
        action: "settings",
        settings: { announcementChannelId: "100000000000000099" },
      },
      ["100000000000000099"],
    );
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "schedule",
      sessions: [
        { date: "2030-01-08", time: "18:00", description: "Game", slots: 3 },
      ],
    });
    expect((await workshop().dashboard(admin)).sessions[0]).toMatchObject({
      channelId: "100000000000000099",
    });
  });
  it("resolves a hollow request", async () => {
    await runInDurableObject(workshop(), (_i, s) =>
      s.storage.sql.exec(
        "INSERT INTO requests VALUES ('100000000000000004','radius-3_8','n',1)",
      ),
    );
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "request-resolve",
      userId: "100000000000000004",
      hollow: "radius-3_8",
    });
    expect((await workshop().dashboard(admin)).requests).toHaveLength(0);
  });
  it("refuses the booking panel without Send and Pin permissions", async () => {
    const channel = "100000000000000050";
    const reply = (perms: string) =>
      outbound.mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes("/members/")) return Response.json({ roles: [] });
        if (url.endsWith("/roles"))
          return Response.json([{ id: guildId, permissions: perms }]);
        return Response.json({ guild_id: guildId, permission_overwrites: [] });
      });
    reply(String(1n << 11n));
    expect(
      await attempt((i) =>
        i.mutate(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "panel",
          channelId: channel,
        }),
      ),
    ).toContain("Pin Messages");
    expect((await workshop().dashboard(admin)).panels).toHaveLength(0);
    reply(String((1n << 11n) | (1n << 10n) | (1n << 51n)));
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "panel",
      channelId: channel,
    });
    expect((await workshop().dashboard(admin)).panels).toHaveLength(1);
  });
  it("changes channel and reposts a failed announcement", async () => {
    const session = creation();
    await registeredHandle(session);
    await runInDurableObject(workshop(), (_i, s) =>
      s.storage.sql.exec(
        "UPDATE posts SET active=0, last_error='Discord denied access to the channel.' WHERE id=?",
        session.id,
      ),
    );
    expect((await workshop().dashboard(admin)).sessions[0]).toMatchObject({
      deliveryError: "Discord denied access to the channel.",
    });
    const other = nextId();
    grant(sendOnly);
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "post-channel",
      sessionId: session.id,
      channelId: other,
    });
    const after = (await workshop().dashboard(admin)).sessions[0];
    expect(after).toMatchObject({
      channelId: other,
      deliveryActive: 1,
      deliveryError: null,
    });
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "post-repost",
      sessionId: session.id,
    });
  });
  it("keeps the scheduled time when the channel changes before the post is due", async () => {
    const session = creation();
    await registeredHandle(session);
    const later = Date.now() + 5 * 86400_000;
    await sql(
      "UPDATE posts SET message_id=NULL, publish_at=?, next_attempt=? WHERE id=?",
      later,
      later,
      session.id,
    );
    grant(sendOnly);
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "post-channel",
      sessionId: session.id,
      channelId: nextId(),
    });
    expect(
      await sql(
        "SELECT publish_at, next_attempt FROM posts WHERE id=?",
        session.id,
      ),
    ).toMatchObject([{ publish_at: later, next_attempt: later }]);
  });
  it("refuses a channel the bot cannot send in, but replays a recorded change", async () => {
    const session = creation();
    await registeredHandle(session);
    await sql("UPDATE posts SET message_id=NULL WHERE id=?", session.id);
    const change = {
      requestId: crypto.randomUUID(),
      action: "post-channel",
      sessionId: session.id,
      channelId: nextId(),
    };
    grant(1n << 10n);
    expect(await attempt((i) => i.mutate(admin, guildId, change))).toContain(
      "Send Messages",
    );
    grant(sendOnly);
    await workshop().mutate(admin, guildId, change);
    outbound.mockRejectedValue(new Error("offline"));
    await workshop().mutate(admin, guildId, change);
  });
  it("offers repost for a post that went out and was later lost, and removes the old copy", async () => {
    const session = creation();
    await registeredHandle(session);
    await sql(
      "UPDATE posts SET message_id='100000000000000555', active=0, last_error='Announcement was deleted.' WHERE id=?",
      session.id,
    );
    await runInDurableObject(workshop(), (_i, state) =>
      verifyPosted(state.storage),
    );
    expect((await workshop().dashboard(admin)).sessions[0]).toMatchObject({
      messageId: null,
      deliveryActive: 0,
      deliveryError: "Announcement was deleted.",
    });
    grant(sendOnly);
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "post-repost",
      sessionId: session.id,
    });
    expect(
      outbound.mock.calls.some(
        ([url, init]) =>
          init?.method === "DELETE" &&
          String(url).endsWith("/messages/100000000000000555"),
      ),
    ).toBe(true);
    expect(
      await sql(
        "SELECT active, last_error, message_id FROM posts WHERE id=?",
        session.id,
      ),
    ).toMatchObject([{ active: 1, last_error: null, message_id: null }]);
  });
  it("refuses a repost while a post is still retrying", async () => {
    const session = creation();
    await registeredHandle(session);
    await sql(
      "UPDATE posts SET message_id=NULL, attempts=2, last_error='Discord returned 500.' WHERE id=?",
      session.id,
    );
    expect(
      await attempt((i) =>
        i.mutate(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "post-repost",
          sessionId: session.id,
        }),
      ),
    ).toContain("still retrying");
  });
  it("tells the player differently when a request is resolved or dismissed", async () => {
    const [a, b] = ["100000000000000004", "100000000000000005"];
    await sql(
      "INSERT INTO requests VALUES (?, 'radius-3_8', 'n', 1), (?, 'radius-3_8', 'n', 2)",
      a,
      b,
    );
    for (const [userId, outcome] of [
      [a, "resolved"],
      [b, "dismissed"],
    ])
      await workshop().mutate(admin, guildId, {
        requestId: crypto.randomUUID(),
        action: "request-resolve",
        outcome,
        userId,
        hollow: "radius-3_8",
      });
    const notices = await sql<{ id: string; user_id: string; message: string }>(
      "SELECT id, user_id, message FROM notices WHERE id LIKE 'request-%' ORDER BY id",
    );
    expect(notices.map((n) => [n.user_id, n.id.split(":")[0]])).toEqual([
      [b, "request-dismissed"],
      [a, "request-resolved"],
    ]);
    expect(notices[0]?.message).toContain("was dismissed");
    expect(notices[0]?.message).toContain("Browse hollows");
    expect(notices[0]?.message).toContain("Request a hollow");
    expect(notices[0]?.message).toContain(`sharpen:dm:${guildId}:-:request`);
    expect(notices[0]?.message).not.toContain("Open dashboard");
    expect(notices[0]?.message).not.toContain("/dashboard");
    expect(notices[1]?.message).toContain("is done");
    // No session is open for booking: the way to the others stands for a slot.
    expect(notices[1]?.message).toContain("Other sessions");
    expect(
      await attempt((i) =>
        i.mutate(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "request-resolve",
          userId: a,
          hollow: "radius-3_8",
        }),
      ),
    ).toContain("Request not found");
  });
  it("sends a dismissal’s reason to the player, and refuses one it cannot send", async () => {
    const ids = ["4", "5", "6"].map((n) => `10000000000000000${n}`);
    const [a, b, c] = ids as [string, string, string];
    await sql(
      "INSERT INTO requests VALUES (?, 'radius-3_8', 'n', 1), (?, 'radius-3_8', 'n', 2), (?, 'radius-3_8', 'n', 3)",
      a,
      b,
      c,
    );
    const press = (userId: string, outcome: string, reason?: unknown) =>
      attempt((i) =>
        i.mutate(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "request-resolve",
          hollow: "radius-3_8",
          userId,
          outcome,
          reason,
        }),
      );
    const told = async (userId: string) =>
      (
        await sql<{ message: string }>(
          "SELECT message FROM notices WHERE id LIKE 'request-%' AND user_id = ?",
          userId,
        )
      )[0]?.message;
    const long = await runInDurableObject(workshop(), async (i) => {
      try {
        await i.mutate(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "request-resolve",
          hollow: "radius-3_8",
          userId: a,
          outcome: "dismissed",
          reason: "x".repeat(201),
        });
      } catch (error) {
        return (error as { field?: string }).field;
      }
    });
    expect(long).toBe("reason");
    expect(await press(a, "dismissed", 7)).toContain("in words");
    expect(await sql("SELECT user_id FROM requests")).toHaveLength(3);
    await press(a, "dismissed", "  No stone for it  ");
    expect(await told(a)).toContain("No stone for it");
    await press(b, "dismissed", "   ");
    expect(await told(b)).toContain("was dismissed");
    await press(c, "resolved", "Left out");
    expect(await told(c)).not.toContain("Left out");
  });
  it("answers only the requests that were shown, once, with one message each", async () => {
    const [a, b, left, late] = ["4", "5", "6", "7"].map(
      (n) => `10000000000000000${n}`,
    ) as [string, string, string, string];
    await sql(
      "INSERT INTO requests VALUES (?, 'radius-3_8', 'n', 1), (?, 'radius-3_8', 'n', 2), (?, 'radius-3_8', 'n', 3), (?, 'radius-3_8', 'n', 9)",
      a,
      b,
      left,
      late,
    );
    await sql(
      "INSERT INTO members (id, name, left_at) VALUES (?, 'Gone', 1) ON CONFLICT(id) DO UPDATE SET left_at = 1",
      left,
    );
    const press = {
      requestId: crypto.randomUUID(),
      action: "request-resolve",
      hollow: "radius-3_8",
      asked: [
        { userId: a, createdAt: 1 },
        { userId: b, createdAt: 2 },
        { userId: left, createdAt: 3 },
        // Made again since it was shown.
        { userId: late, createdAt: 4 },
      ],
    };
    const player = { ...admin, id: a, permissions: "0" };
    expect(
      await attempt((i) => i.mutate(player, guildId, { ...press })),
    ).not.toBe("");
    const second = { ...press, requestId: crypto.randomUUID() };
    const both = await Promise.all(
      [press, second].map((one) =>
        attempt((i) => i.mutate(admin, guildId, one)),
      ),
    );
    expect(both.filter(Boolean)).toEqual(["The request changed."]);
    await attempt((i) => i.mutate(admin, guildId, press));
    expect(
      await sql<{ user_id: string }>("SELECT user_id FROM requests"),
    ).toEqual([{ user_id: late }]);
    expect(
      await sql<{ user_id: string }>(
        "SELECT user_id FROM notices WHERE id LIKE 'request-%' ORDER BY user_id",
      ),
    ).toEqual([{ user_id: a }, { user_id: b }]);
  });
  it("corrects a sharpened outcome to not sharpened, reversing ring usage once", async () => {
    const session = await booked();
    await complete({
      sessionId: session.id,
      hollow: "radius-1_2",
      cyclesPerBlade: 4,
    });
    const ring = async () =>
      (await workshop().dashboard(admin)).hollows.find(
        (h) => h.id === "radius-1_2",
      );
    expect(await ring()).toMatchObject({
      uses: 1,
      ring_uses: 1,
      cycles_used: 8,
    });
    const correction = {
      sessionId: session.id,
      pairs: 0,
      correct: true,
      requestId: crypto.randomUUID(),
    };
    await complete(correction);
    expect(await ring()).toMatchObject({
      uses: 0,
      ring_uses: 0,
      cycles_used: 0,
    });
    expect(await usageRows()).toHaveLength(0);
    expect(
      (await workshop().dashboard(admin)).sessions[0]?.reservations[0],
    ).toMatchObject({ outcome: "not-sharpened", actual_pairs: 0 });
    // The same request again is a replay; a new one is refused.
    await complete(correction);
    expect(
      await tryComplete({ ...correction, requestId: crypto.randomUUID() }),
    ).toContain("already recorded");
    expect(await ring()).toMatchObject({
      uses: 0,
      ring_uses: 0,
      cycles_used: 0,
    });
    // And it can be sharpened again, counting once.
    await complete({
      sessionId: session.id,
      hollow: "radius-1_2",
      cyclesPerBlade: 4,
      correct: true,
    });
    expect(await ring()).toMatchObject({
      uses: 1,
      ring_uses: 1,
      cycles_used: 8,
    });
  });
  it("restores the player's previous recorded hollow when a sharpened outcome is corrected", async () => {
    const hollowOf = async () =>
      (
        await sql<{ current_hollow: string | null }>(
          "SELECT current_hollow FROM profiles WHERE discord_id='100000000000000004'",
        )
      )[0]?.current_hollow;
    const session = await booked();
    await sql(
      "UPDATE profiles SET current_hollow='radius-3_8' WHERE discord_id='100000000000000004'",
    );
    await complete({
      sessionId: session.id,
      hollow: "radius-1_2",
      cyclesPerBlade: 10,
      hollowChangeConfirmed: true,
    });
    expect(await hollowOf()).toBe("radius-1_2");
    await complete({ sessionId: session.id, pairs: 0, correct: true });
    expect(await hollowOf()).toBe("radius-3_8");
    // A later change to the profile is not overwritten by a correction.
    await complete({
      sessionId: session.id,
      hollow: "radius-1_2",
      cyclesPerBlade: 10,
      hollowChangeConfirmed: true,
      correct: true,
    });
    expect(await hollowOf()).toBe("radius-1_2");
    await sql(
      "UPDATE profiles SET current_hollow='radius-5_8' WHERE discord_id='100000000000000004'",
    );
    await complete({ sessionId: session.id, pairs: 0, correct: true });
    expect(await hollowOf()).toBe("radius-5_8");
  });
  it("completes once when the dashboard and the scanner race, and tells the second caller", async () => {
    const session = await booked();
    const results = await Promise.all([
      attempt((i) =>
        i.mutate(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "complete",
          sessionId: session.id,
          slot: 0,
          profileId: userId,
          actualHollow: "radius-1_2",
          cyclesPerBlade: 4,
        }),
      ),
      tryComplete({
        sessionId: session.id,
        hollow: "fire-3_8",
        cyclesPerBlade: 10,
        hollowChangeConfirmed: true,
      }),
    ]);
    expect(results.filter(Boolean)).toEqual([
      "This reservation is already recorded.",
    ]);
    expect(await usageRows()).toHaveLength(1);
  });
  it("records a no-show even when the equipment pool changed", async () => {
    const session = await booked();
    await complete({ sessionId: session.id, pairs: 0, equipmentEpoch: 999 });
    expect(
      (await workshop().dashboard(admin)).sessions[0]?.reservations[0],
    ).toMatchObject({ outcome: "not-sharpened" });
  });
  it("lists only live panels and failed ones", async () => {
    await sql(
      "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, active) VALUES ('panel:1','panel','1',0,0,0,0), ('panel:2','panel','2',0,0,0,1)",
    );
    expect((await workshop().dashboard(admin)).panels.map((p) => p.id)).toEqual(
      ["panel:2"],
    );
  });
});
