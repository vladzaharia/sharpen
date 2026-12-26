import { describe, expect, it } from "vitest";
import { filterCount, kindFilters, ownView, pickedKinds } from "./kinds";
import type { CalendarFilters } from "./model";
import { calendarSearch } from "./search";

const none: CalendarFilters = { mode: "mine", types: [], rinks: [], teams: [] };

describe("what the calendar shows", () => {
  it("keeps two kinds of a team's plans beside public ice", () => {
    const next = kindFilters(["game", "practice", "drop-in"]);
    expect(next).toEqual({
      types: ["team", "drop-in"],
      include: ["game", "practice"],
    });
    expect(pickedKinds({ ...none, ...next })).toEqual([
      "game",
      "practice",
      "drop-in",
    ]);
    expect(
      calendarSearch(
        { day: "2026-12-16", view: "agenda" },
        { ...none, ...next },
      ).include,
    ).toBe("game,practice");
  });
  it("names no kind when all of a team's plans are picked", () => {
    expect(kindFilters(["game", "practice", "event"])).toEqual({
      types: ["team"],
      include: undefined,
    });
  });
  it("counts each group once", () => {
    expect(filterCount(none)).toBe(0);
    expect(
      filterCount({ ...none, types: ["team", "drop-in"], rinks: ["1", "2"] }),
    ).toBe(2);
  });
});

it("shows nothing chosen on the switch over unanswered plans only, and counts that as a filter", () => {
  expect(ownView("asks")).toBe("mine");
  expect(ownView("mine")).toBe("mine");
  expect(ownView("all")).toBe("all");
  expect(filterCount({ ...none, mode: "asks" })).toBe(1);
});
