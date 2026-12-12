import { describe, expect, it } from "vitest";
import { nextRinkDay, sessionStamp, sessionWhen } from "./session-clock";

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
  it("uses the rink's calendar midnight on short and long days", () => {
    expect(nextRinkDay(seconds("2026-03-08T00:00:00-08:00"))).toBe(
      seconds("2026-03-09T00:00:00-07:00"),
    );
    expect(
      nextRinkDay(seconds("2026-11-01T00:00:00-04:00"), "America/New_York"),
    ).toBe(seconds("2026-11-02T00:00:00-05:00"));
  });
});
