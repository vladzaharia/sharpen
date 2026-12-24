import { describe, expect, it, vi } from "vitest";
import { findings } from "../web/apps/office/setup/finish";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.here/setup"));
});

describe("what setup's check reports", () => {
  const found = findings({
    modules: [{ id: "sharpening", on: true }],
    channels: [],
    init: [
      {
        step: "check",
        status: "done",
        slots: {},
        roles: {
          "core.administrators": "missing",
          "sharpening.reserve": "missing",
          "core.managers": "missing",
        },
      },
    ],
  } as unknown as Parameters<typeof findings>[0]);
  const by = (label: string) => found.find((item) => item.label === label);

  it("leaves out booking, which everyone can do while no role is set", () => {
    expect(by("Can reserve")).toBeUndefined();
  });

  it("claims nothing is lost without an administrator role", () => {
    expect(by("Administrators")).toBeDefined();
    expect(by("Administrators")?.missed).toBeUndefined();
    expect(by("Managers")?.missed).toBe(
      "Nobody but administrators can change settings",
    );
  });
});
