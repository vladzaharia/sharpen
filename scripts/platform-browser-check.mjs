import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright";
import { MODULE_NAMES } from "../src/copy.ts";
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
// Servers with no problem to show: one running, one paused.
const calm = (id, name, suspendedAt) => ({
  id,
  name,
  icon: null,
  installedAt: now - day * 5,
  removedAt: null,
  suspendedAt,
  lastActivityAt: now - hour,
  summary: summary({ modulesBroken: [] }),
});
servers.push(
  calm("100000000000000005", "Quiet Rink", null),
  calm("100000000000000006", "Calm Rink", now - 600_000),
);
const later = {
  id: "100000000000000004",
  name: "Zulu Rink",
  icon: null,
  installedAt: now - day,
  removedAt: null,
  suspendedAt: null,
  lastActivityAt: now - hour,
  summary: summary(),
};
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
  league: [{ id: "khl", name: "KHL", sent: 41, budget: 150 }],
  ...patch,
});

// The real preview, with nobody signed in: the platform answers exactly as an unknown path does.
for (const [platform, unknown] of [
  ["/platform", "/nothing-here"],
  ["/platform/audit", "/nothing-here"],
  ["/api/platform/servers", "/api/nothing-here"],
]) {
  const [a, b] = await Promise.all([
    fetch(`${origin}${platform}`, { redirect: "manual" }),
    fetch(`${origin}${unknown}`, { redirect: "manual" }),
  ]);
  assert.equal(a.status, b.status, `${platform}: same status as ${unknown}`);
  assert.equal(await a.text(), await b.text(), `${platform}: same body`);
  assert.equal(
    a.headers.get("content-type"),
    b.headers.get("content-type"),
    `${platform}: same content type`,
  );
}

