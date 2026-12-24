import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { interfaceMarkPath } from "../src/core/app-names.ts";
import markPaths from "../src/core/mark-paths.json" with { type: "json" };
import { playerPaths } from "../src/core/player-paths.ts";
import {
  legacyAppOrigin,
  loginReturnUrl,
  originOf,
  publicUrl,
} from "../src/hosts.ts";
import { openAccount } from "./account-controls.mjs";
import { chromium } from "./browsers.mjs";
import { identityPreview } from "./identity-preview.mjs";
import { applyLocal, localSession } from "./local-accounts.mjs";
import {
  homePayload,
  mePayload,
  PINNED_NOW,
  zone,
} from "./player-checks/fixture.mjs";
import { administrator, staffProfile } from "./staff-fixture.mjs";

// The multi-host flow on *.sharpen.localhost names. Chromium resolves them to loopback and the Worker reads the Host header, so a preview runs in dev host mode.
// It proves: an unsigned visit to Game Day ends at the auth host, and the Worker's /auth/discord starts Discord sign-in with the auth host's redirect_uri; one session cookie holds on the admin, player, home and Game Day hosts; signing out from My apps clears the session on the others; the launcher sends a person with one app to that app's host and links each app of several to its own host.
// It does not run the real /auth/callback (that needs a Discord token exchange): the sign-in stub answers in its place with the cookie string the Worker sets in dev mode. The server's return path stays covered by test/one-sign-in.test.ts.
// The app lists are stubbed at /api/apps, because the server's list needs Discord.
// It starts its own preview with a random session secret, and stops it when it ends.
const secret = randomBytes(32).toString("hex");
const { origin, stop: stopPreview } = await identityPreview({
  SESSION_SECRET: secret,
});
const preview = new URL(origin);
// Sign-in start writes to the accounts database, so a preview with a fresh one needs its migrations first.
await applyLocal(preview.origin);
const at = (role, path = "/") =>
  `${originOf(`${preview.protocol}//sharpen.localhost:${preview.port}`, role)}${path}`;
const hostOf = (page) => new URL(page.url()).hostname;
const guild = "100000000000000002";

const server = {
  guildId: guild,
  name: "North Shore",
  icon: null,
  identity: { name: "Morgan Lee", number: "8" },
};
const app = (id, name, route, context) => ({
  id,
  name,
  route,
  embedded: "browser",
  servers: [{ ...server, context, today: false }],
});
const sharpening = app("sharpening", "Grind", "/apps/sharpening", "Walk-in");
const player = app("player", "Stride", "/apps/player", "Next game");
const gameday = app("gameday", "Rally", "/apps/gameday", "Blue Team");
const dashboard = app("dashboard", "Front Office", "/dashboard", "Manager");

