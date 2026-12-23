import { describe, expect, it } from "vitest";
import type { Distribution, Promotion } from "../src/promotion";
import { artworkLinks, channels } from "../web/promotion/links";

const details: Distribution = {
  appStore: "https://store.example/apple",
  testFlight: "https://test.example/join",
  googlePlay: "https://store.example/android",
  android: "https://example.org/android",
  internal: "https://testing.example/invite",
  closed: "https://testing.example/closed",
};
const data: Promotion = {
  player: details,
  gameday: { ...details, appStore: false, googlePlay: null },
};

describe("promotion link choices", () => {
  it("uses permanent public guides without a lookup, beta or enrollment link", () => {
    const links = channels(null, "generic", "both");
    expect(links.player).toEqual([
      { label: "Web guide", url: "https://guides.sharpen.here/player/app" },
    ]);
    expect(links.gameday).toEqual([
      {
        label: "Web guide",
        url: "https://guides.sharpen.here/captain/game-day",
      },
    ]);
    expect(channels(data, "generic", "both")).toEqual(links);
    expect(artworkLinks("sharpen", links).map((l) => l.label)).toEqual([
      "Stride",
      "Rally",
    ]);
  });

  it("prefers the public stores separately for each app and phone", () => {
    const links = channels(data, "available", "both");
    expect(links.player.map((l) => l.label)).toEqual([
      "App Store",
      "Google Play",
    ]);
    expect(links.gameday.map((l) => l.label)).toEqual([
      "TestFlight",
      "Android download",
    ]);
    expect(artworkLinks("player", links)).toEqual(links.player);
    expect(() => artworkLinks("sharpen", links)).toThrow();
    expect(
      artworkLinks("sharpen", channels(data, "available", "iPhone")).map(
        (l) => l.channel,
      ),
    ).toEqual(["App Store", "TestFlight"]);
    const partial = channels(
      { ...data, player: { ...details, appStore: null } },
      "stores",
      "both",
    );
    expect(partial.player.map((l) => l.label)).toEqual(["Google Play"]);
    expect(partial.gameday).toEqual(channels(null, "generic", "both").gameday);
  });

  it("does not replace a missing phone-specific download with a different phone or private test", () => {
    const unknown = { ...details, googlePlay: null, android: null };
    expect(
      channels({ ...data, player: unknown }, "available", "Android").player,
    ).toEqual(channels(null, "generic", "both").player);
    for (const edition of ["generic", "available", "stores"] as const) {
      expect(JSON.stringify(channels(data, edition, "both"))).not.toContain(
        "testing.example",
      );
    }
  });

  it.each(["internal", "closed"] as const)(
    "keeps %s access explicit and prefers a beta invitation for Apple testers",
    (edition) => {
      const links = channels(data, edition, "both");
      expect(links.player.map((l) => l.url)).toEqual([
        details.testFlight,
        details[edition],
      ]);
      expect(links.gameday[1]?.url).toBe(details[edition]);
      expect(channels(data, edition, "Android").player).toEqual([
        links.player[1],
      ]);
      expect(
        channels(
          { ...data, player: { ...details, testFlight: false } },
          edition,
          "iPhone",
        ).player[0]?.url,
      ).toBe(details.appStore);
    },
  );
});
