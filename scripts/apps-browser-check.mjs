import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright";
import { APP_NAMES, interfaceMarkPath } from "../src/core/app-names.ts";
import { fixtureMedia, serverIcon } from "./browser-media.mjs";
import { mePayload } from "./player-checks/fixture.mjs";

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
          ...server(first, "North Shore", "Blue Team"),
          identity: { name: "Morgan Lee", number: "00" },
        },
        {
          ...server(second, "Harbor Hockey", "Ice Owls"),
          identity: { name: "Morgan Bennett", number: "0" },
        },
      ),
      gameday(
        server(
          first,
          "North Shore",
          "Blue Team vs Wolves · Tonight 10:15 PM",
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
const stitches = (page) => page.locator(".sweater-stitches");
const jersey = async (page, name, number) => {
  assert.equal(await stitches(page).locator("text").textContent(), name);
  const digits = await stitches(page)
    .locator("use")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href")));
  assert.deepEqual(
    digits,
    Array.from(number, (digit) => `/entry/sweater.svg#digit-${digit}`),
  );
};
const browser = await chromium.launch({ headless: true });
const failures = [];
try {
  for (const [size, width, height] of [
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
      await page
        .getByRole("heading", { name: "My apps", exact: true })
        .waitFor();
      if (pending) {
        const account = page.locator(".launcher-account");
        const title = page.locator(".launcher-title");
        await page.evaluate(() => document.fonts.ready);
        const before = [await title.boundingBox(), await account.boundingBox()];
        assert.equal(await account.getAttribute("href"), null);
        assert.equal(await stitches(page).locator("text, use").count(), 0);
        assert.equal(await page.locator(".app-row").count(), 0);
        pending.resolve();
        await page
          .getByRole("link", { name: "Account", exact: true })
          .waitFor();
        assert.equal(
          new URL(await account.getAttribute("href"), origin).searchParams.get(
            "guild",
          ),
          first,
        );
        assert.deepEqual(
          [await title.boundingBox(), await account.boundingBox()],
          before,
          `${size}: My apps and Account stay put through sign-in`,
        );
      }
      if (name === "none") {
        await page.getByText("No apps available for this account.").waitFor();
        await page.getByRole("link", { name: "App guide" }).waitFor();
        await page
          .getByRole("link", { name: "Account", exact: true })
          .waitFor();
      } else {
        // The heading shows before the rows have rendered: wait for the last row.
        await page
          .locator(".app-row")
          .nth(list.apps.length - 1)
          .waitFor();
        const rows = await page.locator(".app-row").count();
        assert.equal(rows, list.apps.length);
        for (const app of list.apps) {
          const mark = page.locator(
            `.app-row img[src="${interfaceMarkPath(app.id)}"]`,
          );
          assert.equal(await mark.count(), 1, app.name);
          await mark.evaluate((img) => img.decode());
        }
        const select = await switcher(page).count();
        const servers = new Set(
          list.apps.flatMap((app) => app.servers.map((item) => item.guildId)),
        );
        assert.equal(select, servers.size > 1 ? 1 : 0);
        if (servers.size === 1)
          await page
            .locator(".server-current")
            .filter({ hasText: "North Shore" })
            .waitFor();
        if (name === "one-app-one-server") {
          await page
            .getByRole("link", { name: "Stride", exact: true })
            .waitFor();
          assert.equal(await page.getByText("No games yet").count(), 0);
        }
        if (name !== "several") {
          assert.equal(
            await stitches(page).locator("image").getAttribute("href"),
            interfaceMarkPath("launcher", "snow"),
          );
          assert.equal(await stitches(page).locator("use").count(), 0);
        }
        if (name === "several") {
          await jersey(page, "LEE", "00");
          const profile = page.getByRole("link", {
            name: "Jersey 00 Morgan Lee My profile",
            exact: true,
          });
          await profile.waitFor();
          await page.evaluate(() => document.fonts.ready);
          assert.ok(
            await profile
              .locator(".launcher-person")
              .evaluate((name) => name.scrollWidth <= name.clientWidth),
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
      await page.waitForFunction(
        () => document.querySelector(".sweater > use")?.getBBox().width > 0,
      );
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      assert.ok(overflow <= 0, `${name} ${size} is ${overflow}px too wide`);
      await page.screenshot({ path: `${output}/launcher-${name}-${size}.png` });
      if (name === "several" && size === "phone") {
        // Record actual stitch animations without relying on their running time.
        await stitches(page).evaluate((node) => {
          const animate = node.animate.bind(node);
          node.animate = (...args) => {
            node.dataset.changed = "true";
            return animate(...args);
          };
        });
        await switcher(page).focus();
        await page.keyboard.press("Enter");
        const dialog = picker(page);
        const north = dialog.getByRole("button", {
          name: /North Shore Morgan Lee #00/,
          pressed: true,
        });
        await north.waitFor();
        await dialog
          .getByRole("button", {
            name: /Harbor Hockey Morgan Bennett #0/,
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
        const profile = page.getByRole("link", {
          name: "Jersey 0 Morgan Bennett My profile",
          exact: true,
        });
        await profile.waitFor();
        await page.waitForURL(
          (url) =>
            url.searchParams.get("guild") === second &&
            url.searchParams.get("from") === "app",
        );
        for (const link of await page
          .locator(
            ".wardrobe a, .launcher-account, .launcher-profile, .app-row",
          )
          .all()) {
          const href = new URL(await link.getAttribute("href"), origin);
          assert.equal(href.searchParams.get("guild"), second, href.toString());
        }
        await jersey(page, "BENNETT", "0");
        await switcher(page).and(page.locator(":focus")).waitFor();
        assert.equal(await stitches(page).getAttribute("data-changed"), null);
        await page.emulateMedia({ reducedMotion: "no-preference" });
        await switcher(page).click();
        await picker(page)
          .getByRole("button", { name: /North Shore/ })
          .click();
        await page
          .getByRole("link", {
            name: "Jersey 00 Morgan Lee My profile",
            exact: true,
          })
          .waitFor();
        await jersey(page, "LEE", "00");
        assert.equal(await stitches(page).getAttribute("data-changed"), "true");
        await switcher(page).click();
        await picker(page)
          .getByRole("button", { name: /Harbor Hockey/ })
          .click();
        await profile.waitFor();
        await page.reload();
        await profile.waitFor();
        await jersey(page, "BENNETT", "0");
        await page.getByRole("link", { name: "Sharpen", exact: true }).click();
        await profile.waitFor();
        await page.getByRole("link", { name: /^Stride / }).click();
        await page.waitForURL(`${origin}/apps/player?guild=${second}`);
        await page.goBack();
        await profile.waitFor();
        assert.equal(new URL(page.url()).searchParams.get("guild"), second);
        assert.equal(
          await page.getByText("Morgan Lee", { exact: true }).count(),
          0,
        );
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
          .getByRole("button", { name: "Retry" })
          .and(page.locator(":focus"))
          .waitFor();
        assert.equal(
          await page.locator(".app-row, .launcher-profile").count(),
          0,
        );
        assert.equal(await stitches(page).locator("text, use").count(), 0);
        await page.keyboard.press("Enter");
        await profile.waitFor();
        assert.equal(await picker(page).count(), 0);
        // A short phone must show the task beside the sweater before scrolling.
        const checkLandscape = async (action) => {
          for (const [width, height] of [
            [667, 375],
            [844, 390],
          ]) {
            await page.setViewportSize({ width, height });
            const box = await action.boundingBox();
            assert.ok(
              box && box.y >= 0 && box.y + box.height <= height,
              `${action} at ${width}`,
            );
          }
        };
        await checkLandscape(page.locator(".app-row").nth(1));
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
          await page.getByRole("button", { name: "Retry" }).click();
        else
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await refreshed;
        await page
          .getByRole("link", {
            name: "Jersey 00 Morgan Lee My profile",
            exact: true,
          })
          .waitFor();
      }
      await context.close();
    }
    // A failed load shows the failure and Retry.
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
    await page.getByRole("alert").getByText("Sharpen is unavailable").waitFor();
    await page.getByRole("button", { name: "Retry" }).waitFor();
    await page.screenshot({ path: `${output}/launcher-error-${size}.png` });
    await page.getByRole("button", { name: "Retry" }).click();
    await page
      .getByRole("link", {
        name: "Jersey 00 Morgan Lee My profile",
        exact: true,
      })
      .waitFor();
    await context.close();
  }
  await checkMembership();
  assert.deepEqual(failures, []);
  console.log(
    "Apps launcher: none, one app, one app in two servers, several apps, and failure passed",
  );
} finally {
  await browser.close();
}

async function resume(page) {
  await page.evaluate(() =>
    window.dispatchEvent(new Event("visibilitychange")),
  );
}

/** Even a single alternative requires a choice when the link names a different server. */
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
    name: "Morgan Bennett",
    number: "0",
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
    await page.getByRole("combobox", { name: "Server" }).click();
    await page.getByRole("option", { name: /Harbor Hockey/ }).click();
    await page.waitForURL((url) => url.searchParams.get("guild") === second);
  };
  await page.goto(
    `${origin}/apps?from=app&guild=${first}&sig=${"A".repeat(22)}`,
  );
  await page.getByText("Server unavailable.").waitFor();
  assert.equal(await page.locator(".app-row").count(), 0);
  const install = new URL(
    await page.getByRole("link", { name: "Add Sharpen" }).getAttribute("href"),
  );
  assert.equal(install.searchParams.get("guild_id"), first);
  assert.equal(install.searchParams.get("disable_guild_select"), "true");
  await page.getByRole("button", { name: "Choose a server" }).click();
  await picker(page)
    .getByRole("button", { name: /Harbor Hockey/ })
    .click();
  await page.waitForURL((url) => url.searchParams.get("guild") === second);
  assert.equal(new URL(page.url()).searchParams.has("sig"), false);
  await page
    .getByRole("link", {
      name: "Jersey 0 Morgan Bennett My profile",
      exact: true,
    })
    .waitFor();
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
  await page.getByRole("button", { name: "Retry" }).click();
  await refreshed;
  await page.waitForURL(`${origin}/apps/player/profile?guild=${second}`);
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
  assert.equal(await page.getByRole("combobox", { name: "Server" }).count(), 1);
  await choose();
  await page.waitForURL(`${origin}/apps/player/profile?guild=${second}`);
  assert.deepEqual(scoped[lastRead + 1], ["GET", "/api/profile", second]);

  // Retry can belong to a new account, even with the same server and roles.
  const oldName = page.getByText(viewer.name).first();
  await oldName.waitFor();
  denied = second;
  await resume(page);
  await page.getByRole("heading", { name: "Access required" }).waitFor();
  denied = undefined;
  viewer = { name: "Jesse Quinn", number: "31", id: "100000000000000042" };
  pending = Promise.withResolvers();
  const newRead = page.waitForRequest(`${origin}/api/player/me**`);
  await page.getByRole("button", { name: "Retry" }).click();
  await newRead;
  assert.equal(await oldName.count(), 0);
  pending.resolve();
  await page.getByText(viewer.name).first().waitFor();
  assert.equal(await oldName.count(), 0);
  await context.close();
}
