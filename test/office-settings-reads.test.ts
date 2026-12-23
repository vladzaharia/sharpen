import { describe, expect, it } from "vitest";
import {
  clockWords,
  destinations,
  quietBands,
  rinkCount,
  spanWords,
} from "../web/apps/office/settings-sections/reads";

describe("the pictures beside the office settings", () => {
  it("says times and spans in words", () => {
    expect(clockWords(0)).toBe("12:00 AM");
    expect(clockWords(17 * 60 + 45)).toBe("5:45 PM");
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
});
