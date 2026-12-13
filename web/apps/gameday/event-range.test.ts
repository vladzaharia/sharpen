import { expect, it } from "vitest";
import { eventWindow, overlaps, saveInWindow } from "./event-range";

const day = (date: string) =>
  eventWindow({ from: date, to: date }, "America/Los_Angeles");

it("reads from midnight to the next local midnight on both clock changes", () => {
  const spring = day("2026-03-08");
  const fall = day("2026-11-01");
  expect(spring.to - spring.from).toBe(23 * 3600);
  expect(fall.to - fall.from).toBe(25 * 3600);
  expect(spring.to).toBe(day("2026-03-09").from);
  expect(fall.to).toBe(day("2026-11-02").from);
});

it("keeps overnight gatherings and reconciles both cached months after a move or cancellation", () => {
  const old = day("2026-12-31");
  const next = day("2027-01-01");
  const event = {
    id: "party",
    teamId: "team",
    title: "Post-game drinks",
    startsAt: old.to - 1800,
    endsAt: old.to + 1800,
    cancelled: false,
    place: "",
    note: "",
    version: 1,
  };
  expect(overlaps(event, old)).toBe(true);
  expect(overlaps(event, next)).toBe(true);
  expect(overlaps({ ...event, endsAt: old.to }, next)).toBe(false);
  const moved = { ...event, startsAt: next.from, version: 2 };
  expect(saveInWindow([event], moved, old)).toEqual([]);
  expect(saveInWindow([], moved, next)).toEqual([moved]);
  const cancelled = { ...moved, cancelled: true, version: 3 };
  expect(saveInWindow([moved], cancelled, next)).toEqual([cancelled]);
  expect(saveInWindow([cancelled], event, next)).toEqual([cancelled]);
});
