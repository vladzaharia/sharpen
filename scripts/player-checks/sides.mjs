import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import {
  guildId,
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  settle,
  sharpeningPayload,
} from "./fixture.mjs";
import { sample } from "./mobile-trip.mjs";

// What opens beside a page leaves the page as it is: the same element, at the same place, and
// nothing of it read again.
/** Panels of a few controls. */
const SHORT = ["sub-requests", "reminders", "duties"];
const SIDES = [
  "sub-requests",
  "reminders",
  "duties",
  "credits",
  "blocked",
  "messages",
];
const PLACES = ["/schedule", "/games", "/games/g1", "/hone"];
// The sides' own reads. Notices are made of the player's own summary, `/api/player`.
const OWN =
  /\/api\/(player$|player\/(me|credits|action|home|hone\/privacy)|account|people\/blocks|profile)/;

const state = (page) =>
  page.evaluate(() => ({
    path: location.pathname,
    side: new URLSearchParams(location.search).get("side"),
    same: !!window.__page?.isConnected,
    // From 1100 px the main area scrolls, below that the window.
    y: scrollY + document.querySelector(".shell-shell__main").scrollTop,
    title: document.querySelector(".shell-side--task h2, [role=dialog] h2")
      ?.textContent,
  }));

/** The menu's own link, or the header's button for notices. Dispatched: a link may stand in a
 * folded group, and Playwright would scroll the page to reach it. */
async function go(page, side) {
  if (side === "messages")
    return page.getByRole("button", { name: "Notices" }).dispatchEvent("click");
  // Settings lists its panels; the menu has only Settings.
  if (side === "sub-requests") {
    await go(page, "settings");
    return page
      .locator('.stride-settings a[href*="side=sub-requests"]')
      .dispatchEvent("click");
  }
  const link = page
    .locator(`a[href*="side=${encodeURIComponent(side)}"]`)
    .first();
  if (!(await link.count()))
    await page.getByRole("button", { name: "Everything" }).click();
  await link.dispatchEvent("click", {}, { timeout: 8000 });
}

/** A phone app knows the account at Settings' old address, with `guild` and `sig` and nothing
 * else. While a sign-in is linked the person stands exactly there, and the account stays. */
async function links(browser, origin, shots) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
    userAgent: "Mozilla/5.0 SharpenAuth/2 SharpenNative/1 iOS Stride",
  });
  try {
    await fixtureMedia(page);
    await mockPlayer(page, origin, {});
    await page.route("**/api/account/methods", (route) =>
      route.fulfill({
        json: {
          csrf: "c",
          canChange: true,
          methods: [
            { id: "apple", label: "Apple", removable: true, action: "add" },
          ],
        },
      }),
    );
    await page.route("**/api/account/link-ticket", (route) =>
      route.fulfill({ json: { ticket: "t".repeat(43) } }),
    );
    await page.goto(`${playerUrl(origin, "/schedule")}&side=account`);
    await page
      .getByRole("button", { name: "Link Apple" })
      .click({ timeout: 8000 })
      .catch(async (error) => {
        await page.screenshot({ path: `${shots}/link.png` });
        throw new Error(`${page.url()} ${error.message}`);
      });
    const ready = page.locator('a[href*="/auth/link/apple/"]');
    await ready.waitFor();
    const here = new URL(page.url());
    assert.deepEqual(
      [here.pathname, [...here.searchParams.keys()]],
      ["/apps/player/settings", ["guild"]],
      `linking stands at ${here.href}`,
    );
    const next = new URL(
      await ready.getAttribute("href"),
      origin,
    ).searchParams.get("next");
    assert.equal(next, `${here.pathname}${here.search}`);
  } finally {
    await page.close();
  }
}

/** Settings and the trips' own parts, beside a page that uses the same fields of the address:
 * Find ice stays, whatever is pressed beside it. */
