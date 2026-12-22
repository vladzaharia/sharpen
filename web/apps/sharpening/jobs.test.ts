import { describe, expect, it } from "vitest";
import type { EventRoster } from "../../client";
import { benchJobs, finishedWork, passRule, walkInJobs, wearing } from "./jobs";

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
