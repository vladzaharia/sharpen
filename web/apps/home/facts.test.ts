import { describe, expect, it } from "vitest";
import { factOf } from "./facts";

describe("what an app has waiting", () => {
  it("reads the matchup, the day and the clock", () => {
    expect(factOf("Ice Owls vs Northshore · Tonight 9:30 pm")).toEqual({
      words: "Tonight",
      clock: { time: "9:30", suffix: "PM" },
      about: "Ice Owls vs Northshore",
    });
    expect(factOf("Ice Owls vs Northshore · Sat, Jan 3 11:05 AM")).toEqual({
      words: "Sat, Jan 3",
      clock: { time: "11:05", suffix: "AM" },
      about: "Ice Owls vs Northshore",
    });
  });
  it("reads a session and a count of games", () => {
    expect(factOf("Session 8:15 pm")).toEqual({
      words: "Session",
      clock: { time: "8:15", suffix: "PM" },
      about: undefined,
    });
    expect(factOf("Ice Owls · Blades · 2 games today")).toEqual({
      words: "2 games today",
      about: "Ice Owls · Blades",
    });
  });
  it("leaves plain words whole, and no words out", () => {
    expect(factOf("Ice Owls · Blades")).toEqual({ words: "Ice Owls · Blades" });
    expect(factOf("Walk-in")).toEqual({ words: "Walk-in" });
    expect(factOf("")).toBeUndefined();
  });
});