async function trips(browser, origin, width) {
  const page = await browser.newPage({
    viewport: { width, height: 900 },
    reducedMotion: "reduce",
  });
  try {
    await fixtureMedia(page);
    await mockPlayer(page, origin, {
      player: true,
      sharpening: sharpeningPayload(PINNED_NOW),
    });
    await page.route(`${origin}/api/player/device**`, (route) =>
      route.fulfill({ json: sample(PINNED_NOW) }),
    );
    await page.goto(`${playerUrl(origin, "/schedule")}&preference=ice`);
    await page.locator(".calendar-schedule").waitFor();
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => {
      window.__page = document.querySelector(".calendar-schedule");
    });
    const stands = async (side) => {
      const said = `${width} Find ice, ${side}`;
      await page
        .waitForFunction(
          (side) => new URLSearchParams(location.search).get("side") === side,
          side,
          { timeout: 8000 },
        )
        .catch(() => {
          throw new Error(`${said}: ${page.url()}`);
        });
      await page.waitForLoadState("networkidle");
      assert.deepEqual(
        await page.evaluate(() => {
          const fields = new URLSearchParams(location.search);
          return [
            location.pathname,
            fields.get("preference"),
            fields.get("trip"),
            !!window.__page?.isConnected,
          ];
        }),
        ["/apps/player/schedule", "ice", null, true],
        said,
      );
    };
    // The menu has a "Settings" of its own.
    const beside = page.locator(".shell-side--task, [role=dialog]").last();
    const press = (name) =>
      beside
        .getByRole("button", { name })
        .or(beside.getByRole("link", { name }))
        .first()
        .click({ timeout: 8000 });
    await go(page, "settings");
    await stands("settings");
    await press(/^Credits/);
    await page.waitForFunction(() => /side=credits/.test(location.search));
    await press("Back to Settings");
    await stands("settings");
    await press("Trips and alarms");
    await stands("trips");
    // A trip's settings are a place of the Trip page, not a part of the side.
    await press(/^Trip settings/);
    await page.waitForFunction(() =>
      /preference=trips\.times/.test(location.search),
    );
    await page.goBack();
    await page.waitForFunction(() => /side=trips/.test(location.search));
  } finally {
    await page.close();
  }
}

/** The bag and the rink kit open beside a page and leave it as it is. */
async function kit(browser, origin, width) {
  const page = await browser.newPage({
    viewport: { width, height: 900 },
    reducedMotion: "reduce",
  });
  try {
    await fixtureMedia(page);
    await mockPlayer(page, origin, { player: true });
    await page.route(`${origin}/api/player/device**`, (route) =>
      route.fulfill({ json: sample(PINNED_NOW) }),
    );
    await page.goto(`${playerUrl(origin, "/schedule")}&preference=trips`);
    await page.getByRole("region", { name: "Trip", exact: true }).waitFor();
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => {
      window.__page = document.querySelector("main section");
    });
    const at = new URL(page.url()).pathname;
    const stands = async (side) => {
      await page.waitForFunction(
        (side) => new URLSearchParams(location.search).get("side") === side,
        side,
        { timeout: 8000 },
      );
      assert.deepEqual(
        await page.evaluate(() => [
          location.pathname,
          !!window.__page?.isConnected,
        ]),
        [at, true],
        `${width} the trip beside ${side}`,
      );
    };
    const beside = page.locator(".shell-side__slot");
    await page.locator('a[href*="side=kit"]').first().click();
    await beside.getByRole("group", { name: "In the bag" }).waitFor();
    await stands("kit/bag/game-g1");
    await beside.getByRole("button", { name: "At the rink" }).click();
    await stands("kit/rink/game-g1");
    await page.getByRole("button", { name: "Close" }).last().click();
    await stands(null);
  } finally {
    await page.close();
  }
}

/** On a phone a side has one height, and its title one place, while it reads, when it is read and
 * when the read failed. Laid out, so the way in is not counted. */
async function heights(browser, origin) {
  for (const fails of [false, true]) {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    try {
      await fixtureMedia(page);
      await mockPlayer(page, origin, { player: true, meFields: {} });
      await page.goto(playerUrl(origin, "/schedule"));
      await page.locator("main h1, main h2").first().waitFor();
      await page.waitForLoadState("networkidle");
      // The sides' own reads are held until the sheet has stood for some frames.
      let release;
      const held = new Promise((resolve) => {
        release = resolve;
      });
      await page.route(OWN, async (route) => {
        await held;
        return fails ? route.abort() : route.fallback();
      });
      await page.evaluate(() => {
        window.__tall = new Set();
        const look = () => {
          const sheet = document.querySelector(".shell-side--sheet");
          const title = sheet?.querySelector("h2");
          if (title)
            window.__tall.add(`${sheet.offsetHeight} ${title.offsetTop}`);
          requestAnimationFrame(look);
        };
        look();
      });
      const seen = {};
      for (const side of [...SIDES, "settings"]) {
        await page.evaluate(() => window.__tall.clear());
        // Opened by itself, as a link does: Settings before it has a height of its own.
        if (side === "sub-requests")
          await page.evaluate((side) => {
            const there = new URL(location.href);
            there.searchParams.set("side", side);
            history.pushState(history.state, "", there);
          }, side);
        else await go(page, side);
        const close = page.getByRole("button", { name: "Close" }).last();
        await close.waitFor();
        await page.evaluate(async () => {
          for (let frame = 0; frame < 10; frame++)
            await new Promise(requestAnimationFrame);
        });
        release();
        await page.waitForLoadState("networkidle");
        seen[side] = await page.evaluate(() => [...window.__tall]);
        await close.click();
        await close.waitFor({ state: "detached" });
      }
      // A few controls stand as high as they are, everything else fills the phone.
      const tall = Object.entries(seen)
        .filter(([side]) => !SHORT.includes(side))
        .flatMap(([, one]) => one);
      assert.ok(
        Object.values(seen).every((one) => one.length === 1) &&
          new Set(tall.map((one) => one.split(" ")[0])).size === 1,
        `${fails ? "failed" : "read"}: ${JSON.stringify(seen)}`,
      );
      // Opened by a link before the person is read, the height is there from the start.
      await page.unroute(OWN);
      for (const side of SHORT) {
        await page.route(`${origin}/api/player/me**`, async (route) => {
          await new Promise((resolve) => setTimeout(resolve, 600));
          return fails
            ? route.fulfill({ status: 500, json: { error: "Unavailable." } })
            : route.fallback();
        });
        await page.addInitScript(() => {
          window.__high = new Set();
          const look = () => {
            const sheet = document.querySelector(".shell-side--sheet");
            if (sheet?.querySelector(".stride-settings"))
              window.__high.add(sheet.offsetHeight);
            requestAnimationFrame(look);
          };
          look();
        });
        await page.goto(`${playerUrl(origin, "/schedule")}&side=${side}`);
        await page
          .locator(
            fails
              ? ".stride-settings button"
              : ".stride-settings:not([data-holds])",
          )
          .first()
          .waitFor();
        await page.evaluate(async () => {
          for (let frame = 0; frame < 10; frame++)
            await new Promise(requestAnimationFrame);
        });
        const high = await page.evaluate(() => [...window.__high]);
        assert.equal(high.length, 1, `${side}, opened by a link: ${high}`);
      }
    } finally {
      await page.close();
    }
  }
}

