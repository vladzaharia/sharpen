import { runInDurableObject } from "cloudflare:test";
import { vi } from "vitest";
import { INITIAL_HOLLOWS } from "../../src/hollows";
import type { SessionConfig } from "../../src/model";
import { admin, channelId, namespace, nextId } from "../helpers";
import { guideMessage } from "./guide-message";

// Give each example a different recipient. Read the real notices enqueued
// by the Workshop before delivery, while the session is open and after it.
export async function sharpeningNotices() {
  const guildId = nextId();
  const session: SessionConfig = {
    id: "before-game",
    guildId,
    channelId,
    creatorId: admin.id,
    description: "Ice Owls sharpening",
    startsAt: Date.parse("2026-12-17T20:00:00-08:00") / 1000,
    capacity: 8,
    slotMinutes: 5,
    priorityRoleId: null,
    publicAt: null,
  };
  const clock = Date.now();
  try {
    vi.setSystemTime((session.startsAt - 86400) * 1000);
    return await runInDurableObject(
      namespace().getByName(guildId),
      async (host, { storage }) => {
        const { sql } = storage;
        // These sessions are historical. The runtime can fire a past-due alarm
        // while we read the notices, outside Vitest’s simulated clock.
        vi.spyOn(storage, "setAlarm").mockResolvedValue(undefined);
        const change = (payload: Record<string, unknown>) =>
          host.mutate(admin, guildId, {
            requestId: crypto.randomUUID(),
            ...payload,
          });
        const notice = (id: string) => {
          const { message } = sql
            .exec<{ message: string }>(
              "SELECT message FROM notices WHERE user_id = ?",
              id,
            )
            .one();
          return guideMessage(JSON.parse(message), Date.now() / 1000, {
            [admin.id]: "Hollander",
          });
        };
        sql.exec(
          "INSERT INTO sessions (id, config) VALUES (?, ?)",
          session.id,
          JSON.stringify(session),
        );
        sql.exec(
          "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt) VALUES (?, 'session', ?, ?, 0, 0, 0)",
          session.id,
          channelId,
          nextId(),
        );
        const request = (hollow: string) => {
          const id = nextId();
          sql.exec(
            "INSERT INTO requests (user_id, hollow_id, note, created_at) VALUES (?, ?, '', ?)",
            id,
            hollow,
            Date.now(),
          );
          return id;
        };
        const waiting = request("radius-3_8");
        await change({
          action: "inventory",
          ids: [...INITIAL_HOLLOWS, "radius-3_8"],
        });
        const hollowAvailable = notice(waiting);
        const resolve = async (
          hollow: string,
          outcome: "resolved" | "dismissed",
        ) => {
          const userId = request(hollow);
          await change({ action: "request-resolve", userId, hollow, outcome });
          return notice(userId);
        };
        const requestDone = await resolve("radius-7_16", "resolved");
        const requestDismissed = await resolve("fire-5_8", "dismissed");

        const reserve = async (slot: number, name: string) => {
          const userId = nextId();
          await host.profile({ id: userId, name, roles: [], permissions: "0" });
          sql.exec(
            "INSERT INTO reservations (session_id, slot, user_id, hollow_id) VALUES (?, ?, ?, 'radius-1_2')",
            session.id,
            slot,
            userId,
          );
          return userId;
        };
        const braden = await reserve(0, "Braden");
        const dunlop = await reserve(1, "Dunlop");
        vi.setSystemTime((session.startsAt + 600) * 1000);
        for (const [slot, profileId, pairs] of [
          [0, braden, 1],
          [1, dunlop, 0],
        ])
          await change({
            action: "complete",
            sessionId: session.id,
            slot,
            profileId,
            pairs,
            cyclesPerBlade: 4,
          });
        return {
          hollowAvailable,
          sharpened: notice(braden),
          notSharpened: notice(dunlop),
          requestDone,
          requestDismissed,
        };
      },
    );
  } finally {
    vi.setSystemTime(clock);
  }
}
