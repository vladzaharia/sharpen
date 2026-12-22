import { describe, expect, it } from "vitest";
import type { EventRoster } from "../../client";
import {
  attemptOf,
  benchJobs,
  draftFor,
  finishedWork,
  leftPasses,
  passRule,
  requestOf,
  slotWord,
  walkInJobs,
  wearing,
} from "./jobs";

const booked = (user_id: string, more = {}) => ({
  user_id,
  name: user_id,
  number: "8",
  slot: 1,
  hollow_id: "radius-1_2",
  hollow_change: 0,
  completed_at: null,
  actual_hollow_id: null,
  actual_cycles_per_blade: null,
  actual_pairs: null,
  outcome: null,
  ...more,
});
const roster = (more: object) =>
  ({
    id: "s1",
    reservations: [],
    walkups: [],
    walkIns: [],
    order: [],
    ...more,
  }) as unknown as EventRoster;
const other = { id: "s2", description: "Late", startsAt: 1, endsAt: 2 };
const ids = (jobs: { id: string }[]) => jobs.map(({ id }) => id);

describe("the bench", () => {
  it("keeps the server's order and puts finished work last", () => {
    const event = roster({
      reservations: [
        booked("kim"),
        booked("bo", { completed_at: 5, outcome: "sharpened" }),
        booked("nik"),
      ],
      order: ["nik", "gus", "kim"],
    });
    const jobs = benchJobs(event, [other], false);
    expect(ids(jobs)).toEqual(["pair-nik", "pair-gus", "pair-kim", "done"]);
    expect(jobs[1]).toMatchObject({ booked: false });
    expect(jobs.map(({ rank }) => rank)).toEqual([1, 2, 3, 4]);
  });
  it("offers the other sessions once nothing waits", () => {
    expect(ids(benchJobs(roster({}), [other], false))).toEqual([
      "empty",
      "session-s2",
    ]);
    const done = roster({ reservations: [booked("bo", { completed_at: 5 })] });
    expect(ids(benchJobs(done, [other], true))).toEqual([
      "walkin",
      "done",
      "session-s2",
    ]);
    expect(ids(walkInJobs([other]))).toEqual(["walkin", "session-s2"]);
  });
  it("lists every outcome, the last one first", () => {
    const work = finishedWork(
      roster({
        reservations: [
          booked("bo", {
            completed_at: 5,
            outcome: "sharpened",
            actual_hollow_id: "radius-5_8",
            actual_cycles_per_blade: 11,
          }),
          booked("lu", { completed_at: 9, outcome: "not-sharpened" }),
          booked("kim"),
        ],
        walkups: [
          {
            user_id: "gus",
            name: "gus",
            number: "55",
            hollow_id: "radius-1_2",
            created_at: 7,
          },
        ],
      }),
    );
    expect(work.map(({ player }) => player)).toEqual(["lu", "gus", "bo"]);
    expect(work.map(({ sharpened }) => sharpened)).toEqual([false, true, true]);
    expect(work[2]).toMatchObject({
      hollow: "radius-5_8",
      was: "radius-1_2",
      passes: 11,
    });
  });
  it("finds everybody with a number once", () => {
    const event = roster({
      reservations: [booked("kim"), booked("bo", { number: "9" })],
      walkups: [{ ...booked("kim") }],
      walkIns: [{ ...booked("ann") }],
    });
    expect(wearing(event, "8").map(({ user_id }) => user_id)).toEqual([
      "kim",
      "ann",
    ]);
    expect(wearing(event, "08")).toEqual([]);
  });
});

describe("passes", () => {
  const usual = 4;
  it("asks ten for a new hollow", () => {
    expect(passRule({ hollow: "b", booked: "a", current: "a", usual })).toEqual(
      { changed: true, least: 10, start: 10 },
    );
    expect(passRule({ hollow: "b", current: "a", usual }).least).toBe(10);
  });
  it("asks ten where the reservation itself changes the hollow", () => {
    expect(
      passRule({
        hollow: "b",
        booked: "b",
        hollowChange: true,
        current: "a",
        usual,
      }),
    ).toEqual({ changed: false, least: 10, start: 10 });
  });
  it("starts from the settings otherwise", () => {
    expect(passRule({ hollow: "a", booked: "a", current: "a", usual })).toEqual(
      { changed: false, least: 1, start: 4 },
    );
    expect(passRule({ hollow: "a", current: "a", usual: 12 }).start).toBe(12);
  });
});

describe("what is kept on a pair", () => {
  it("tries the same thing again as the same request, with its own message", () => {
    const first = attemptOf(undefined, "skipped", "Kim", { eventId: "s1" });
    expect(first).toMatchObject({
      said: "Kim, not sharpened",
      tone: "neutral",
      undoable: true,
    });
    const again = attemptOf(first, "skipped", "Kim", { eventId: "s1" });
    expect(again.input.requestId).toBe(first.input.requestId);
    const other = attemptOf(first, "removed", "Kim", { eventId: "s1", x: 1 });
    expect(other).toMatchObject({
      said: "Kim is off the bench",
      undoable: false,
    });
    expect(other.input.requestId).not.toBe(first.input.requestId);
  });
  it("sends a second try with the first one's id, with or without a kept map", () => {
    const first = requestOf(undefined, "sharpened", "Kim", { eventId: "s1" });
    const sent = first.input as { requestId: string };
    expect(sent.requestId).toBeTruthy();
    for (const kept of [first.tried, undefined])
      expect(requestOf(kept, "sharpened", "Kim", sent)).toEqual({
        input: sent,
      });
  });

  it("goes back to the usual count when the passes field is emptied", () => {
    expect(leftPasses("", 1)).toBeUndefined();
    expect(leftPasses("05", 1)).toBe("5");
    expect(leftPasses("2", 10)).toBe("10");
  });
  it("drops a draft made for another booked hollow, and says so", () => {
    const kept = { booked: "radius-1_2", passes: "9", hollow: "radius-5_8" };
    expect(draftFor(kept, "radius-1_2")).toEqual({
      draft: kept,
      changed: false,
    });
    expect(draftFor(kept, "radius-3_4")).toEqual({
      draft: { booked: "radius-3_4" },
      changed: true,
    });
    expect(draftFor(undefined, "radius-3_4").changed).toBe(false);
  });
  it("tells two of one name and number apart by their slot", () => {
    const kim = booked("u1", { name: "Kim", slot: 0 });
    const twin = booked("u2", { name: "Kim", slot: 3 });
    const event = roster({ reservations: [kim, twin, booked("bo")] });
    expect(slotWord(event, twin, event.reservations)).toBe("Slot 4");
    expect(slotWord(event, booked("bo"), event.reservations)).toBeUndefined();
  });
});
