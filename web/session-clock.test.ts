import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { clockAfterRead } from "./server-clock";
import {
  clockForRead,
  nextRinkDay,
  serverNowMs,
  sessionClockTime,
  sessionStamp,
  sessionWhen,
  withServerClock,
} from "./session-clock";

const seconds = (iso: string) => Date.parse(iso) / 1000;

describe("Rink session clock", () => {
  it("keeps AM and PM on a noon or midnight crossing, excluding the work grace period", () => {
    const noon = seconds("2026-12-12T11:45:00-08:00");
    const midnight = seconds("2026-12-12T23:45:00-08:00");
    const slots = { capacity: 6, slotMinutes: 5 };
    expect(sessionWhen({ ...slots, startsAt: noon }, noon)).toBe(
      "Today, 11:45\u00a0AM–12:15\u00a0PM PT",
    );
    expect(sessionWhen({ ...slots, startsAt: midnight }, midnight)).toBe(
      "Tonight, 11:45\u00a0PM–12:15\u00a0AM PT",
    );
    expect(sessionWhen({ startsAt: midnight }, midnight)).toBe(
      "Tonight, 11:45\u00a0PM PT",
    );
  });
  it("shows the rink day once and uses the same time in the hero and rows", () => {
    const start = seconds("2026-12-19T02:00:00Z");
    const stamp = sessionStamp(start);
    expect(stamp).toEqual({
      weekday: "Fri",
      date: 18,
      time: "6:00\u00a0PM PT",
    });
    expect(sessionWhen({ startsAt: start }, start - 86400)).toBe(
      "Tomorrow, 6:00\u00a0PM PT",
    );
  });
  it("keeps a server wait anchored through local edits with a device an hour ahead", () => {
    const serverSeconds = seconds("2026-12-12T10:00:00-05:00");
    const receivedAtMs = (serverSeconds + 3600) * 1000;
    const sample = { serverSeconds, receivedAtMs };
    const startsAt = serverSeconds + 900;
    const items = [
      { startsAt },
      { startsAt: serverSeconds + 120, cancelled: true },
    ];
    expect(
      sessionClockTime(items, receivedAtMs - 5000, "America/Toronto", sample),
    ).toEqual({ now: serverSeconds, wakeAtMs: receivedAtMs + 900000 });
    expect(
      sessionClockTime(items, receivedAtMs + 899000, "America/Toronto", sample),
    ).toEqual({ now: startsAt - 1, wakeAtMs: receivedAtMs + 900000 });
    expect(
      sessionClockTime(items, receivedAtMs + 900000, "America/Toronto", sample)
        .now,
    ).toBe(startsAt);
    const reply = withServerClock({ now: serverSeconds, linked: false });
    const edit = { ...reply, linked: true };
    const after = sessionClockTime(
      items,
      reply.serverClock.receivedAtMs + 300000,
      undefined,
      edit.serverClock,
    );
    expect(after.now).toBe(serverSeconds + 300);
    expect(after.wakeAtMs).toBe(reply.serverClock.receivedAtMs + 900000);
  });
  it.each([-3600, 0, 3600])(
    "uses the same second for a countdown and a press with a device offset of %i s",
    (offset) => {
      const serverSeconds = seconds("2030-01-03T04:52:00Z");
      const receivedAtMs = (serverSeconds + offset) * 1000 + 812;
      const sample = { serverSeconds, receivedAtMs };
      const cutoff = serverSeconds + 8 * 60;
      const pressAt = receivedAtMs + 8 * 60_000;
      expect(serverNowMs(sample, pressAt - 1)).toBe(cutoff * 1000 - 1);
      expect(serverNowMs(sample, pressAt)).toBe(cutoff * 1000);
      expect(sessionClockTime([], pressAt - 1, undefined, sample, 1)).toEqual({
        now: cutoff - 0.001,
        wakeAtMs: pressAt,
      });
      expect(
        sessionClockTime([], receivedAtMs - 1000, undefined, sample, 1),
      ).toEqual({
        now: serverSeconds,
        wakeAtMs: receivedAtMs + 1000,
      });
    },
  );
  it.each([-3600, 0, 3600])(
    "keeps a delayed poll from reopening an ask on a device offset by %i s",
    (skew) => {
      const cutoff = seconds("2030-01-03T05:00:00Z");
      const local = (at: number) => (at + skew) * 1000;
      const previous = {
        serverSeconds: cutoff - 480,
        receivedAtMs: local(cutoff - 480),
      };
      const sent = local(cutoff - 5);
      const arrived = local(cutoff + 1);
      const read = clockAfterRead(cutoff - 5, sent, arrived, previous);
      expect(serverNowMs(read, arrived)).toBe((cutoff + 1) * 1000);
      expect(clockAfterRead(undefined, sent, arrived, read)).toBe(previous);
      // A fresh server time outside that request's window takes over.
      const corrected = clockAfterRead(
        cutoff + 3,
        (cutoff + 3) * 1000,
        (cutoff + 3) * 1000,
        read,
      );
      expect(serverNowMs(corrected, (cutoff + 8) * 1000)).toBe(
        (cutoff + 8) * 1000,
      );
      const resumed = clockAfterRead(cutoff + 60, sent, arrived, previous);
      expect(serverNowMs(resumed, arrived)).toBe((cutoff + 60) * 1000);
    },
  );
  it("never borrows an earlier clock from another club, game, viewer or cleared session", () => {
    const client = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity } },
    });
    const stamp = (club: string, game: string) =>
      clockForRead({ client, queryKey: ["workshop", club, "game", game] });
    const data = { now: 100, viewer: { discordId: "captain" } };
    vi.useFakeTimers();
    try {
      vi.setSystemTime(100_000);
      const cached = stamp("one", "game-a")(data);
      client.setQueryData(["workshop", "one", "game", "game-a"], cached);
      const same = stamp("one", "game-a");
      const otherClub = stamp("two", "game-a");
      const otherGame = stamp("one", "game-b");
      vi.setSystemTime(106_000);
      const fresh = { serverSeconds: 100, receivedAtMs: 106_000 };
      expect(same(data).serverClock).toEqual(cached.serverClock);
      expect(otherClub(data).serverClock).toEqual(fresh);
      expect(otherGame(data).serverClock).toEqual(fresh);
      expect(
        same({ ...data, viewer: { discordId: "alternate" } }).serverClock,
      ).toEqual(fresh);
      client.clear();
      expect(same(data).serverClock).toEqual(fresh);
    } finally {
      client.clear();
      vi.useRealTimers();
    }
  });
  it("wakes at server midnight, or earlier at a minute or game boundary", () => {
    const zone = "America/New_York";
    const serverSeconds = seconds("2026-11-01T23:58:45-05:00");
    const receivedAtMs = (serverSeconds - 7200) * 1000 + 125;
    const sample = { serverSeconds, receivedAtMs };
    expect(sessionClockTime([], receivedAtMs, zone, sample).wakeAtMs).toBe(
      receivedAtMs + 75000,
    );
    expect(
      sessionClockTime([], receivedAtMs, zone, sample, true).wakeAtMs,
    ).toBe(receivedAtMs + 15000);
    expect(
      sessionClockTime(
        [{ startsAt: serverSeconds + 7 }],
        receivedAtMs,
        zone,
        sample,
        true,
      ).wakeAtMs,
    ).toBe(receivedAtMs + 7000);
    expect(
      sessionClockTime([], receivedAtMs + 75000, zone, sample).wakeAtMs,
    ).toBe(receivedAtMs + 75000 + 86400000);
  });
  it("uses the rink's calendar midnight on short and long days", () => {
    expect(nextRinkDay(seconds("2026-03-08T00:00:00-08:00"))).toBe(
      seconds("2026-03-09T00:00:00-07:00"),
    );
    expect(
      nextRinkDay(seconds("2026-11-01T00:00:00-04:00"), "America/New_York"),
    ).toBe(seconds("2026-11-02T00:00:00-05:00"));
  });
});
