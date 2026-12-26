import { describe, expect, it } from "vitest";
import { gameDay } from "../../../src/core/game-clock";
import { sessionsAhead } from "../../../src/session-state";
import {
  byMonth,
  cancels,
  changedSession,
  matching,
  nextSession,
  pegs,
  sharpened,
  split,
  toGo,
  wanted,
} from "./session-facts";
import type { Session } from "./session-status";

const zone = "America/Los_Angeles";
const at = (iso: string) => Date.parse(iso) / 1000;
const now = at("2026-12-18T04:30:00Z");
const pair = (slot: number, more: object = {}) => ({
  slot,
  user_id: String(slot),
  name: `Player ${slot}`,
  hollow_id: "radius-1_2",
  completed_at: null,
  ...more,
});
const session = (id: string, iso: string, more: object = {}) =>
  ({
    id,
    description: `Session ${id}`,
    startsAt: at(iso),
    capacity: 4,
    slotMinutes: 5,
    channelId: "c",
    messageId: null,
    reservations: [],
    unreservedWork: [],
    ...more,
  }) as unknown as Session;

const tonight = session("a", "2026-12-18T04:45:00Z", {
  reservations: [
    pair(0, { completed_at: 1 }),
    pair(1, { completed_at: 1, outcome: "not-sharpened" }),
    pair(2),
    pair(5, { hollow_id: "radius-5_8" }),
  ],
});
const later = session("b", "2026-12-20T03:00:00Z", { seriesId: "s" });
const last = session("c", "2027-01-03T03:00:00Z", {
  seriesId: "s",
  reservations: [pair(0)],
});
const old = session("d", "2026-11-20T03:00:00Z");
const older = session("e", "2025-12-20T03:00:00Z");

describe("sessions", () => {
  it("puts what is ahead first and what is behind last first", () => {
    const { ahead, past } = split([last, older, tonight, old, later], now);
    expect(ahead.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(past.map((item) => item.id)).toEqual(["d", "e"]);
    expect(byMonth(past, now, zone).map((group) => group.name)).toEqual([
      "November",
      "December 2025",
    ]);
  });

  it("takes the first session with a pair still to do", () => {
    expect(nextSession([later, last])?.id).toBe("c");
    expect(nextSession([{ ...tonight, cancelled: true }, later])?.id).toBe("b");
    expect(nextSession([])).toBeUndefined();
  });

  it("never counts a reservation or a pair not sharpened as sharpened", () => {
    expect(sharpened(tonight)).toBe(1);
    expect(toGo(tonight)).toBe(2);
    expect(wanted(tonight)).toEqual([
      { id: "radius-1_2", pairs: 2 },
      { id: "radius-5_8", pairs: 1 },
    ]);
  });

  it("keeps a booking that stands past the last slot", () => {
    const rack = pegs(tonight);
    expect(rack).toHaveLength(6);
    expect(rack[1]?.startsAt).toBe(tonight.startsAt + 300);
    expect(rack[4]?.booking).toBeUndefined();
    expect(rack[5]?.booking?.user_id).toBe("5");
  });

  it("names the day in the server's zone", () => {
    expect(gameDay(tonight.startsAt, now, zone)).toBe("Tonight");
    expect(gameDay(at("2026-12-18T20:00:00Z"), now, zone)).toBe("Tomorrow");
    expect(gameDay(later.startsAt, now, zone)).toBe("Sat Dec 19");
    expect(gameDay(last.startsAt, now, zone)).toBe("Sat Jan 2");
    // Only a day 300 days or more away says its year.
    expect(gameDay(at("2027-10-16T19:00:00Z"), now, zone)).toBe(
      "Sat Oct 16, 2027",
    );
  });

  it("finds a session by name, day and channel", () => {
    const channels = [{ id: "c", name: "sharpening" }] as never;
    const find = (term: string) =>
      matching([tonight, later], term, zone, channels).map((item) => item.id);
    expect(find("session b")).toEqual(["b"]);
    expect(find("dec 19")).toEqual(["b"]);
    expect(find("#sharp")).toEqual(["a", "b"]);
    expect(find("zzz")).toEqual([]);
  });

  it("counts whom a cancellation reaches", () => {
    const all = [tonight, later, last];
    expect(cancels(later, all, false, now)).toEqual({
      sessions: 1,
      bookings: 0,
    });
    expect(cancels(later, all, true, now)).toEqual({
      sessions: 2,
      bookings: 1,
    });
  });

  it("notices a session that changed under an open question", () => {
    const facts = { channels: [], zone, now };
    const change = { kind: "cancel" as const, session: later };
    expect(changedSession(undefined, undefined, facts)).toBe(false);
    expect(changedSession(change, later, facts)).toBe(false);
    expect(changedSession(change, { ...later, capacity: 9 }, facts)).toBe(true);
    expect(changedSession(change, { ...later, cancelled: true }, facts)).toBe(
      true,
    );
    expect(
      changedSession(
        { kind: "edit", session: later },
        { ...later, capacity: 9 },
        facts,
      ),
    ).toBe(false);
  });
});

describe("sessionsAhead", () => {
  it("counts what is running or still to come, not what is over or cancelled", () => {
    const running = session("running", "2026-12-18T04:20:00Z");
    const later = session("later", "2026-12-20T04:00:00Z");
    const over = session("over", "2026-12-16T04:00:00Z");
    const off = session("off", "2026-12-21T04:00:00Z", { cancelled: true });
    expect(sessionsAhead([running, later, over, off], now)).toBe(2);
    expect(sessionsAhead([over, off], now)).toBe(0);
  });
});
