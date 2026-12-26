import { describe, expect, it } from "vitest";
import type { CalendarFilters } from "./model";
import { viewFilters } from "./staff-switch";

const all: CalendarFilters = {
  mode: "mine",
  types: ["team", "drop-in"],
  include: ["game", "practice"],
  rinks: [],
  teams: [],
};

describe("the staff's switch", () => {
  it("keeps the chosen types that the pressed view can show", () => {
    expect(viewFilters(all, "asks")).toMatchObject({
      types: ["team"],
      include: ["game", "practice"],
    });
    expect(viewFilters(all, "events")).toMatchObject({
      types: ["team"],
      include: ["practice"],
    });
    expect(viewFilters(all, "mine").types).toEqual(["team", "drop-in"]);
  });

  it("shows public ice only when that is chosen", () => {
    expect(viewFilters(all, "all").mode).toBe("all");
    expect(viewFilters(viewFilters(all, "all"), "mine").mode).toBe("mine");
  });

  it("drops what the events view set when it is left", () => {
    const events = viewFilters(all, "events");
    expect(viewFilters(events, "asks")).toMatchObject({
      mode: "asks",
      types: [],
      include: undefined,
    });
  });
});
