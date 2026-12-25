import { describe, expect, it, vi } from "vitest";
import { findings } from "../web/apps/office/setup/finish";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.here/setup"));
});

describe("what setup's check reports", () => {
  const found = findings({
    modules: [{ id: "sharpening", on: true }],
    channels: [{ id: "1", name: "team-games" }],
    init: [
      {
        step: "check",
        status: "done",
        slots: {
          "sharpening.panel": "cant-post",
          "team.news": "missing",
        },
        destinations: { "sharpening.panel": "1" },
        lacking: { "sharpening.panel": ["Send Messages", "Pin Messages"] },
        roles: {
          "core.administrators": "missing",
          "sharpening.reserve": "missing",
          "core.managers": "missing",
          "team.captains": "missing",
          "team.alternates": "missing",
        },
      },
    ],
  } as unknown as Parameters<typeof findings>[0]);
  const by = (label: string) => found.find((item) => item.label === label);

  it("leaves out booking, which everyone can do while no role is set", () => {
    expect(by("Can reserve")).toBeUndefined();
  });

  it("warns of no role without which nothing is lost", () => {
    expect(by("Administrators role")).toBeUndefined();
    expect(by("Managers role")?.fact).toBe(
      "Nobody but administrators can change settings",
    );
  });

  it("says nothing of roles that each team sets for its own players", () => {
    expect(
      found.filter((item) => /Captain|Alternate/.test(item.label)),
    ).toEqual([]);
  });

  it("names what Sharpen lacks and the channel it lacks it in", () => {
    expect(by("Booking panel channel")?.fact).toBe(
      "Sharpen lacks Send Messages and Pin Messages in #team-games",
    );
  });
});
