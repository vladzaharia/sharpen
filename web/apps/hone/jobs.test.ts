import { describe, expect, it } from "vitest";
import { dayName, firstOpen, type Has, honeJobs } from "./jobs";

const all: Has = {
  plus: true,
  staff: false,
  clips: true,
  step: true,
  drill: true,
  next: true,
  plan: true,
  scrimmages: true,
  games: true,
  workout: true,
};
const ids = (has: Partial<Has>) =>
  honeJobs({ ...all, ...has }).map(({ id }) => id);

describe("Hone's home", () => {
  it("puts film before training", () => {
    expect(ids({}).slice(0, 3)).toEqual(["clips", "step", "drill"]);
    expect(ids({ clips: false })[0]).toBe("step");
    expect(ids({ staff: true })).not.toContain("step");
  });
  it("shows no film, prep or workouts without Hone+", () => {
    expect(ids({ plus: false })).toEqual([
      "drill",
      "plan",
      "sessions",
      "games",
    ]);
  });
  it("leaves out what is not there", () => {
    expect(ids({ clips: false, next: false, scrimmages: false })).toEqual([
      "step",
      "drill",
      "plan",
      "work",
      "games",
    ]);
  });
  it("gives captains no workouts", () => {
    expect(ids({ staff: true })).not.toContain("work");
  });
  it("opens a workout that was begun", () => {
    expect(firstOpen(honeJobs(all), true)).toBe("work");
    expect(firstOpen(honeJobs(all), false)).toBe("clips");
    expect(firstOpen(honeJobs({ ...all, workout: false }), true)).toBe("clips");
    expect(firstOpen([], false)).toBeNull();
  });
  it("names a near day and dates a far one", () => {
    const sunday = Date.parse("2026-12-13T20:00:00-08:00") / 1000;
    expect(dayName(sunday, sunday + 2 * 86400)).toBe("Sunday");
    expect(dayName(sunday, sunday + 9 * 86400)).toBe("Dec 13");
  });
});
