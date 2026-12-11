import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { chromium } from "playwright";
import { publicUrl } from "../src/hosts.ts";

// The multi-host flow on the local preview, through *.sharpen.localhost names. Chromium resolves them to loopback, and the Worker reads the Host header, so the preview runs in dev host mode.
// SHARPEN_PREVIEW_URL picks the preview; SESSION_SECRET must be the one the preview runs with.
const preview = new URL(
  process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794",
);
const secret = process.env.SESSION_SECRET;
assert.ok(
  secret && secret.length >= 32,
  "SESSION_SECRET must be the preview's secret",
);
const at = (role, path = "/") =>
  `${preview.protocol}//${role}.sharpen.localhost:${preview.port}${path}`;
const sign = (payload) => {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
};
const hostOf = (page) => new URL(page.url()).hostname;
const guild = "100000000000000002";

const server = { guildId: guild, name: "North Shore", icon: null };
const app = (id, name, route, context) => ({
  id,
  name,
  route,
  embedded: "browser",
  servers: [{ ...server, context, today: false }],
});
const sharpening = app(
  "sharpening",
  "Sharpening",
  "/apps/sharpening",
  "Walk-in",
);
const gameday = app("gameday", "Game Day", "/apps/gameday", "Blue Team");
const dashboard = app("dashboard", "Dashboard", "/dashboard", "Manager");

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));

  // The sign-in stub: Discord is never reached. The Worker answers /auth/discord for real. Its redirect to Discord is then answered as the callback answers after a good Discord exchange: the cookie string the Worker sets in dev mode, and the destination it computes, for a fixed test person.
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
        at("auth", "/auth/callback"),
      );
      const signed = sign({
        id: "100000000000000041",
        name: "Skater",
        csrf: "check-csrf-token",
        expires: Date.now() + 12 * 60 * 60_000,
      });
      return route.fulfill({
        status: 302,
        headers: {
          Location: publicUrl(
            url.searchParams.get("next") || "/go",
            url.origin,
          ),
          "Set-Cookie": `__Secure-sharpen_session=${signed}; Domain=sharpen.localhost; Path=/; Max-Age=43200; Secure; HttpOnly; SameSite=Lax`,
        },
      });
    },
  );

  // 1. An unsigned visit to Game Day ends at the auth host, and sign-in returns to Game Day.
  await page.goto(at("gameday"));
  await page.waitForURL((url) => url.hostname === "auth.sharpen.localhost");
  await page.locator('a[href^="/auth/discord"]').first().click();
  await page.waitForURL((url) => url.hostname === "gameday.sharpen.localhost");
  assert.equal(new URL(page.url()).pathname, "/");

  // 2. The session holds on the admin, player, home and Game Day hosts with no second sign-in.
  for (const role of ["admin", "player", "home", "gameday"]) {
    await page.goto(at(role, "/?from=app"));
    await page.waitForLoadState("networkidle");
    assert.equal(hostOf(page), `${role}.sharpen.localhost`, `${role} stayed`);
    const status = await page.evaluate(
      async () => (await fetch("/api/session")).status,
    );
    assert.equal(status, 200, `${role} has the session`);
  }

  // 3. Home shows the launcher to a person whose servers give no app, and sends a person with one app straight to it.
  await page.goto(at("go"));
  await page.waitForURL((url) => url.hostname === "home.sharpen.localhost");
  await page.getByRole("heading", { name: "Home base", exact: true }).waitFor();
  for (const [name, apps] of [
    ["one app", [sharpening]],
    ["several apps", [gameday, sharpening, dashboard]],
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
          url.hostname === "sharpening.sharpen.localhost" &&
          url.searchParams.get("guild") === guild,
      );
    } else {
      await visit
        .getByRole("heading", { name: "Home base", exact: true })
        .waitFor();
      await visit
        .locator(".app-row")
        .nth(apps.length - 1)
        .waitFor();
      assert.equal(hostOf(visit), "home.sharpen.localhost");
      assert.equal(await visit.locator(".app-row").count(), apps.length);
      const links = await visit
        .locator("a.app-row")
        .evaluateAll((items) =>
          items.map((item) => new URL(item.href).hostname),
        );
      assert.ok(
        links.includes("gameday.sharpen.localhost") &&
          links.includes("sharpening.sharpen.localhost") &&
          links.includes("admin.sharpen.localhost"),
        `launcher links ${links}`,
      );
    }
    await visit.close();
  }

  // 4. Signing out on home signs out on Game Day and admin.
  await page.route(at("home", "/api/apps"), (route) =>
    route.fulfill({ json: { apps: [] } }),
  );
  await page.goto(at("home", "/?from=app"));
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL((url) => url.hostname === "auth.sharpen.localhost");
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
}
