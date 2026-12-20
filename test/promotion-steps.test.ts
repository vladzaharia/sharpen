import { expect, it } from "vitest";
import { publicUrl } from "../src/hosts";
import { CANONICAL_ORIGIN } from "../src/origin";
import { channels } from "../web/promotion/links";
import { phoneScreens, steps } from "../web/promotion/steps";
import { widgetCaption, widgetGuide } from "../web/promotion/widgets";

it("pairs eight real game-day screens with one role and phone, including a public guide fallback", async () => {
  const images = new Set<string>();
  const generic = channels(null, "generic", "both");
  for (const app of ["player", "gameday"] as const) {
    const player = app === "player";
    for (const phone of ["iPhone", "Android"] as const) {
      const image = await phoneScreens(app, phone);
      expect(image.startsWith("data:image/webp;base64,")).toBe(true);
      images.add(image);
      const { svg, links } = steps(app, "North & South", generic, {
        phone,
        image,
      });
      expect(links).toEqual(generic[app]);
      expect(svg).toContain("North &amp; South");
      expect(svg).toContain(`Game day on ${phone}`);
      const copy = [...svg.matchAll(/<text [^>]+>([^<]+)<\/text>/g)].map(
        (m) => m[1],
      );
      expect(copy).toContain(
        `${player ? "Follow trip" : "Follow team"} on ${phone}`,
      );
      if (player) {
        expect(copy).toContain("Check your gear");
        expect(copy).toContain("Check your jersey and room");
        expect(copy).toContain("Log a skate for a saved pair");
        expect(copy.join(" ")).not.toMatch(/Rally|Follow team|Roll call/);
      } else {
        const first = copy.indexOf("Need a goalie? Ask a sub");
        expect(copy.slice(first, first + 8)).toEqual([
          "Need a goalie? Ask a sub",
          "Check who hasn’t replied",
          "Mark arrivals in Roll call",
          "Check the minimum to start",
          "Already confirmed? Tap Team",
          "Review the lineup if available",
          "Confirm attendance if asked",
          "Choose MVP if needed",
        ]);
        expect(copy).toContain(
          "“In” is a reply. “Here” means someone marked your arrival.",
        );
        expect(copy.join(" ")).not.toMatch(
          /Stride|trip|directions|gear|home|jersey/i,
        );
      }
      const target = svg.match(/<g data-link-index="0"[^>]*>(.*?)<\/g>/s)?.[1];
      expect(target).toContain(`Open the ${player ? "Stride" : "Rally"} guide`);
      expect(svg).not.toMatch(/<script|https:\/\/|TestFlight|Google Play/);
      expect(svg.match(/data-link-index=/g)).toHaveLength(1);
      expect(svg.match(/<image /g)).toHaveLength(2);
      expect(svg).toContain(`href="${image}"`);
    }
  }
  expect(images.size).toBe(4);
});

it("rejects the other platform or two links and matches testing advice to the selected invitation", () => {
  const data = channels(null, "generic", "both");
  const apple = {
    label: "TestFlight",
    platform: "iPhone",
    url: "https://example.test/flight",
  } as const;
  const android = {
    label: "Play closed test",
    platform: "Android",
    url: "https://example.test/closed",
  } as const;
  const print = () =>
    steps("gameday", "", data, {
      phone: "Android",
      image: "data:image/webp;base64,AA==",
    });
  data.gameday = [apple, android];
  expect(print).toThrow("Choose one phone");
  data.gameday = [apple];
  expect(print).toThrow("Choose one phone");
  data.gameday = [android];
  const result = print();
  expect(result.links).toEqual([android]);
  expect(result.svg).toContain("Join the Play closed test");
  expect(result.svg).toContain("invited Google account");
  expect(result.svg).not.toContain("TestFlight");
});

it("keeps the invitation, advice and call to action together when either store opens", () => {
  const listing = {
    appStore: "https://store.example/ios",
    testFlight: "https://beta.example/ios",
    googlePlay: "https://store.example/android",
    android: "https://download.example/android",
    internal: "https://test.example/internal",
    closed: "https://test.example/closed",
  };
  const beta = { ...listing, appStore: null, googlePlay: false } as const;
  for (const [distribution, phone, channel, action, hint] of [
    [
      listing,
      "iPhone",
      "appStore",
      "Get Stride on the App Store",
      "Live Activities",
    ],
    [
      listing,
      "Android",
      "googlePlay",
      "Get Stride on Google Play",
      "Expand the notification",
    ],
    [
      beta,
      "iPhone",
      "testFlight",
      "Try Stride in TestFlight",
      "Install TestFlight",
    ],
    [
      beta,
      "Android",
      "android",
      "Download Stride for Android",
      "Expand the notification",
    ],
  ] as const) {
    const selected = channels(
      { player: distribution, gameday: listing },
      "available",
      phone,
    );
    const { svg, links } = steps("player", "", selected, {
      phone,
      image: "data:image/webp;base64,AA==",
    });
    expect(links.map((l) => l.url)).toEqual([listing[channel]]);
    expect(svg).toContain(action);
    expect(svg).toContain(hint);
    expect(svg).not.toMatch(/invited|internal test|closed test/);
    if (channel !== "testFlight") expect(svg).not.toContain("TestFlight");
  }
});