/** A side whose code did not come: "Try again" asks for it anew. */
async function lost(browser, origin) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  try {
    await fixtureMedia(page);
    await mockPlayer(page, origin, { player: true });
    await page.route(`${origin}/api/people/blocks**`, (route) =>
      route.fulfill({
        json: {
          players: [{ personId: "p2", name: "Pat", number: "7" }],
          blocked: [],
        },
      }),
    );
    let signal = false;
    let asked = 0;
    await page.route(/player\/settings\.tsx/, (route) => {
      asked += 1;
      return signal ? route.continue() : route.abort();
    });
    await page.goto(playerUrl(origin, "/schedule"));
    await page.locator("main h1, main h2").first().waitFor();
    await page.waitForLoadState("networkidle");
    await go(page, "blocked");
    const again = page.getByRole("button", { name: "Try again" });
    await again.waitFor({ timeout: 8000 });
    signal = true;
    await again.click();
    await page
      .getByLabel("Name or number", { exact: true })
      .waitFor({ timeout: 8000 })
      .catch(() => {
        throw new Error(`Try again brought nothing, asked ${asked} times`);
      });
  } finally {
    await page.close();
  }
}

/** The views of the season run across the page and keep that length beside what is open. */
async function wideViews(browser, origin) {
  for (const width of [1100, 1440, 1900]) {
    const page = await browser.newPage({ viewport: { width, height: 1000 } });
    try {
      await fixtureMedia(page);
      await mockPlayer(page, origin);
      await page.goto(playerUrl(origin, "/profile"));
      const bar = page.getByRole("radiogroup", { name: "Season" });
      const across = async (state) => {
        await settle(page);
        const { right } = placed(await bar.boundingBox());
        const { left: edge } = placed(
          await page.locator(".shell-header__side--right").boundingBox(),
        );
        assert.ok(
          right <= edge && right >= edge - 40,
          `${width} ${state}: the views end at ${right}, the room at ${edge}`,
        );
        assert.ok(
          await bar.evaluate((node) => node.scrollWidth <= node.clientWidth),
          `${width} ${state}: a view is cut`,
        );
      };
      await bar.waitFor();
      await across("alone");
      await go(page, "credits");
      await page.getByRole("button", { name: "Close" }).last().waitFor();
      await across("beside Credits");
    } finally {
      await page.close();
    }
  }
}
const placed = ({ x, width }) => ({ left: x, right: x + width });

