import { fixtureMedia } from "../browser-media.mjs";
import { renamed } from "./admin.mjs";
import {
  capture,
  contextOptions,
  guildId,
  origin,
  pinnedMs,
  wanted,
} from "./common.mjs";

/** [name, path, capture options]; `act` runs after the page has loaded. */
const screens = [
  ["settings-roles", "/settings/roles", {}],
  ["settings-channels", "/settings/channels", {}],
  ["settings-time", "/settings/time", {}],
  ["settings-teams", "/settings/teams", {}],
  ["settings-ice-times", "/settings/ice-times", {}],
  [
    "settings-leagues",
    "/settings/teams",
    {
      act: async (page) => {
        await page
          .getByRole("button", { name: "League for Ice Owls", exact: true })
          .click();
        await page.getByRole("dialog", { name: "Ice Owls" }).waitFor();
        await page.waitForTimeout(500);
      },
      selector: "[role=dialog]",
    },
  ],
  [
    "team-messages",
    "/teams/5c4533ae-612f-4a56-9e89-249a55dac16c",
    {
      act: async (page) => {
        await page
          .getByRole("button", { name: "Edit", exact: true })
          .last()
          .click();
        await page.getByRole("dialog").waitFor();
        await page.waitForTimeout(500);
      },
      selector: "[role=dialog]",
    },
  ],
  [
    "game-result",
    "/games/g-started",
    {
      act: async (page) => {
        await page
          .getByRole("button", { name: "Enter result" })
          .first()
          .click();
        await page.getByRole("dialog", { name: "Enter result" }).waitFor();
        await page.waitForTimeout(500);
      },
      selector: "[role=dialog]",
    },
  ],
  [
    "session-new",
    "/sessions",
    {
      act: async (page) => {
        await page
          .getByRole("button", { name: "Schedule", exact: true })
          .click();
        await page.getByRole("dialog", { name: "Schedule session" }).waitFor();
        await page.waitForTimeout(500);
      },
      selector: "[role=dialog]",
    },
  ],
  [
    "players-detail",
    "/players",
    {
      act: async (page) => {
        await page
          .locator("main")
          .getByRole("button", { name: "Gus" })
          .first()
          .click();
        const sheet = page.getByRole("dialog");
        await sheet.waitFor();
        await page.waitForTimeout(2000);
      },
      // The sheet runs the height of the page: keep the part with content.
      measure: (page) =>
        page.getByRole("dialog").evaluate((el) => {
          const box = el.getBoundingClientRect();
          let low = box.top;
          for (const child of el.querySelectorAll("*"))
            if (!child.children.length)
              low = Math.max(low, child.getBoundingClientRect().bottom);
          return {
            x: Math.max(0, box.x - 12),
            y: 0,
            width: Math.min(
              innerWidth - Math.max(0, box.x - 12),
              box.width + 24,
            ),
            height: Math.min(innerHeight, low + 24),
          };
        }),
    },
  ],
];

// Added shots for the second round.
export async function run(kinds) {
  const { chromium } = await import("playwright");
  const realNow = Date.now;
  Date.now = () => pinnedMs;
  const { installAdmin } = await import("./admin-mock.mjs");
  Date.now = realNow;
  const browser = await chromium.launch({ headless: true });
  for (const kind of kinds) {
    for (const [name, path, options] of screens) {
      if (!wanted(`admin-${name}-${kind}`)) continue;
      // The sheet's rows overlap at phone width (an app layout fault), so desktop only.
      if (name === "players-detail" && kind === "phone") continue;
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
          if (attempt === 4) throw error;
          await page.waitForTimeout(3000);
        }
      }
      await page.waitForSelector("main h1, main h2, main", { timeout: 15000 });
      await page.waitForTimeout(1500);
      await options.act?.(page);
      const clip = await options.measure?.(page);
      await capture(page, `admin-${name}-${kind}`, {
        ...options,
        act: undefined,
        measure: undefined,
        ...(clip ? { clip, selector: undefined } : {}),
      });
      await context.close();
    }
  }
  await browser.close();
}
