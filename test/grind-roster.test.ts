import { describe, expect, it } from "vitest";
import { reservationArrival } from "../src/session-state";
import { matchingSkates } from "../web/apps/sharpening/roster";

function booking(number: string, slot: number, hollow_change = 0) {
  return {
    user_id: `player-${number}`,
    number,
    slot,
    name: "Sam",
    hollow_change,
    completed_at: null as number | null,
  };
}

describe("Grind service order", () => {
  it("retains slot gaps and exact 0 and 00 when filtering and switching status", () => {
    const next = booking("00", 3);
    const later = booking("0", 6);
    const change = booking("2", 1, 1);
    const walkIn = { number: "00", name: "Kim" };
    const event = { reservations: [change, later, next], walkups: [walkIn] };
    expect(matchingSkates(event, "", "all").reservations).toEqual([
      next,
      later,
      change,
    ]);
    expect(event.reservations).toEqual([change, later, next]);
    expect(matchingSkates(event, " #0 ", "all")).toEqual({
      firstPending: next,
      reservations: [later],
      walkIns: [],
    });
    expect(matchingSkates(event, "00", "pending")).toEqual({
      firstPending: next,
      reservations: [next],
      walkIns: [],
    });
    expect(matchingSkates(event, "00", "reviewed")).toEqual({
      firstPending: next,
      reservations: [],
      walkIns: [walkIn],
    });
    expect(reservationArrival(100, next, 8)).toBe(1540);
    expect(reservationArrival(100, change, 8)).toBe(100);
  });
  it("moves only after real outcomes and never highlights a different search result", () => {
    const skipped = {
      ...booking("31", 2),
      completed_at: 20,
      outcome: "not-sharpened",
    };
    const first = booking("11", 5);
    const second = booking("8", 0, 1);
    const event = { reservations: [skipped, first, second], walkups: [] };
    expect(matchingSkates(event, "8", "pending").firstPending).toBe(first);
    first.completed_at = 50;
    const updated = matchingSkates(event, "saM", "pending");
    expect(updated.firstPending).toBe(second);
    expect(updated.reservations).toEqual([second]);
    expect(matchingSkates(event, "", "reviewed").reservations).toEqual([
      skipped,
      first,
    ]);
    second.completed_at = 60;
    expect(matchingSkates(event, "", "all").firstPending).toBeUndefined();
  });
});
