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
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { announcementChannelId: "100000000000000099" },
    });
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
  it("refuses the service panel without Send and Pin permissions", async () => {
    const channel = "100000000000000050";
    const reply = (perms: string) =>
      outbound.mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes("/members/")) return Response.json({ roles: [] });
        if (url.endsWith("/roles"))
          return Response.json([{ id: guildId, permissions: perms }]);
        return Response.json({ permission_overwrites: [] });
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
});