const browser = await chromium.launch({ headless: true });
const failures = [];
try {
  for (const [name, width, height] of [
    ["small", 320, 568],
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
    const outside = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (
        path.startsWith("/api/") &&
        !path.startsWith("/api/platform/") &&
        !["/api/logout", "/api/session"].includes(path)
      )
        outside.push(path);
    });
    const writes = [];
    let refusal;
    const paused = new Map();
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
      if (refusal)
        return route.fulfill({
          status: refusal,
          json: { error: "Access changed." },
        });
      if (request.method() === "POST") {
        writes.push({ path, body: request.postDataJSON() });
        const target = path.split("/")[4];
        if (path.endsWith("/suspend")) paused.set(target, true);
        if (path.endsWith("/resume")) paused.set(target, false);
        return route.fulfill({ json: { ok: true } });
      }
      if (path === "/api/platform/servers") {
        const after = new URL(request.url()).searchParams.get("after");
        return route.fulfill({
          json: after
            ? { csrf: "csrf-token", servers: [later], next: null }
            : { csrf: "csrf-token", servers, next: "second-page" },
        });
      }
      if (path === "/api/platform/audit")
        return route.fulfill({ json: { csrf: "csrf-token", audit } });
      const id = path.split("/").pop();
      const server = servers.find((candidate) => candidate.id === id);
      const off = paused.get(id) ?? !!server?.suspendedAt;
      return server
        ? route.fulfill({
            json: detail(
              // The index may lag the live server.
              server,
              { live: { ...(server.summary ?? summary()), suspended: off } },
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

    // Returning from another tab must retire even recently loaded private records.
    const resume = () =>
      page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    async function deny(status, action, trigger = resume) {
      refusal = status;
      await trigger();
      const failure = page
        .getByRole("alert")
        .filter({ hasText: "Access changed." });
      await failure.locator(":focus").waitFor();
      assert.equal(
        await failure
          .locator(":focus")
          .textContent()
          .then((text) => text.trim()),
        action,
      );
      assert.equal(await page.getByRole("dialog").count(), 0);
      assert.equal(
        await page
          .getByText(/Harbor Hockey|North Shore|Old Rink|Zulu Rink|Operator /)
          .count(),
        0,
      );
      if (status === 401) {
        const link = failure.getByRole("link", { name: "Sign in" });
        assert.equal(await link.getAttribute("href"), "/signin");
        assert.equal(await link.getAttribute("target"), "_blank");
      }
      refusal = undefined;
      if (status === 403) await page.keyboard.press("Enter");
      else await resume();
      await failure.waitFor({ state: "hidden" });
    }

    await page.goto(`${origin}/platform`);
    await page.getByText("Harbor Hockey").first().waitFor();
    const header = page.getByRole("banner");
    assert.equal(
      await header
        .getByRole("link", { name: "Front Office", exact: true })
        .getAttribute("href"),
      "/platform",
    );
    await header
      .getByRole("button", { name: "Sign out", exact: true })
      .waitFor();
    const nav = header.getByRole("navigation", { name: "Pages" });
    assert.equal(await nav.getByRole("link").count(), 2);
    assert.equal(await page.getByRole("heading", { level: 1 }).count(), 1);
    assert.equal(
      await nav
        .getByRole("link", { name: "Servers" })
        .getAttribute("aria-current"),
      "page",
    );
    assert.equal(await page.locator(".card, .server-card").count(), 0);
    assert.equal(
      await page.getByText("Removed", { exact: true }).count(),
      1,
      "Removed shows once",
    );
    assert.equal(await page.getByText("Paused", { exact: true }).count(), 2);
    assert.equal(
      await page.getByText("2 failed posts", { exact: true }).count(),
      1,
    );
    await noOverflow("servers");
    // The chevron stays at the row's right edge, whatever the badges do.
    const rows = page
      .getByRole("list", { name: "Servers" })
      .getByRole("listitem");
    assert.equal(await rows.count(), servers.length);
    for (const row of await rows.all()) {
      assert.ok((await row.locator(".badge").count()) <= 1);
      const box = await row.boundingBox();
      const chevron = await row.locator("svg").last().boundingBox();
      assert.ok(box && chevron);
      assert.ok(
        box.x + box.width - (chevron.x + chevron.width) < 16,
        `${name}: the chevron is at the row's right edge`,
      );
      assert.ok(
        chevron.y >= box.y && chevron.y + chevron.height <= box.y + box.height,
        `${name}: the chevron is inside its row`,
      );
    }
    await page.screenshot({ path: `${output}/servers-${name}.png` });
    await page.getByRole("button", { name: "Load more" }).click();
    await page.getByText("Zulu Rink").waitFor();
    assert.equal(
      await page.getByRole("button", { name: "Load more" }).count(),
      0,
      "the last page has no Load more",
    );

    if (name === "desktop") {
      await page.getByRole("link", { name: /Zulu Rink/ }).focus();
      await deny(403, "Retry");
    }
    await page.getByText("Harbor Hockey").first().click();
    await page.getByRole("heading", { name: "Harbor Hockey" }).waitFor();
    await page.getByText("Problems", { exact: true }).waitFor();
    await page.getByText("KHL requests today").waitFor();
    // Modules on is one row: the label and the names side by side, the names from the registry.
    const modules = page.locator(".record--pair", { hasText: "Modules on" });
    await modules
      .getByText(`${MODULE_NAMES.team}, ${MODULE_NAMES.sharpening}`)
      .waitFor();
    const label = await modules.locator(".record-label").boundingBox();
    const value = await modules.locator(".record-value").boundingBox();
    assert.ok(label && value);
    assert.ok(
      value.y < label.y + label.height && label.y < value.y + value.height,
      `${name}: Modules on is one row`,
    );
    assert.equal(
      await page.getByRole("heading", { name: "Failed jobs" }).count(),
      0,
      "the panel is Problems",
    );
    await page.getByRole("heading", { name: "Problems" }).waitFor();
    // The badges sit above the actions, which share a row at one height.
    const actions = await page.locator(".platform-actions button").all();
    assert.equal(actions.length, 2);
    const [first, second] = await Promise.all(
      actions.map((button) => button.boundingBox()),
    );
    assert.ok(first && second);
    assert.equal(first.y, second.y, `${name}: Pause and Remove share a row`);
    assert.equal(first.height, second.height, `${name}: equal heights`);
    assert.equal(
      await page.getByRole("heading", { name: "League" }).count(),
      0,
      "league use sits in the summary, not a panel of one row",
    );
    assert.equal(
      await page.locator(".platform-status .badge").count(),
      0,
      "Details reserve badges for server state",
    );
    if (width <= 390) {
      const retry = await page
        .getByRole("button", { name: "Retry failed posts" })
        .boundingBox();
      const bar = await nav.boundingBox();
      assert.ok(
        retry.y + retry.height <= bar.y,
        "Retry appears above the phone bar",
      );
    }
    await noOverflow("detail");
    await page.screenshot({ path: `${output}/server-${name}.png` });

    if (name === "tablet") {
      const retryPath = `${origin}/api/platform/servers/${servers[0].id}/retry/posts`;
      await page.route(
        retryPath,
        (route) =>
          route.fulfill({
            status: 403,
            json: { error: "This page is out of date." },
          }),
        { times: 1 },
      );
      await page.getByRole("button", { name: "Retry failed posts" }).click();
      await page
        .getByText("This page is out of date.", { exact: true })
        .waitFor();
      await page.getByRole("heading", { name: "Harbor Hockey" }).waitFor();
    }
    if (name === "desktop" || name === "phone") {
      await page.getByRole("button", { name: "Pause" }).click();
      await page.getByRole("textbox").fill("Harbor Hockey");
      // Either a foreground refresh or a denied write removes the entire open action.
      await deny(
        401,
        "Sign in",
        name === "phone"
          ? () =>
              page
                .getByRole("dialog")
                .getByRole("button", { name: "Pause" })
                .click()
          : resume,
      );
      await page.getByRole("heading", { name: "Harbor Hockey" }).waitFor();
    }
    // Pausing moves nothing: the summary stays where it was.
    const summaryTop = async () =>
      (await page.getByRole("heading", { name: "Summary" }).boundingBox())?.y;
    const topBefore = await summaryTop();
    await page.getByRole("button", { name: "Pause" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "Pause" }).click();
    await dialog.getByText("Type the server name.").waitFor();
    assert.equal(writes.length, 0, "a wrong name writes nothing");
    await noOverflow("suspend dialog");
    await page.screenshot({ path: `${output}/pause-${name}.png` });
    await dialog.getByRole("textbox").fill(" Harbor Hockey ");
    await dialog.getByRole("button", { name: "Pause" }).click();
    await page.getByRole("button", { name: "Resume" }).waitFor();
    assert.equal(await summaryTop(), topBefore, `${name}: no layout jump`);
    await page.screenshot({ path: `${output}/server-paused-${name}.png` });
    assert.deepEqual(
      writes.map((write) => write.path),
      ["/api/platform/servers/100000000000000009/suspend"],
    );
    assert.deepEqual(
      writes[0].body,
      { name: "Harbor Hockey" },
      "the typed name goes with the request",
    );

    await page.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("dialog").waitFor();
    await page
      .getByText(
        "The server is paused and Sharpen leaves. Its data is kept. Add Sharpen again, then resume.",
      )
      .waitFor();
    await noOverflow("remove dialog");
    await page.screenshot({ path: `${output}/remove-${name}.png` });
    await page.getByRole("button", { name: "Cancel" }).click();
    assert.equal(writes.length, 1, "cancel writes nothing");
    await page.locator(".platform-status").getByText("Paused").waitFor();
    await page.getByRole("button", { name: "Resume" }).click();
    await dialog.getByRole("button", { name: "Resume" }).click();
    await page.getByRole("button", { name: "Pause" }).waitFor();
    assert.equal(
      await page.locator(".platform-status").getByText("Paused").count(),
      0,
    );
    await page.getByRole("button", { name: "Retry failed posts" }).click();
    await page.getByText("Retry requested.", { exact: true }).waitFor();
    assert.deepEqual(
      writes.slice(1).map((write) => write.path),
      [
        "/api/platform/servers/100000000000000009/resume",
        "/api/platform/servers/100000000000000009/retry/posts",
      ],
    );

    for (const [id, title, shot] of [
      [
        "100000000000000002",
        "North Shore Skaters With A Very Long Name Indeed",
        "server-problems-paused",
      ],
      ["100000000000000005", "Quiet Rink", "server-quiet"],
      ["100000000000000006", "Calm Rink", "server-quiet-paused"],
    ]) {
      await page.goto(`${origin}/platform/servers/${id}`);
      await page.getByRole("heading", { name: title }).waitFor();
      await page.getByRole("heading", { name: "Summary" }).waitFor();
      const calmServer = id !== "100000000000000002";
      assert.equal(
        await page.getByRole("heading", { name: "Problems" }).count(),
        calmServer ? 0 : 1,
        `${name}: ${title} ${calmServer ? "has no Problems panel" : "shows its problems"}`,
      );
      await noOverflow(shot);
      await page.screenshot({ path: `${output}/${shot}-${name}.png` });
    }

    await nav.getByRole("link", { name: "Audit" }).focus();
    await page.keyboard.press("Enter");
    await page.getByText("Paused").first().waitFor();
    assert.equal(
      await page.getByText(/suspend/i).count(),
      0,
      "no one reads Suspend or Suspended",
    );
    await noOverflow("audit");
    assert.equal(
      await nav
        .getByRole("link", { name: "Audit" })
        .getAttribute("aria-current"),
      "page",
    );
    await page.screenshot({ path: `${output}/audit-${name}.png` });

    if (name === "desktop") {
      await page.getByRole("link", { name: /Old Rink/ }).focus();
      await deny(404, "Servers");
    }
    await page.getByRole("link", { name: /Old Rink/ }).click();
    await page.getByRole("heading", { name: "Old Rink" }).waitFor();
    assert.equal(
      await page.getByRole("button", { name: "Remove" }).count(),
      0,
      "a removed server cannot be removed again",
    );
    assert.deepEqual(outside, [], "Platform never reads staff or player data");
    await page.route(`${origin}/api/session`, (route) =>
      name === "small"
        ? route.fulfill({
            status: 401,
            json: { error: "Sign in with Discord." },
          })
        : route.fulfill({ json: { csrf: "fixture" } }),
    );
    await page.route(`${origin}/api/logout`, (route) =>
      route.fulfill({ json: { ok: true } }),
    );
    await page.getByRole("button", { name: "Sign out" }).focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(`${origin}/`);
    await context.close();
  }
} finally {
  await browser.close();
}
assert.deepEqual(failures, []);
console.log(`platform browser check passed: ${output}`);
