import { describe, expect, test } from "vitest";
import { fromSettings } from "./sides";

describe("old settings address", () => {
  test("keeps the team it names when it names no part", () => {
    expect(fromSettings({ team: "t2" }).side).toBe("settings/subs/t2");
  });

  test("keeps the team of the duties part", () => {
    expect(fromSettings({ tab: "duties", team: "t2" }).side).toBe(
      "settings/duties/t2",
    );
  });
});
