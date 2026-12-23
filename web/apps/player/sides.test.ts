import { describe, expect, test } from "vitest";
import { fromSettings } from "./sides";

describe("old settings address", () => {
  test("keeps the team it names when it names no part", () => {
    expect(fromSettings({ team: "t2" }).side).toBe("settings/subs/t2");
  });

  test("leads to a trip as the place it is, and to the usual times as a setting", () => {
    expect(
      fromSettings({
        tab: "trips",
        preference: "trips.drive",
        trip: "game-g1",
      }),
    ).toEqual({ preference: "trips.drive", trip: "game-g1" });
    expect(fromSettings({ preference: "times" }).side).toBe(
      "settings/trips/times",
    );
  });

  test("keeps the team of the duties part", () => {
    expect(fromSettings({ tab: "duties", team: "t2" }).side).toBe(
      "settings/duties/t2",
    );
  });
});
