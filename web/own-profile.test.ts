import { describe, expect, it, vi } from "vitest";
import { officePlaces } from "./apps/office/places";
import { ownProfileDoor, personalHref, personalLink } from "./own-profile";
import { playerPaths } from "./routes";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://rally.sharpen.here/"));
});

const OUTSIDE = [
  "/apps",
  "/apps/gameday",
  "/apps/gameday/team",
  "/apps/sharpening",
  "/apps/hone",
  "/dashboard",
  "/profile",
  "/games/9",
];

describe("personal links off Stride", () => {
  it("lead to the profile beside Home, never to Stride's host", () => {
    const stays = { to: playerPaths.profile };
    for (const pathname of OUTSIDE)
      for (const link of [
        personalLink("1", pathname, stays),
        ownProfileDoor(true, "1", {}, pathname),
        ownProfileDoor(false, "1", {}, pathname),
      ]) {
        expect(link.to, pathname).toBe("/apps");
        const { search } = link as { search: (now: object) => object };
        expect(search({})).toMatchObject({
          guild: "1",
          from: "app",
          side: "profile",
        });
      }
    expect(personalHref("1", "/apps/player/profile?guild=1")).toBe(
      "https://home.sharpen.here/?from=app&guild=1&side=profile",
    );
  });

  it("stay Stride's own inside Stride", () => {
    const stays = { to: playerPaths.profile };
    for (const pathname of [playerPaths.home, playerPaths.profile])
      expect(personalLink("1", pathname, stays)).toBe(stays);
  });

  it("are what Front Office offers a person with no other place", () => {
    const { bar } = officePlaces(
      {
        administrator: false,
        manager: false,
        operator: false,
        scheduler: false,
        enabledModules: [],
      },
      (path, values = {}) =>
        `${path}?${new URLSearchParams(values as Record<string, string>)}`,
    );
    expect(bar.next).toBe("/apps?from=app&side=profile");
  });
});
