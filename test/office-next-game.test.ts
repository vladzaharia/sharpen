import { afterEach, describe, expect, it, vi } from "vitest";
import { gameTime } from "../web/apps/office/team-data";

const at = (iso: string) => Date.parse(iso) / 1000;

afterEach(() => {
  vi.useRealTimers();
});

describe("a team's next game", () => {
  it("names the month from the seventh day on", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-12-23T12:00:00-08:00"));
    expect(gameTime(at("2026-12-29T21:30:00-08:00"))).toBe("Tue 9:30\u00a0PM");
    expect(gameTime(at("2026-12-30T21:30:00-08:00"))).toBe(
      "Dec 30 9:30\u00a0PM",
    );
  });
});
