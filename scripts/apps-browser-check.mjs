import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { cuts } from "../packages/ui/src/numerals.ts";
import { iconColors, iconImage, interfaceMark } from "../src/core/app-icons.ts";
import { APP_NAMES, interfaceMarkPath } from "../src/core/app-names.ts";
import {
  availableEditions,
  EDITIONS,
  editionNames,
  unlockAt,
} from "../src/core/editions.ts";
import { holidayOn, today } from "../src/core/holidays.ts";
import markPaths from "../src/core/mark-paths.json" with { type: "json" };
import {
  productPalette,
  startingTeam,
  themeVariables,
} from "../src/core/theme.ts";
import { signedInPage } from "../src/web-routes.ts";
import { accountPanel, appSwitch, closeAccount } from "./account-controls.mjs";
import { fixtureMedia, serverIcon } from "./browser-media.mjs";
import { chromium, webkit } from "./browsers.mjs";
import {
  assertPickerInsets,
  installPhone,
  phoneAgenda,
  userAgent,
} from "./mobile-browser-fixture.mjs";
import { checkMySignIn, mockAccount } from "./my-sign-in-check.mjs";
import { assertTapTargets } from "./office-navigation.mjs";
import {
  mePayload,
  mockPlayer,
  openGroup,
  PINNED_NOW,
  setTextScale,
} from "./player-checks/fixture.mjs";
import { payload } from "./player-checks/game.mjs";
import { asSaid } from "./said.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output = process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-apps";
await fs.mkdir(output, { recursive: true });

const first = "100000000000000002";
const second = "100000000000000009";
const server = (guildId, name, context, today = false) => ({
  guildId,
  name,
  icon: guildId === second ? serverIcon : null,
  context,
  today,
});
const player = (...servers) => ({
  id: "player",
  name: APP_NAMES.player,
  route: "/apps/player",
  embedded: "browser",
  fallback: true,
  servers,
});
const gameday = (...servers) => ({
  id: "gameday",
  name: APP_NAMES.gameday,
  route: "/apps/gameday",
  embedded: "frame",
  servers,
});
const sharpening = (...servers) => ({
  id: "sharpening",
  name: APP_NAMES.sharpening,
  route: "/apps/sharpening",
  embedded: "browser",
  servers,
});
const dashboard = (...servers) => ({
  id: "dashboard",
  name: APP_NAMES.dashboard,
  route: "/dashboard",
  embedded: "browser",
  servers,
});
const cases = {
  none: { apps: [], installUrl: "https://discord.invalid/install" },
  "one-app-one-server": {
    apps: [
      player(server(first, "North Shore", "")),
      sharpening(server(first, "North Shore", "Walk-in")),
    ],
  },
  "one-app-two-servers": {
    apps: [
      sharpening(
        server(first, "North Shore", "Walk-in"),
        server(second, "Harbor Hockey", "Session 7:00 PM", true),
      ),
    ],
  },
  several: {
    apps: [
      player(
        {
          ...server(first, "North Shore", "Ice Owls"),
          identity: { name: "Moreau", number: "18" },
        },
        {
          ...server(second, "Harbor Hockey", "Ice Owls"),
          identity: { name: "Bennett", number: "31" },
        },
      ),
      gameday(
        server(
          first,
          "North Shore",
          "Ice Owls vs Wolves, Tonight 10:15 PM",
          true,
        ),
        server(second, "Harbor Hockey", "Ice Owls"),
      ),
      sharpening(
        server(first, "North Shore", "Walk-in"),
        server(second, "Harbor Hockey", "Session 7:00 PM", true),
      ),
      dashboard(
        server(first, "North Shore", "Manager"),
        server(second, "Harbor Hockey", "Manager"),
      ),
    ],
  },
};

const switcher = (page) =>
  page.getByRole("button", { name: /^Switch server,/ });
const picker = (page) => page.getByRole("dialog", { name: "Switch server" });
const back = (page) => page.locator("svg.home-apps__back");
// The sweater names its wearer: "Name, Number".
const playerName = (page, name, number) =>
  page.getByRole("img", { name: `${name}, ${number}`, exact: true });
const appList = (page) => page.getByRole("navigation", { name: "Apps" });
const appLinks = (page) => appList(page).getByRole("link");
// On a phone the header's links wait under More: they are there, not shown.
const profileLink = (page) =>
  page.getByRole("link", {
    name: "My profile",
    exact: true,
    includeHidden: true,
  });
const headerLink = (page, name) =>
  page
    .getByRole("banner")
    .getByRole("link", { name, exact: true, includeHidden: true });
const more = (page) => page.getByRole("button", { name: "More", exact: true });
const myAccount = (page) => page.getByRole("button", { name: /^My account/ });
// In the header's actions on a list of apps, at the foot of the other states.
const accountLink = (page) =>
  page.getByRole("link", {
    name: "Account",
    exact: true,
    includeHidden: true,
  });
const openMore = async (page) => {
  if (await more(page).isVisible()) await more(page).click();
};
// My apps keeps a link to the account page, with the server it is showing.
const accountPage = async (page) => {
  await accountLink(page).waitFor({ state: "attached" });
  return new URL(await accountLink(page).getAttribute("href"), origin);
};
const jersey = async (page, name, number) => {
  await playerName(page, name, number).waitFor();
  // Until its lettering is loaded the plate measures wider letters and may cut the name.
  await back(page)
    .locator("text")
    .filter({ hasText: new RegExp(`^${name.toUpperCase()}$`) })
    .waitFor();
  assert.deepEqual(
    await back(page)
      .locator(".home-apps__number")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("d"))),
    Array.from(number, (digit) => cuts[digit]),
  );
};
const pickerTrigger = (page) =>
  page.getByRole("button", { name: "Theme picker" });
const themeDialog = (page) =>
  page.getByRole("dialog", { name: "Theme picker" });
const themeFill = (page, fill) =>
  page.waitForFunction(
    (value) =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--primary")
        .trim() === value,
    fill,
  );

// Home keeps its name and its way to the theme in the same slots as server
// details arrive.
async function homeHeader(page) {
  const header = page.getByRole("banner");
  await page.evaluate(() => document.fonts.ready);
  const label = header.getByText("Sharpen", { exact: true });
  // On a phone the mark stands alone, as in every app: its word is there to be heard.
  const said = page.viewportSize().width >= 768;
  assert.equal((await label.boundingBox()).width > 40, said, "Sharpen's name");
  return Promise.all([
    header.boundingBox(),
    label.boundingBox().then(({ x, y }) => ({ x, y })),
    more(page).or(pickerTrigger(page)).filter({ visible: true }).boundingBox(),
  ]);
}

// The script-free account pages do the same among themselves.
async function entryHeader(page, brand) {
  const header = page.locator(".auth .site-top");
  await page.evaluate(() => document.fonts.ready);
  const label = header.locator(".site-lockup > span");
  // The server's name follows on the account page.
  assert.ok((await label.textContent()).startsWith(brand));
  assert.ok((await label.boundingBox()).width > 40, `${brand} must be visible`);
  return Promise.all([
    header.boundingBox(),
    header.locator(".site-lockup > :is(img, svg)").boundingBox(),
  ]);
}

