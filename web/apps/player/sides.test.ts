import { describe, expect, test } from "vitest";
import { fromSettings } from "./sides";

describe("old settings address", () => {
  test("leads to the list when it names no panel", () => {
    expect(fromSettings({ team: "t2" })).toEqual({ side: "settings" });
  });

  test.each([
    ["player", "profile"],
    ["subs", "sub-requests"],
    ["discord-reminders", "reminders"],
    ["account", "account"],
    ["trips", "trips"],
  ])("leads from %s to the panel itself", (tab, side) => {
    expect(fromSettings({ tab }).side).toBe(side);
  });

  test("opens Settings for a tab that names nothing of ours", () => {
    expect(fromSettings({ tab: "constructor" }).side).toBe("settings");
  });

  test("keeps the team of the credits", () => {
    expect(fromSettings({ tab: "extra-usage", team: "t2" }).side).toBe(
      "credits/t2",
    );
  });

  test("leads to a trip as the place it is, and to the usual times as a setting", () => {
    expect(
      fromSettings({
        tab: "trips",
        preference: "trips.drive",
        trip: "game-g1",
      }),
    ).toEqual({ preference: "trips.drive", trip: "game-g1" });
    expect(fromSettings({ preference: "times" }).side).toBe("trips/times");
  });

  test("keeps the team of the duties part", () => {
    expect(fromSettings({ tab: "duties", team: "t2" }).side).toBe("duties/t2");
  });
});
