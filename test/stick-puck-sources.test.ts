import { describe, expect, it } from "vitest";
import { excludedTitle } from "../src/stick-puck/exclude";
import { PACKS, packOf, SEATTLE } from "../src/stick-puck/packs";
import {
  addDays,
  localDate,
  mondayOf,
  weekBounds,
  zonedEpoch,
} from "../src/stick-puck/time";
import { sessionKey } from "../src/stick-puck/types";

const LA = "America/Los_Angeles";

describe("time", () => {
  it("converts a local wall clock", () => {
    expect(zonedEpoch("2026-12-03", "06:00:00", LA)).toBe(1796306400);
  });
  it("rejects a nonexistent and an ambiguous time", () => {
    expect(zonedEpoch("2027-03-14", "02:30:00", LA)).toBeNull();
    expect(zonedEpoch("2027-11-07", "01:30:00", LA)).toBeNull();
  });
  it("finds Mondays and local dates", () => {
    expect(mondayOf("2026-12-13")).toBe("2026-12-07");
    expect(mondayOf("2026-12-14")).toBe("2026-12-14");
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(localDate(1796306400, LA)).toBe("2026-12-03");
  });
  it("bounds a week in the zone, DST included", () => {
    expect(weekBounds("2026-12-14", LA)).toEqual({
      start: 1797235200,
      end: 1797840000,
    });
    const march = weekBounds("2027-03-08", LA);
    expect(march.end - march.start).toBe(604800 - 3600);
    expect(() => weekBounds("2026-12-15", LA)).toThrow();
  });
});

describe("Seattle pack", () => {
  it("lists 7 rinks in order with unique ids, https urls and short names", () => {
    expect(SEATTLE.rinks.map((r) => r.id)).toEqual([
      "kraken",
      "snoking-kirkland",
      "snoking-renton",
      "snoking-snoqualmie",
      "olympicview",
      "lynnwood",
      "everett",
    ]);
    expect(new Set(SEATTLE.rinks.map((r) => r.id)).size).toBe(7);
    for (const rink of SEATTLE.rinks) {
      expect(rink.url.startsWith("https://")).toBe(true);
      expect(rink.name.length).toBeLessThan(40);
    }
    expect(SEATTLE.timeZone).toBe(LA);
  });
  it("looks a pack up by id", () => {
    expect(packOf("seattle")).toBe(PACKS.seattle);
    expect(packOf("toString")).toBeUndefined();
    expect(packOf(7)).toBeUndefined();
  });
  it("keys a session by rink, start and surface", () => {
    expect(sessionKey({ rinkId: "a", startsAt: 5 })).toBe("a:5:");
    expect(sessionKey({ rinkId: "a", startsAt: 5, surface: "Rink 1" })).toBe(
      "a:5:Rink 1",
    );
  });
});

describe("excludedTitle", () => {
  it.each([
    "🥅 YOUTH Stick & Puck (13 & Under, Parents Welcome)",
    "LTP Family Stick & Puck (14 and under)",
    "Stick & Puck (Female only)",
    "SJHA STICK & PUCK",
  ])("excludes %s", (title) => expect(excludedTitle(title)).toBe(true));
  it.each([
    "Stick & Puck",
    "Beginner Stick & Puck",
    "🥅 Stick & Puck (LR 1 & 3) (HALF-ICE 6am-7am)",
    "December 9 - Stick N Puck",
    "Kraken Day Stick & Puck",
  ])("keeps %s", (title) => expect(excludedTitle(title)).toBe(false));
});