const engine = process.env.SHARPEN_BROWSER === "webkit" ? webkit : chromium;
const browser = await engine.launch({ headless: true });
const failures = [];
try {
  for (const [size, width, height] of [
    ["compact", 320, 568],
    ["phone", 390, 844],
    ["tablet", 820, 1180],
    ["desktop", 1440, 900],
  ]) {
    for (const [name, list] of Object.entries(cases)) {
      const context = await browser.newContext({
        viewport: { width, height },
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      await fixtureMedia(page);
      page.on("pageerror", (error) => failures.push(error.message));
      let current = list;
      const pending = name === "several" ? Promise.withResolvers() : null;
      await page.route(`${origin}/api/apps**`, async (route) => {
        if (pending) await pending.promise;
        return route.fulfill({ json: current });
      });
      // The app pages and the profile need no answer here: only the way in is checked.
      await page.route(`${origin}/api/**`, (route) =>
        new URL(route.request().url()).pathname === "/api/apps"
          ? route.fallback()
          : route.fulfill({ status: 503, json: { error: "Offline." } }),
      );
      // A signed-out visit to /apps goes to sign-in, so the page is served as a signed-in visit would get it.
      await page.route(`${origin}/apps`, async (route) =>
        route.fulfill({
          response: await route.fetch({ url: `${origin}/apps?from=app` }),
        }),
      );
      await page.goto(`${origin}/apps`);
      if (name.startsWith("one-app")) {
        // A single app opens straight away, in the remembered server or else the one with a session today.
        const wanted = name === "one-app-two-servers" ? second : first;
        await page.waitForURL(`${origin}/apps/sharpening?guild=${wanted}`);
        await page.unroute(`${origin}/apps`);
        await page.goto(`${origin}/apps?from=app`);
      }
      // Without an app the page is titled by what it says.
      const heading = page.getByRole("heading", {
        name: name === "none" ? "No apps for this account" : "My apps",
        exact: true,
      });
      if (!pending) await heading.waitFor();
      else {
        // The sweater stands from the first picture on, and says what it waits for.
        await page
          .locator(".home-apps")
          .getByText("Loading My apps", { exact: true })
          .waitFor({ state: "attached" });
        assert.equal(await heading.count(), 0);
        const header = await homeHeader(page);
        const cloth = page.locator(".home-apps__plane > .home-cloth");
        const hung = await cloth.boundingBox();
        // Nothing stands for the account until it can be opened.
        assert.equal(await myAccount(page).count(), 0);
        assert.equal(await accountLink(page).count(), 0);
        // The number's place is dashed: no digit and no name before the server has said whose it is.
        assert.equal(await back(page).locator(".home-apps__place").count(), 2);
        assert.equal(await back(page).locator(".home-apps__face").count(), 0);
        assert.equal((await back(page).textContent()).trim(), "");
        assert.equal(await appList(page).count(), 0);
        pending.resolve();
        await heading.waitFor();
        await myAccount(page).waitFor();
        assert.equal(
          (await accountPage(page)).searchParams.get("guild"),
          first,
        );
        assert.deepEqual(
          await homeHeader(page),
          header,
          `${size}: the header stays put through sign-in`,
        );
        assert.deepEqual(
          await cloth.boundingBox(),
          hung,
          `${size}: the sweater stays where the wait hung it`,
        );
        const linked = (await accountPage(page)).href;
        await myAccount(page).click();
        const door = accountPanel(page).getByRole("link", {
          name: "Account",
          exact: true,
        });
        assert.equal(
          new URL(await door.getAttribute("href"), origin).href,
          linked,
        );
        await closeAccount(page);
      }
      if (name === "none") {
        await page.getByRole("link", { name: "App guide" }).waitFor();
        assert.equal((await accountPage(page)).searchParams.get("guild"), null);
        assert.equal(await profileLink(page).count(), 0);
      } else {
        // The heading shows before the rows have rendered: wait for the last row.
        await appLinks(page)
          .nth(list.apps.length - 1)
          .waitFor();
        assert.equal(await appLinks(page).count(), list.apps.length);
        // A Stride player who has no profile yet registers instead.
        const guest = name === "one-app-one-server";
        if (guest) {
          const href = await page
            .getByRole("link", { name: "Register", exact: true })
            .getAttribute("href");
          const register = new URL(href, origin);
          // Home's own address: a link to Stride's would open the installed app.
          assert.equal(register.pathname, "/apps/me", href);
          assert.equal(register.searchParams.has("side"), false);
          assert.equal(register.searchParams.get("guild"), first);
          assert.equal(await profileLink(page).count(), 0);
        }
        await openMore(page);
        // The menu's items slide in one after another: measure them at rest.
        await page.evaluate(() =>
          Promise.allSettled(
            document
              .getAnimations()
              .filter(
                (animation) =>
                  animation.effect?.getTiming().iterations !== Infinity,
              )
              .map((animation) => animation.finished),
          ),
        );
        const boxes = await Promise.all(
          (guest ? ["Account"] : ["My profile", "Account"]).map((link) =>
            headerLink(page, link).boundingBox(),
          ),
        );
        for (const box of boxes) assert.ok(box.height >= 44);
        if (!guest) {
          const [profileBox, accountBox] = boxes;
          // In the menu they are a column, in the header a row.
          if (await more(page).isVisible()) {
            assert.equal(profileBox.x, accountBox.x);
            assert.equal(profileBox.width, accountBox.width);
          } else assert.equal(profileBox.y, accountBox.y);
        }
        if (await more(page).isVisible()) await page.keyboard.press("Escape");
        // The sweater is a picture, not a way anywhere.
        assert.equal(
          await page
            .getByRole("link")
            .filter({ has: back(page) })
            .count(),
          0,
        );
        for (const app of list.apps) {
          const mark = appList(page)
            .getByRole("link", { name: new RegExp(`^${APP_NAMES[app.id]}\\b`) })
            .locator(".home-apps__mark");
          const source = await mark.evaluate(
            (node) =>
              /url\("(.+)"\)/.exec(
                getComputedStyle(node).getPropertyValue("--mark"),
              )?.[1],
          );
          assert.equal(source, interfaceMarkPath(app.id), app.name);
          await page.evaluate(async (src) => {
            const img = new Image();
            img.src = src;
            await img.decode();
          }, source);
        }
        const select = await switcher(page).count();
        const servers = new Set(
          list.apps.flatMap((app) => app.servers.map((item) => item.guildId)),
        );
        assert.equal(select, servers.size > 1 ? 1 : 0);
        if (servers.size === 1)
          await page
            .locator(".shell-door__server")
            .filter({ hasText: "North Shore" })
            .waitFor();
        if (name === "one-app-one-server") {
          await page
            .getByRole("link", { name: "Stride", exact: true })
            .waitFor();
          assert.equal(await page.getByText("No games yet").count(), 0);
        }
        if (name !== "several") {
          // Nobody's name or number: the sweater says nothing.
          assert.equal(
            await back(page).locator("text, .home-apps__number").count(),
            0,
          );
          assert.equal(await page.getByRole("img", { name: /, / }).count(), 0);
        }
        if (name === "several") {
          await jersey(page, "Moreau", "18");
          const profile = profileLink(page);
          await profile.waitFor({ state: "attached" });
          await page.evaluate(() => document.fonts.ready);
          assert.ok(
            await back(page).evaluate((svg) => {
              const { x, width } = svg.querySelector("text").getBBox();
              return x >= 0 && x + width <= svg.viewBox.baseVal.width;
            }),
            `launcher clips the profile name at ${size}`,
          );
          const player = page.getByRole("link", { name: /^Stride / });
          assert.equal(
            await player.getAttribute("href"),
            `/apps/player?guild=${first}`,
          );
          await page.getByRole("link", { name: /Rally/ }).waitFor();
          await page.getByRole("link", { name: "Front Office" }).waitFor();
        }
      }
      // One app without a number has the places at every width; beside more apps a wide cloth is plain.
      if (name !== "none")
        await page.waitForFunction(
          (drawn) =>
            document.querySelector("svg.home-apps__back")?.getBBox().width >
              0 ===
            (drawn ||
              !!document.querySelector('.home-apps__hem[data-count="1"]')),
          name === "several" || size !== "desktop",
        );
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      assert.ok(overflow <= 0, `${name} ${size} is ${overflow}px too wide`);
      await page.screenshot({ path: `${output}/launcher-${name}-${size}.png` });
      if (name === "several" && width <= 390) {
        await checkLargeText(page, ".home-apps", `launcher-${size}`);
      }
      if (name === "several" && size === "phone") {
        // Record what the sweater animates without relying on its running time.
        await page.evaluate(() => {
          const animate = Element.prototype.animate;
          window.sewn = 0;
          Element.prototype.animate = function (...args) {
            if (this.closest("svg.home-apps__back")) window.sewn += 1;
            return animate.apply(this, args);
          };
        });
        const sewn = () => page.evaluate(() => window.sewn);
        await switcher(page).focus();
        await page.keyboard.press("Enter");
        const dialog = picker(page);
        const north = dialog.getByRole("button", {
          name: /North Shore Moreau #18/,
          pressed: true,
        });
        await north.waitFor();
        await dialog
          .getByRole("button", {
            name: /Harbor Hockey Bennett #31/,
            pressed: false,
          })
          .waitFor();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        assert.equal(
          await switcher(page).evaluate(
            (node) => node === document.activeElement,
          ),
          true,
        );
        await page.keyboard.press("Enter");
        await north.and(page.locator(":focus")).waitFor();
        await page.screenshot({
          path: `${output}/launcher-select-${size}.png`,
        });
        await page.keyboard.press("End");
        await page.keyboard.press("Enter");
        const profile = playerName(page, "Bennett", "31");
        await profile.waitFor();
        await page.waitForURL(
          (url) =>
            url.searchParams.get("guild") === second &&
            url.searchParams.get("from") === "app",
        );
        for (const link of [
          ...(await appLinks(page).all()),
          profileLink(page),
          accountLink(page),
        ]) {
          const href = new URL(await link.getAttribute("href"), origin);
          assert.equal(href.searchParams.get("guild"), second, href.toString());
        }
        await jersey(page, "Bennett", "31");
        await switcher(page).and(page.locator(":focus")).waitFor();
        assert.equal(await sewn(), 0);
        await page.emulateMedia({ reducedMotion: "no-preference" });
        await switcher(page).click();
        await picker(page)
          .getByRole("button", { name: /North Shore/ })
          .click();
        await playerName(page, "Moreau", "18").waitFor();
        await profileLink(page).waitFor({ state: "attached" });
        await jersey(page, "Moreau", "18");
        assert.ok((await sewn()) > 0, "the new sweater is sewn on");
        await switcher(page).click();
        await picker(page)
          .getByRole("button", { name: /Harbor Hockey/ })
          .click();
        await profile.waitFor();
        await page.reload();
        await profile.waitFor();
        await jersey(page, "Bennett", "31");
        await profileLink(page).waitFor({ state: "attached" });
        await page.getByRole("link", { name: /^Stride / }).click();
        await page.waitForURL(`${origin}/apps/player?guild=${second}`);
        await page.goBack();
        await profile.waitFor();
        assert.equal(new URL(page.url()).searchParams.get("guild"), second);
        assert.equal(await playerName(page, "Moreau", "18").count(), 0);
        // A background tab may lose access while its server picker is open.
        await switcher(page).click();
        await picker(page).waitFor();
        await page.route(
          `${origin}/api/apps**`,
          (route) =>
            route.fulfill({
              status: 403,
              json: { error: "Access required." },
            }),
          { times: 1 },
        );
        await resume(page);
        await page
          .getByRole("button", { name: "Try again" })
          .and(page.locator(":focus"))
          .waitFor();
        assert.equal(await appList(page).count(), 0);
        assert.equal(await profileLink(page).count(), 0);
        // No name and no number is left.
        assert.equal(await back(page).locator("text").count(), 0);
        await page.keyboard.press("Enter");
        await profile.waitFor({ state: "attached" });
        assert.equal(await picker(page).count(), 0);
        // A short phone must show the task beside the sweater before scrolling.
        const checkLandscape = async (action) => {
          for (const [width, height] of [
            [568, 320],
            [667, 375],
            [844, 390],
          ]) {
            await page.setViewportSize({ width, height });
            const box = await action.boundingBox();
            const shirt = await page
              .locator("svg.home-apps__back, .auth-big")
              .boundingBox();
            assert.ok(shirt.height > 0 && shirt.y + shirt.height <= height);
            const plate = page.locator(".home-apps__plate-in");
            if (await plate.count()) {
              const name = await plate.boundingBox();
              assert.ok(name.y + name.height <= height);
            }
            assert.ok(
              box && box.y >= 0 && box.y + box.height <= height,
              `${action} at ${width}`,
            );
          }
        };
        await checkLandscape(appLinks(page).nth(1));
        await page.goto(`${origin}/signin?next=%2Fapps%2Fplayer`);
        await checkLandscape(
          page.getByRole("link", { name: "Continue with Discord" }),
        );
      }
      if (name === "none") {
        await page.getByRole("link", { name: "Add Sharpen" }).waitFor();
        current = cases.several;
        const refreshed = page.waitForRequest(`${origin}/api/apps?refresh=1`);
        if (size === "phone")
          await page.getByRole("button", { name: "Try again" }).click();
        else
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await refreshed;
        await playerName(page, "Moreau", "18").waitFor();
        await profileLink(page).waitFor({ state: "attached" });
        const body = await signedInPage(
          { id: first, name: "Moreau", csrf: "fixture" },
          origin,
          {
            guild: first,
            identity: { name: "Moreau", number: "18" },
            server: { name: "North Shore Ice Arena", icon: serverIcon },
          },
        ).text();
        const target = (await accountPage(page)).href;
        await page.route(target, (route) =>
          route.fulfill({ contentType: "text/html", body }),
        );
        await page.goto(target);
        await page
          .getByRole("heading", { name: "Account", exact: true })
          .waitFor();
        await page
          .getByText(/^Signed in as Moreau/)
          .waitFor({ state: "attached" });
        const auth = await entryHeader(page, "Sharpen");
        // Nothing on the account page hides behind its last line.
        const footer = page.locator(".entry-footer");
        await footer.scrollIntoViewIfNeeded();
        const end = await footer.boundingBox();
        // A page scrolls by whole pixels, its last line may end on a part of one.
        assert.ok(
          Math.floor(end.y + end.height) <= height,
          `${size} account footer`,
        );
        const last = await page
          .getByRole("link", { name: "Delete account" })
          .boundingBox();
        assert.ok(last.y + last.height <= end.y, `${size} account actions`);
        await page.goto(`${origin}/signin`);
        assert.deepEqual(await entryHeader(page, "Sharpen"), auth);
      }
      await context.close();
    }
    // A failed load shows the failure and Try again.
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    page.on("pageerror", (error) => failures.push(error.message));
    await page.route(`${origin}/api/apps**`, (route) =>
      new URL(route.request().url()).searchParams.get("refresh") === "1"
        ? route.fulfill({ json: cases.several })
        : route.fulfill({
            status: 503,
            json: { error: "Sharpen is unavailable" },
          }),
    );
    await page.route(`${origin}/apps`, async (route) =>
      route.fulfill({
        response: await route.fetch({ url: `${origin}/apps?from=app` }),
      }),
    );
    await page.goto(`${origin}/apps`);
    await page
      .getByRole("heading", { name: "Couldn’t load your apps" })
      .waitFor();
    await page.getByRole("button", { name: "Try again" }).waitFor();
    // The server's own words are for a refusal, not for a break.
    assert.equal(await page.getByText("Sharpen is unavailable").count(), 0);
    await page.screenshot({ path: `${output}/launcher-error-${size}.png` });
    await page.getByRole("button", { name: "Try again" }).click();
    await playerName(page, "Moreau", "18").waitFor();
    await profileLink(page).waitFor({ state: "attached" });
    await context.close();
    await checkChooser(size, { width, height });
  }
  for (const [size, width, height] of [
    ["phone", 390, 844],
    ["tablet", 820, 1180],
    ["laptop", 1100, 800],
    ["desktop", 1440, 900],
  ])
    await checkHomeSide(size, { width, height });
  await checkMembership();
  await checkSaved();
  await checkThemeAccess();
  await checkUnlock();
  await checkAuthTheme();
  assert.deepEqual(failures, []);
  console.log(
    "My apps and app switching passed with scoped access, keyboard, history and recovery",
  );
} finally {
  await browser.close();
}

async function resume(page) {
  await page.evaluate(() =>
    window.dispatchEvent(new Event("visibilitychange")),
  );
}

/** When the server fails, the apps saved on this phone stand in under the strip that
 * says when; its next answer replaces them, also where it takes one away. */
async function checkSaved() {
  const both = cases.several;
  const north = (app) => ({
    ...app,
    servers: app.servers.filter(({ guildId }) => guildId === first),
  });
  const members = {
    "one-server": { apps: both.apps.map(north) },
    "two-servers": both,
    guest: { apps: [player(server(first, "North Shore", ""))] },
  };
  for (const [size, width, height] of [
    ["390", 390, 844],
    ["820", 820, 1180],
    ["1440", 1440, 900],
  ]) {
    for (const [name, member] of Object.entries(members)) {
      const context = await browser.newContext({
        viewport: { width, height },
        reducedMotion: "reduce",
        serviceWorkers: "block",
      });
      await context.addCookies([
        { name: "sharpen_marker", value: "m".repeat(22), url: origin },
      ]);
      const page = await context.newPage();
      await fixtureMedia(page);
      page.on("pageerror", (error) => failures.push(error.message));
      let list = member;
      let down = false;
      let slow;
      await page.route(`${origin}/api/**`, async (route) => {
        const { pathname } = new URL(route.request().url());
        if (!down && pathname === "/api/apps") {
          await slow?.promise;
          return route.fulfill({ json: list });
        }
        if (
          !down &&
          (pathname === "/api/servers" || pathname === "/api/profile-servers")
        )
          return route.fulfill({
            json: {
              servers: [{ id: first, name: "North Shore" }],
              installUrl: "https://discord.invalid/install",
            },
          });
        if (!down && pathname === "/api/profile")
          return route.fulfill({
            json: {
              guildId: first,
              enabledModules: ["team"],
              teams: [],
              hollows: [],
              profile: {
                discord_id: "100000000000000041",
                discord_name: "Moreau",
                name: "Moreau",
                person: { id: "p1", name: "Moreau", number: "18" },
                reservations: [],
                used_hollows: [],
                history: [],
                codes: [],
              },
            },
          });
        return route.fulfill({ status: 503, json: { error: "Offline." } });
      });
      const open = async () => {
        await page.goto(`${origin}/apps?from=app&guild=${first}`);
        await appList(page).waitFor();
      };
      const picture = (state) =>
        page.screenshot({ path: `${output}/last-${state}-${size}.png` });
      const strip = page.getByRole("status").filter({ hasText: "No signal" });
      await open();
      const apps = await appLinks(page).allTextContents();
      await picture(name);
      // What was answered is on the phone once a page of an app has confirmed its person.
      await page.goto(`${origin}/sessions?guild=${first}`);
      await page.waitForFunction(() => localStorage["sharpen-holder"]);
      // The old address goes on to My profile by itself, and has to be done with that.
      await page.waitForURL(({ pathname }) => pathname === "/apps/me");
      await page.waitForLoadState("networkidle");
      await open();
      assert.equal(await strip.count(), 0, `${name} ${size} fresh`);
      // A slow answer is a wait, not a lost signal: the saved list stands in for it and nobody hears
      // that the signal went or came back.
      slow = Promise.withResolvers();
      await page.addInitScript(() => {
        window.told = [];
        new MutationObserver(() => {
          const said = document.querySelector(".shell-signal")?.textContent;
          if (said) window.told.push(said);
        }).observe(document, {
          childList: true,
          characterData: true,
          subtree: true,
        });
      });
      await open();
      assert.equal(await appLinks(page).count(), apps.length);
      assert.equal(await page.locator(".home-apps__fact").count(), 0);
      slow.resolve();
      if (apps.some((words) => words.includes("Walk-in")))
        await page.locator(".home-apps__fact").first().waitFor();
      assert.deepEqual(await page.evaluate(() => window.told), []);
      slow = undefined;
      down = true;
      await open();
      await strip.getByText(/Saved at \d/).waitFor();
      assert.equal(await appLinks(page).count(), apps.length);
      assert.equal(await page.locator(".home-apps__fact").count(), 0);
      if (name === "two-servers") {
        await picture("no-signal");
        down = false;
        list = { apps: list.apps.map(north) };
        await page.goto(`${origin}/apps?from=app&guild=${second}`);
        await page
          .getByRole("heading", { name: "Server unavailable" })
          .waitFor();
        assert.equal(await appList(page).count(), 0);
        assert.equal(await strip.count(), 0);
        await picture("access-removed");
      }
      await context.close();
    }
  }
}

/** Even a single alternative requires a choice when the link names a different server. */
/** My profile and Register are Home's own page, on Home's host: what can be changed stands
 * beside it from 1100 px and under it below. The account stays a side of Home. */
/** The way back from a question about what would be lost. */
function stay(asking) {
  return asking.getByRole("button", { name: /^(Cancel|Keep editing)$/ });
}

/** Named, because taking it away by address alone takes the mocks with it. */
function noSignal(route) {
  return route.abort("internetdisconnected");
}

async function checkHomeSide(size, viewport) {
  const context = await browser.newContext({
    viewport,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => failures.push(error.message));
  const paths = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) paths.push(new URL(frame.url()).pathname);
  });
  const scoped = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/player/me")
      scoped.push(url.searchParams.get("guild"));
  });
  await fixtureMedia(page);
  const wearing = (guildId, name) => ({
    ...server(guildId, name, ""),
    identity: { name: "Hollander", number: "24" },
  });
  const both = [
    player(wearing(first, "Ice Owls"), wearing(second, "Harbor Hockey")),
  ];
  await mockPlayer(page, origin, { apps: both });
  const home = `${origin}/apps?from=app&guild=${first}`;
  const sheet = viewport.width < 1100;
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  const rows = page.locator(".stride-me__row > button");
  const title = page.getByRole("heading", { level: 1, name: /My profile$/ });
  const toApps = page.getByRole("link", { name: "Back to My apps" });
  const side = () => new URL(page.url()).searchParams.get("side");
  const atMine = () => {
    assert.equal(new URL(page.url()).pathname, "/apps/me");
    assert.equal(side(), null);
  };
  const arrived = async () => {
    await page.waitForURL((url) => url.pathname === "/apps/me");
    await rows.first().waitFor();
    atMine();
  };
  const closed = async () => {
    await page.waitForURL((url) => url.pathname === "/apps");
    await rows.first().waitFor({ state: "detached" });
  };
  const fromHeader = async () => {
    await openMore(page);
    await headerLink(page, "My profile").click();
    await arrived();
  };
  const editName = async () => {
    await openGroup(page, "Name and number");
    await name.waitFor();
  };
  await page.goto(home);
  await playerName(page, "Hollander", "24").waitFor();

  await fromHeader();
  await title.waitFor();
  // Stride's season is Stride's page.
  assert.equal(await page.getByRole("link", { name: "My season" }).count(), 0);
  await page.screenshot({ path: `${output}/home-side-${size}.png` });
  await page.goBack();
  await closed();
  await fromHeader();
  await toApps.click();
  await closed();
  await fromHeader();
  await page.reload();
  await arrived();

  {
    await editName();
    // The server changes under the open profile, and typed words are asked about first.
    await name.fill("Rozanov");
    const toHarbor = async () => {
      await switcher(page).click();
      await picker(page)
        .getByRole("button", { name: /Harbor Hockey/ })
        .click();
    };
    const asking = page.getByRole("dialog", { name: "Discard changes?" });
    // As a sheet the edit covers the header, so it is the sheet that is left and asks.
    const covered = (await switcher(page).count()) === 0;
    const leaving = covered
      ? () => page.keyboard.press("Escape")
      : () => toHarbor();
    await leaving();
    await stay(asking).click();
    await asking.waitFor({ state: "detached" });
    assert.equal(new URL(page.url()).searchParams.get("guild"), first);
    assert.equal(await name.inputValue(), "Rozanov");
    scoped.length = 0;
    await leaving();
    await asking.getByRole("button", { name: "Discard" }).click();
    if (covered) {
      await name.waitFor({ state: "hidden" });
      await toHarbor();
    }
    await page.waitForURL(
      (url) =>
        url.searchParams.get("guild") === second && url.pathname === "/apps/me",
    );
    await page.waitForFunction(() =>
      [...document.querySelectorAll("input")].every(
        (input) => input.value !== "Rozanov",
      ),
    );
    await rows.first().waitFor();
    assert.deepEqual([...new Set(scoped)], [second]);
  }
  await toApps.click();
  await closed();

  // The account centre's door.
  await myAccount(page).click();
  await accountPanel(page)
    .getByRole("link", { name: "My profile", exact: true })
    .click();
  await arrived();
  // The address that opened it beside Home, as a saved link or a sent one has.
  await page.goto(`${home}&side=profile`);
  await arrived();
  assert.deepEqual([...new Set(paths)].sort(), ["/apps", "/apps/me"]);

  // Without a signal the side says so.
  await page.goto(home);
  await playerName(page, "Hollander", "24").waitFor();
  await openMore(page);
  await headerLink(page, "My profile").focus();
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  // A routed request is still answered offline, so the signal is cut there too.
  await page.route(`${origin}/api/**`, noSignal);
  await headerLink(page, "My profile").click();
  await page.getByRole("alert").waitFor();
  assert.equal(await rows.count(), 0);
  assert.equal(await name.count(), 0);
  // With the signal back the side reads itself again.
  await page.unroute(`${origin}/api/**`, noSignal);
  await context.setOffline(false);
  await rows.first().waitFor();
  await page.waitForLoadState("networkidle");

  // Without the team module the same page shows what the club keeps.
  await mockPlayer(page, origin, {
    apps: both,
    enabledModules: ["sharpening"],
  });
  await page.goto(`${home}&side=profile`);
  await rows.first().waitFor();
  atMine();
  await title.waitFor();
  await page.screenshot({ path: `${output}/home-side-no-team-${size}.png` });

  // The header stands where it stood before the server was known to have no team module.
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const profile = /\/api\/profile(\?|$)/;
  await page.route(profile, async (route) => {
    await gate;
    await route.fallback();
  });
  await page.reload();
  const head = page.locator(".shell-door__head");
  await page.locator('.home-me [aria-busy="true"]').waitFor();
  const before = (await head.boundingBox()).width;
  release();
  await rows.first().waitFor();
  assert.equal((await head.boundingBox()).width, before);
  await page.unroute(profile);

  // Who has not registered yet does so on the same page, and a known number stands there already.
  const known = wearing(first, "Ice Owls");
  known.identity.unregistered = true;
  await mockPlayer(page, origin, {
    apps: [player(known)],
    meFields: { registered: false },
  });
  await page.goto(home);
  await playerName(page, "Hollander", "24, to be confirmed").waitFor();
  assert.equal(await profileLink(page).count(), 0);
  await page.getByRole("link", { name: "Register", exact: true }).click();
  await name.waitFor();
  atMine();
  await page.getByRole("heading", { level: 1, name: /Register$/ }).waitFor();
  await page.screenshot({ path: `${output}/home-side-register-${size}.png` });

  // A pick alone is asked about before it is lost, with and without the team module.
  const asking = page.getByRole("dialog", { name: "Discard changes?" });
  const hollows = [
    { id: "half", label: '1/2"' },
    { id: "five8", label: '5/8"' },
  ];
  const kept = async (leave) => {
    await leave();
    await stay(asking).click();
    await asking.waitFor({ state: "detached" });
    atMine();
  };
  const newcomer = wearing(first, "Ice Owls");
  newcomer.identity.unregistered = true;
  for (const [title, label, mock] of [
    [
      "My profile",
      "Preferred hollow",
      {
        apps: both,
        enabledModules: ["sharpening"],
        hollows,
        profileExtra: { registered_at: null },
      },
    ],
    [
      "Register",
      "Preferred hollow",
      {
        apps: [player(newcomer, wearing(second, "Harbor Hockey"))],
        meFields: { registered: false },
      },
    ],
  ]) {
    await mockPlayer(page, origin, mock);
    await page.goto(home);
    if (title === "Register")
      await page.getByRole("link", { name: "Register", exact: true }).click();
    else {
      await playerName(page, "Hollander", "24").waitFor();
      await openMore(page);
      await headerLink(page, "My profile").click();
    }
    if (title === "My profile") await openGroup(page, "Hollow");
    await page.getByRole("combobox", { name: label }).click();
    await page.getByRole("option").last().click();
    // As a sheet the edit covers the header, so the sheet's own ways out ask.
    const covered = (await toApps.count()) === 0;
    await kept(() =>
      covered ? page.keyboard.press("Escape") : toApps.click(),
    );
    await kept(() => page.goBack());
    if (!covered)
      await kept(async () => {
        await switcher(page).click();
        await picker(page)
          .getByRole("button", { name: /Harbor Hockey/ })
          .click();
      });
    assert.equal(new URL(page.url()).searchParams.get("guild"), first);
  }

  // A side nobody draws leaves the address.
  await mockPlayer(page, origin, { apps: both });
  await page.goto(`${home}&side=x`);
  await playerName(page, "Hollander", "24").waitFor();
  await page.waitForURL((url) => !url.searchParams.has("side"));

  // A read that fails behind the form leaves what is typed where it is.
  await page.goto(`${home.replace("/apps?", "/apps/me?")}`);
  await arrived();
  await editName();
  await name.fill("Rozanov");
  const down = /\/api\/(apps|profile|player\/me)(\?|$)/;
  await page.route(down, (route) =>
    route.fulfill({ status: 503, json: { error: "Unavailable." } }),
  );
  // Both reads are past their fresh time, so coming back asks again.
  await page.clock.install();
  await page.clock.fastForward("01:00");
  const failed = page.waitForResponse(
    (response) => down.test(response.url()) && response.status() === 503,
  );
  await resume(page);
  await failed;
  await page.waitForLoadState("networkidle");
  assert.equal(await name.inputValue(), "Rozanov");
  await page.unroute(down);

  // The account stands beside Home too. Opening it writes nothing.
  await mockPlayer(page, origin, { apps: both });
  const signIns = await mockAccount(page, origin);
  const account = sheet
    ? page.getByRole("dialog", { name: "Account" })
    : page.getByRole("complementary", { name: "Details" });
  const methods = account.getByRole("heading", { name: "Sign-in methods" });
  const gone = async () => {
    await page.waitForURL((url) => !url.searchParams.has("side"));
    await methods.waitFor({ state: "detached" });
  };
  const toAccount = async () => {
    await openMore(page);
    await headerLink(page, "Account").click();
    await methods.waitFor();
    assert.equal(side(), "account");
  };
  await page.goto(home);
  await playerName(page, "Hollander", "24").waitFor();
  await toAccount();
  await account.getByRole("button", { name: "Sign out" }).waitFor();
  assert.ok(
    (
      await account
        .getByRole("link", { name: "Delete account" })
        .getAttribute("href")
    ).endsWith("/signin?delete=account"),
  );
  await page.screenshot({ path: `${output}/home-side-account-${size}.png` });
  await page.goBack();
  await gone();
  await myAccount(page).click();
  await accountPanel(page)
    .getByRole("link", { name: "Account", exact: true })
    .click();
  await methods.waitFor();
  await page.reload();
  await methods.waitFor();
  await account.getByRole("button", { name: "Close", exact: true }).click();
  await gone();
  assert.deepEqual(signIns.writes, []);
  if (size === "phone")
    await checkMySignIn(page, signIns, {
      surface: "home",
      open: () => page.goto(`${home}&side=account`),
    });
  await page.setViewportSize(viewport);

  // Without a signal the account says so.
  await page.goto(home);
  await playerName(page, "Hollander", "24").waitFor();
  await openMore(page);
  // The side's code comes ahead of the press. Without it there is no account to say anything.
  const code = page.waitForResponse((got) => /\/account-side/.test(got.url()));
  await headerLink(page, "Account").focus();
  await code;
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await page.route(`${origin}/api/**`, noSignal);
  await headerLink(page, "Account").click();
  await account.getByRole("alert").waitFor();
  await page.unroute(`${origin}/api/**`, noSignal);
  await context.setOffline(false);
  await account.getByRole("alert").waitFor({ state: "detached" });
  await page.waitForLoadState("networkidle");

  // The side's own code lost with the signal is asked for again when the signal returns.
  await page.goto(home);
  await playerName(page, "Hollander", "24").waitFor();
  await openMore(page);
  await context.setOffline(true);
  await headerLink(page, "Account").click();
  await account.getByRole("alert").waitFor();
  await context.setOffline(false);
  await account.getByRole("button", { name: "Sign out" }).waitFor();
  await page.waitForLoadState("networkidle");

  // With no server the profile's name is dropped, and the account still opens.
  await mockPlayer(page, origin, { apps: [] });
  await page.goto(`${origin}/apps?from=app&side=profile`);
  await page
    .getByRole("heading", { name: "No apps for this account" })
    .waitFor();
  await page.waitForURL((url) => !url.searchParams.has("side"));
  assert.equal(await profileLink(page).count(), 0);
  await mockAccount(page, origin);
  await page.getByRole("link", { name: "Account", exact: true }).click();
  await methods.waitFor();
  assert.equal(side(), "account");
  await page.screenshot({ path: `${output}/home-side-none-${size}.png` });
  assert.deepEqual([...new Set(paths)].sort(), ["/apps", "/apps/me"]);
  await context.close();
}