it("prints both widgets for one phone with one shared setup code", async () => {
  const captures = new Set<string>();
  for (const phone of ["iPhone", "Android"] as const) {
    const image = await phoneScreens("sharpen", phone);
    expect(image.startsWith("data:image/webp;base64,")).toBe(true);
    captures.add(image);
    const { svg, links } = widgetGuide(
      "Ice & Co",
      channels(null, "generic", phone),
      { phone, image },
    );
    const section = phone === "iPhone" ? "apple-widget" : "android-widget";
    expect(links).toEqual([
      {
        label: "Widget guide",
        url: publicUrl(`/docs/start/shortcuts#${section}`, CANONICAL_ORIGIN),
      },
    ]);
    expect(svg).toContain("Ice &amp; Co");
    expect(svg).toContain(`href="${image}"`);
    expect(svg).toContain("Captains &amp; alternates");
    expect(svg).toContain("Mark who’s here in Roll call.");
    expect(svg).toContain(
      phone === "iPhone" ? "iPhone preview" : "Tap Widgets.",
    );
    expect(svg.match(/data-link-index=/g)).toHaveLength(1);
    expect(svg).not.toMatch(
      /<script|https:\/\/|TestFlight|Google Play|Play closed test/,
    );
  }
  expect(captures.size).toBe(2);
});

const release = (app: string) => ({
  appStore: false as const,
  testFlight: `https://example.test/${app}/flight`,
  googlePlay: null,
  android: `https://example.test/${app}/direct`,
  internal: `https://example.test/${app}/internal`,
  closed: `https://example.test/${app}/closed`,
});
const apps = {
  player: release("stride"),
  gameday: { ...release("rally"), testFlight: null },
};

it.each(["Android", "iPhone"] as const)(
  "pairs the %s video with its own setup code and only the selected downloads",
  (phone) => {
    const apple = phone === "iPhone";
    const url = publicUrl(
      apple
        ? "/docs/start/shortcuts#apple-widget"
        : "/docs/start/shortcuts#android-widget",
      CANONICAL_ORIGIN,
    );
    for (const edition of [
      "generic",
      "available",
      "stores",
      "internal",
      "closed",
    ] as const) {
      const links = channels(apps, edition, phone);
      const body = widgetCaption("North Shore", links, phone);
      expect(body).toContain(
        `North Shore · Next game widgets · ${apple ? "iPhone preview" : "Android"}`,
      );
      expect(body).toContain("Roll call");
      expect(body.match(/^https:\/\/\S+$/gm)).toEqual([
        url,
        ...[...links.player, ...links.gameday]
          .filter((l) => l.platform)
          .map((l) => l.url),
      ]);
      expect(body.includes("invited Google account")).toBe(
        !apple && (edition === "internal" || edition === "closed"),
      );
      expect(body.includes("leave the internal test")).toBe(
        !apple && edition === "closed",
      );
      expect(body.includes("install TestFlight first")).toBe(
        apple && edition !== "generic" && edition !== "stores",
      );
      expect(body).not.toContain("Rally · TestFlight");
      expect(widgetCaption("@everyone", links, phone)).not.toContain(
        "@everyone",
      );
    }
  },
);

it("keeps each widget download, fallback and tester instruction on its phone", () => {
  const image = "data:image/webp;base64,AA==";
  const iphone = widgetGuide("", channels(apps, "available", "iPhone"), {
    phone: "iPhone",
    image,
  });
  expect(iphone.links).toMatchObject([
    { label: "Stride", channel: "TestFlight", url: apps.player.testFlight },
    {
      label: "Rally",
      channel: "Widget guide",
      url: expect.stringMatching(/#apple-widget$/),
    },
  ]);
  expect(iphone.svg).toContain("install TestFlight first");
  expect(iphone.svg).not.toContain("invited Google account");
  const android = { phone: "Android" as const, image };
  const closed = widgetGuide("", channels(apps, "closed", "Android"), android);
  expect(closed.links.map((link) => link.url)).toEqual([
    apps.player.closed,
    apps.gameday.closed,
  ]);
  expect(closed.svg).toContain("use the invited Google account");
  expect(closed.svg).not.toContain("TestFlight");
  expect(
    [...closed.svg.matchAll(/data-link-index="(\d)"/g)].map((m) => m[1]),
  ).toEqual(["0", "1"]);
  const stores = widgetGuide("", channels(apps, "stores", "Android"), android);
  expect(stores.links).toHaveLength(1);
  expect(stores.svg).not.toMatch(/invited Google account|Download|TestFlight/);
  expect(() =>
    widgetGuide("", channels(apps, "available", "iPhone"), android),
  ).toThrow("Choose one phone");
  expect(() =>
    widgetGuide("", channels(apps, "available", "both"), android),
  ).toThrow("Choose a phone");
});
