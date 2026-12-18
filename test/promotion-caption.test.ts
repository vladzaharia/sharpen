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
    expect(copy).toContain("Players,");
    expect(copy).toContain("Captains and alternates,");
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
    for (const [kind, product, hook] of [
      ["story", "player", "When do I leave?"],
      ["square", "player", "Dark or light?"],
      ["story", "gameday", "Who’s in?"],
      ["square", "gameday", "Need a goalie?"],
    ] as const) {
      const copy = caption(kind, product, "Ice Owls", links);
      expect(copy.startsWith(hook)).toBe(true);
      expect(copy).toContain("Ice Owls");
      expect(copy).toContain("iPhone · TestFlight");
      expect(copy).toContain("On iPhone, install TestFlight first.");
      expect(copy).toContain("Android download");
      expect(copy).not.toMatch(
        /Android · Android|Google Play|invited|App Store/,
      );
      expect(copy).not.toContain(product === "player" ? "Rally" : "Stride");
    }
  });

  it("uses exactly the illustrated links and only their setup instructions", () => {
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
          if (app === "sharpen" && links.player.length > 1) continue;
          const targets = artworkLinks(app, links).map((link) => link.url);
          const copy = caption("square", app, "", links);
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
  });
});
