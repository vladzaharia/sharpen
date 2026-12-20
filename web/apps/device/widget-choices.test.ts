import { describe, expect, it } from "vitest";
import { availableInApp, type Feature, widgetChoices } from "./bridge";

describe("Home Screen widget requests", () => {
  const supports =
    (...available: Feature[]) =>
    (action: Feature) =>
      available.includes(action);

  it("keeps the single pin action on earlier phones and skips unsupported launchers", () => {
    expect(widgetChoices("player", supports("widget"))).toEqual([
      { label: "Next game", value: "widget" },
    ]);
    expect(widgetChoices("gameday", supports("calendar"))).toEqual([]);
    expect(
      widgetChoices("gameday", supports("widgetSchedule", "widgetKit")),
    ).toEqual([{ label: "Schedule", value: "widgetSchedule" }]);
  });

  it("offers only the roles in this app even when the bridge advertises both", () => {
    const shared = ["widget", "widgetSchedule", "widgetTraining"];
    for (const app of ["player", "gameday"] as const) {
      const choices = widgetChoices(app, () => true);
      expect(choices.find((c) => c.value === "widgetTraining")?.label).toBe(
        app === "player" ? "Training" : "Practice",
      );
      for (const action of [
        "training",
        "workout",
        "drive",
        "wake",
        "wakeReminder",
        "reminders",
        "clock",
        "conflicts",
        "widgetKit",
      ] as const)
        expect(availableInApp(app, action)).toBe(app === "player");
      expect(availableInApp(app, "widgetTraining")).toBe(true);
      expect(choices.map(({ value }) => value)).toEqual([
        ...shared,
        app === "player" ? "widgetKit" : "widgetRoll",
      ]);
    }
  });
});
