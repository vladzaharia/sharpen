import { describe, expect, it } from "vitest";
import { reservationArrival } from "../src/session-state";
import { sessionReview } from "../src/sharpening/work";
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
    const event = {
      reservations: [change, later, next],
      walkups: [walkIn],
      walkIns: [],
    };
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
      unsharpened: [],
    });
    expect(matchingSkates(event, "00", "pending")).toEqual({
      firstPending: next,
      reservations: [next],
      walkIns: [],
      unsharpened: [],
    });
    expect(matchingSkates(event, "00", "reviewed")).toEqual({
      firstPending: next,
      reservations: [],
      walkIns: [walkIn],
      unsharpened: [],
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
    const event = {
      reservations: [skipped, first, second],
      walkups: [],
      walkIns: [],
    };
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
  it("lists every Walk-in that the review counts", () => {
    const waiting = { ...booking("7", 0), user_id: "w1", hollow_id: "a" };
    const skipped = {
      ...waiting,
      user_id: "w2",
      completed_at: 30,
      outcome: "not-sharpened",
    };
    const event = {
      reservations: [booking("11", 0)],
      walkups: [{ ...waiting, user_id: "w3", passes_per_blade: 6, cycles: 12 }],
      walkIns: [waiting, skipped],
    };
    const listed = (review: string) => {
      const rows = matchingSkates(event, "", review);
      return [...rows.reservations, ...rows.unsharpened, ...rows.walkIns].map(
        (r) => r.user_id,
      );
    };
    const { total, reviewed } = sessionReview(event);
    expect(listed("all")).toHaveLength(total);
    expect(listed("reviewed")).toEqual(["w2", "w3"]);
    expect(listed("reviewed")).toHaveLength(reviewed);
    expect(listed("pending")).toEqual(["player-11", "w1"]);
    expect(matchingSkates(event, "#7", "pending").unsharpened).toEqual([
      waiting,
    ]);
  });
});
