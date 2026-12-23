import { describe, expect, it } from "vitest";
import type { Access } from "../src/core/access";
import { assigned } from "../src/core/sections";
import { DEFAULT_SETTINGS } from "../src/settings";
import { channelNames, roleNames } from "../web/apps/office/settings-facts";

describe("the roles and channels a row names", () => {
  const roles = [
    { id: "1", name: "Manager" },
    { id: "2", name: "Captain" },
    { id: "3", name: "Coach" },
    { id: "4", name: "Sharpener" },
  ];

  it("names the first two roles and counts the rest", () => {
    expect(roleNames(["1", "2", "3", "4"], roles)).toBe(
      "@Manager, @Captain, 2 more",
    );
    expect(roleNames(["1"], roles)).toBe("@Manager");
    expect(roleNames(["9"], roles)).toBe("Unknown role");
  });

  it("names every channel once, and says when one is gone", () => {
    const channels = [{ id: "7", name: "games" }];
    expect(channelNames(["7", "8", "9"], channels)).toBe(
      "#games, Unknown channel",
    );
  });

  it("says None when nothing is set", () => {
    expect(roleNames([], roles)).toBe("None");
    expect(channelNames([], [])).toBe("None");
  });

  it("gives nothing to a person who may not see the field", () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      managerRoleIds: ["1"],
      captainRoleId: "2",
    };
    const nobody = {
      administrator: false,
      manager: false,
      sharpener: false,
      organizer: false,
      captain: false,
      alternate: false,
    } as Access;
    const on = { enabledModules: ["team" as const] };
    expect(assigned(settings, nobody, on).roles).toEqual([]);
    expect(assigned(settings, { ...nobody, manager: true }, on).roles).toEqual([
      "1",
      "2",
    ]);
  });
});