/** The chooser is mounted in the active product. Its fallback is the selected Home route. */
async function checkSwitches(context, failures) {
  const page = await context.newPage();
  page.on("pageerror", (error) => failures.push(error.message));
  const apps = [player, gameday, sharpening, dashboard];
  const office = JSON.parse(
    await readFile(
      new URL("../test/fixtures/dashboard.json", import.meta.url),
      "utf8",
    ),
  );
  const payloads = {
    apps: { apps },
    servers: {
      servers: [{ id: guild, name: server.name, icon: null, ...administrator }],
    },
    tours: { progress: {}, available: [], csrf: office.csrf },
    setup: { offered: false },
    dashboard: {
      ...office,
      panels: [],
      enabledModules: ["team", "sharpening"],
    },
    "team/overview": {
      manager: true,
      players: true,
      games: true,
      league: false,
      teams: [],
    },
    "team/overview-games": {
      teams: [],
      games: [],
      last: [],
      today: "2026-12-10",
    },
    "gameday/today": { timeZone: zone, teams: [], games: [], last: [] },
    "sharpening-events": {
      timeZone: zone,
      operatorId: "100000000000000041",
      events: [],
    },
    "player/me": mePayload(),
    player: homePayload("day", PINNED_NOW),
  };
  await page.route("**/api/**", (route) => {
    const endpoint = new URL(route.request().url()).pathname.slice(
      "/api/".length,
    );
    if (endpoint === "profile")
      return staffProfile(route, ["team", "sharpening"]);
    const json = payloads[endpoint];
    return json ? route.fulfill({ json }) : route.fallback();
  });
  const scoped = (app) => publicUrl(`${app.route}?guild=${guild}`, at("apex"));
  const home = publicUrl(`/apps?guild=${guild}&from=app`, at("apex"));
  // My own profile is a task beside Stride's first page from Stride, and beside Home elsewhere.
  const profileFrom = (app) =>
    publicUrl(
      app.id === "player"
        ? `/apps/player?guild=${guild}&side=profile`
        : `/apps?guild=${guild}&from=app&side=profile`,
      at("apex"),
    );
  // The frame's app switch is a button; a page outside it still has a link home.
  const trigger = (app) =>
    page
      .getByRole("button", { name: `${app.name}, switch app`, exact: true })
      .or(
        page.getByRole("link", {
          name: `${app.name}, Switch apps`,
          exact: true,
        }),
      );
  const chooser = page.getByRole("dialog", { name: "Switch apps" });
  const href = (link) => link.evaluate((node) => node.href);
  for (const [i, app] of apps.entries()) {
    const task = scoped(app);
    const next = apps[(i + 1) % apps.length];
    const profile = profileFrom(app);
    await page.goto(task);
    await trigger(app).waitFor();
    if (await trigger(app).evaluate((node) => node.matches("a")))
      assert.equal(await href(trigger(app)), home);
    if (i === 0) {
      await trigger(app).click();
      await chooser.getByRole("button", { name: "Theme picker" }).click();
      const dialog = page.getByRole("dialog", { name: "Theme picker" });
      await dialog.getByRole("radio", { name: "Pride" }).locator("..").click();
      await dialog.getByRole("button", { name: "Close" }).click();
      await dialog.waitFor({ state: "detached" });
      await page.keyboard.press("Escape");
      await chooser.waitFor({ state: "detached" });
      await trigger(app).and(page.locator(":focus")).waitFor();
    }
    assert.equal(
      await page.evaluate(() =>
        getComputedStyle(document.documentElement)
          .getPropertyValue("--primary")
          .trim(),
      ),
      "#ff87ad",
      app.name,
    );
    await trigger(app).click();
    await chooser.locator('[aria-current="page"]').waitFor();
    assert.equal(page.url(), task);
    for (const item of apps) {
      const row = chooser.getByRole("link", { name: item.name, exact: true });
      assert.equal(await href(row), scoped(item));
      assert.equal(
        await row.getAttribute("aria-current"),
        item === app ? "page" : null,
      );
    }
    const footer = chooser.getByRole("link", { name: "My apps", exact: true });
    assert.equal(await href(footer), home);
    const mine = chooser.getByRole("link", { name: "My profile", exact: true });
    assert.equal(await href(mine), profile);
    await footer.click();
    await page.waitForURL(home);
    await page
      .getByRole("banner")
      .getByRole("link", { name: "My profile", includeHidden: true })
      .waitFor({ state: "attached" });
    assert.equal(await page.getByRole("figure").getByRole("link").count(), 0);
    await page.goBack();
    // The page asks its open side first, so the address follows a moment later.
    await page.waitForURL(task);
    await trigger(app).waitFor();
    assert.equal(await chooser.count(), 0);
    await trigger(app).click();
    await mine.press("Enter");
    await page.waitForURL(profile);
    // Save is drawn only once the profile's own person is read.
    await page.getByRole("button", { name: "Save", exact: true }).waitFor();
    await chooser.waitFor({ state: "detached" });
    await page.goBack();
    // The page asks its open side first, so the address follows a moment later.
    await page.waitForURL(task);
    await trigger(app).waitFor();
    assert.equal(await chooser.count(), 0);
    await trigger(app).click();
    await chooser.getByRole("link", { name: next.name, exact: true }).click();
    await page.waitForURL(scoped(next));
    await trigger(next).waitFor();
    await page.goBack();
    // The page asks its open side first, so the address follows a moment later.
    await page.waitForURL(task);
    await trigger(app).waitFor();
    assert.equal(await chooser.count(), 0);
  }
  await page.close();
}

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));

  // The sign-in stub: Discord is never reached. The Worker answers /auth/discord for real and its redirect to Discord is checked. The stub then answers with a session cookie for a fixed test person and the destination.
  await context.route(/^https?:\/\/([^/]*\.)?discord\.com\//, (route) =>
    route.abort(),
  );
  await context.route(
    /^http:\/\/auth\.sharpen\.localhost:\d+\/auth\/discord\?/,
    async (route) => {
      const url = new URL(route.request().url());
      const real = await route.fetch({ maxRedirects: 0 });
      assert.equal(real.status(), 302);
      const authorize = new URL(real.headers().location);
      assert.equal(authorize.hostname, "discord.com");
      assert.equal(
        authorize.searchParams.get("redirect_uri"),
        at("auth", "/auth/callback/discord"),
      );
      process.env.SESSION_SECRET = secret;
      const session = await localSession(
        { discordId: "100000000000000041", name: "Skater" },
        preview.origin,
      );
      return route.fulfill({
        status: 302,
        headers: {
          Location: loginReturnUrl(
            url.searchParams.get("next") || "/go",
            url.origin,
          ),
          "Set-Cookie": `${session}; Domain=sharpen.localhost; Path=/; Max-Age=2592000; Secure; HttpOnly; SameSite=Lax`,
        },
      });
    },
  );

  // An unsigned visit returns through auth to the same app, page and server.
  for (const [role, path, legacy, bookmark, lands] of [
    ["gameday", "/"],
    ["gameday", `/123e4567-e89b-42d3-a456-426614174000?guild=${guild}`],
    [
      "gameday",
      `/123e4567-e89b-42d3-a456-426614174000?guild=${guild}&team=t1&tab=lineup&place=player-p1`,
    ],
    ["gameday", `/apps/gameday/team/players?guild=${guild}&team=t1&player=p1`],
    ["player", `/apps/player/profile?guild=${guild}`],
    [
      "player",
      `${playerPaths.hone}?guild=${guild}&team=t1&section=0&detail=2s`,
    ],
    ["player", `${playerPaths.schedule}?guild=${guild}&kit=bag&trip=game-g2`],
    ["player", `${playerPaths.settings}?guild=${guild}&tab=account`],
    // Old bookmarks reach Stride via the guides. Only a known drill and
    // setup can cross sign-in. Neither the old query nor arbitrary fragments do.
    [
      "player",
      `${playerPaths.hone}?section=6&detail=2s`,
      false,
      "/training?team=another#catch-release/2s",
    ],
    [
      "player",
      `${playerPaths.hone}?section=library`,
      false,
      "/training#unknown/1s",
    ],
    // An old address of a person is sent on to People before sign-in.
    [
      "admin",
      `/profile?guild=${guild}&id=100000000000000041`,
      false,
      undefined,
      `/people?guild=${guild}&player=100000000000000041`,
    ],
    ["admin", `/rules?guild=${guild}`],
    ["admin", `/games/g1?guild=${guild}&part=lineup&line=2`],
    ["sharpening", `/apps/sharpening/sessions?guild=${guild}&session=s1`],
    ["gameday", `/123e4567-e89b-42d3-a456-426614174000?guild=${guild}`, true],
  ]) {
    await context.clearCookies();
    // Close each app before clearing its cookie. A late session check on the
    // previous page could otherwise redirect the next visit back to that app.
    const visit = await context.newPage();
    visit.on("pageerror", (error) => failures.push(error.message));
    const destination = legacy
      ? legacyAppOrigin(at(role), role) + path
      : at(role, path);
    // From the guides' first host, so the fragment has to survive its redirect.
    const old =
      bookmark && at("docs", bookmark).replace("//guides.", "//docs.");
    await visit.goto(old || destination, { waitUntil: "commit" });
    await visit.waitForURL((url) => url.hostname === "auth.sharpen.localhost");
    if (bookmark)
      assert.equal(new URL(visit.url()).searchParams.get("next"), path);
    assert.equal(
      await visit.locator(".auth-emblem .twill-num").getAttribute("d"),
      markPaths[role === "admin" ? "dashboard" : role]
        .map(({ d }) => d)
        .join(""),
      destination,
    );
    // An app writes its own view into the address once it is up, so the link
    // is met as it arrives, with the wait in place before the press.
    const arrived = visit.waitForURL(lands ? at(role, lands) : destination, {
      waitUntil: "commit",
    });
    await visit.locator('a[href^="/auth/discord"]').first().click();
    await arrived;
    await visit.close();
  }

  // The public product link works with the session cookie, too.
  await page.goto(at("apex", "/#rally"));
  assert.equal(page.url(), at("apex", "/#rally"));
  await page
    .locator("section:target")
    .getByRole("heading", { name: "Rally", exact: true })
    .waitFor();
  // Nobody answers for Discord here, so the list of servers is given: none.
  await page.route(at("home", "/api/apps"), (route) =>
    route.fulfill({ json: { apps: [] } }),
  );
  await page.getByRole("banner").getByRole("link", { name: "My apps" }).click();
  await page
    .getByRole("heading", { name: "No apps for this account", exact: true })
    .waitFor();

  // 2. The session holds on the admin, player, home and Game Day hosts with no second sign-in.
  for (const role of ["admin", "player", "home", "gameday"]) {
    await page.goto(at(role, "/?from=app"));
    await page.waitForLoadState("networkidle");
    assert.equal(hostOf(page), new URL(at(role)).hostname, `${role} stayed`);
    const status = await page.evaluate(
      async () => (await fetch("/api/session")).status,
    );
    assert.equal(status, 200, `${role} has the session`);
  }

  // 3. Home shows the launcher to a person whose servers give no app, and sends a person with one app straight to it.
  await page.goto(at("go"));
  await page.waitForURL((url) => url.hostname === "home.sharpen.localhost");
  await page
    .getByRole("heading", { name: "No apps for this account", exact: true })
    .waitFor();
  for (const [name, apps] of [
    ["one app", [sharpening]],
    ["several apps", [player, gameday, sharpening, dashboard]],
  ]) {
    const visit = await context.newPage();
    visit.on("pageerror", (error) => failures.push(error.message));
    await visit.route(at("home", "/api/apps"), (route) =>
      route.fulfill({ json: { apps } }),
    );
    // A signed-in visit to the home root is served the launcher page; the client then applies the rule to the list it gets.
    await visit.route(at("home", "/"), async (route) =>
      route.fulfill({
        response: await route.fetch({ url: at("home", "/?from=app") }),
      }),
    );
    await visit.goto(at("home"));
    if (name === "one app") {
      await visit.waitForURL(
        (url) =>
          url.hostname === "grind.sharpen.localhost" &&
          url.searchParams.get("guild") === guild,
      );
    } else {
      await visit
        .getByRole("heading", { name: "My apps", exact: true })
        .waitFor();
      const rows = visit.locator("a.home-apps__stripe");
      await rows.nth(apps.length - 1).waitFor();
      assert.equal(hostOf(visit), "home.sharpen.localhost");
      assert.equal(await rows.count(), apps.length);
      for (const { id, name } of apps)
        assert.equal(
          await rows
            .filter({ hasText: name })
            .locator(".home-apps__mark")
            .evaluate((mark) => mark.style.getPropertyValue("--mark")),
          `url("${interfaceMarkPath(id)}")`,
        );
      const links = await rows.evaluateAll((items) =>
        items.map((item) => new URL(item.href).hostname),
      );
      assert.ok(
        links.includes("stride.sharpen.localhost") &&
          links.includes("rally.sharpen.localhost") &&
          links.includes("grind.sharpen.localhost") &&
          links.includes("frontoffice.sharpen.localhost"),
        `launcher links ${links}`,
      );
    }
    await visit.close();
  }

  await checkSwitches(context, failures);
  // 4. The account link on My apps signs out across Game Day and admin.
  await page.goto(at("home", "/?from=app"));
  const mine = await openAccount(page);
  await mine.getByRole("link", { name: "Account", exact: true }).click();
  // Account opens beside Home, in the look picked in an app.
  await page.waitForURL((url) => url.searchParams.get("side") === "account");
  assert.equal(await page.locator("html").getAttribute("data-theme"), "pride");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.getByRole("link", { name: "Continue with Discord" }).waitFor();
  assert.equal(
    await page.evaluate(async () => (await fetch("/api/session")).status),
    401,
  );
  for (const role of ["gameday", "admin"]) {
    await page.goto(at(role));
    await page.waitForURL((url) => url.hostname === "auth.sharpen.localhost");
  }
  assert.deepEqual(failures, []);
  console.log("hosts: ok");
} finally {
  await browser.close();
  await stopPreview();
}
