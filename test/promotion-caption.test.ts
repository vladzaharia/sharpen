import { describe, expect, it } from "vitest";
import type { Distribution } from "../src/promotion";
import { caption } from "../web/promotion/caption";
import { artworkLinks, channels } from "../web/promotion/links";

function distribution(name: string): Distribution {
  const root = `https://example.org/${name}`;
  return {
    appStore: null,
    googlePlay: false,
    testFlight: `${root}/join`,
    android: `${root}/direct`,
    internal: `${root}/internal`,
    closed: `${root}/closed`,
  };
}
const data = { player: distribution("stride"), gameday: distribution("rally") };

describe("Social captions", () => {
  it("matches each public guide to its app and keeps unsafe team names out", () => {
    const links = channels(null, "generic", "both");
    const copy = caption("story", "sharpen", "", links);
    expect(copy).toContain("Stride for your trip. Rally for your team.");
    expect(copy).toContain("Follow trip in Stride");
    expect(copy).toContain("Follow team in Rally");
    expect(copy).toContain(`Read the Stride guide\n${links.player[0]?.url}`);
    expect(copy).toContain(`Read the Rally guide\n${links.gameday[0]?.url}`);
    expect(copy).not.toMatch(
      /install|download|invited|TestFlight|Google Play/i,
    );
    expect(caption("story", "sharpen", "@everyone", links)).toBe(copy);
    expect(caption("story", "sharpen", "St. John’s  Étoiles", links)).toContain(
      "St. John’s Étoiles",
    );
  });

  it("leads with a specific task for each post and each role", () => {
    const links = channels(data, "available", "both");
    for (const [kind, product, hook, action] of [
      ["story", "player", "When do I leave?", "Follow trip"],
      ["square", "player", "Dark or light?", "jersey and locker room"],
      ["story", "gameday", "Who’s in?", "Follow team"],
      ["square", "gameday", "Need a goalie?", "Tap Find goalie"],
      ["story", "sharpen", "Playing and captaining?", "Follow team in Rally"],
      ["square", "sharpen", "When’s puck drop?", "time, rink and jersey"],
    ] as const) {
      const paired = product === "sharpen";
      const copy = caption(
        kind,
        product,
        "Ice Owls",
        paired ? channels(data, "available", "iPhone") : links,
      );
      expect(copy.startsWith(hook)).toBe(true);
      expect(copy).toContain(action);
      expect(copy).toContain("the next Ice Owls game");
      expect(copy).toContain("iPhone · TestFlight");
      expect(copy).toContain("On iPhone, install TestFlight first.");
      expect(copy.includes("Android download")).toBe(!paired);
      expect(copy).not.toMatch(
        /Android · Android|Google Play|invited|App Store/,
      );
      if (!paired)
        expect(copy).not.toContain(product === "player" ? "Rally" : "Stride");
      if (product === "gameday") {
        expect(copy).toContain("Captains and Alternates");
        expect(copy).not.toMatch(/Follow trip|when to leave/);
        if (kind === "square")
          expect(copy).toContain("30 minutes before puck drop");
      }
    }
  });

  it.each(["square", "story"] as const)(
    "uses exactly the illustrated %s links and only their setup instructions",
    (kind) => {
      for (const edition of [
        "generic",
        "stores",
        "available",
        "internal",
        "closed",
      ] as const) {
        for (const phone of ["iPhone", "Android", "both"] as const) {
          const links = channels(data, edition, phone);
          for (const app of ["sharpen", "player", "gameday"] as const) {
            if (
              app === "sharpen" &&
              (links.player.length > 1 || links.gameday.length > 1)
            )
              continue;
            const targets = artworkLinks(app, links).map((link) => link.url);
            const copy = caption(kind, app, "", links);
            expect(copy).toContain("the next game");
            expect(copy.match(/^https:\/\/\S+$/gm)).toEqual(targets);
            expect(copy.match(/install TestFlight/g)?.length ?? 0).toBe(
              targets.some((url) => url.endsWith("/join")) ? 1 : 0,
            );
            expect(copy.includes("leave the internal test")).toBe(
              targets.some((url) => url.endsWith("/closed")),
            );
            expect(copy.match(/invited Google account/g)?.length ?? 0).toBe(
              targets.some((url) => /\/(closed|internal)$/.test(url)) ? 1 : 0,
            );
          }
        }
      }
    },
  );

  it("uses store names and never asks store customers to enroll in a test", () => {
    const released = {
      ...data.player,
      appStore: "https://example.org/stride/apple",
      googlePlay: "https://example.org/stride/play",
    };
    const links = channels({ ...data, player: released }, "available", "both");
    const copy = caption("story", "player", "", links);
    expect(copy).toContain(`iPhone · App Store\n${released.appStore}`);
    expect(copy).toContain(`Android · Google Play\n${released.googlePlay}`);
    expect(copy).not.toMatch(/TestFlight|invited|internal|closed/);
  });
});
