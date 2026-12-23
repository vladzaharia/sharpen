import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { MODULE_NAMES } from "../src/copy.ts";
import {
  assertLayerFits,
  avatarHash,
  fixtureMedia,
  serverIcon,
} from "./browser-media.mjs";
import { chromium, webkit } from "./browsers.mjs";
import { checkGrants } from "./credit-checks.mjs";
import { targetSize } from "./office-navigation.mjs";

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
    summary: summary({
      failedPosts: 2,
      noticesRetrying: 3,
      cantPost: 1,
      missingSlots: 4,
    }),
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
    id: 4,
    at: now - 45_000,
    operatorId: "100000000000000905",
    action: "remove-failed",
    guildId: servers[0].id,
    name: servers[0].name,
  },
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
  {
    id: 1,
    at: now - 2 * hour,
    operatorId: "100000000000000900",
    action: "sign-out-everywhere",
    guildId: null,
    accountId: "100000000000000061",
    name: "skater",
  },
  {
    id: 5,
    at: now - 3 * hour,
    operatorId: "100000000000000900",
    action: "remove-method",
    guildId: null,
    accountId: "100000000000000062",
    name: "Zamboni driver with a very long display name that keeps going",
  },
];
const accountsFixture = [
  { discordId: "100000000000000061", name: "skater", avatar: avatarHash },
  {
    discordId: "100000000000000062",
    name: "Zamboni driver with a very long display name that keeps going",
  },
];
// The first account also signs in with an email; operators never see its address.
const accountDetail = (summary, signedIn, email = false) => ({
  csrf: "csrf-token",
  account: {
    ...summary,
    methods: [
      {
        id: "discord",
        label: "Discord",
        identity: summary.name,
        removable: false,
      },
      ...(email ? [{ id: "email", label: "Email", removable: true }] : []),
    ],
    signedIn,
  },
});
const detail = (server, patch = {}) => ({
  csrf: "csrf-token",
  server,
  live: { ...(server.summary ?? summary()), suspended: !!server.suspendedAt },
  league: [{ id: "local", name: "Metro league", sent: 41, budget: 150 }],
  ...patch,
});

