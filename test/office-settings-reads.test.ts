import { describe, expect, it } from "vitest";
import {
  areaRinks,
  benchSpots,
  clockWords,
  destinations,
  quietBands,
  rinkCount,
  spanWords,
  spotWords,
  typedNumber,
} from "../web/apps/office/settings-sections/reads";

describe("the pictures beside the office settings", () => {
  it("says times and spans in words", () => {
    expect(clockWords(0)).toBe("12:00\u00a0AM");
    expect(clockWords(17 * 60 + 45)).toBe("5:45\u00a0PM");
    expect(spanWords(100)).toBe("1 h 40 min");
    expect(spanWords(24 * 60)).toBe("1 day");
    expect(spanWords(0)).toBe("0 min");
  });

  it("lays quiet hours on a line from noon to noon", () => {
    const [night] = quietBands("22:00", "08:00");
    expect(night?.from).toBeCloseTo(41.67, 1);
    expect(night?.width).toBeCloseTo(41.67, 1);
    expect(quietBands("10:00", "14:00")).toHaveLength(2);
    expect(quietBands("08:00", "08:00")).toEqual([]);
  });

  it("follows each unset channel to its stand-in", () => {
    expect(
      destinations({
        announcementsChannelId: "1",
        announcementChannelId: "",
        panelChannelId: "",
        captainsChannelId: "",
        alertsChannelId: "",
      }),
    ).toEqual([
      ["1", ["Announcements", "Session posts", "Service panel"]],
      ["teams", ["Captain alerts"]],
      ["", ["League alerts"]],
    ]);
  });

  it("counts a followed region as its rinks", () => {
    const choices = [
      { value: "rink:a" },
      { value: "region:v" },
      { value: "rink:b", parent: "region:v" },
      { value: "rink:c", parent: "region:v" },
    ];
    expect(rinkCount(choices, ["region:v"])).toBe(2);
    expect(rinkCount(choices, ["rink:a", "rink:c"])).toBe(2);
    expect(rinkCount(choices, [])).toBe(0);
  });

  it("lays the rinks of an area out with what the list follows", () => {
    const choices = [
      { value: "region:v", label: "Valley" },
      { value: "rink:b", label: "B", parent: "region:v" },
      { value: "rink:a", label: "A" },
      { value: "rink:c", label: "C" },
    ];
    expect(areaRinks(choices, ["region:v", "rink:c"])).toEqual([
      { id: "b", region: "Valley", on: true },
      { id: "a", region: undefined, on: false },
      { id: "c", region: undefined, on: true },
    ]);
  });

  it("draws a typed number only when it can be saved", () => {
    expect(typedNumber("14", [1, 40], 12)).toBe(14);
    expect(typedNumber("", [1, 40], 12)).toBeNull();
    expect(typedNumber("90", [1, 40], 12)).toBe(12);
    expect(typedNumber("-", [1, 40], null)).toBeNull();
  });

  it("fills the bench of the next game up to its maximum and past it", () => {
    expect(benchSpots(2, 3)).toEqual(["taken", "taken", "free"]);
    expect(benchSpots(3, 2)).toEqual(["taken", "taken", "over"]);
    expect(benchSpots(2, null)).toEqual(["taken", "taken"]);
    expect(spotWords(11, 12)).toBe("1 spot left");
    expect(spotWords(9, 12)).toBe("3 spots left");
    expect(spotWords(12, 12)).toBe("Full. The next one waits");
    expect(spotWords(13, 12)).toBe("Nobody loses a spot. The next one waits");
    expect(spotWords(13, null)).toBeUndefined();
  });
});
