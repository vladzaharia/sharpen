import { APP_NAMES } from "../../src/core/app-names";
import { publicUrl } from "../../src/hosts";
import { CANONICAL_ORIGIN } from "../../src/origin";
import type { Distribution, Promotion } from "../../src/promotion";

export type Product = keyof Promotion;
export type Selection = Product | "sharpen";
export type Edition =
  | "generic"
  | "available"
  | "stores"
  | "internal"
  | "closed";
export type Device = "both" | "iPhone" | "Android";
export type Link = {
  label: string;
  url: string;
  platform?: Exclude<Device, "both">;
  channel?: string;
};
export type Channels = Record<Product, Link[]>;
export const apps = ["player", "gameday"] as const;
export const destinations = {
  appStore: "App Store",
  testFlight: "TestFlight",
  googlePlay: "Google Play",
  android: "Android download",
  internal: "Play internal test",
  closed: "Play closed test",
} as const;

function guide(app: Product): Link {
  const path = app === "player" ? "/docs/player/app" : "/docs/captain/game-day";
  return {
    label: "Web guide",
    url: new URL(publicUrl(path, CANONICAL_ORIGIN), CANONICAL_ORIGIN).href,
  };
}

// A tester invitation must be selected explicitly. An unknown storefront,
// a full beta and an unlisted app never become install links.
function forApp(
  app: Product,
  distribution: Distribution | undefined,
  edition: Edition,
  device: Device,
): Link[] {
  if (edition === "generic" || !distribution) return [guide(app)];
  const links: Link[] = [];
  function add(
    platform: Exclude<Device, "both">,
    ...choices: (keyof Distribution)[]
  ) {
    if (device !== "both" && device !== platform) return;
    for (const channel of choices) {
      const url = distribution?.[channel];
      if (url) {
        links.push({ label: destinations[channel], url, platform });
        return;
      }
    }
  }
  if (edition === "stores") {
    add("iPhone", "appStore");
    add("Android", "googlePlay");
  } else if (edition === "available") {
    add("iPhone", "appStore", "testFlight");
    add("Android", "googlePlay", "android");
  } else {
    add("iPhone", "testFlight", "appStore");
    add("Android", edition);
  }
  return links.length ? links : [guide(app)];
}

export function channels(
  distribution: Promotion | null,
  edition: Edition,
  device: Device,
): Channels {
  return {
    player: forApp("player", distribution?.player, edition, device),
    gameday: forApp("gameday", distribution?.gameday, edition, device),
  };
}

// Paired artwork is rendered for one phone type at a time. Each QR code
// stays large enough to scan. Cards always serve one role. The guide fits all four.
export function artworkLinks(app: Selection, links: Channels): Link[] {
  if (app !== "sharpen") return links[app];
  return apps.map((product) => {
    const link = links[product][0];
    if (!link || links[product].length !== 1)
      throw new Error("Choose a phone for the poster.");
    return {
      ...link,
      label: APP_NAMES[product],
      channel: link.platform ? link.label : undefined,
    };
  });
}
