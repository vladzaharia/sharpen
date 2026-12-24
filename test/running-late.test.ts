import { Temporal } from "@js-temporal/polyfill";
import { describe, expect, it } from "vitest";
import { runningLateOpen } from "../src/player/games";

const at = (local: string) =>
  Temporal.PlainDateTime.from(local).toZonedDateTime("America/Los_Angeles")
    .epochMilliseconds / 1000;
const game = (local: string) => ({
  status: "scheduled" as const,
  starts_at: at(local),
  ends_at: at(local) + 4500,
  time_zone: "America/Los_Angeles",
});

describe("running late", () => {
  it("opens on the evening's day for a game after midnight", () => {
    const night = game("2030-01-09T00:30");
    expect(runningLateOpen(night, at("2030-01-08T23:00"))).toBe(true);
    expect(runningLateOpen(night, at("2030-01-09T00:10"))).toBe(true);
    expect(runningLateOpen(night, at("2030-01-08T05:00"))).toBe(false);
    expect(runningLateOpen(night, at("2030-01-07T23:00"))).toBe(false);
  });

  it("opens in the morning for an evening game", () => {
    const evening = game("2030-01-08T19:00");
    expect(runningLateOpen(evening, at("2030-01-08T06:00"))).toBe(true);
    expect(runningLateOpen(evening, at("2030-01-08T05:59"))).toBe(false);
  });
});
