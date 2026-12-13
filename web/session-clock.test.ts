import { describe, expect, it } from "vitest";
import {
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
      "Today · 11:45\u00a0AM–12:15\u00a0PM",
    );
    expect(sessionWhen({ ...slots, startsAt: midnight }, midnight)).toBe(
      "Tonight · 11:45\u00a0PM–12:15\u00a0AM",
    );
    expect(sessionWhen({ startsAt: midnight }, midnight)).toBe(
      "Tonight · 11:45\u00a0PM PST",
    );
  });
  it("shows the rink day once and uses the same time in the hero and rows", () => {
    const start = seconds("2026-12-19T02:00:00Z");
    const stamp = sessionStamp(start);
    expect(stamp).toEqual({
      month: "Dec",
      date: 18,
      time: "Fri · 6\u00a0PM PST",
    });
    expect(sessionWhen({ startsAt: start }, start - 86400)).toBe(
      "Tomorrow · 6\u00a0PM PST",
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
      expect(
        sessionClockTime([], pressAt - 1, undefined, sample, "seconds"),
      ).toEqual({
        now: cutoff - 0.001,
        wakeAtMs: pressAt,
      });
      expect(
        sessionClockTime([], receivedAtMs - 1000, undefined, sample, "seconds"),
      ).toEqual({
        now: serverSeconds,
        wakeAtMs: receivedAtMs + 1000,
      });
    },
  );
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
