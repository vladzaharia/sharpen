import { APP_NAMES } from "./core/app-names";
import { isBuild } from "./core/app-versions";
import { DOWNLOADS_URL, TESTFLIGHT } from "./core/downloads";

type Product = keyof typeof TESTFLIGHT;
export type Market = "US" | "CA";
// Each response contains only destinations we control. A store returning
// an error is different from a store confirming it has no current listing.
type Result = string | null | false;
export type Distribution = {
  appStore: Result;
  testFlight: Result;
  googlePlay: Result;
  android: Result;
  internal: string;
  closed: string;
};
export type Promotion = Record<Product, Distribution>;

const registrations = {
  player: { apple: "6847098988", internal: "4700007948421674674" },
  gameday: { apple: "6847099349", internal: "4701435343227317213" },
} as const;

async function check(
  probe: string,
  destination: string,
  available: (body: string) => boolean,
): Promise<Result> {
  try {
    // Send no operator credentials, team data or referrer. Never use a URL
    // from the request or the response as a fetch or QR destination.
    const response = await fetch(probe, {
      redirect: "manual",
      headers: { "Accept-Language": "en-US" },
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return response.status === 404 ? false : null;
    }
    return available(await response.text()) ? destination : false;
  } catch {
    return null;
  }
}

function listedOnPlay(html: string, bundle: string, market: Market) {
  const script =
    /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/i.exec(
      html,
    )?.[1];
  if (!script) throw new Error("Play listing unavailable");
  const app = JSON.parse(script);
  const target = new URL(app.url);
  const offers = Array.isArray(app.offers) ? app.offers : [app.offers];
  return (
    app["@type"] === "SoftwareApplication" &&
    target.origin === "https://play.google.com" &&
    target.searchParams.get("id") === bundle &&
    offers.some(
      (offer: { availability?: string; priceCurrency?: string }) =>
        offer?.availability === "https://schema.org/InStock" &&
        offer.priceCurrency === (market === "US" ? "USD" : "CAD"),
    )
  );
}

/** The newest Android build in our own release feed, or null when it cannot be read. */
export async function releasedBuild(app: string): Promise<number | null> {
  const slug = app.toLowerCase();
  try {
    const response = await fetch(
      new URL(`android/${slug}.json`, DOWNLOADS_URL).href,
      { signal: AbortSignal.timeout(5000), redirect: "error" },
    );
    if (!response.ok) return null;
    const release = await response.json<{
      packageName?: unknown;
      versionCode?: unknown;
    }>();
    return release.packageName === `here.sharpen.${slug}` &&
      isBuild(release.versionCode)
      ? release.versionCode
      : null;
  } catch {
    return null;
  }
}

async function distribution(
  app: Product,
  market: Market,
): Promise<Distribution> {
  const { apple, internal } = registrations[app];
  const name = APP_NAMES[app];
  const slug = name.toLowerCase();
  const bundle = `here.sharpen.${slug}`;
  const beta = TESTFLIGHT[app];
  const play = `https://play.google.com/store/apps/details?id=${bundle}`;
  const region = market.toLowerCase();
  const [appStore, testFlight, googlePlay, android] = await Promise.all([
    check(
      `https://itunes.apple.com/lookup?id=${apple}&country=${region}`,
      `https://apps.apple.com/${region}/app/id${apple}`,
      (text) => {
        const result = JSON.parse(text);
        const item = result.results?.[0];
        return (
          result.resultCount === 1 &&
          item?.bundleId === bundle &&
          String(item.trackId) === apple
        );
      },
    ),
    check(
      beta,
      beta,
      (html) =>
        html.includes(`Join the ${name} by Sharpen beta`) &&
        html.includes(beta.replace("https:", "itms-beta:")) &&
        !/beta (?:is full|isn.t accepting|is not accepting|has expired|has ended)|not accepting new testers/i.test(
          html,
        ),
    ),
    check(`${play}&hl=en&gl=${market}`, play, (html) =>
      listedOnPlay(html, bundle, market),
    ),
    check(
      new URL(`android/${slug}.json`, DOWNLOADS_URL).href,
      `${DOWNLOADS_URL}#${slug}`,
      (text) => {
        const release = JSON.parse(text);
        return (
          release.packageName === bundle &&
          release.channel === "direct" &&
          release.versionCode > 0
        );
      },
    ),
  ]);
  // Play enrollment pages require an invited account. They can never
  // supply evidence that the public listing is available.
  return {
    appStore,
    testFlight,
    googlePlay,
    android,
    internal: `https://play.google.com/apps/internaltest/${internal}`,
    closed: `https://play.google.com/apps/testing/${bundle}`,
  };
}

export async function promotion(market: Market): Promise<Promotion> {
  const [player, gameday] = await Promise.all([
    distribution("player", market),
    distribution("gameday", market),
  ]);
  return { player, gameday };
}
