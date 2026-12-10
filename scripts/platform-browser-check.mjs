import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright";
import { fixtureMedia, serverIcon } from "./browser-media.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-platform-review";
await fs.mkdir(output, { recursive: true });

const now = Date.now();
const hour = 3600 * 1000;
const day = 24 * hour;
const summary = (patch = {}) => ({
  modulesOn: ["team", "sharpening"],
  modulesBroken: [],
  failedPosts: 0,
  noticesRetrying: 0,
  cantPost: 0,
  missingSlots: 0,
  teams: 3,
  sessions: 2,
  lastInteractionAt: now - hour,
  ...patch,
});
const servers = [
  {
    id: "100000000000000009",
    name: "Harbor Hockey",
    icon: serverIcon,
    installedAt: now - day * 30,
    removedAt: null,
    suspendedAt: null,
    lastActivityAt: now - hour,
    summary: summary({ failedPosts: 2, cantPost: 1 }),
  },
  {
    id: "100000000000000002",
    name: "North Shore Skaters With A Very Long Name Indeed",
    icon: null,
    installedAt: now - day * 10,
    removedAt: null,
    suspendedAt: now - 600_000,
    lastActivityAt: now - day,
    summary: summary({ modulesBroken: ["sharpening"], failedPosts: 14 }),
  },
  {
    id: "100000000000000003",
    name: "Old Rink",
    icon: null,
    installedAt: now - day * 90,
    removedAt: now - day,
    suspendedAt: null,
    lastActivityAt: now - day * 2,
    summary: null,
  },
];
const audit = [
  {
    id: 3,
    at: now - 60_000,
    operatorId: "100000000000000900",
    action: "suspend",
    guildId: "100000000000000002",
    name: servers[1].name,
  },
  {
    id: 2,
    at: now - hour,
    operatorId: "100000000000000900",
    action: "remove",
    guildId: "100000000000000003",
    name: "Old Rink",
  },
];
const detail = (server, patch = {}) => ({
  csrf: "csrf-token",
  server,
  live: { ...(server.summary ?? summary()), suspended: !!server.suspendedAt },
  league: { sent: 41, budget: 150 },
  ...patch,
});

const browser = await chromium.launch({ headless: true });
const failures = [];
try {
  for (const [name, width, height] of [
    ["phone", 390, 844],
    ["tablet", 820, 1180],
    ["desktop", 1280, 900],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      reducedMotion: "reduce",
      hasTouch: width <= 850,
    });
    const page = await context.newPage();
    await fixtureMedia(page);
    page.on("pageerror", (error) => failures.push(error.message));
    const writes = [];
    let suspended = false;
    // The preview signs nobody in, so the page answers 404 there. Serve the app itself instead.
    const shell = await (await fetch(`${origin}/hollows`)).text();
    await page.route(`${origin}/platform**`, (route) =>
      route.request().resourceType() === "document"
        ? route.fulfill({ contentType: "text/html", body: shell })
        : route.continue(),
    );
    await page.route(`${origin}/api/platform/**`, async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === "POST") {
        writes.push({ path, body: request.postDataJSON() });
        if (path.endsWith("/suspend")) suspended = true;
        if (path.endsWith("/resume")) suspended = false;
        return route.fulfill({ json: { ok: true } });
      }
      if (path === "/api/platform/servers")
        return route.fulfill({ json: { csrf: "csrf-token", servers } });
      if (path === "/api/platform/audit")
        return route.fulfill({ json: { csrf: "csrf-token", audit } });
      const id = path.split("/").pop();
      const server = servers.find((candidate) => candidate.id === id);
      return server
        ? route.fulfill({
            json: detail(
              { ...server, suspendedAt: suspended ? now : server.suspendedAt },
              { live: { ...(server.summary ?? summary()), suspended } },
            ),
          })
        : route.fulfill({ status: 404, json: { error: "Not found." } });
    });
    const noOverflow = async (label) => {
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      assert.equal(wide, false, `${name} ${label}: wider than the viewport`);
    };

    await page.goto(`${origin}/platform`);
    await page.getByText("Harbor Hockey").first().waitFor();
    assert.equal(await page.locator(".card, .server-card").count(), 0);
    assert.equal(
      await page.getByText("Removed", { exact: true }).count(),
      1,
      "Removed shows once",
    );
    assert.equal(await page.getByText("Paused", { exact: true }).count(), 1);
    await noOverflow("servers");
    await page.screenshot({ path: `${output}/servers-${name}.png` });

    await page.getByText("Harbor Hockey").first().click();
    await page.getByRole("heading", { name: "Harbor Hockey" }).waitFor();
    await page.getByText("Failed jobs").waitFor();
    await noOverflow("detail");
    await page.screenshot({ path: `${output}/server-${name}.png` });

    await page.getByRole("button", { name: "Suspend" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "Suspend" }).click();
    await dialog.getByText("Type the server name.").waitFor();
    assert.equal(writes.length, 0, "a wrong name writes nothing");
    await noOverflow("suspend dialog");
    await page.screenshot({ path: `${output}/suspend-${name}.png` });
    await dialog.getByRole("textbox").fill("Harbor Hockey");
    await dialog.getByRole("button", { name: "Suspend" }).click();
    await page.getByRole("button", { name: "Resume" }).waitFor();
    assert.deepEqual(
      writes.map((write) => write.path),
      ["/api/platform/servers/100000000000000009/suspend"],
    );

    await page.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("dialog").waitFor();
    await noOverflow("remove dialog");
    await page.screenshot({ path: `${output}/remove-${name}.png` });
    await page.getByRole("button", { name: "Cancel" }).click();
    assert.equal(writes.length, 1, "cancel writes nothing");

    await page.goto(`${origin}/platform/audit`);
    await page.getByText("Suspended").first().waitFor();
    await noOverflow("audit");
    await page.screenshot({ path: `${output}/audit-${name}.png` });

    await page.goto(`${origin}/platform/servers/100000000000000003`);
    await page.getByRole("heading", { name: "Old Rink" }).waitFor();
    assert.equal(
      await page.getByRole("button", { name: "Remove" }).count(),
      0,
      "a removed server cannot be removed again",
    );
    await context.close();
  }
} finally {
  await browser.close();
}
assert.deepEqual(failures, []);
console.log(`platform browser check passed: ${output}`);