async function checkMembership() {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await fixtureMedia(page);
  page.on("pageerror", (error) => failures.push(error.message));
  const harbor = { id: second, name: "Harbor Hockey", icon: serverIcon };
  let servers = [harbor];
  let denied;
  let viewer = {
    name: "Bennett",
    number: "31",
    id: "100000000000000041",
  };
  let pending;
  const scoped = [];
  const installUrl = "https://discord.invalid/install?client_id=1";
  await page.route(`${origin}/api/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const guild =
      request.headers()["x-sharpen-guild"] || url.searchParams.get("guild");
    if (guild) scoped.push([request.method(), url.pathname, guild]);
    if (url.pathname === "/api/apps")
      return route.fulfill({
        json: {
          apps: [
            player({
              ...server(second, harbor.name, ""),
              identity: { name: viewer.name, number: viewer.number },
            }),
          ],
          installUrl,
        },
      });
    if (url.pathname === "/api/servers")
      return route.fulfill({
        json: {
          servers:
            denied === first
              ? [
                  {
                    id: first,
                    name: "North Shore",
                    manager: false,
                    scheduler: true,
                  },
                ]
              : [],
          installUrl,
        },
      });
    if (url.pathname === "/api/profile-servers")
      return route.fulfill({ json: { servers } });
    if (url.pathname === "/api/player/me") {
      const me = mePayload();
      const { name, number } = viewer;
      const payload = {
        ...me,
        name,
        numeral: number,
        registration: { ...me.registration, name, number },
        guildId: guild,
        csrf: "fixture",
      };
      await pending?.promise;
      return route.fulfill({ json: payload });
    }
    if (url.pathname === "/api/profile" && guild === denied)
      return route.fulfill({
        status: 403,
        json: { error: "You don’t have access to this server." },
      });
    if (url.pathname === "/api/profile")
      return route.fulfill({
        json: {
          guildId: guild,
          server: harbor,
          player: true,
          operator: false,
          manager: false,
          settings: false,
          enabledModules: ["team", "sharpening"],
          teams: [],
          hollows: [],
          profile: {
            discord_id: viewer.id,
            discord_name: viewer.name,
            name: viewer.name,
            person: {
              name: viewer.name,
              number: viewer.number,
              team_override: null,
            },
            reservations: [],
            used_hollows: [],
            history: [],
            codes: [],
          },
        },
      });
    return route.fulfill({ status: 503, json: { error: "Offline." } });
  });
  const choose = async () => {
    // The refused page lists the servers themselves.
    await page.getByRole("button", { name: /Harbor Hockey/ }).click();
    await page.waitForURL((url) => url.searchParams.get("guild") === second);
  };
  await page.goto(
    `${origin}/apps?from=app&guild=${first}&sig=${"A".repeat(22)}`,
  );
  await page.getByRole("heading", { name: "Server unavailable" }).waitFor();
  assert.equal(await appList(page).count(), 0);
  const install = new URL(
    await page.getByRole("link", { name: "Add Sharpen" }).getAttribute("href"),
  );
  assert.equal(install.searchParams.get("guild_id"), first);
  assert.equal(install.searchParams.get("disable_guild_select"), "true");
  await page
    .getByRole("main")
    .getByRole("button", { name: "Choose a server" })
    .click();
  await picker(page)
    .getByRole("button", { name: /Harbor Hockey/ })
    .click();
  await page.waitForURL((url) => url.searchParams.get("guild") === second);
  assert.equal(new URL(page.url()).searchParams.has("sig"), false);
  await playerName(page, "Bennett", "31").waitFor();
  await profileLink(page).waitFor({ state: "attached" });
  for (const path of ["/league", "/apps/player/games/old"]) {
    await page.goto(`${origin}${path}?guild=${first}&team=old`);
    await page.getByRole("heading", { name: "Server unavailable" }).waitFor();
    assert.deepEqual(scoped, []);
  }
  const read = page.waitForResponse(`${origin}/api/profile?guild=${second}`);
  await choose();
  await read;
  assert.equal(new URL(page.url()).pathname, "/apps/player/games");
  assert.equal(new URL(page.url()).searchParams.has("team"), false);
  assert.deepEqual(scoped[0], ["GET", "/api/profile", second]);
  servers = [];
  await page.goto(`${origin}/profile`);
  await page.getByRole("heading", { name: "No Sharpen servers" }).waitFor();
  servers = [harbor];
  const refreshed = page.waitForRequest(
    `${origin}/api/profile-servers?refresh=1`,
  );
  await page.getByRole("button", { name: "Try again" }).click();
  await refreshed;
  await page.waitForURL(`${origin}/apps/player/me?guild=${second}`);
  // The outgoing personal profile can still show the same name in an h2
  // while the player route is loading. Wait for its own profile read.
  // My season's own sweater says whose it is.
  const playerHeading = () => playerName(page, viewer.name, viewer.number);
  await playerHeading().waitFor();
  // A membership revoked after listing is denied by the live profile. Recovery
  // must not request a replacement server's data until the person chooses it.
  denied = first;
  await page.goto(`${origin}/sessions?guild=${first}`);
  await page
    .getByRole("heading", { name: "Access required", exact: true })
    .waitFor();
  const lastRead = scoped.findLastIndex(
    ([, path, guild]) => path === "/api/profile" && guild === first,
  );
  assert.ok(lastRead >= 0);
  assert.deepEqual(scoped.slice(lastRead), [["GET", "/api/profile", first]]);
  assert.equal(
    await page.getByRole("button", { name: /Harbor Hockey/ }).count(),
    1,
  );
  await choose();
  await page.waitForURL(`${origin}/apps/player/me?guild=${second}`);
  assert.deepEqual(scoped[lastRead + 1], ["GET", "/api/profile", second]);

  // Try again can belong to a new account, even with the same server and roles.
  const oldName = page.getByText(viewer.name).first();
  await playerHeading().waitFor();
  denied = second;
  await resume(page);
  await page.getByRole("heading", { name: "Access required" }).waitFor();
  denied = undefined;
  viewer = { name: "Jesse Quinn", number: "31", id: "100000000000000042" };
  pending = Promise.withResolvers();
  const newRead = page.waitForRequest(`${origin}/api/player/me**`);
  await page.getByRole("button", { name: "Try again" }).click();
  await newRead;
  assert.equal(await oldName.count(), 0);
  pending.resolve();
  await playerHeading().waitFor();
  assert.equal(await oldName.count(), 0);
  await context.close();
}

/** The open task owns its club, filters and scroll until a destination is chosen. */
async function checkChooser(size, viewport) {
  const context = await browser.newContext({
    viewport,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => failures.push(error.message));
  await fixtureMedia(page);
  const owls = server(first, "Owls Hockey", "");
  const harbor = {
    ...server(
      second,
      "Harbor Hockey",
      "Ice Owls vs Fog Hawks, Tonight 9:30 PM",
    ),
    identity: { name: "Hollander", number: "24" },
  };
  const apps = [
    player(owls, harbor),
    gameday(owls),
    sharpening(owls),
    dashboard(owls),
  ];
  await mockPlayer(page, origin, { apps });
  const rules = `${origin}/apps/player/rules?guild=${first}&team=p07`;
  await page.goto(rules);
  const query = page.getByRole("searchbox", { name: "Find a rule" });
  await query.fill("a");
  // The whole book is read once and searched here; the words stay on the page.
  await page.waitForTimeout(400);
  const task = rules;
  assert.equal(page.url(), task);
  await page.evaluate(() => document.fonts.ready);
  // The window scrolls the page, and from 1100 px the page's own column does.
  const scrolled = (to) =>
    page.evaluate((top) => {
      const node = matchMedia("(min-width: 1100px)").matches
        ? document.querySelector("main")
        : document.scrollingElement;
      if (top !== null) node.scrollTop = top;
      return node.scrollTop;
    }, to ?? null);
  let position;
  const trigger = appSwitch(page);
  const dialog = page.getByRole("dialog", { name: "Switch apps" });
  const current = dialog.locator('[aria-current="page"]');
  const home = dialog.getByRole("link", { name: "My apps", exact: true });
  const mine = profileLink(dialog);
  const focused = (control) => control.and(page.locator(":focus")).waitFor();
  const resumed = async () => {
    await dialog.waitFor({ state: "detached" });
    await focused(trigger);
    assert.equal(page.url(), task);
    assert.equal(await query.inputValue(), "a");
    assert.equal(await scrolled(), position);
  };
  const checkHome = async (link, guild) => {
    const href = new URL(await link.getAttribute("href"), origin);
    assert.equal(href.pathname, "/apps");
    assert.deepEqual(Object.fromEntries(href.searchParams), {
      guild,
      from: "app",
    });
  };
  // The header may be above the screen: focus it without leaving the reading place.
  position = await scrolled(120);
  await trigger.evaluate((node) => node.focus({ preventScroll: true }));
  if (size === "compact") assert.ok(position > 0);
  await page.keyboard.press("Enter");
  await focused(current);
  assert.equal(page.url(), task);
  assert.equal(await current.getAttribute("href"), task);
  await checkHome(home, first);
  assert.equal(
    await mine.getAttribute("href"),
    `/apps/player/me?guild=${first}`,
  );
  await assertTapTargets(home.or(mine));
  const [left, right] = await Promise.all([
    home.boundingBox(),
    mine.boundingBox(),
  ]);
  assert.equal(left.y, right.y);
  assert.equal(left.height, right.height);
  assert.ok(
    left.x + left.width <= right.x && Math.abs(left.width - right.width) < 1,
  );
  const rows = dialog.locator(".app-row");
  assert.deepEqual(await rows.allTextContents(), Object.values(APP_NAMES));
  assert.equal(await dialog.getByRole("link").count(), 6);
  for (const [i, app] of apps.entries()) {
    const row = rows.nth(i);
    const mark = row.locator("img");
    assert.equal(
      await mark.getAttribute("src"),
      interfaceMarkPath(app.id, "snow"),
    );
    await mark.evaluate((node) => node.decode());
    assert.ok((await row.boundingBox()).height >= 48);
    if (i)
      assert.equal(
        await row.getAttribute("href"),
        `${app.route}?guild=${first}`,
      );
  }
  const box = await dialog.boundingBox();
  assert.ok(
    box.x >= 0 &&
      box.x + box.width <= viewport.width &&
      box.y >= 0 &&
      box.y + box.height <= viewport.height,
  );
  if (viewport.width < 700) assert.equal(box.y + box.height, viewport.height);
  else {
    const anchor = await trigger.boundingBox();
    assert.ok(
      box.width < 400 &&
        box.x <= anchor.x + 16 &&
        box.y >= anchor.y + anchor.height,
    );
  }
  await page.screenshot({ path: `${output}/chooser-${size}.png` });
  if (viewport.width <= 390) {
    await checkLargeText(page, ".choice-dialog", `chooser-${size}`);
    await focused(current);
    // The larger text moved the page itself, which stood at its end.
    await page.waitForFunction((top) => {
      document.scrollingElement.scrollTop = top;
      return document.scrollingElement.scrollTop === top;
    }, position);
  }
  await page.keyboard.press("ArrowUp");
  await focused(rows.last());
  await page.keyboard.press("ArrowDown");
  await focused(current);
  await page.keyboard.press("Enter");
  await resumed();
  // The press can come before the page has heard of the scroll, as on a slow phone.
  const scrollAndPress = (control, top) =>
    control.evaluate((node, to) => {
      const page = matchMedia("(min-width: 1100px)").matches
        ? document.querySelector("main")
        : document.scrollingElement;
      page.scrollTop = to;
      node.focus({ preventScroll: true });
      node.click();
      return page.scrollTop;
    }, top);
  position = await scrollAndPress(trigger, 80);
  await focused(current);
  await page.keyboard.press("Enter");
  await resumed();
  // The first look at the notices brings their stylesheet: the page stays under them.
  const notices = page.getByRole("button", { name: /^Notices/ });
  const noticed = page.getByRole("heading", { name: "Notices", exact: true });
  position = await scrollAndPress(notices, 100);
  await noticed.waitFor();
  await page.keyboard.press("Escape");
  await noticed.waitFor({ state: "hidden" });
  await focused(notices);
  assert.equal(await scrolled(), position);
  // A press on the header is made from the top.
  position = await scrolled(0);
  await trigger.click();
  await focused(current);
  const tab =
    engine === webkit && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  await page.keyboard.press("End");
  await focused(rows.last());
  await page.keyboard.press(tab);
  await focused(home);
  await page.keyboard.press(tab);
  await focused(mine);
  await page.keyboard.press("Escape");
  await resumed();
  await trigger.locator("img").click();
  await focused(current);
  await page.mouse.click(viewport.width - 3, 4);
  await resumed();
  await trigger.click();
  await focused(current);
  await switcher(dialog).click();
  await focused(
    picker(page).getByRole("button", { name: /Owls Hockey/, pressed: true }),
  );
  await page.goBack();
  await focused(switcher(dialog));
  await page.keyboard.press("Enter");
  await picker(page)
    .getByRole("button", { name: /Harbor Hockey/ })
    .click();
  await dialog.getByText("Harbor Hockey").waitFor();
  assert.deepEqual(await rows.allTextContents(), ["Stride"]);
  assert.equal(await current.count(), 0);
  assert.equal(await rows.getAttribute("href"), `/apps/player?guild=${second}`);
  await checkHome(home, second);
  assert.equal(
    await mine.getAttribute("href"),
    `/apps/player/me?guild=${second}`,
  );
  await page.goBack();
  await resumed();
  await checkThemePicker(page, trigger, resumed, size);
  await checkLoadingGeometry(page, trigger, dialog, apps, size);
  if (size === "phone") {
    await checkChooserAccess(page, trigger, dialog, home, apps);
    await trigger.click();
    await focused(current);
    await mine.press("Enter");
    await page.waitForURL(`${origin}/apps/player/me?guild=${first}`);
    // The groups are drawn only once the profile's own person is read.
    await page.locator(".stride-me__row > button").first().waitFor();
    await dialog.waitFor({ state: "detached" });
    await page.goBack();
    await page.waitForURL(task);
    assert.equal(await dialog.count(), 0);
    await trigger.click();
    await focused(current);
    await switcher(dialog).click();
    await picker(page)
      .getByRole("button", { name: /Harbor Hockey/ })
      .click();
    await dialog.getByText("Harbor Hockey").waitFor();
    await home.click();
    await page.waitForURL(
      (url) =>
        url.pathname === "/apps" &&
        url.searchParams.get("guild") === second &&
        url.searchParams.get("from") === "app",
    );
    await playerName(page, "Hollander", "24").waitFor();
    assert.deepEqual(await appLinks(page).locator("b").allTextContents(), [
      "Stride",
    ]);
    await appLinks(page)
      .filter({ hasText: /9:30\s*PM/ })
      .waitFor();
    await page.screenshot({ path: `${output}/launcher-sole-${size}.png` });
    await checkLargeText(page, ".home-apps", "launcher-sole");
    await page.goBack();
    await trigger.waitFor();
    assert.equal(page.url(), task);
    assert.equal(await dialog.count(), 0);
    // Whoever has one app gets no menu once that is known.
    await page.route(`${origin}/api/apps**`, (route) =>
      route.fulfill({ json: { apps: apps.slice(0, 1) } }),
    );
    await trigger.click();
    await dialog.locator(".app-row").waitFor();
    await dialog.getByRole("button", { name: "Close" }).click();
    await dialog.waitFor({ state: "detached" });
    await trigger.waitFor({ state: "detached" });
    // Made a Captain since: the next opening asks again and brings the menu.
    await page.route(`${origin}/api/apps**`, (route) =>
      route.fulfill({ json: { apps } }),
    );
    await page.reload();
    await trigger.waitFor();
  }
  await context.close();
}

/** The words of an app stand in the middle of its band, not on its lower edge. */
async function checkBands(page, name) {
  const off = await page.locator(".home-apps__in").evaluateAll((bands) =>
    bands
      .map((band) => {
        const words = [...band.children].filter(
          (part) => !part.matches(".home-apps__mark"),
        );
        const top = Math.min(...words.map((part) => part.offsetTop));
        const end = Math.max(
          ...words.map((part) => part.offsetTop + part.offsetHeight),
        );
        const start = words[0].offsetParent === band ? 0 : band.offsetTop;
        return {
          app: words[0].textContent,
          by: Math.round((top + end) / 2 - start - band.offsetHeight / 2),
        };
      })
      .filter(({ by }) => Math.abs(by) > 2),
  );
  assert.deepEqual(off, [], `${name} has its words in the middle of the bands`);
}

async function checkLargeText(page, selector, name) {
  if (selector === ".home-apps") await checkBands(page, name);
  for (const percent of [150, 200]) {
    await setTextScale(page, percent);
    await page.evaluate(() => document.fonts.ready);
    const panel = page.locator(selector);
    if (selector === ".home-apps")
      await assertTapTargets(
        page.getByRole("banner").getByRole("button").filter({ visible: true }),
      );
    const clipped = await panel.evaluate((root) =>
      [
        root,
        ...root.querySelectorAll(
          "a,.app-row strong,.server-switch,.theme-trigger,.shell-theme__look b,.shell-theme__undo,.choice-heading h1,.app-row small > span > span:not(.app-matchup > span),.home-apps__stripe b,.home-apps__fact,.home-apps__fact > *",
        ),
      ]
        .filter((node) => node.scrollWidth > node.clientWidth + 1)
        .map((node) => node.textContent),
    );
    assert.deepEqual(clipped, [], `${name} fits at ${percent}% text`);
    // The bar keeps its height, so its name stays on one line.
    if (selector === ".home-apps")
      assert.equal(
        await page.locator(".shell-door__name").evaluate((node) => {
          const text = document.createRange();
          text.selectNodeContents(node);
          return text.getClientRects().length;
        }),
        1,
        `${name} keeps the name whole at ${percent}% text`,
      );
    await page.screenshot({ path: `${output}/${name}-${percent}.png` });
  }
  await setTextScale(page, null);
}

/** The available apps are never rendered from cache, even on a warm device. */
async function checkLoadingGeometry(page, trigger, dialog, apps, size) {
  const pattern = `${origin}/api/apps**`;
  let pending;
  let grants = apps;
  const held = async (route) => {
    await pending?.promise;
    await route.fulfill({ json: { apps: grants } });
  };
  await page.route(pattern, held);
  const rows = dialog.locator(".app-row");
  const close = dialog.getByRole("button", { name: "Close" });
  const home = dialog.getByRole("link", { name: "My apps" });
  const theme = pickerTrigger(page);
  const geometry = () =>
    Promise.all([dialog, close, home, theme].map((node) => node.boundingBox()));
  for (const count of size === "phone" ? [2, 4] : [4]) {
    // Prime only the previous row count. No caller uses a cached destination.
    grants = apps.slice(0, count);
    await trigger.click();
    await rows.nth(count - 1).waitFor();
    await close.click();
    await dialog.waitFor({ state: "detached" });
    for (const zoom of size === "compact" ? [100, 200] : [100]) {
      if (zoom !== 100) await setTextScale(page, zoom);
      pending = Promise.withResolvers();
      await trigger.click();
      await dialog.getByRole("status").waitFor();
      const target = count === 4 ? theme : close;
      await target.focus();
      assert.equal(
        await dialog
          .locator(".app-row, .server-switch, nav, a:not(.choice-home)")
          .count(),
        0,
      );
      assert.equal(await dialog.locator(".pending").count(), 1);
      const before = await geometry();
      if (count === 4 && zoom === 100)
        await page.screenshot({
          path: `${output}/chooser-pending-${size}.png`,
        });
      pending.resolve();
      await rows.nth(count - 1).waitFor();
      assert.deepEqual(
        await geometry(),
        before,
        `${size} ${count} grants at ${zoom}%`,
      );
      assert.equal(
        await target.evaluate((node) => node === document.activeElement),
        true,
      );
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      if (zoom !== 100) await setTextScale(page, null);
    }
  }
  await page.unroute(pattern, held);
}

async function checkChooserAccess(page, trigger, dialog, home, apps) {
  const pending = Promise.withResolvers();
  let list = apps;
  let status = 200;
  await page.route(`${origin}/api/apps**`, async (route) => {
    await pending.promise;
    return route.fulfill({
      status,
      json:
        status === 200
          ? { apps: list }
          : { error: status === 403 ? "Access required." : "Unavailable." },
    });
  });
  await trigger.click();
  await dialog.getByRole("status").waitFor();
  await dialog.getByText("Owls Hockey", { exact: true }).waitFor();
  const rows = dialog.locator(".app-row");
  assert.equal(await rows.count(), 0);
  const mine = profileLink(dialog);
  assert.equal(await mine.count(), 0);
  await home.focus();
  pending.resolve();
  await rows.last().waitFor();
  assert.equal(
    await home.evaluate((node) => node === document.activeElement),
    true,
  );
  // Losing a grant between press and release must not open the app that moves beneath it.
  const office = dialog.getByRole("link", {
    name: "Front Office",
    exact: true,
  });
  const box = await office.boundingBox();
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const task = page.url();
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  list = apps.slice(0, -1);
  await resume(page);
  await office.waitFor({ state: "detached" });
  assert.equal(
    await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest("a")?.textContent,
      point,
    ),
    "Grind",
  );
  await page.mouse.up();
  assert.equal(page.url(), task);
  await dialog.waitFor();
  // A fresh membership can keep the club while changing the personal destination.
  await mine.focus();
  list = apps.slice(1);
  await resume(page);
  await rows
    .getByText("Stride", { exact: true })
    .waitFor({ state: "detached" });
  await mine.and(page.locator(":focus")).waitFor();
  assert.equal(await mine.getAttribute("href"), `/apps/me?guild=${first}`);
  const profileBox = await mine.boundingBox();
  await page.mouse.move(
    profileBox.x + profileBox.width / 2,
    profileBox.y + profileBox.height / 2,
  );
  await page.mouse.down();
  list = apps;
  await resume(page);
  await rows.getByText("Stride", { exact: true }).waitFor();
  assert.equal(
    await mine.getAttribute("href"),
    `/apps/player/me?guild=${first}`,
  );
  await page.mouse.up();
  assert.equal(page.url(), task);
  await switcher(dialog).click();
  await picker(page).waitFor();
  status = 403;
  await resume(page);
  const retry = dialog.getByRole("button", { name: "Try again" });
  await retry.and(page.locator(":focus")).waitFor();
  assert.equal(await picker(page).count(), 0);
  assert.equal(await rows.count(), 0);
  assert.equal(await mine.count(), 0);
  assert.equal(
    await dialog.getByText("Owls Hockey", { exact: true }).count(),
    0,
  );
  // The refusal dropped the saved copy, so a failure now has nothing to show but itself.
  status = 503;
  await retry.click();
  // The words of a broken server stay with the server.
  await dialog
    .getByRole("alert")
    .getByText(/^Couldn’t load/)
    .waitFor();
  assert.equal(await dialog.getByText(asSaid("Unavailable.")).count(), 0);
  assert.equal(await rows.count(), 0);
  assert.equal(await mine.count(), 0);
  status = 200;
  list = [apps[0]];
  const refreshed = page.waitForRequest(`${origin}/api/apps?refresh=1`);
  await retry.click();
  await refreshed;
  await rows.waitFor();
  assert.deepEqual(await rows.allTextContents(), ["Stride"]);
  list = [];
  await resume(page);
  await dialog.getByText("Server unavailable.").waitFor();
  assert.equal(await rows.count(), 0);
  assert.equal(await mine.count(), 0);
  // With nothing answered since, a failure keeps the last answer: no app comes back.
  status = 503;
  const failed = page.waitForResponse(`${origin}/api/apps?refresh=1`);
  await retry.click();
  await failed;
  await dialog.getByText("Server unavailable.").waitFor();
  assert.equal(await rows.count(), 0);
  assert.equal(await mine.count(), 0);
  status = 200;
  list = apps;
  await retry.click();
  await rows.nth(3).waitFor();
  await dialog.getByRole("button", { name: "Close" }).click();
  await dialog.waitFor({ state: "detached" });
  await page.context().setOffline(true);
  await trigger.click();
  // Without a signal the saved answer stands.
  await rows.nth(3).waitFor();
  await dialog.getByText("Owls Hockey", { exact: true }).waitFor();
  assert.equal(await dialog.getByRole("alert").count(), 0);
  await page.context().setOffline(false);
  await rows.nth(3).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
}

/** Exercise real inputs, return focus, the nested history stack and the
 * original task's search and scroll state after every way of leaving. */
async function checkThemePicker(page, trigger, resumed, size) {
  const button = pickerTrigger(page);
  const dialog = themeDialog(page);
  const choice = (name) => dialog.getByRole("radio", { name });
  const focus = (node) => node.and(page.locator(":focus")).waitFor();
  const undo = dialog.getByRole("button", { name: "Undo" });
  const close = dialog.getByRole("button", { name: "Close" });
  const cookie = async () =>
    (await page.context().cookies()).find((c) => c.name === "sharpen_theme")
      ?.value;
  // Closing the picker returns to the chooser; closing that resumes the task.
  const leave = async () => {
    await dialog.waitFor({ state: "detached" });
    await focus(button);
    await page.keyboard.press("Escape");
    await resumed();
  };
  await trigger.click();
  await button.focus();
  await page.keyboard.press("Enter");
  await focus(choice("App color"));
  await assertPickerInsets(dialog);
  const { now, zone } = await page.evaluate(() => ({
    now: Date.now(),
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }));
  // The holiday that runs today stands on top, and only there.
  const holiday = holidayOn(today(zone, now))?.id;
  assert.deepEqual(
    await dialog.locator(".shell-theme__look b").allTextContents(),
    [
      ...(holiday ? [EDITIONS[holiday].label] : []),
      "App color",
      "Sharpen",
      "Team color",
      "Team light",
      "Team dark",
      ...availableEditions(now)
        .filter((id) => id !== holiday)
        .map((id) => EDITIONS[id].label),
    ],
  );
  await page.keyboard.press("ArrowDown");
  await focus(choice("Sharpen"));
  await themeFill(page, "#c9fa3d");
  await page.keyboard.press("ArrowDown");
  await focus(choice("Team color"));
  // No single team is selected on this multi-team page.
  await themeFill(page, "#14d6ff");
  await undo.click();
  await focus(dialog.getByRole("heading", { name: "Theme" }));
  assert.ok(await choice("App color").isChecked());
  await page.keyboard.press("Escape");
  await leave();
  await themeFill(page, "#14d6ff");
  await trigger.click();
  await button.click();
  await focus(choice("App color"));
  await choice("Pride").locator("..").click();
  await themeFill(page, "#ff87ad");
  await page.screenshot({ path: `${output}/theme-${size}.png` });
  if (size === "compact")
    await checkLargeText(page, ".choice-dialog:has(.theme-form)", "theme");
  await page.goBack();
  await leave();
  // A press is kept, on this device and after leaving.
  await themeFill(page, "#ff87ad");
  assert.equal(await cookie(), "pride");
  await trigger.click();
  await button.click();
  await focus(choice("Pride"));
  await choice("App color").locator("..").click();
  await themeFill(page, "#14d6ff");
  await close.click();
  await leave();
}

// A reload that never reaches "load" says what it was waiting for, including
// what the offline worker asked for, which no page route sees.
function reloadNamingRequests(page) {
  const open = new Map();
  const note = (request) =>
    open.set(
      request,
      `${request.serviceWorker() ? "worker" : "page"} ${request.resourceType()} ${request.url()}`,
    );
  const settle = (request) => open.delete(request);
  page.context().on("request", note);
  page.context().on("requestfinished", settle);
  page.context().on("requestfailed", settle);
  return async () => {
    // A sheet shuts by a step back in history, and the browser drops a reload that
    // starts in the middle of one: wait until its mark is gone from the entry.
    await page.waitForFunction(() => {
      const { layers, appChooser, themePicker } = history.state ?? {};
      return !layers && !appChooser && !themePicker;
    });
    try {
      await page.reload();
    } catch (error) {
      const workers = page.context().serviceWorkers().length;
      throw new Error(
        `${error.message}\nUnfinished requests (${open.size}), ${workers} service worker(s):\n${[...open.values()].join("\n")}`,
        { cause: error },
      );
    }
  };
}

async function checkThemeAccess() {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  page.on("pageerror", (error) => failures.push(error.message));
  await fixtureMedia(page);
  const reload = reloadNamingRequests(page);
  const team = {
    ...mePayload().teams[0],
    color: "#123664",
    jerseyColors: {
      home: { primary: "#102c58", secondary: "#ff941a" },
      away: { primary: "#fff8e9", secondary: "#1281de" },
    },
  };
  const apps = cases.several.apps;
  const state = await mockPlayer(page, origin, {
    apps,
    meFields: { teams: [team] },
  });
  const task = `${origin}/apps/player/rules?guild=${first}`;
  const trigger = appSwitch(page);
  const chooser = page.getByRole("dialog", { name: "Switch apps" });
  const dialog = themeDialog(page);
  const button = pickerTrigger(page);
  const close = dialog.getByRole("button", { name: "Close" });
  const shut = async () => {
    await close.click();
    await dialog.waitFor({ state: "detached" });
    // Opened over the app chooser, the chooser stays until it is closed too.
    if (await chooser.count()) {
      await page.keyboard.press("Escape");
      await chooser.waitFor({ state: "detached" });
    }
  };
  // A main button takes the theme's own fill; there is none in the picker.
  const mainButton = () =>
    page.evaluate(() => {
      const probe = document.createElement("button");
      probe.className = "button button--primary";
      document.querySelector("dialog[open]").append(probe);
      const style = getComputedStyle(probe);
      const result = [
        style.backgroundColor,
        style.color,
        style.borderColor !== style.backgroundColor,
      ];
      probe.remove();
      return result;
    });
  const choice = (name) => dialog.getByRole("radio", { name });
  await page
    .context()
    .addCookies([{ url: origin, name: "sharpen_icon", value: "pride" }]);
  await page.clock.setFixedTime(Date.UTC(2028, 0, 1));
  await page.goto(task);
  const mark = () => trigger.locator("img").getAttribute("src");
  const tab = () =>
    page.locator('link[rel=icon][type="image/svg+xml"]').getAttribute("href");
  const light = productPalette("player", "team-light", team);
  const original = await mark();
  const originalTab = "/app-icons/player/favicon.svg";
  assert.equal(await tab(), originalTab);
  assert.equal(
    await page.evaluate(() =>
      localStorage.getItem("sharpen.icon-release.player"),
    ),
    null,
  );
  const lightMark = interfaceMark("player", "team-light", team);
  const teamMark = interfaceMark("player", "team", team);
  assert.equal(original, interfaceMarkPath("player", "snow"));
  await trigger.click();
  await button.click();
  assert.equal(await choice("App icon").count(), 0);
  await choice("Team dark").locator("..").click();
  assert.equal(await mark(), interfaceMark("player", "team-dark", team));
  assert.equal(await tab(), originalTab);
  await choice("Team light").locator("..").click();
  await themeFill(page, light["--primary"]);
  assert.equal(await page.locator("html").getAttribute("data-scheme"), "light");
  assert.equal(await mark(), lightMark);
  assert.equal(await tab(), originalTab);
  await dialog.getByRole("button", { name: "Undo" }).click();
  await dialog.locator(".shell-theme__undo").waitFor({ state: "hidden" });
  assert.equal(await mark(), original);
  assert.equal(await tab(), originalTab);
  assert.equal(await page.locator("html").getAttribute("data-scheme"), null);
  for (const value of editionNames) {
    await choice(EDITIONS[value].label).locator("..").click();
    assert.equal(await mark(), interfaceMark("player", value, team));
    assert.equal(await tab(), originalTab);
    await trigger.locator("img").evaluate((img) => img.decode());
    await themeFill(page, productPalette("player", value, team)["--primary"]);
  }
  await choice("Team light").locator("..").click();
  await shut();
  await reload();
  await themeFill(page, light["--primary"]);
  assert.equal(await mark(), lightMark);
  assert.equal(await tab(), originalTab);
  await trigger.click();
  await button.click();
  await choice("Team color").locator("..").click();
  assert.equal(await mark(), teamMark);
  assert.equal(await tab(), originalTab);
  await themeFill(page, "#123664");
  // A main button takes the team's readable accent, not the raw paint.
  const accent = themeVariables("player", "team", team)["--theme-accent"];
  assert.deepEqual(await mainButton(), [
    `rgb(${accent.match(/[0-9a-f]{2}/gi).map((part) => Number.parseInt(part, 16))})`.replaceAll(
      ",",
      ", ",
    ),
    "rgb(0, 0, 0)",
    true,
  ]);
  await page.screenshot({ path: `${output}/theme-team.png` });
  if (engine === chromium) {
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ forcedColors: "active", colorScheme });
      // An SVG with explicit silver ink can disappear on a white system surface.
      for (const control of [
        "header button:has(.shell-header__mark)",
        ".choice-heading .server-switch",
        "header button:has(.lucide-bell)",
      ]) {
        const icon = page.locator(`${control} .lucide`);
        assert.ok(
          await icon.evaluate(
            (svg) =>
              getComputedStyle(svg).stroke ===
              getComputedStyle(svg.closest("a,button")).color,
          ),
          `${control} follows ${colorScheme} system colors`,
        );
      }
      await themeFill(page, "ButtonFace");
      await page.screenshot({
        path: `${output}/theme-forced-${colorScheme}.png`,
      });
    }
    await page.emulateMedia({ forcedColors: "none", colorScheme: "light" });
    await themeFill(page, "#123664");
  }
  await shut();
  await reload();
  await themeFill(page, "#123664");
  await trigger.click();
  await switcher(chooser).click();
  await picker(page)
    .getByRole("button", { name: /Harbor Hockey/ })
    .click();
  await themeFill(page, startingTeam("team").color);
  await page.keyboard.press("Escape");
  await themeFill(page, "#123664");
  state.apps = [];
  await trigger.click();
  await chooser.getByText("Server unavailable.").waitFor();
  await themeFill(page, "#14d6ff");
  await button.click();
  assert.equal(await choice("Team color").isChecked(), true);
  assert.equal(await page.locator('[style*="#123664"]').count(), 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await chooser.waitFor({ state: "detached" });
  state.apps = apps;
  state.meFields.teams = [{ ...team, color: "#ffbc64" }];
  await reload();
  await themeFill(page, "#ffbc64");
  state.meFields.teams = [{ ...team, color: null }];
  await reload();
  await page.locator(".shell-header__team").first().waitFor();
  await themeFill(page, "#14d6ff");

  // Only the active, authorized team wins on a multi-team account.
  // Neither opponent color nor the other entry in the roster can supply it.
  const data = payload("day", PINNED_NOW);
  data.game.opponentColor = "#ffff00";
  data.game.teamColor = "#123664";
  state.meFields.teams = [
    { id: "t2", name: "Harbor", color: "#ffbc64" },
    { ...team, color: "#123664" },
  ];
  await page.route(`${origin}/api/player/games/g1**`, (route) =>
    route.fulfill({ json: { ...data, guildId: first, csrf: "example" } }),
  );
  await page.goto(`${origin}/apps/player/games/g1?guild=${first}`);
  await page.getByRole("region", { name: "This game", exact: true }).waitFor();
  await themeFill(page, "#123664");
  state.meFields.teams = state.meFields.teams.slice(0, 1);
  await reload();
  await page.getByRole("region", { name: "This game", exact: true }).waitFor();
  await page.locator(".shell-header__team").first().waitFor();
  await themeFill(page, "#14d6ff");
  await page.goto(`${origin}/apps?from=app&guild=${first}`);
  await appLinks(page).first().waitFor();
  await themeFill(page, "#c9fa3d");
  // On a phone the launcher's header keeps the picker under More.
  const more = page.getByRole("banner").getByRole("button", { name: "More" });
  await more.click();
  await button.click();
  await choice("Pride").locator("..").click();
  await shut();
  await more.or(button).and(page.locator(":focus")).waitFor();
  await reload();
  await themeFill(page, "#ff87ad");
  await appLinks(page).first().click();
  await trigger.waitFor();
  await themeFill(page, "#ff87ad");
  await page.evaluate(() => {
    const blocked = () => {
      throw new DOMException("Storage disabled", "SecurityError");
    };
    Object.defineProperty(document, "cookie", { get: blocked, set: blocked });
  });
  await trigger.click();
  await button.click();
  await choice("Sharpen").locator("..").click();
  await shut();
  await resume(page);
  await themeFill(page, "#c9fa3d");
  await trigger.click();
  await button.click();
  assert.equal(await choice("Sharpen").isChecked(), true);
  assert.equal(
    (await page.context().cookies()).find((c) => c.name === "sharpen_theme")
      ?.value,
    "pride",
  );
  await page.close();
}

async function checkUnlock() {
  const page = await browser.newPage({
    userAgent: userAgent("Stride", "iOS"),
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  page.on("pageerror", (error) => failures.push(error.message));
  await fixtureMedia(page);
  await mockPlayer(page, origin, { apps: cases.several.apps });
  await installPhone(
    page,
    origin,
    "iOS",
    phoneAgenda("player", first, PINNED_NOW, mePayload().teams, []),
    true,
    false,
    false,
  );
  const mark = page.getByRole("banner").locator(".shell-header__mark img");
  const unlock = (id) =>
    page.getByRole("dialog", {
      name: `${EDITIONS[id].label} icon unlocked`,
      exact: true,
    });
  const released = (id) =>
    page.waitForFunction(
      (time) =>
        Number(localStorage.getItem("sharpen.icon-release.player")) === time,
      unlockAt(id),
    );
  const visit = async (at) => {
    await page.clock.setFixedTime(at);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  };
  const firstRelease = unlockAt("all-star");
  await page.clock.setFixedTime(firstRelease - 1);
  await page.goto(`${origin}/apps/player/rules?guild=${first}`);
  await mark.waitFor();
  await page.waitForFunction(() =>
    localStorage.getItem("sharpen.icon-release.player"),
  );
  assert.equal(await unlock("all-star").count(), 0);
  await visit(firstRelease);
  const notice = unlock("all-star");
  await notice.locator("img").evaluate((img) => img.decode());
  const selected = iconImage("player", iconColors("player", "all-star"));
  assert.equal(await notice.locator("img").getAttribute("src"), selected);
  await page.screenshot({ path: `${output}/icon-unlock.png` });
  await notice.getByRole("button", { name: "Use icon" }).click();
  await notice.waitFor({ state: "hidden" });
  await released("all-star");
  assert.deepEqual(await page.evaluate(() => window.iconCalls), ["AllStar"]);
  const checkSelection = async () => {
    assert.equal(
      await page.evaluate(() => localStorage.getItem("sharpen.icon.player")),
      "all-star",
    );
    assert.equal(
      await mark.getAttribute("src"),
      interfaceMarkPath("player", "snow"),
    );
    assert.equal(
      await page
        .locator('link[rel=icon][type="image/svg+xml"]')
        .getAttribute("href"),
      "/app-icons/player/favicon.svg",
    );
  };
  await checkSelection();
  await themeFill(page, "#14d6ff");
  await page.reload();
  await mark.waitFor();
  await checkSelection();
  assert.equal(await notice.count(), 0);
  await visit(unlockAt("valentine"));
  const second = unlock("valentine");
  await second.getByRole("button", { name: "Dismiss" }).click();
  await second.waitFor({ state: "hidden" });
  await released("valentine");
  await page.reload();
  await mark.waitFor();
  assert.equal(await second.count(), 0);
  await checkSelection();
  await themeFill(page, "#14d6ff");
  await page.close();
}

/** The themes work without a script. Done, never opening, choosing,
 * Escape or Cancel, is the only thing that can save. */
async function checkAuthTheme() {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    javaScriptEnabled: false,
  });
  const target = `${origin}/signin?next=%2Fapps%2Fgameday%3Fteam%3Dt1`;
  const dialog = page.getByRole("dialog", { name: "Theme", exact: true });
  const trigger = pickerTrigger(page);
  const choice = (name) => dialog.getByRole("radio", { name, exact: true });
  const login = page.getByRole("link", { name: "Continue with Discord" });
  const enter = async (name) => {
    await trigger.focus();
    await page.keyboard.press("Enter");
    await choice(name).and(page.locator(":focus")).waitFor();
    assert.ok(await choice(name).isChecked());
  };
  await page.goto(target);
  // The full lockup stays visible and tappable at large text sizes.
  await setTextScale(page, 200);
  await assertTapTargets(
    page.getByRole("link", { name: "Sharpen", exact: true }),
  );
  await setTextScale(page, null);
  const destination = await login.getAttribute("href");
  await enter("App color");
  await choice("Sharpen").focus();
  await page.keyboard.press("Escape");
  await trigger.and(page.locator(":focus")).waitFor();
  await enter("App color");
  await choice("Sharpen").check();
  // Without a script Cancel is a link that loads the page again.
  await dialog.getByRole("link", { name: "Cancel", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(
    (await page.context().cookies()).some((c) => c.name === "sharpen_theme"),
    false,
  );
  // Without a script the sheet keeps an unsaved choice until the page loads.
  await page.goto(target);
  await enter("App color");
  await choice("Pride").check();
  // With somewhere to go next, the post is answered by loading this same address again.
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url() === target && response.request().method() === "GET",
    ),
    dialog.getByRole("button", { name: "Done" }).click(),
  ]);
  await page.locator('html[data-theme="pride"]').waitFor();
  assert.equal(await login.getAttribute("href"), destination);
  await enter("Pride");
  await page.screenshot({ path: `${output}/theme-sign-in.png` });
  assert.equal(
    await dialog.getByRole("radio", { name: "App icon" }).count(),
    0,
  );
  assert.equal(
    await page
      .locator('link[rel=icon][type="image/svg+xml"]')
      .getAttribute("href"),
    "/app-icons/auth/favicon.svg",
  );
  const cookies = await page.context().cookies();
  assert.equal(
    cookies.some((c) => c.name === "sharpen_icon"),
    false,
  );
  assert.equal(cookies.find((c) => c.name === "sharpen_theme")?.value, "pride");
  assert.deepEqual(
    await page
      .locator(".site-lockup > svg path")
      .evaluateAll((paths) => paths.map((path) => path.getAttribute("d"))),
    markPaths.auth.map(({ d }) => d),
  );
  assert.equal(
    await page.locator(".auth-emblem .twill-num").getAttribute("d"),
    markPaths.gameday.map(({ d }) => d).join(""),
  );
  assert.equal(await login.getAttribute("href"), destination);
  await page.close();
}