export default async function ({ browser, origin, output }) {
  await links(browser, origin, output);
  for (const width of [390, 1440]) {
    await trips(browser, origin, width);
    await kit(browser, origin, width);
  }
  await wideViews(browser, origin);
  await heights(browser, origin);
  await lost(browser, origin);
  for (const width of [390, 820, 1440]) {
    const page = await browser.newPage({
      viewport: { width, height: width < 500 ? 844 : 900 },
      reducedMotion: "reduce",
    });
    try {
      await fixtureMedia(page);
      // They hold Stride, which `/profile` asks before it leads there.
      await mockPlayer(page, origin, { player: true, meFields: {} });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const reads = [];
      page.on("request", (request) => {
        const { pathname } = new URL(request.url());
        if (pathname.startsWith("/api/")) reads.push(pathname);
      });
      page.on("console", (message) => {
        if (message.type() === "error")
          errors.push(message.text().slice(0, 200));
      });
      for (const place of PLACES) {
        await page.goto(playerUrl(origin, place));
        await page.locator("main h1, main h2").first().waitFor();
        await page.waitForLoadState("networkidle");
        const y = await page.evaluate(() => {
          const area = document.querySelector(".shell-shell__main");
          window.__page = document.querySelector("main h1, main h2");
          // Longer than any window, so that every place has somewhere to scroll to.
          area.style.paddingBlockEnd = "1200px";
          scrollTo(0, 120);
          area.scrollTop = 120;
          return scrollY + area.scrollTop;
        });
        assert.ok(y > 0, `${width} ${place} did not scroll`);
        const path = new URL(page.url()).pathname;
        for (const side of SIDES) {
          const before = reads.length;
          await go(page, side);
          const close = page.getByRole("button", { name: "Close" }).last();
          await close.waitFor({ timeout: 8000 }).catch(() => {
            throw new Error(
              `${width} ${place} ${side} did not open: ${page.url()} ${errors.join()}`,
            );
          });
          await page.waitForLoadState("networkidle");
          const open = await state(page);
          const at = `${width} ${place} ${side}`;
          assert.deepEqual(
            [open.path, open.side, open.same, open.y],
            [path, side, true, y],
            `${at}: ${JSON.stringify(open)}`,
          );
          if (output && place === "/schedule")
            await page.screenshot({
              path: `${output}/side-${side.split("/")[0]}-${width}.png`,
            });
          // Back is Close, in one step.
          if (side === "credits") await page.goBack();
          else await close.click();
          await close.waitFor({ state: "detached" });
          const shut = await state(page);
          assert.deepEqual(
            [shut.path, shut.side, shut.same, shut.y],
            [path, null, true, y],
            `${at} closed: ${JSON.stringify(shut)}`,
          );
          assert.deepEqual(
            reads.slice(before).filter((read) => !OWN.test(read)),
            [],
            `${at} read the page again`,
          );
        }
      }
      // The old addresses still lead there, over the first page.
      for (const [old, side] of [
        ["settings?tab=duties&", "duties"],
        ["settings?tab=subs&", "sub-requests"],
        ["settings?tab=discord-reminders&", "reminders"],
        // The old names of the sides, too.
        ["schedule?side=settings/subs&", "sub-requests"],
        ["schedule?side=settings/reminders&", "reminders"],
        ["schedule?side=settings/duties/t1&", "duties/t1"],
        ["settings?tab=extra-usage&", "credits"],
        ["blocked?", "blocked"],
        ["profile?view=profile&", null],
        ["?side=profile&", null],
        ["/profile?", null],
      ]) {
        // A path of its own stands at the root of the host.
        const at = old.startsWith("/")
          ? old
          : `/apps/player${old.startsWith("?") ? "" : "/"}${old}`;
        await page.goto(playerUrl(origin, "/schedule"));
        await page.locator("main h1, main h2").first().waitFor();
        await page.goto(`${origin}${at}guild=${guildId}`);
        // My profile is a page of its own; the others open over the first page.
        await (side
          ? page.getByRole("button", { name: "Close" }).last()
          : page.locator(".stride-me__groups")
        )
          .waitFor()
          .catch(() => {
            throw new Error(
              `${width} ${old} opened nothing: ${page.url()} ${errors.join()}`,
            );
          });
        const now = await state(page);
        assert.deepEqual(
          [now.path, now.side],
          // A side of its own address stays over its page; My profile is a page.
          [
            !side
              ? "/apps/player/me"
              : old.startsWith("schedule")
                ? "/apps/player/schedule"
                : "/apps/player",
            side,
          ],
          `${width} ${old}: ${JSON.stringify(now)}`,
        );
        // The old entry is replaced: Back leaves in one step.
        await page.goBack();
        await page.waitForURL(
          (url) =>
            url.pathname === "/apps/player/schedule" &&
            !url.searchParams.has("side"),
          { timeout: 8000 },
        );
      }
      // The same path with nothing more is still My season.
      // It leads there once it knows they hold Stride: wait for the address,
      // which is what is read below, and for the page under it.
      await page.goto(playerUrl(origin, "/profile"));
      await page.waitForURL((url) => url.pathname === "/apps/player/profile");
      await page.locator("main h1, main h2").first().waitFor();
      const season = await state(page);
      assert.deepEqual(
        [season.path, season.side],
        ["/apps/player/profile", null],
        `${width} My season: ${JSON.stringify(season)}`,
      );
    } finally {
      await page.close();
    }
  }
}
