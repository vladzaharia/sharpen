import { fixtureMedia } from "../browser-media.mjs";
import {
  capture,
  contextOptions,
  guildId,
  origin,
  pinnedMs,
  wanted,
} from "./common.mjs";

/** The mock's own names, swapped for the cast on the way out. */
const words = [
  ["Alex Skater", "Kim"],
  ["Alex Rowe", "Nik"],
  ["Alex S", "Kim"],
  ["Jordan Reed", "Sam"],
  ["Jordan Pike", "Moe"],
  ["Jordan", "Sam"],
  ["Sam Chen", "Nik"],
  ["Sam Ilves", "Ola"],
  ["Mika Rowan", "Bo"],
  ["Rae Holm", "Rae"],
  ["Cara Lind", "Tay"],
  ["Jane Doe", "Gus"],
  ["Jane Dow", "Gus"],
  ["Jamie Holt", "Lu"],
  ["Jamie H", "Lu"],
  ["Theodore Brandt", "Jo"],
  ["Theo Brandt", "Jo"],
  ["Priya Shah", "Dee"],
  ["Grace Liu", "Jo"],
  ["Vlad", "Kim"],
  ["Marco Ruiz", "Kim"],
  ["Nadia Okafor", "Sam"],
  ["Tess Wu", "Bo"],
  ["Mia Tran", "Rae"],
  ["Sol Park", "Nik"],
  ["Ivan Petrov", "Ola"],
  ["Rae Park", "Rae"],
  ["Kim Lee", "Kim"],
  ["Lu Chen", "Lu"],
  ["Moe Diaz", "Moe"],
  ["Sam Roe", "Sam"],
  ["Nik Voss", "Nik"],
  ["Ola Berg", "Ola"],
  ["Vic Hart", "Dee"],
  ["Sid Park", "Gus"],
  ["Yuki", "Moe"],
  ["Alex", "Tay"],
  ["Kraken Blue", "Ice Owls"],
  ["Kraken Red", "Barn Owls"],
  ["Kraken Iceplex", "Kirkland"],
  ["Orcas", "Lakers"],
  ["Sharks", "Renton"],
  ["Wolves", "Northshore"],
  ["Blue Team", "Barn Owls"],
  ["Purple Team", "Snowy Owls"],
  ["Red Team", "Snowy Owls"],
  ["Winter 2030", "Winter 2026"],
  ["Spring 2030", "Spring 2027"],
  ["Fog Hawks", "Fog Hawks"],
  ["North Shore", "Owls Hockey"],
  ["Harbor Hockey", "Owls Hockey"],
];
const swap = (text) => {
  const pattern = new RegExp(
    words
      .map(([from]) => from)
      .sort((a, b) => b.length - a.length)
      .join("|"),
    "g",
  );
  return text.replace(
    pattern,
    (hit) => words.find(([from]) => from === hit)[1],
  );
};
export const renamed = (page) => ({
  route: (url, handler) =>
    page.route(url, (route, request) =>
      handler(
        new Proxy(route, {
          get: (target, key) =>
            key === "fulfill"
              ? (options) =>
                  target.fulfill(
                    options?.json
                      ? {
                          ...options,
                          json: JSON.parse(swap(JSON.stringify(options.json))),
                        }
                      : options,
                  )
              : typeof target[key] === "function"
                ? target[key].bind(target)
                : target[key],
        }),
        request,
      ),
    ),
});

/** The setup with the Event choice made, so the sheet shows the event select. */
async function scanSetup(page) {
  const setup = page.getByRole("dialog", { name: "Scan setup", exact: true });
  await setup.getByRole("radio", { name: "Event", exact: true }).check();
  await setup
    .getByRole("combobox", { name: "Event", exact: true })
    .selectOption("100000000000000050");
  await page.waitForTimeout(500);
}

/** Opens the label for a booked player: the Friday event, then the review. */
async function scanFriday(page) {
  const setup = page.getByRole("dialog", { name: "Scan setup", exact: true });
  await setup.getByRole("radio", { name: "Event", exact: true }).check();
  await setup
    .getByRole("combobox", { name: "Event", exact: true })
    .selectOption("100000000000000050");
  await setup.getByRole("button", { name: "Open label", exact: true }).click();
  await page.getByRole("dialog", { name: /^Jersey/ }).waitFor();
  await page.waitForTimeout(800);
}

/** [name, path, capture options] */
const screens = [
  ["overview", "/dashboard", {}],
  ["teams", "/teams", {}],
  ["team", "/teams/5c4533ae-612f-4a56-9e89-249a55dac16c", {}],
  ["players", "/players", {}],
  ["people", "/profiles", {}],
  ["games", "/games", {}],
  ["game", "/games/g-next", {}],
  ["league", "/league", {}],
  ["settings", "/settings", {}],
  ["settings-sharpening", "/settings/sharpening", {}],
  ["sessions", "/sessions", {}],
  ["event", "/events/100000000000000085", {}],
  ["requests", "/requests", {}],
  ["hollows", "/hollows", {}],
  ["labels", "/labels", {}],
  [
    "scan",
    "/apps/sharpening",
    { selector: "[role=dialog]", fit: true, act: scanSetup },
  ],
  ["scan-result", "/s/0123456789AB", { act: scanFriday }],
];

export async function run(kinds) {
  const { chromium } = await import("playwright");
  // The mock builds its dates from the clock once, when it loads.
  const realNow = Date.now;
  Date.now = () => pinnedMs;
  const { installAdmin } = await import("./admin-mock.mjs");
  Date.now = realNow;
  const browser = await chromium.launch({ headless: true });
  const only = process.env.DOCS_ADMIN_ONLY;
  for (const kind of kinds) {
    for (const [name, path, options] of screens) {
      if (only && name !== only) continue;
      if (!wanted(`admin-${name}-${kind}`)) continue;
      const context = await browser.newContext(contextOptions(kind));
      await context.clock.install({ time: pinnedMs });
      const page = await context.newPage();
      page.on("pageerror", (error) => console.log(`${name}: ${error.message}`));
      await fixtureMedia(page);
      await installAdmin(renamed(page), origin);
      const join = path.includes("?") ? "&" : "?";
      for (let attempt = 1; ; attempt++) {
        try {
          await page.goto(`${origin}${path}${join}guild=${guildId}`, {
            waitUntil: "domcontentloaded",
          });
          break;
        } catch (error) {
          // The preview restarts when a source file changes.
          if (attempt === 4) throw error;
          await page.waitForTimeout(3000);
        }
      }
      await page.waitForSelector("main h1, main h2, main", { timeout: 15000 });
      await page.waitForTimeout(1500);
      await options.act?.(page);
      const shot = { ...options, act: undefined };
      await capture(
        page,
        `admin-${name}-${kind}`,
        name === "scan-result" ? { selector: "[role=dialog]" } : shot,
      );
      await context.close();
    }
  }
  await browser.close();
}