// The real preview, with nobody signed in: the platform answers exactly as an unknown path does.
for (const [platform, unknown] of [
  ["/platform", "/nothing-here"],
  ["/platform/audit", "/nothing-here"],
  ["/platform/promotion", "/nothing-here"],
  ["/api/platform/promotion?country=US", "/api/nothing-here"],
  ["/platform/accounts", "/nothing-here"],
  ["/platform/accounts/100000000000000061", "/nothing-here"],
  ["/api/platform/servers", "/api/nothing-here"],
  ["/api/platform/servers/100000000000000009/credits", "/api/nothing-here"],
  ["/api/platform/accounts", "/api/nothing-here"],
  ["/api/platform/accounts/100000000000000061", "/api/nothing-here"],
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

const engine = process.env.SHARPEN_BROWSER === "webkit" ? webkit : chromium;
const browser = await engine.launch({ headless: true });
const failures = [];
try {
  for (const [name, width, height] of [
    ["small", 320, 568],
    ["phone", 390, 844],
    ["tablet", 820, 1180],
    ["desktop", 1440, 900],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      reducedMotion: "reduce",
      hasTouch: width <= 850,
    });
    const page = await context.newPage();
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin && route.request().method() === "GET")
        return route.continue();
      failures.push(`Unexpected request ${url.pathname}`);
      return route.abort();
    });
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
    const hone = new Map();
    const removed = new Set();
    const reports = new Map();
    let directory = structuredClone(servers);
    let entries = audit;
    let busy;
    let failed;
    let unavailable = false;
    const accountQueries = [];
    const accountSignOuts = [];
    let accountGate = Promise.resolve();
    const signedOutAccounts = new Set();
    const removedMethods = [];
    const emailRemoved = new Set();
    // The preview signs nobody in, so the page answers 404 there. Serve the app itself instead.
    const shell = await (await fetch(`${origin}/hollows`)).text();
    await page.route(`${origin}/platform**`, (route) =>
      route.request().resourceType() === "document"
        ? route.fulfill({ contentType: "text/html", body: shell })
        : route.continue(),
    );
    const filmCharge = {
      jobId: "10000000-0000-4000-8000-000000000001",
      created: Math.floor((now - day) / 1000),
      version: "a".repeat(43),
    };
    const filmPath = `/api/platform/servers/${servers[0].id}/film`;
    let filmReads = 0;
    let counted = false;
    await page.route(`${origin}/api/platform/**`, async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (refusal)
        return route.fulfill({
          status: refusal,
          json: { error: "Access changed." },
        });
      if (path === filmPath && request.method() === "GET") {
        filmReads++;
        return route.fulfill({
          json: {
            csrf: "csrf-token",
            reservations: counted ? [] : [filmCharge],
          },
        });
      }
      if (path === "/api/platform/promotion") {
        assert.equal(request.method(), "GET");
        const { search } = new URL(request.url());
        assert.ok(["", "?country=US"].includes(search));
        const listing = (app) => ({
          appStore: false,
          testFlight: `https://example.test/${app}/flight`,
          android: null,
          googlePlay: `https://example.test/${app}/play`,
          internal: `https://example.test/${app}/internal-test`,
          closed: `https://example.test/${app}/closed-test`,
        });
        return route.fulfill({
          contentType: "application/json",
          body: JSON.stringify(
            search
              ? { player: listing("player"), gameday: listing("gameday") }
              : null,
          ),
        });
      }
      if (path.startsWith("/api/platform/accounts")) {
        const id = path.split("/")[4];
        const account = accountsFixture.find((item) => item.discordId === id);
        if (request.method() === "POST" && path.endsWith("/remove")) {
          assert.equal(request.headers()["x-csrf-token"], "csrf-token");
          removedMethods.push({ path, body: request.postDataJSON() });
          await accountGate;
          emailRemoved.add(id);
          return route.fulfill({ json: { removed: true } });
        }
        if (request.method() === "POST") {
          assert.equal(request.headers()["x-csrf-token"], "csrf-token");
          accountSignOuts.push({ path, body: request.postDataJSON() });
          await accountGate;
          signedOutAccounts.add(id);
          return route.fulfill({ json: { signedOut: true } });
        }
        if (!id) {
          const q = new URL(request.url()).searchParams.get("q") ?? "";
          accountQueries.push(q);
          const hits = accountsFixture.filter(
            (item) =>
              !q ||
              item.discordId === q ||
              item.name.toLowerCase().startsWith(q.toLowerCase()),
          );
          return route.fulfill({
            json: { csrf: "csrf-token", accounts: hits },
          });
        }
        return account
          ? route.fulfill({
              json: accountDetail(
                account,
                !signedOutAccounts.has(id),
                id === accountsFixture[0].discordId && !emailRemoved.has(id),
              ),
            })
          : route.fulfill({ status: 404, json: { error: "Not found." } });
      }
      if (request.method() === "POST") {
        assert.equal(request.headers()["x-csrf-token"], "csrf-token");
        writes.push({ path, body: request.postDataJSON() });
        const target = path.split("/")[4];
        if (busy) await busy.promise;
        if (failed) {
          if (path.endsWith("/remove")) paused.set(target, true);
          return route.fulfill({ status: 400, json: { error: failed } });
        }
        if (path.endsWith("/remove")) {
          paused.set(target, true);
          removed.add(target);
        }
        const report =
          reports.get(target) ??
          directory.find((item) => item.id === target)?.summary;
        if (path.endsWith("/retry/posts"))
          reports.set(target, { ...report, failedPosts: 0 });
        if (path.endsWith("/retry/notices"))
          reports.set(target, { ...report, noticesRetrying: 0 });
        if (path.endsWith("/suspend")) paused.set(target, true);
        if (path.endsWith("/resume")) paused.set(target, false);
        if (path === filmPath) {
          assert.equal(counted, false, "only count one provider charge");
          counted = true;
          return route.fulfill({ json: { status: "closed" } });
        }
        if (path.endsWith("/hone"))
          hone.set(target, request.postDataJSON().enabled);
        return route.fulfill({ json: { ok: true } });
      }
      if (path === "/api/platform/servers") {
        const after = new URL(request.url()).searchParams.get("after");
        return route.fulfill({
          json: after
            ? { csrf: "csrf-token", servers: [later], next: null }
            : {
                csrf: "csrf-token",
                servers: directory,
                next: directory.length ? "second-page" : null,
              },
        });
      }
      if (path === "/api/platform/audit")
        return route.fulfill({ json: { csrf: "csrf-token", audit: entries } });
      const id = path.split("/").pop();
      const server = [...directory, later].find(
        (candidate) => candidate.id === id,
      );
      const off = paused.get(id) ?? !!server?.suspendedAt;
      return server
        ? route.fulfill({
            json: detail(
              // The index may lag the live server.
              removed.has(id) ? { ...server, removedAt: now } : server,
              {
                live: unavailable
                  ? null
                  : {
                      ...(reports.get(id) ?? server.summary ?? summary()),
                      suspended: off,
                      honeEnabled: hone.get(id) ?? true,
                    },
              },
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

    const button = (label) =>
      page.getByRole("button", { name: label, exact: true });
    const menu = button("Server actions");
    const openAction = async (action) => {
      await menu.click();
      const item = page.getByRole("menuitem", { name: action, exact: true });
      await item.click();
      await page.getByRole("dialog").waitFor();
    };
    const search = page.getByRole("searchbox");
    const status = page.getByRole("combobox", { name: "Status" });
    const filter = async (label) => {
      await status.click();
      await page.getByRole("option", { name: label, exact: true }).click();
      const [field, select] = await Promise.all([
        search.boundingBox(),
        status.boundingBox(),
      ]);
      assert.equal(
        select.height,
        field.height,
        `${name}: ${label} keeps the control height`,
      );
    };
    const posts = button("Send posts again");
    const notices = button("Send notices again");
    const directoryUrl = `${origin}/platform`;
    const firstUrl = `${directoryUrl}/servers/${servers[0].id}`;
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
    assert.equal(await nav.getByRole("link").count(), 4);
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
    await filter("Problems");
    assert.equal(await rows.count(), 2);
    await filter("Paused");
    assert.equal(await rows.count(), 2);
    await filter("Removed");
    assert.equal(await rows.count(), 1);
    await search.fill("Harbor");
    await page
      .getByText(`No matches in the first ${servers.length} servers.`)
      .waitFor();
    await button("Clear filters").click();
    assert.equal(await rows.count(), servers.length);
    await search.fill(servers[1].id);
    assert.equal(await rows.count(), 1);
    await rows.getByText(servers[1].name, { exact: true }).waitFor();
    await search.fill("  zULU  ");
    assert.equal(await rows.count(), 0);
    await page.getByRole("button", { name: "Load more" }).click();
    await page.getByText("Zulu Rink").waitFor();
    assert.equal(
      await page.getByRole("button", { name: "Load more" }).count(),
      0,
      "the last page has no Load more",
    );

    assert.equal(await rows.count(), 1);
    assert.equal(
      page.url(),
      directoryUrl,
      "Private searches stay out of the address",
    );
    await search.fill("");
    assert.equal(await rows.count(), servers.length + 1);
    if (name === "desktop") {
      await page.getByRole("link", { name: /Zulu Rink/ }).focus();
      await deny(403, "Try again");
    }
    await page.getByText("Harbor Hockey").first().click();
    await page.getByRole("heading", { name: "Harbor Hockey" }).waitFor();
    await page.getByText("Problems", { exact: true }).waitFor();
    await checkGrants(
      page,
      origin,
      servers[0].id,
      `${output}/platform-credits-${name}`,
    );
    await page.getByText("Metro league requests today").waitFor();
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
    // Both recoveries are together below the counts. Destructive actions
    // share one consistent server menu with a separate confirmation.
    const actions = await page.locator(".platform-retry button").all();
    assert.equal(actions.length, 2);
    const [first, second] = await Promise.all(
      actions.map((button) => button.boundingBox()),
    );
    assert.ok(first && second);
    assert.equal(first.y, second.y, `${name}: retry actions share a row`);
    assert.equal(first.height, second.height, `${name}: equal heights`);
    assert.ok(first.height >= (await targetSize(page)));
    assert.ok(second.x >= first.x + first.width + 8);
    const counts = await page
      .locator(".platform-reports .record-list")
      .first()
      .boundingBox();
    assert.ok(first.y >= counts.y + counts.height + 8);
    assert.ok(
      await posts.evaluate((node) =>
        node.classList.contains("button--primary"),
      ),
    );
    assert.ok(
      await notices.evaluate(
        (node) => !node.classList.contains("button--primary"),
      ),
    );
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
        .getByRole("button", { name: "Send posts again" })
        .boundingBox();
      const bar = await nav.boundingBox();
      assert.ok(
        retry.y + retry.height <= bar.y,
        "Try again appears above the phone bar",
      );
    }
    await noOverflow("detail");
    if (width >= 820) {
      const heading = await page
        .getByRole("heading", { name: "Harbor Hockey" })
        .boundingBox();
      const actions = await menu.boundingBox();
      const middle = actions.y + actions.height / 2;
      assert.ok(
        middle > heading.y &&
          middle < heading.y + heading.height &&
          actions.x >= heading.x + heading.width,
        "Menu shares the server heading's row",
      );
    }
    await page.screenshot({ path: `${output}/server-${name}.png` });
    await menu.press("Enter");
    const pauseItem = page.getByRole("menuitem", { name: "Pause" });
    const removeItem = page.getByRole("menuitem", { name: "Remove Sharpen" });
    await pauseItem.waitFor();
    const [pauseBox, removeBox] = await Promise.all([
      pauseItem.boundingBox(),
      removeItem.boundingBox(),
    ]);
    assert.equal(pauseBox.height, removeBox.height);
    assert.ok(pauseBox.height >= (await targetSize(page)));
    await noOverflow("server menu");
    await page.screenshot({ path: `${output}/server-menu-${name}.png` });
    await page.keyboard.press("Escape");
    await menu.and(page.locator(":focus")).waitFor();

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
      await page.getByRole("button", { name: "Send posts again" }).click();
      await page
        .getByText("This page is out of date.", { exact: true })
        .waitFor();
      await page.getByRole("heading", { name: "Harbor Hockey" }).waitFor();
    }
    if (name === "desktop" || name === "phone") {
      await openAction("Pause");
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
    await openAction("Pause");
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    const confirm = (label) =>
      dialog.getByRole("button", { name: label, exact: true });
    assert.ok(await confirm("Pause").isDisabled());
    await dialog.getByRole("textbox").fill("Wrong team");
    await dialog.getByText("Type the server name.").waitFor();
    assert.ok(await confirm("Pause").isDisabled());
    assert.equal(
      await dialog.getByRole("textbox").getAttribute("aria-invalid"),
      "true",
    );
    assert.equal(writes.length, 0, "a wrong name writes nothing");
    await noOverflow("suspend dialog");
    await page.screenshot({ path: `${output}/pause-${name}.png` });
    await dialog.getByRole("textbox").fill(" Harbor Hockey ");
    assert.ok(await confirm("Pause").isEnabled());
    busy = Promise.withResolvers();
    await Promise.all([
      page.waitForRequest((request) => request.url().endsWith("/suspend")),
      confirm("Pause").evaluate((node) => {
        node.click();
        node.click();
      }),
    ]);
    await dialog.getByText("Loading…").waitFor();
    assert.ok(await confirm("Pause").isDisabled());
    await page.keyboard.press("Escape");
    assert.ok(await dialog.isVisible());
    busy.resolve();
    busy = undefined;
    await page.getByRole("button", { name: "Resume" }).waitFor();
    await page
      .locator(".platform-reports .pending")
      .waitFor({ state: "hidden" });
    if (name === "tablet")
      await page.locator(".toast").waitFor({ state: "hidden" });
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

    await openAction("Remove Sharpen");
    await page.getByRole("dialog").waitFor();
    await page
      .getByText(
        "The server is paused and Sharpen leaves. Its data is kept. Add Sharpen again, then resume.",
      )
      .waitFor();
    await noOverflow("remove dialog");
    await page.screenshot({ path: `${output}/remove-${name}.png` });
    await page.getByRole("button", { name: "Cancel" }).click();
    await menu.and(page.locator(":focus")).waitFor();
    assert.equal(writes.length, 1, "cancel writes nothing");
    await page.locator(".platform-status").getByText("Paused").waitFor();
    await page.getByRole("button", { name: "Resume" }).click();
    await dialog.getByRole("button", { name: "Resume" }).click();
    await dialog.waitFor({ state: "hidden" });
    await button("Resume").waitFor({ state: "hidden" });
    assert.equal(
      await page.locator(".platform-status").getByText("Paused").count(),
      0,
    );
    await page.getByRole("button", { name: "Send posts again" }).click();
    await page.getByText("Trying again.", { exact: true }).waitFor();
    assert.deepEqual(
      writes.slice(1).map((write) => write.path),
      [
        "/api/platform/servers/100000000000000009/resume",
        "/api/platform/servers/100000000000000009/retry/posts",
      ],
    );

    await posts.waitFor({ state: "hidden" });
    assert.ok(
      await notices.evaluate((node) =>
        node.classList.contains("button--primary"),
      ),
    );
    if (name === "phone" || name === "desktop") {
      failed = "Couldn’t retry the notices.";
      busy = Promise.withResolvers();
      await notices.click();
      await page.getByText("Loading…").waitFor();
      assert.ok(await notices.isDisabled());
      assert.ok(await menu.isDisabled());
      await page.screenshot({ path: `${output}/retry-pending-${name}.png` });
      busy.resolve();
      busy = undefined;
      const warning = page.getByRole("alert").filter({ hasText: failed });
      await warning.waitFor();
      assert.equal(await page.locator(".toast").count(), 0);
      await page.screenshot({ path: `${output}/retry-refused-${name}.png` });
      failed = undefined;
      await notices.click();
      await warning.waitFor({ state: "hidden" });
      await notices.waitFor({ state: "hidden" });
      await page.getByText("Trying again.", { exact: true }).waitFor();
      assert.deepEqual(
        writes.slice(-2).map((write) => write.path),
        Array(2).fill(`/api/platform/servers/${servers[0].id}/retry/notices`),
      );
    }

    const allowHone = page.getByRole("switch", { name: "Allow Hone" });
    assert.equal(await allowHone.isChecked(), true);
    await allowHone.focus();
    await allowHone.press("Space");
    await allowHone
      .and(page.locator(":not(:checked):not([aria-busy=true])"))
      .waitFor();
    assert.deepEqual(writes.at(-1), {
      path: `/api/platform/servers/${servers[0].id}/hone`,
      body: { enabled: false },
    });
    await noOverflow("Hone off");
    await page.screenshot({ path: `${output}/server-hone-off-${name}.png` });
    await allowHone.click();
    await allowHone
      .and(page.locator(":checked:not([aria-busy=true])"))
      .waitFor();
    assert.deepEqual(writes.at(-1).body, { enabled: true });

    assert.equal(filmReads, 0, "server detail keeps charge history private");
    const beforeCounting = writes.length;
    await openAction("Analysis review");
    const charge = page.getByRole("button", { name: /Review reservation/ });
    await charge.waitFor();
    assert.doesNotMatch(
      (await page.getByRole("dialog").textContent()) ?? "",
      /\$|USD|cost|budget|credit/i,
    );
    await noOverflow("analysis review");
    await page.screenshot({ path: `${output}/film-charges-${name}.png` });
    await charge.click();
    const countCharge = button("Count in full");
    await countCharge.waitFor();
    assert.ok(await countCharge.isDisabled());
    const cancelCharge = button("Cancel");
    // On a short viewport the shared dialog reads from the heading first.
    const focused = page.locator('[role="dialog"] :focus');
    await focused.waitFor();
    assert.ok(
      !(await countCharge.evaluate((el) => el === document.activeElement)),
    );
    const cancelFocused = await cancelCharge.evaluate(
      (el) => el === document.activeElement,
    );
    await page.keyboard.press("Enter");
    if (!cancelFocused) await cancelCharge.click();
    await charge.waitFor();
    assert.equal(writes.length, beforeCounting, "Enter never confirms a debit");
    await charge.click();
    await page
      .getByRole("checkbox", { name: "I checked the provider records" })
      .click();
    await noOverflow("count full amount");
    await page.screenshot({ path: `${output}/film-count-${name}.png` });
    await countCharge.click();
    await page
      .getByText("Reservation counted in full.", { exact: true })
      .waitFor();
    assert.deepEqual(writes.slice(beforeCounting), [
      { path: filmPath, body: { ...filmCharge, confirmed: true } },
    ]);
    await openAction("Analysis review");
    await page.getByText("No reservations to review.").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });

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
      if (!calmServer) {
        await page.getByText("Broken modules").waitFor();
        assert.ok(
          await posts.isEnabled(),
          "Paused servers keep available recoveries",
        );
        assert.equal(await notices.count(), 0);
        if (name === "small") {
          await page.evaluate(
            () => (document.documentElement.style.fontSize = "200%"),
          );
          await openAction("Remove Sharpen");
          await assertLayerFits(dialog, "Long server name at 200%");
          await noOverflow("remove at 200%");
          await page.screenshot({ path: `${output}/remove-long-200.png` });
          await dialog.getByRole("textbox").fill(title);
          await confirm("Remove").scrollIntoViewIfNeeded();
          assert.ok(await confirm("Remove").isEnabled());
          await page.keyboard.press("Escape");
          await dialog.waitFor({ state: "hidden" });
          await page.evaluate(() =>
            document.documentElement.style.removeProperty("font-size"),
          );
        }
        await posts.click();
        await posts.waitFor({ state: "hidden" });
        await page.getByText("Trying again.", { exact: true }).waitFor();
        assert.equal(
          writes.at(-1).path,
          `/api/platform/servers/${id}/retry/posts`,
        );
      }
    }

    await nav.getByRole("link", { name: "Audit" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("list", { name: "Audit" }).waitFor();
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
    const auditRows = page
      .getByRole("list", { name: "Audit" })
      .getByRole("listitem");
    await search.fill("REMOVE FAILED");
    assert.equal(await auditRows.count(), 1);
    await auditRows.getByText("Remove failed").waitFor();
    await search.fill(audit[0].operatorId);
    assert.equal(await auditRows.count(), 1);
    await search.fill("skater");
    assert.equal(await auditRows.count(), 2);
    await search.fill("100000000000000061");
    assert.equal(await auditRows.count(), 1);
    await auditRows.getByText("Signed out everywhere").waitFor();
    assert.equal(
      await auditRows.getByRole("link").getAttribute("href"),
      "/platform/accounts/100000000000000061",
    );
    await search.fill("");
    await search.fill("Nonexistent");
    await button("Clear search").click();
    assert.equal(await auditRows.count(), audit.length);
    if (name === "small") {
      await page.evaluate(
        () => (document.documentElement.style.fontSize = "200%"),
      );
      await noOverflow("audit at 200%");
      await page.screenshot({ path: `${output}/audit-200.png` });
    }

    if (name === "desktop") {
      await page.getByRole("link", { name: /Old Rink/ }).focus();
      await deny(404, "Servers");
    }
    await page.getByRole("link", { name: /Old Rink/ }).click();
    await page.getByRole("heading", { name: "Old Rink" }).waitFor();
    assert.equal(await allowHone.count(), 0);
    assert.equal(
      await menu.count(),
      0,
      "A removed server cannot be removed again",
    );
    assert.equal(await button("Remove").count(), 0);
    if (name === "desktop" || name === "small") {
      // A last report and an absent report are different. A failed
      // background read must retire the detail and open action entirely.
      unavailable = true;
      await page.reload();
      await page.getByText("Nothing reported yet.").waitFor();
      unavailable = false;
      await button("Refresh").click();
      await page.getByRole("heading", { name: "Summary" }).waitFor();
      unavailable = true;
      await page.goto(firstUrl);
      await page.getByRole("heading", { name: "Last report" }).waitFor();
      assert.equal(await allowHone.count(), 0);
      await noOverflow("last report");
      await page.screenshot({ path: `${output}/last-report-${name}.png` });
      unavailable = false;
      await openAction("Remove Sharpen");
      await dialog.getByRole("textbox").fill(servers[0].name);
      refusal = 400;
      await resume();
      const failure = page
        .getByRole("alert")
        .filter({ hasText: "Access changed." });
      await failure.waitFor();
      assert.equal(await dialog.count(), 0);
      assert.equal(await page.getByText(servers[0].name).count(), 0);
      assert.equal(await menu.count(), 0);
      refusal = undefined;
      await failure.getByRole("button", { name: "Try again" }).click();
      await page.getByRole("heading", { name: "Summary" }).waitFor();

      // A renamed server requires a new confirmation. Unknown names use
      // the server ID, including when a failed removal has already paused it.
      await openAction("Remove Sharpen");
      await dialog.getByRole("textbox").fill(servers[0].name);
      directory[0].name = null;
      await resume();
      await page.getByRole("heading", { name: servers[0].id }).waitFor();
      assert.equal(await dialog.count(), 0);
      await openAction("Remove Sharpen");
      const typed = dialog.getByRole("textbox", { name: "Server ID" });
      assert.equal(await typed.inputValue(), "");
      await typed.fill(servers[0].name);
      await dialog.getByText("Type the server ID.").waitFor();
      assert.ok(await confirm("Remove").isDisabled());
      await typed.fill(servers[0].id);
      failed = "Couldn’t remove Sharpen from this server. It stays paused.";
      await confirm("Remove").click();
      await dialog.getByRole("alert").filter({ hasText: failed }).waitFor();
      assert.equal(await typed.inputValue(), servers[0].id);
      await page.screenshot({ path: `${output}/remove-failed-${name}.png` });
      failed = undefined;
      await confirm("Remove").click();
      await dialog.waitFor({ state: "hidden" });
      await page.locator(".platform-status").getByText("Removed").waitFor();
      assert.equal(await menu.count(), 0);
      assert.ok(await button("Resume").isEnabled());
      assert.deepEqual(
        writes.slice(-2),
        Array(2).fill({
          path: `/api/platform/servers/${servers[0].id}/remove`,
          body: { name: servers[0].id },
        }),
      );

      // Empty lists expose no old records. Back restores the current grant.
      directory = [];
      await page.getByRole("link", { name: "Back to servers" }).click();
      await page.getByText("No servers yet.").waitFor();
      assert.equal(await button("Load more").count(), 0);
      assert.equal(await rows.count(), 0);
      entries = [];
      await nav.getByRole("link", { name: "Audit" }).click();
      await page.getByText("No actions yet.").waitFor();
      assert.equal(await auditRows.count(), 0);
      const international = {
        ...servers[0],
        id: "100000000000000011",
        name: "Šiaurės ledas 東京ニットアイスホッケーČeskárepublikazimnístadionpřílišdlouhýnázev",
      };
      directory = [international];
      await page.goBack();
      await page.getByText(international.name, { exact: true }).waitFor();
      await search.fill("  ŠIAURĖS ");
      assert.equal(await rows.count(), 1);
      if (name === "small") {
        await page.evaluate(
          () => (document.documentElement.style.fontSize = "200%"),
        );
        await noOverflow("international search at 200%");
        await page.screenshot({ path: `${output}/international-200.png` });
        await page.setViewportSize({ width: 568, height: 320 });
        await rows.getByRole("link").tap();
        await page.getByRole("heading", { name: international.name }).waitFor();
        await openAction("Remove Sharpen");
        await assertLayerFits(dialog, "Landscape confirmation");
        await dialog.getByRole("textbox").fill(international.name);
        await noOverflow("landscape confirmation");
        await confirm("Remove").scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${output}/remove-landscape.png` });
        await confirm("Cancel").click();
        await dialog.waitFor({ state: "hidden" });
        await page.setViewportSize({ width, height });
      }
    }

    // Accounts: find anyone by name, open them, sign them out everywhere.
    {
      const [skater, long] = accountsFixture;
      const shot = (label) =>
        page.screenshot({ path: `${output}/accounts-${label}-${name}.png` });
      await page.goto(`${origin}/platform/accounts`);
      const people = page
        .getByRole("list", { name: "Accounts" })
        .getByRole("listitem");
      await people.first().waitFor();
      assert.equal(await people.count(), accountsFixture.length);
      assert.equal(await nav.getByRole("link").count(), 4);
      for (const link of await nav.getByRole("link").all())
        assert.equal(await link.locator("svg").count(), 1);
      assert.equal(
        await nav
          .getByRole("link", { name: "Accounts" })
          .getAttribute("aria-current"),
        "page",
      );
      assert.equal(
        await nav
          .getByRole("link", { name: "Servers" })
          .getAttribute("aria-current"),
        null,
      );
      assert.equal(
        await page.getByRole("heading", { level: 1 }).textContent(),
        "Accounts",
      );
      await people.getByText(skater.discordId).waitFor();
      assert.ok(
        (await people.first().locator("img").getAttribute("src")).includes(
          `/avatars/${skater.discordId}/${avatarHash}.png`,
        ),
      );
      assert.equal(await people.locator(".badge").count(), 0);
      assert.equal(accountQueries[0], "", "no query lists the newest");
      await noOverflow("accounts");
      await shot("list");
      const field = page.getByRole("searchbox", { name: "Name or Discord ID" });
      assert.equal(
        (await field.boundingBox()).height,
        (
          await page
            .getByRole("button", { name: "Sign out", exact: true })
            .boundingBox()
        ).height,
        `${name}: the search keeps the control height`,
      );
      // Typing waits 250 ms, then searches once.
      const before = accountQueries.length;
      await field.pressSequentially("ska", { delay: 20 });
      await page.waitForFunction(
        () =>
          document.querySelectorAll('[aria-label="Accounts"] li').length === 1,
      );
      assert.deepEqual(accountQueries.slice(before), ["ska"]);
      await shot("search");
      await field.fill(skater.discordId);
      await people.getByText(skater.name, { exact: true }).waitFor();
      await field.fill("nobody");
      await page.getByText("No matching accounts.").waitFor();
      assert.equal(await people.count(), 0);
      await noOverflow("no accounts match");
      await shot("empty");
      await button("Clear search").click();
      await people.nth(1).waitFor();
      assert.equal(await field.inputValue(), "");
      assert.equal(page.url(), `${origin}/platform/accounts`);

      // An account that is signed in.
      await people.getByText(long.name).click();
      await page
        .getByRole("heading", { level: 1 })
        .getByText(long.name)
        .waitFor();
      await page.getByText("Discord ID").waitFor();
      await page.getByText(long.discordId, { exact: true }).waitFor();
      assert.equal(
        await nav
          .getByRole("link", { name: "Accounts" })
          .getAttribute("aria-current"),
        "page",
      );
      const section = page.locator("section.staff-section", {
        has: page.getByRole("heading", {
          name: "Sign-in methods",
          exact: true,
        }),
      });
      await section.getByText("Discord", { exact: true }).waitFor();
      const signOut = section.getByRole("button", {
        name: "Sign out everywhere",
        exact: true,
      });
      assert.ok(await signOut.isEnabled());
      assert.equal(
        await signOut.evaluate((el) => getComputedStyle(el).cursor),
        "pointer",
      );
      assert.equal(
        (await signOut.boundingBox()).height,
        (
          await page
            .getByRole("button", { name: "Sign out", exact: true })
            .boundingBox()
        ).height,
      );
      assert.equal(await section.locator(".badge, svg").count(), 0);
      assert.equal(
        await page.getByText(/Remove|Link|Apple|Google|email|demo/i).count(),
        0,
      );
      // The button shares the heading's row where there is room, and the
      // methods sit one section gap below the row either way.
      const [title, buttonBox, rowBox, methods] = await Promise.all([
        section.getByRole("heading", { level: 2 }).boundingBox(),
        signOut.boundingBox(),
        section.locator(".preference-heading").boundingBox(),
        section.locator("dl").boundingBox(),
      ]);
      assert.ok(title.height >= buttonBox.height - 1);
      if (width >= 820)
        assert.ok(
          Math.abs(
            title.y + title.height / 2 - (buttonBox.y + buttonBox.height / 2),
          ) < 4,
          `${name}: the button shares the heading's row`,
        );
      const gap = await section.evaluate((el) =>
        Number.parseFloat(getComputedStyle(el).rowGap),
      );
      assert.ok(
        Math.abs(methods.y - (rowBox.y + rowBox.height) - gap) < 1,
        `${name}: the methods keep the section gap`,
      );
      await noOverflow("account");
      await shot("detail");
      const confirmation = page.getByRole("dialog", {
        name: `Sign ${long.name} out everywhere?`,
      });
      await signOut.click();
      await confirmation.waitFor();
      await confirmation
        .getByText("They'll need to sign in again on every device.")
        .waitFor();
      assert.deepEqual(
        (await confirmation.getByRole("button").allTextContents()).slice(-2),
        ["Cancel", "Sign out everywhere"],
      );
      await noOverflow("confirmation");
      await shot("confirm");
      await confirmation.getByRole("button", { name: "Cancel" }).click();
      await confirmation.waitFor({ state: "hidden" });
      assert.deepEqual(accountSignOuts, []);
      await signOut.click();
      const confirmButton = confirmation.getByRole("button", {
        name: "Sign out everywhere",
        exact: true,
      });
      let release = () => undefined;
      accountGate = new Promise((resolve) => {
        release = resolve;
      });
      await confirmButton.click();
      // While the request is in flight both buttons are disabled, the pressed one keeps the
      // focus, and neither a click nor Enter sends a second request.
      await confirmButton
        .and(page.locator('[aria-disabled="true"]:focus'))
        .waitFor();
      await confirmation
        .getByRole("button", { name: "Cancel" })
        .and(page.locator(":disabled"))
        .waitFor();
      await confirmButton.click({ force: true });
      await confirmButton.press("Enter");
      assert.equal(accountSignOuts.length, 1);
      release();
      await page.getByText(`${long.name} is signed out everywhere.`).waitFor();
      await confirmation.waitFor({ state: "hidden" });
      assert.equal(accountSignOuts.length, 1);
      assert.equal(
        accountSignOuts[0].path,
        `/api/platform/accounts/${long.discordId}/sign-out`,
      );
      assert.deepEqual(Object.keys(accountSignOuts[0].body), ["requestId"]);
      assert.equal(typeof accountSignOuts[0].body.requestId, "string");
      await signOut.and(page.locator(":disabled")).waitFor();
      assert.equal(await signOut.textContent(), "Sign out everywhere");
      await noOverflow("signed out");
      await shot("done");
      for (const toast of await page
        .getByRole("button", { name: "Dismiss", exact: true })
        .all())
        await toast.click();

      // An account that is not signed in keeps its label and looks disabled.
      await page.goto(`${origin}/platform/accounts/${long.discordId}`);
      await signOut.and(page.locator(":disabled")).waitFor();
      assert.equal(await signOut.textContent(), "Sign out everywhere");
      // An operator removes an email: no address is shown, Discord has no Remove.
      await page.goto(`${origin}/platform/accounts/${skater.discordId}`);
      const methodRows = section.locator("dl > div");
      await section.getByText("Email", { exact: true }).waitFor();
      assert.equal(await methodRows.count(), 2);
      assert.equal(
        await methodRows.nth(0).getByRole("button").count(),
        0,
        "Discord has no Remove",
      );
      assert.equal(await section.getByText("@").count(), 0);
      const removeEmail = methodRows
        .nth(1)
        .getByRole("button", { name: "Remove", exact: true });
      assert.equal(
        await removeEmail.evaluate((el) => getComputedStyle(el).cursor),
        "pointer",
      );
      await noOverflow("account with email");
      await shot("email");
      const removal = page.getByRole("dialog", {
        name: `Remove Email from ${skater.name}?`,
      });
      await removeEmail.click();
      await removal.getByText("They can no longer sign in with it.").waitFor();
      assert.deepEqual(
        (await removal.getByRole("button").allTextContents()).slice(-2),
        ["Cancel", "Remove"],
      );
      await noOverflow("remove confirmation");
      await shot("email-confirm");
      await removal.getByRole("button", { name: "Cancel" }).click();
      await removal.waitFor({ state: "hidden" });
      assert.deepEqual(removedMethods, []);
      await removeEmail.click();
      await removal
        .getByRole("button", { name: "Remove", exact: true })
        .click();
      await page.getByText(`Email removed from ${skater.name}.`).waitFor();
      await removal.waitFor({ state: "hidden" });
      assert.equal(removedMethods.length, 1);
      assert.equal(
        removedMethods[0].path,
        `/api/platform/accounts/${skater.discordId}/remove`,
      );
      assert.equal(removedMethods[0].body.method, "email");
      assert.equal(typeof removedMethods[0].body.requestId, "string");
      await methodRows.nth(1).waitFor({ state: "detached" });
      assert.equal(await methodRows.count(), 1);
      await shot("email-removed");
      for (const toast of await page
        .getByRole("button", { name: "Dismiss", exact: true })
        .all())
        await toast.click();
      emailRemoved.delete(skater.discordId);
      // No account has this Discord ID.
      await page.goto(`${origin}/platform/accounts/100000000000000099`);
      await page.getByText("No account with this Discord ID.").waitFor();
      assert.equal(
        await page
          .getByRole("main")
          .getByRole("link", { name: "Accounts", exact: true })
          .getAttribute("href"),
        "/platform/accounts",
      );
      await noOverflow("no account");
      await shot("missing");
    }
    await nav.getByRole("link", { name: "Promotions" }).click();
    const preview = page.locator("img.promotion-art");
    const choose = async (label, option) => {
      await page.getByRole("combobox", { name: label, exact: true }).click();
      await page.getByRole("option", { name: option, exact: true }).click();
    };
    await preview.waitFor();
    await page.evaluate(() =>
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text) => {
            window.savedPost = text;
          },
        },
      }),
    );
    assert.equal(
      (await nav.locator('[aria-current="page"]').textContent()).trim(),
      "Promotions",
    );
    assert.doesNotMatch(
      await preview.getAttribute("alt"),
      /TestFlight|Google Play/,
    );
    await page.getByLabel("Team on materials (optional)").fill("North Shore");
    await choose("Links", "Available downloads");
    await page.getByRole("table", { name: "Download availability" }).waitFor();
    await preview.evaluate((image) => image.decode());
    assert.match(
      await preview.getAttribute("alt"),
      /North Shore.*TestFlight.*Google Play/,
    );
    await noOverflow("game-day guide");
    await page.screenshot({
      path: `${output}/promotions-${name}.png`,
      fullPage: true,
    });
    if (name === "desktop") {
      const save = async (action, type) => {
        const [file] = await Promise.all([
          page.waitForEvent("download"),
          button(action).click(),
        ]);
        assert.equal(await file.failure(), null);
        const body = await fs.readFile(await file.path());
        assert.equal(body.toString("hex", 0, 4), type);
        await file.delete();
      };
      await save("Download PDF", "25504446");
      await choose("Material", "Square post");
      const caption = page.getByLabel("Social caption");
      const message = await caption.inputValue();
      assert.match(message, /North Shore/);
      for (const app of ["player", "gameday"])
        assert.ok(message.includes(`https://example.test/${app}/flight`));
      assert.doesNotMatch(message, /Google Play|internal-test|closed-test/);
      await button("Copy caption").click();
      assert.equal(await page.evaluate(() => window.savedPost), message);
      await choose("Phone", "Android");
      assert.match(await caption.inputValue(), /Google Play/);
      assert.doesNotMatch(await caption.inputValue(), /TestFlight/);
      await choose("Material", "Game-day guide");
      await choose("Phone", "Both");
      await choose("Material", "Square post");
      await save("Download PNG", "89504e47");
    }
    // Switching away from a paired poster replaces App with Audience.
    await choose("Material", "App poster");
    await choose("App", "Stride");
    await choose("App", "Both apps");
    await choose("Material", "Handout cards");
    assert.equal(
      await page.getByRole("combobox", { name: "App", exact: true }).count(),
      0,
    );
    assert.match(
      await preview.getAttribute("alt"),
      /Stride.*Players.*TestFlight.*Google Play/,
    );
    assert.doesNotMatch(await preview.getAttribute("alt"), /Rally/);
    await choose("Audience", "Captains and alternates");
    await preview.evaluate((image) => image.decode());
    assert.match(
      await preview.getAttribute("alt"),
      /Rally.*Captains and alternates.*TestFlight.*Google Play/,
    );
    assert.doesNotMatch(await preview.getAttribute("alt"), /Stride/);
    await choose("Print size", "Print shop · ⅛ in bleed");
    await noOverflow("handout");
    await page.screenshot({
      path: `${output}/handout-${name}.png`,
      fullPage: true,
    });
    await choose("Material", "Game-day steps");
    const checkSteps = async (fields) => {
      await preview.evaluate((image) => image.decode());
      const alt = await preview.getAttribute("alt");
      assert.match(alt, fields);
      const svg = await preview.evaluate((image) =>
        decodeURIComponent(image.src.split(",", 2)[1]),
      );
      assert.equal(svg.match(/data-link-index=/g)?.length, 1);
      assert.match(svg, /Rally/.test(alt) ? /Follow team/ : /Follow trip/);
      await noOverflow("game-day steps");
    };
    await checkSteps(/Rally.*Captains and alternates.*iPhone.*TestFlight/);
    await choose("Phone", "Android");
    await checkSteps(/Rally.*Android.*Google Play/);
    await page.screenshot({
      path: `${output}/steps-captains-${name}.png`,
      fullPage: true,
    });
    await choose("Links", "General guides");
    await choose("Audience", "Players");
    await checkSteps(/Stride.*Players.*Android.*Web guide/);
    await choose("Phone", "iPhone");
    await checkSteps(/Stride.*iPhone.*Web guide/);
    await page.screenshot({
      path: `${output}/steps-players-${name}.png`,
      fullPage: true,
    });
    await choose("Material", "Next game widgets");
    const widgets = page.getByRole("img", {
      name: /North Shore.*Next game widgets/,
    });
    await widgets.evaluate((image) => image.decode());
    assert.match(await widgets.getAttribute("alt"), /iPhone.*Widget guide/);
    assert.equal(
      await page.getByRole("combobox", { name: "Audience" }).count(),
      0,
    );
    await choose("Phone", "Android");
    await choose("Links", "Available downloads");
    await page.getByRole("table", { name: "Download availability" }).waitFor();
    await widgets.evaluate((image) => image.decode());
    assert.match(
      await widgets.getAttribute("alt"),
      /Android.*Stride · Google Play.*Rally · Google Play/,
    );
    await noOverflow("next game widgets");
    await page.screenshot({
      path: `${output}/widgets-${name}.png`,
      fullPage: true,
    });
    await choose("Material", "Widget video");
    const film = page.locator(".promotion-video");
    const caption = page.getByLabel("Social caption");
    const checkFilm = async (phone, section) => {
      await film.waitFor();
      await page.waitForFunction(() =>
        document.querySelector(".promotion-video")?.src.startsWith("blob:"),
      );
      assert.equal(await film.getAttribute("autoplay"), null);
      const label = phone === "iPhone" ? "iPhone preview" : "Android";
      assert.equal(
        await film.getAttribute("aria-label"),
        `Next game widgets · ${label}`,
      );
      assert.equal(
        await film.getAttribute("aria-describedby"),
        "widget-sequence",
      );
      const description = await page.locator("#widget-sequence").textContent();
      assert.equal(
        description.includes("Rink 2 at the Iceplex"),
        phone === "Android",
      );
      const text = await caption.inputValue();
      assert.ok(text.includes(`North Shore · Next game widgets · ${label}`));
      assert.ok(text.includes(`#${section}-widget`));
      await noOverflow("widget video");
      if (name === "desktop") {
        if (
          await film.evaluate((video) =>
            video.canPlayType('video/mp4; codecs="avc1.640028"'),
          )
        ) {
          await page.waitForFunction(
            () => document.querySelector(".promotion-video")?.readyState >= 1,
          );
          const timing = await film.evaluate((video) => {
            video.currentTime = 9;
            return [video.duration, video.currentTime, video.paused];
          });
          assert.deepEqual(timing, [18, 9, true]);
          await page.waitForFunction(
            () => !document.querySelector(".promotion-video")?.seeking,
          );
          assert.equal(await film.evaluate((video) => video.currentTime), 9);
        }
        const [file] = await Promise.all([
          page.waitForEvent("download"),
          button("Download MP4").click(),
        ]);
        assert.equal(await file.failure(), null);
        assert.equal(
          file.suggestedFilename(),
          `Sharpen-widgets-${label.replace(" ", "-")}.mp4`,
        );
        const path = new URL(
          `../web/promotion/media/widget-video-${phone.toLowerCase()}.mp4`,
          import.meta.url,
        );
        assert.ok(
          (await fs.readFile(await file.path())).equals(
            await fs.readFile(path),
          ),
        );
        await file.delete();
      }
      return text;
    };
    const android = await checkFilm("Android", "android");
    assert.match(android, /Stride · Google Play/);
    assert.doesNotMatch(android, /TestFlight|iPhone/);
    await button("Copy caption").click();
    assert.equal(await page.evaluate(() => window.savedPost), android);
    await choose("Links", "General guides");
    await choose("Phone", "iPhone");
    const iphone = await checkFilm("iPhone", "apple");
    assert.doesNotMatch(iphone, /TestFlight|Android|Google Play/);
    await page.screenshot({
      path: `${output}/widget-video-${name}.png`,
      fullPage: true,
    });
    await choose("Material", "Playing and captaining");
    const paired = page.getByRole("img", {
      name: /North Shore.*Playing and captaining/,
    });
    await paired.evaluate((image) => image.decode());
    assert.match(await paired.getAttribute("alt"), /Stride guide.*Rally guide/);
    await choose("Links", "Available downloads");
    await choose("Phone", "Both");
    await page.getByRole("table", { name: "Download availability" }).waitFor();
    await paired.evaluate((image) => image.decode());
    assert.match(
      await paired.getAttribute("alt"),
      /Stride · iPhone · TestFlight.*Stride · Android · Google Play.*Rally · iPhone · TestFlight.*Rally · Android · Google Play/,
    );
    await noOverflow("paired guide");
    await page.screenshot({
      path: `${output}/paired-${name}.png`,
      fullPage: true,
    });
    await choose("Material", "Discord posts");
    const post = page.getByLabel("Discord message");
    await choose("Post", "Add the Stride widget");
    assert.match(await post.inputValue(), /Leave by.*Dressed by/);
    assert.doesNotMatch(await post.inputValue(), /Roll call/);
    await choose("Audience", "Captains and alternates");
    await choose("Post", "Add the Rally widget");
    assert.match(await post.inputValue(), /As of.*Roll call/);
    await choose("Post", "Check the roster in Rally");
    assert.match(await post.inputValue(), /Google Play/);
    await choose("Links", "KHL LTP internal test");
    const body = await post.inputValue();
    assert.match(body, /North Shore/);
    assert.match(body, /internal-test/);
    await button("Copy post").click();
    assert.equal(await page.evaluate(() => window.savedPost), body);
    await noOverflow("Discord post");
    await choose("Links", "General guides");
    assert.doesNotMatch(
      await post.inputValue(),
      /internal-test|TestFlight|Google Play/,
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
