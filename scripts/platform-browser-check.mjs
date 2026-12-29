import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { MODULE_NAMES } from "../src/copy.ts";
import { dateLabel, gameDateTime } from "../src/core/game-clock.ts";
import {
  assertLayerFits,
  avatarHash,
  fixtureMedia,
  serverIcon,
} from "./browser-media.mjs";
import { chromium, webkit } from "./browsers.mjs";
import { checkGrants } from "./credit-checks.mjs";
import { checkInboxes } from "./inbox-checks.mjs";
import { targetSize } from "./office-navigation.mjs";
import { asSaid } from "./said.mjs";
import { checkUpdateStrip } from "./update-strip-checks.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-platform-review";
await fs.mkdir(output, { recursive: true });

const now = Date.now();
const hour = 3600 * 1000;
const day = 24 * hour;
/** A day as "2026-12-27", so many days ago. */
const daysAgo = (days) =>
  gameDateTime((now - days * day) / 1000)
    .toPlainDate()
    .toString();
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
    deletedAt: null,
    deletionHold: null,
    deletionWaitingAt: null,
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
    deletedAt: null,
    deletionHold: null,
    deletionWaitingAt: null,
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
    deletedAt: null,
    deletionHold: null,
    deletionWaitingAt: null,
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
  deletedAt: null,
  deletionHold: null,
  deletionWaitingAt: null,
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
  deletedAt: null,
  deletionHold: null,
  deletionWaitingAt: null,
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
  ["/platform/apps", "/nothing-here"],
  ["/api/platform/apps", "/api/nothing-here"],
  ["/platform/film", "/nothing-here"],
  ["/platform/ratings", "/nothing-here"],
  ["/api/platform/film", "/api/nothing-here"],
  ["/api/platform/film/learning", "/api/nothing-here"],
  ["/api/platform/ratings", "/api/nothing-here"],
  ["/platform/promotion", "/nothing-here"],
  ["/api/platform/promotion?country=US", "/api/nothing-here"],
  ["/platform/accounts", "/nothing-here"],
  ["/platform/accounts/100000000000000061", "/nothing-here"],
  ["/api/platform/servers", "/api/nothing-here"],
  ["/api/platform/servers/100000000000000009/credits", "/api/nothing-here"],
  ["/api/platform/accounts", "/api/nothing-here"],
  ["/api/platform/accounts/100000000000000061", "/api/nothing-here"],
  ["/platform/reports", "/nothing-here"],
  ["/platform/deletions", "/nothing-here"],
  ["/api/platform/reports", "/api/nothing-here"],
  ["/api/platform/deletions", "/api/nothing-here"],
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

// `node scripts/platform-browser-check.mjs [servers|accounts|film|ratings|inboxes|promotions|update] [width name]`
// runs one page's part alone; with nothing named, all of them at every width.
const [only, atWidth] = process.argv.slice(2);
assert.ok(
  [
    undefined,
    "all",
    "servers",
    "accounts",
    "film",
    "ratings",
    "inboxes",
    "promotions",
    "update",
  ].includes(only),
  `No part is named ${only}`,
);
const runs = (part) => !only || only === "all" || only === part;
const engine = process.env.SHARPEN_BROWSER === "webkit" ? webkit : chromium;
const browser = await engine.launch({ headless: true });
const failures = [];
try {
  for (const [name, width, height] of [
    ["small", 320, 568],
    ["phone", 390, 844],
    ["tablet", 820, 1180],
    ["desktop", 1440, 900],
  ].filter(([name]) => !atWidth || name === atWidth)) {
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
    // The list as it fails to load, and with nobody in it.
    let accountList;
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
    let savedFilm = {
      month: "2027-01",
      saved: 14,
      failed: 1,
      minutes: 1320,
      limit: 3600,
      last: {
        why: "sign_in_unanswered",
        start: Math.floor((now - 9 * day) / 1000),
        first: Math.floor((now - hour) / 1000),
        last: Math.floor((now - hour) / 1000),
        times: 1,
      },
      unlisted: ["Division 10A", "Division 7B Northern Conference"],
    };
    let machine = null;
    let learned = null;
    const released = [
      { part: "numbers", learned: false },
      { part: "puck", learned: false },
    ];
    let networks = { word: "itself", parts: released };
    const comment = { kind: "play", verdict: "down", reason: null };
    let ratings = {
      counts: [
        {
          kind: "play",
          since: daysAgo(7),
          up: 31,
          down: 9,
          reasons: { notMe: 4, didntHappen: 3 },
        },
        { kind: "play", since: null, up: 6, down: 0, reasons: {} },
      ],
      comments: [
        {
          ...comment,
          role: "player",
          reason: "notMe",
          words: "That was number 17, not me.",
          day: daysAgo(0),
          since: daysAgo(7),
          topic: "wrong_person",
          contradicts: false,
        },
        {
          ...comment,
          role: "captain",
          verdict: "up",
          words: "Backcheck".repeat(30),
          topic: "disagree",
          contradicts: true,
          day: daysAgo(1),
          since: null,
        },
      ],
      ideas: [
        {
          change: "Name a sweater only when its number was read clearly.",
          why: "Several people say the play was someone else’s.",
          verdict: "help",
          comments: [
            "That was number 17, not me.",
            "Wrong sweater again, I was on the bench.",
          ],
        },
        {
          change: "Offer an easier first step for new skaters.",
          why: "One comment finds the drill too hard.",
          verdict: "unsure",
          comments: ["Way past what I can skate."],
        },
      ],
      // Every comment is counted, also the ones that are not loaded.
      topics: [
        { topic: "wrong_person", count: 9 },
        { topic: "disagree", count: 4 },
        { topic: null, count: 3 },
      ],
      unreadSince: null,
      next: null,
      missed: false,
    };
    let counted = false;
    const forgetPath = `/api/platform/servers/${servers[0].id}/forget`;
    const skater = (id, number, teams, account) => ({
      id,
      name: "Reed",
      number,
      teams,
      account,
    });
    const namesakes = [
      skater("p1", "44", ["Ice Owls"], true),
      skater("p2", "19", [], false),
    ];
    let leftOut = false;
    const look = () => ({
      ...namesakes[0],
      joined: ["S. Reed"],
      out: leftOut,
      counts: leftOut
        ? []
        : [
            { kind: "lineups", count: 3 },
            { kind: "clips", count: 12 },
          ],
    });
    const removePath = `/api/platform/servers/${servers[0].id}/remove-person`;
    // A Friday evening, so the goalie's badge names the day.
    const friday = Date.parse("2026-12-26T03:00:00Z") / 1000;
    let refused = null;
    let stale = false;
    let removalStep = "asks";
    let removalLeft = {};
    let removalReads = 0;
    const counted7 = {
      answers: 41,
      lineups: 12,
      suspensions: 2,
      sharpening: 6,
      film: 9,
      messages: 1,
      settings: 4,
      other: 3,
    };
    const removeLook = () => ({
      id: "p1",
      name: "Reed",
      number: "44",
      teams: ["Ice Owls"],
      joined: ["S. Reed"],
      captain: true,
      alternate: true,
      goalieAt: friday,
      openSharpening: true,
      administrator: true,
      league: true,
      film: true,
      counts: Object.entries(counted7).map(([kind, count]) => ({
        kind,
        count,
      })),
      texts: [],
    });
    const removal = () => ({
      id: "r1",
      name: "",
      records: 79,
      left: Object.values(removalLeft).reduce((sum, n) => sum + n, 0),
      kinds: Object.keys(removalLeft),
      step: removalStep,
    });
    const written = (table, team) => ({
      table,
      column: "text",
      row: { id: table },
      what: "name",
      team,
      at: friday,
    });
    await page.route(`${origin}/api/platform/**`, async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (refusal)
        return route.fulfill({
          status: refusal,
          json: { error: "Access changed." },
        });
      if (path === "/api/platform/saved-film")
        return route.fulfill(
          savedFilm
            ? { json: savedFilm }
            : { status: 503, json: { error: "Couldn’t load" } },
        );
      if (path === "/api/platform/film")
        return route.fulfill({
          json: { csrf: "csrf-token", machine, networks },
        });
      if (path === "/api/platform/film/learning")
        return route.fulfill({ json: { learned } });
      if (path === "/api/platform/ratings")
        return route.fulfill(
          ratings
            ? { json: ratings }
            : { status: 503, json: { error: "Couldn’t load" } },
        );
      if (path === filmPath && request.method() === "GET") {
        filmReads++;
        return route.fulfill({
          json: {
            csrf: "csrf-token",
            reservations: counted ? [] : [filmCharge],
          },
        });
      }
      if (path === removePath) {
        const params = new URL(request.url()).searchParams;
        if (request.method() === "POST") {
          assert.equal(request.headers()["x-csrf-token"], "csrf-token");
          writes.push({ path, body: request.postDataJSON() });
          if (stale) {
            stale = false;
            counted7.answers = 42;
            return route.fulfill({
              status: 409,
              json: {
                code: "stale",
                error: "These numbers changed. Check them and try again.",
              },
            });
          }
          return route.fulfill({
            json: {
              removal: removal(),
              texts: [
                written("game_announcements", "Ice Owls"),
                written("team_events", "Ice Owls"),
              ],
            },
          });
        }
        if (params.has("removal")) {
          removalReads++;
          return route.fulfill({
            json: { csrf: "csrf-token", removal: removal() },
          });
        }
        if (params.has("person"))
          return route.fulfill({
            json: {
              csrf: "csrf-token",
              person: removeLook(),
              refusal: refused,
            },
          });
        return route.fulfill({
          json: {
            csrf: "csrf-token",
            people: params.get("find") === "nobody" ? [] : namesakes,
          },
        });
      }
      if (path === forgetPath && request.method() === "GET") {
        const person = new URL(request.url()).searchParams.get("person");
        return route.fulfill({
          json: {
            csrf: "csrf-token",
            ...(person ? { person: look() } : { people: namesakes }),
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
          if (accountList === "down")
            return route.fulfill({ status: 500, json: { error: "Down." } });
          if (accountList === "none")
            return route.fulfill({
              json: { csrf: "csrf-token", accounts: [] },
            });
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
        if (path === forgetPath) {
          leftOut = true;
          return route.fulfill({ json: { forgotten: true, person: look() } });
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
    // What was opened of one server: beside the page, or over it.
    const pane = page.locator(".platform-pane");
    const paneButton = (label) =>
      pane.getByRole("button", { name: label, exact: true });
    const remove = paneButton("Remove Sharpen");
    // A confirmation asks a question; the side and its sheet do not.
    const dialog = page.getByRole("dialog", { name: /\?$/ });
    const openAction = async (action) => {
      await paneButton(action).click();
      await page
        .getByRole("dialog", { name: /\?$|^Analysis review$/ })
        .or(page.getByRole("region", { name: "Analysis review" }))
        .first()
        .waitFor();
    };
    const search = page.getByRole("searchbox");
    const show = page.getByRole("group", { name: "Show" });
    const filter = async (label) => {
      const chip = show.getByRole("button", { name: new RegExp(`^${label}`) });
      await chip.click();
      await show.locator('[aria-pressed="true"]', { hasText: label }).waitFor();
      assert.ok(
        (await chip.boundingBox()).height >= (await targetSize(page)),
        `${name}: ${label} is a full target`,
      );
    };
    const posts = paneButton("Retry posts");
    const notices = paneButton("Retry notices");
    const directoryUrl = `${origin}/platform`;
    const firstUrl = `${directoryUrl}/servers/${servers[0].id}`;
    // Returning from another tab must retire even recently loaded private records.
    const resume = () =>
      page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    // The side of a server closes on the page it stands beside.
    const closeSide = async () => {
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await pane.waitFor({ state: "hidden" });
    };
    async function deny(status, action, trigger = resume) {
      refusal = status;
      await trigger();
      const failure = page
        .getByRole("alert")
        .filter({ hasText: "Access changed" });
      await failure.locator(":focus").waitFor();
      assert.equal(
        await failure
          .locator(":focus")
          .textContent()
          .then((text) => text.trim()),
        action,
      );
      assert.equal(await dialog.count(), 0);
      assert.equal(
        await page
          .getByText(/Harbor Hockey|North Shore|Old Rink|Zulu Rink|Operator /)
          .count(),
        0,
      );
      if (status === 401) {
        const link = failure.getByRole("link", { name: "Sign in" }).first();
        assert.equal(await link.getAttribute("href"), "/signin");
        assert.equal(await link.getAttribute("target"), "_blank");
      }
      refusal = undefined;
      // Enter on "My apps" would leave: only "Try again" is pressed where it stands.
      if (action === "Try again") await page.keyboard.press("Enter");
      else await resume();
      await failure.first().waitFor({ state: "hidden" });
    }

    await page.goto(`${origin}/platform`);
    await page.getByText("Harbor Hockey").first().waitFor();
    const header = page.getByRole("banner");
    await header
      .getByRole("button", { name: "Front Office, switch app" })
      .waitFor();
    await header.getByRole("button", { name: "My account" }).click();
    await button("Sign out").waitFor();
    for (const door of ["Account", "My apps"])
      await page.getByRole("link", { name: door, exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await button("Sign out").waitFor({ state: "hidden" });
    // The menu lists every page; a narrow screen keeps the rest under Everything.
    const nav = page.getByRole("navigation", { name: "Places" });
    const everything = nav.getByRole("button", { name: "Everything" });
    const narrow = await everything.isVisible();
    const goTo = async (label, key) => {
      let link = nav.getByRole("link", { name: label, exact: true });
      if (!(await link.isVisible())) {
        await everything.click();
        link = page
          .getByRole("navigation", { name: "Everything" })
          .getByRole("link", { name: label, exact: true });
      }
      if (key) {
        await link.focus();
        await page.keyboard.press(key);
      } else await link.click();
    };
    const current = async (label) => {
      if (narrow && !["Servers", "Accounts"].includes(label)) return;
      // A sheet over the page hides the menu from the tree without removing it.
      assert.equal(
        await page
          .getByRole("navigation", { name: "Places", includeHidden: true })
          .getByRole("link", { name: label, exact: true, includeHidden: true })
          .first()
          .getAttribute("aria-current"),
        "page",
      );
    };
    const pages = [
      "Servers",
      "Accounts",
      "Complaints",
      "Deletion requests",
      "App versions",
      "Film",
      "Ratings",
      "Audit",
      "Promotions",
    ];
    if (narrow) await everything.click();
    for (const label of pages)
      await (narrow
        ? page.getByRole("navigation", { name: "Everything" })
        : nav
      )
        .getByRole("link", { name: label, exact: true })
        .waitFor();
    if (narrow) await page.keyboard.press("Escape");
    if (runs("servers")) {
      assert.equal(await page.getByRole("heading", { level: 1 }).count(), 1);
      await current("Servers");
      assert.equal(await page.locator(".card, .server-card").count(), 0);
      const rows = page
        .getByRole("table", { name: "Servers" })
        .locator("tbody tr");
      assert.equal(await rows.count(), servers.length);
      assert.equal(
        await rows.getByText("Removed", { exact: true }).count(),
        1,
        "Removed shows once",
      );
      assert.equal(await rows.getByText(/^Paused since/).count(), 2);
      await rows
        .getByText(
          "2 failed posts. 3 notices retrying. Can’t post in 1 channel. 4 missing channels or roles",
          { exact: true },
        )
        .waitFor();
      await noOverflow("servers");
      // A badge keeps its line and a name is not broken word from word.
      for (const badge of await rows.locator(".badge").all())
        assert.ok(
          (await badge.boundingBox()).height < 30,
          `${name} servers: a badge is broken into lines`,
        );
      const long = rows.getByRole("link", { name: servers[1].name });
      assert.ok(
        (await long.locator(":scope > span").first().boundingBox()).width >=
          100,
        `${name} servers: a long name has no room`,
      );
      for (const row of await rows.all()) {
        assert.ok((await row.locator(".badge").count()) <= 1);
        assert.equal(await row.getByRole("link").count(), 1);
      }
      // What needs a hand stands first in the table, its one action in its row.
      const firstFix = rows.first();
      assert.ok(
        await firstFix
          .getByRole("button", { name: "Retry posts" })
          .evaluate((node) => node.classList.contains("button--primary")),
      );
      assert.equal(await rows.locator(".button--primary").count(), 1);
      await page.screenshot({ path: `${output}/servers-${name}.png` });
      await filter("Problems");
      assert.equal(await rows.count(), 2);
      await filter("Paused");
      assert.equal(await rows.count(), 2);
      await filter("Removed");
      assert.equal(await rows.count(), 1);
      await search.fill("Harbor");
      await page.getByText("No matching servers").waitFor();
      await button("Clear filters").click();
      assert.equal(await rows.count(), servers.length);
      await search.fill(servers[1].id);
      assert.equal(await rows.count(), 1);
      await rows.getByRole("link", { name: servers[1].name }).waitFor();
      await rows.getByText(servers[1].id, { exact: true }).waitFor();
      await search.fill("  zULU  ");
      await page.getByText("No matching servers").waitFor();
      await page.getByRole("button", { name: "Load more" }).click();
      await rows.getByText("Zulu Rink").waitFor();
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
      await rows.nth(servers.length).waitFor();
      if (name === "desktop") {
        await page.getByRole("link", { name: /Zulu Rink/ }).focus();
        await deny(403, "My apps");
      }
      // A retry that fails from the list says why in its own row.
      failed = "Couldn’t retry the posts.";
      await firstFix.getByRole("button", { name: "Retry posts" }).click();
      await firstFix.getByText(asSaid(failed, true), { exact: true }).waitFor();
      failed = undefined;
      writes.length = 0;
      await firstFix.getByRole("link").click();
      await page
        .getByRole("heading", { name: "Harbor Hockey", level: 2 })
        .waitFor();
      await posts.waitFor();
      await checkGrants(
        page,
        origin,
        servers[0].id,
        `${output}/platform-credits-${name}`,
      );
      await pane.getByText("Metro league requests today").waitFor();
      // Modules on is the label and the names, the names from the registry.
      await pane
        .getByText(`${MODULE_NAMES.team}, ${MODULE_NAMES.sharpening}`)
        .waitFor();
      // Each problem carries its own recovery, the same size.
      const [first, second] = await Promise.all(
        [posts, notices].map((control) => control.boundingBox()),
      );
      assert.ok(first && second);
      assert.equal(first.height, second.height, `${name}: equal heights`);
      assert.ok(first.height >= (await targetSize(page)));
      assert.ok(second.y >= first.y + first.height);
      assert.equal(
        await pane.locator(".badge").count(),
        0,
        "Details reserve badges for server state",
      );
      if (width <= 390)
        assert.ok(first.y + first.height <= height, "Retry posts is in view");
      await noOverflow("detail");
      await page.screenshot({ path: `${output}/server-${name}.png` });
      const [pauseBox, removeBox] = await Promise.all([
        paneButton("Pause").boundingBox(),
        remove.boundingBox(),
      ]);
      assert.equal(pauseBox.height, removeBox.height);
      assert.ok(pauseBox.height >= (await targetSize(page)));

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
        await posts.click();
        await page
          .getByText(asSaid("This page is out of date.", true))
          .first()
          .waitFor();
        await page
          .getByRole("heading", { name: "Harbor Hockey", level: 2 })
          .waitFor();
      }
      if (name === "desktop" || name === "phone") {
        await openAction("Pause");
        await dialog.getByRole("textbox").fill("Harbor Hockey");
        // Either a foreground refresh or a denied write removes the entire open action.
        await deny(
          401,
          "Sign in",
          name === "phone"
            ? () => dialog.getByRole("button", { name: "Pause" }).click()
            : resume,
        );
        await page
          .getByRole("heading", { name: "Harbor Hockey", level: 2 })
          .waitFor();
        await posts.waitFor();
      }
      // Pausing moves nothing: what says so stands after the buttons.
      const factsAt = async () =>
        (await page.locator("#server-facts").boundingBox()).y -
        (await pane.locator(".platform-glance").boundingBox()).y;
      await openAction("Pause");
      await dialog.waitFor();
      // Opening the dialog clears an earlier refusal; measure from there.
      const beforePause = await factsAt();
      const confirm = (label) =>
        dialog.getByRole("button", { name: label, exact: true });
      assert.ok(await confirm("Pause").isDisabled());
      await dialog.getByRole("textbox").fill("Wrong team");
      await dialog.getByText(asSaid("Type the server name.")).waitFor();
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
      await paneButton("Resume").waitFor();
      await pane.getByText(/^Paused/).waitFor();
      await paneButton("Pause").waitFor({ state: "hidden" });
      assert.equal(
        await factsAt(),
        beforePause,
        `${name}: pausing moves nothing`,
      );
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
      await page
        .getByText(
          asSaid(
            "The server is paused and Sharpen leaves. Its records are deleted after 90 days. Add Sharpen again before then, then resume.",
          ),
        )
        .waitFor();
      await noOverflow("remove dialog");
      await page.screenshot({ path: `${output}/remove-${name}.png` });
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await remove.and(page.locator(":focus")).waitFor();
      assert.equal(writes.length, 1, "cancel writes nothing");
      await pane.getByText(/^Paused/).waitFor();
      await paneButton("Resume").click();
      await dialog.getByRole("button", { name: "Resume" }).click();
      await dialog.waitFor({ state: "hidden" });
      await paneButton("Resume").waitFor({ state: "hidden" });
      assert.equal(await pane.getByText(/^Paused/).count(), 0);
      await posts.click();
      await posts.waitFor({ state: "hidden" });
      assert.deepEqual(
        writes.slice(1).map((write) => write.path),
        [
          "/api/platform/servers/100000000000000009/resume",
          "/api/platform/servers/100000000000000009/retry/posts",
        ],
      );
      if (name === "phone" || name === "desktop") {
        failed = "Couldn’t retry the notices.";
        busy = Promise.withResolvers();
        await notices.click();
        await page.getByText("Loading…").waitFor();
        assert.ok(await notices.isDisabled());
        assert.ok(await remove.isDisabled());
        await page.screenshot({ path: `${output}/retry-pending-${name}.png` });
        busy.resolve();
        busy = undefined;
        const warning = page
          .getByRole("alert")
          .filter({ hasText: asSaid(failed) });
        await warning.waitFor();
        assert.equal(await page.locator(".toast").count(), 0);
        await page.screenshot({ path: `${output}/retry-refused-${name}.png` });
        failed = undefined;
        await notices.click();
        await warning.waitFor({ state: "hidden" });
        await notices.waitFor({ state: "hidden" });
        assert.deepEqual(
          writes.slice(-2).map((write) => write.path),
          Array(2).fill(`/api/platform/servers/${servers[0].id}/retry/notices`),
        );
      }

      const allowHone = page.getByRole("switch", { name: "Allow Hone" });
      assert.equal(await allowHone.isChecked(), true);
      await allowHone.focus();
      await allowHone.press("Space");
      await dialog.getByRole("button", { name: "Turn off" }).click();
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

      // Every action of the old server menu has its place: Credits is a page.
      await pane.getByRole("button", { name: "Credits" }).click();
      await page.waitForURL(`${firstUrl}/credits`);
      await page.goto(firstUrl);
      await allowHone.waitFor();

      assert.equal(filmReads, 0, "server detail keeps charge history private");
      const beforeCounting = writes.length;
      await openAction("Analysis review");
      const charge = page.getByRole("button", { name: /Review reservation/ });
      await charge.waitFor();
      assert.doesNotMatch(
        (await page
          .getByRole("list", { name: "Reservations to review" })
          .textContent()) ?? "",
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
      const focused = page.locator('[role$="dialog"] :focus');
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
      assert.equal(
        writes.length,
        beforeCounting,
        "Enter never confirms a debit",
      );
      await charge.click();
      await page
        .getByRole("checkbox", { name: "I checked the provider records" })
        .click();
      await noOverflow("count full amount");
      await page.screenshot({ path: `${output}/film-count-${name}.png` });
      await countCharge.click();
      await page.locator(".toast").getByText("Counted in full").waitFor();
      assert.deepEqual(writes.slice(beforeCounting), [
        { path: filmPath, body: { ...filmCharge, confirmed: true } },
      ]);
      // The finished review closes; opened again, nothing is left in it.
      const review = page
        .getByRole("dialog", { name: "Analysis review" })
        .or(page.getByRole("region", { name: "Analysis review" }));
      await review.waitFor({ state: "hidden" });
      await openAction("Analysis review");
      await page.getByText("Nothing to review").waitFor();
      await review.getByRole("button", { name: "Close" }).click();
      await review.waitFor({ state: "hidden" });

      const beforeLeaving = writes.length;
      const leaving = page
        .getByRole("dialog", { name: "Leave a person out" })
        .or(page.getByRole("region", { name: "Leave a person out" }));
      const leaveShot = async (label) => {
        await noOverflow(`leave out, ${label}`);
        await page.screenshot({
          path: `${output}/leave-${label}-${name}.png`,
        });
      };
      await paneButton("Leave a person out").click();
      const find = leaving.getByRole("button", { name: "Find" });
      assert.ok(await find.isDisabled());
      await leaving.getByLabel("Discord ID or name").fill("sam reed");
      await find.click();
      await leaving.getByRole("button", { name: /Reed, #19/ }).waitFor();
      await leaveShot("found");
      await leaving.getByRole("button", { name: /Reed, #44/ }).click();
      await leaving.getByText("Stays on Ice Owls").waitFor();
      await leaveShot("chosen");
      await button("Leave out").click();
      const theirName = page.getByLabel("Their name");
      const leave = page
        .getByRole("alertdialog")
        .or(page.getByRole("dialog", { name: "Leave Reed out?" }))
        .getByRole("button", { name: "Leave out" });
      await theirName.fill("Dolo");
      assert.ok(await leave.last().isDisabled());
      await theirName.fill("Reed");
      await leaveShot("ask");
      await leave.last().click();
      await leaving.getByText("Nothing left").waitFor();
      await leaveShot("done");
      assert.deepEqual(writes.slice(beforeLeaving), [
        {
          path: forgetPath,
          body: {
            personId: "p1",
            name: "Reed",
            counts: [
              { kind: "lineups", count: 3 },
              { kind: "clips", count: 12 },
            ],
          },
        },
      ]);
      await leaving.getByRole("button", { name: "Close" }).click();
      await leaving.waitFor({ state: "hidden" });

      const removing = page
        .getByRole("dialog", { name: "Remove a person" })
        .or(page.getByRole("region", { name: "Remove a person" }));
      const removeShot = async (label) => {
        await noOverflow(`remove a person, ${label}`);
        await page.screenshot({
          path: `${output}/person-${label}-${name}.png`,
        });
      };
      const question = (title) => page.getByRole("dialog", { name: title });
      const openRemoving = async (word) => {
        await paneButton("Remove a person").click();
        await removing.getByLabel("Discord ID or name").fill(word);
        await removing.getByRole("button", { name: "Find" }).click();
      };
      const closeRemoving = async () => {
        await removing.getByRole("button", { name: "Close" }).click();
        await removing.waitFor({ state: "hidden" });
      };
      const press = removing.getByRole("button", {
        name: "Remove",
        exact: true,
      });
      const choose = () =>
        removing.getByRole("button", { name: /Reed, #44/ }).click();
      await openRemoving("nobody");
      await removing.getByText("Nobody found").waitFor();
      await removeShot("nobody");
      await closeRemoving();

      refused = "Their game is on. Try again after 9:40 PM.";
      await openRemoving("sam reed");
      await removing.getByRole("button", { name: /Reed, #19/ }).waitFor();
      await removeShot("found");
      await choose();
      await removing.getByText(asSaid(refused)).waitFor();
      assert.ok(await press.isDisabled());
      await removeShot("refused");
      await closeRemoving();

      refused = null;
      await openRemoving("sam reed");
      await choose();
      await removing
        .getByText(
          "Captain, Alternate, Goalie on Friday, Open sharpening, Administrator",
          { exact: true },
        )
        .waitFor();
      assert.ok(await press.isDisabled(), "film is not ticked");
      await removeShot("chosen");
      await removing.getByText("Also leave out their league record").click();
      await removing.getByText("Their saved league film is cleared").click();
      await removeShot("ticked");
      await press.click();
      const firstTitle = /^Remove Reed from .+\?$/;
      await question(firstTitle).waitFor();
      await removeShot("first-question");
      await question(firstTitle)
        .getByRole("button", { name: "Continue" })
        .click();
      const sure = question("This can’t be undone");
      const forGood = sure.getByRole("button", { name: "Remove for good" });
      await sure.getByLabel("Their name").waitFor();
      assert.ok(
        !(await forGood.evaluate((node) => node === document.activeElement)),
        "the removal is never the default",
      );
      await sure.getByLabel("Their name").fill("Dolo");
      assert.ok(await forGood.isDisabled());
      await sure.getByLabel("Their name").fill("Reed");
      await removeShot("second-question");
      stale = true;
      const beforeRemoving = writes.length;
      await forGood.click();
      await sure.getByText(asSaid("These numbers changed.")).waitFor();
      await removeShot("changed");
      await forGood.click();
      await removing.getByText("Finishing").waitFor();
      await removing.getByText("79 records, 0 left").waitFor();
      await removing.getByText("Their name is still in").waitFor();
      await removeShot("finishing");
      // Against the name above it: a sheet that stands at the bottom may move as a whole.
      const under = () =>
        removing
          .getByText("79 records, 0 left")
          .evaluate(
            (node) =>
              node.getBoundingClientRect().y -
              node.closest(".platform-pane").getBoundingClientRect().y,
          );
      const before = await under();
      removalStep = "proof";
      removalLeft = { sharpening: 2, settings: 1 };
      await removing
        .getByText("79 records, 3 left: Sharpening, Settings and phone")
        .waitFor();
      await removeShot("left");
      removalStep = "done";
      removalLeft = {};
      await removing.getByText("Removed", { exact: true }).waitFor();
      assert.equal(await under(), before, "nothing jumps when it is done");
      await removeShot("done");
      await removing
        .getByText("Their name is still in")
        .scrollIntoViewIfNeeded();
      await removing
        .getByRole("listitem")
        .last()
        .scrollIntoViewIfNeeded()
        .catch(() => {});
      await removeShot("names");
      const sent = {
        personId: "p1",
        name: "Reed",
        counts: removeLook().counts,
        league: true,
        film: true,
      };
      assert.deepEqual(
        writes.slice(beforeRemoving).map((write) => write.body.counts[0].count),
        [41, 42],
      );
      assert.deepEqual(writes.at(-1).body, sent);
      const reads = removalReads;
      await closeRemoving();
      assert.equal(removalReads, reads);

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
        await page.getByRole("heading", { name: title, level: 2 }).waitFor();
        await pane.getByRole("heading", { name: "Server" }).waitFor();
        const calmServer = id !== "100000000000000002";
        assert.equal(
          await posts.count(),
          calmServer ? 0 : 1,
          `${name}: ${title} ${calmServer ? "has nothing to retry" : "shows its problems"}`,
        );
        await noOverflow(shot);
        await page.screenshot({ path: `${output}/${shot}-${name}.png` });
        if (!calmServer) {
          await pane.getByText(/ (?:is|are) broken$/).waitFor();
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
            await confirm("Remove Sharpen").scrollIntoViewIfNeeded();
            assert.ok(await confirm("Remove Sharpen").isEnabled());
            await page.keyboard.press("Escape");
            await dialog.waitFor({ state: "hidden" });
            await page.evaluate(() =>
              document.documentElement.style.removeProperty("font-size"),
            );
          }
          await posts.click();
          await posts.waitFor({ state: "hidden" });
          assert.equal(
            writes.at(-1).path,
            `/api/platform/servers/${id}/retry/posts`,
          );
        }
      }

      await closeSide();
      await goTo("Audit", "Enter");
      const auditRows = page.locator(".platform-log li");
      await auditRows.first().waitFor();
      await page.getByText("Paused").first().waitFor();
      assert.equal(
        await page.getByText(/suspend/i).count(),
        0,
        "no one reads Suspend or Suspended",
      );
      await noOverflow("audit");
      await current("Audit");
      await page.screenshot({ path: `${output}/audit-${name}.png` });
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
        await page.evaluate(() =>
          document.documentElement.style.removeProperty("font-size"),
        );
      }

      if (name === "desktop") {
        await page.getByRole("link", { name: /Old Rink/ }).focus();
        await deny(404, "Servers");
      }
      await page.getByRole("link", { name: /Old Rink/ }).click();
      await page.getByRole("heading", { name: "Old Rink", level: 2 }).waitFor();
      await pane.getByRole("heading", { name: "Server" }).waitFor();
      assert.equal(await allowHone.count(), 0);
      assert.equal(
        await remove.count(),
        0,
        "A removed server cannot be removed again",
      );
      if (name === "desktop" || name === "small") {
        // A last report and an absent report are different. A failed
        // background read must retire the detail and open action entirely.
        unavailable = true;
        await page.reload();
        await page.getByText("Nothing reported yet").waitFor();
        unavailable = false;
        await page.reload();
        await pane.getByText("Last active").waitFor();
        unavailable = true;
        await page.goto(firstUrl);
        await pane.getByText("Last report").waitFor();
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
          .filter({ hasText: "Couldn’t load the server" });
        await failure.first().waitFor();
        assert.equal(await dialog.count(), 0);
        // The list beside the pane keeps the name; the retired detail does not.
        assert.equal(
          await page
            .locator(".platform-pane")
            .getByText(servers[0].name)
            .count(),
          0,
        );
        assert.equal(await remove.count(), 0);
        refusal = undefined;
        await resume();
        await pane.getByRole("heading", { name: "Server" }).waitFor();

        // A renamed server requires a new confirmation. Unknown names use
        // the server ID, including when a failed removal has already paused it.
        await openAction("Remove Sharpen");
        await dialog.getByRole("textbox").fill(servers[0].name);
        directory[0].name = null;
        await resume();
        // The open dialog turns to the ID; what was typed no longer confirms.
        const typed = dialog.getByRole("textbox", { name: "Server ID" });
        await typed.waitFor();
        await dialog.getByText(asSaid("Type the server ID.")).waitFor();
        assert.ok(await confirm("Remove Sharpen").isDisabled());
        await dialog.getByRole("button", { name: "Cancel" }).click();
        await page.getByRole("heading", { name: servers[0].id }).waitFor();
        await openAction("Remove Sharpen");
        assert.equal(await typed.inputValue(), "");
        await typed.fill(servers[0].name);
        await dialog.getByText(asSaid("Type the server ID.")).waitFor();
        assert.ok(await confirm("Remove Sharpen").isDisabled());
        await typed.fill(servers[0].id);
        failed = "Couldn’t remove Sharpen from this server. It stays paused.";
        await confirm("Remove Sharpen").click();
        await dialog
          .getByRole("alert")
          .filter({ hasText: asSaid(failed) })
          .waitFor();
        assert.equal(await typed.inputValue(), servers[0].id);
        await page.screenshot({ path: `${output}/remove-failed-${name}.png` });
        failed = undefined;
        await confirm("Remove Sharpen").click();
        await dialog.waitFor({ state: "hidden" });
        await page.getByText("Removed", { exact: true }).first().waitFor();
        await remove.waitFor({ state: "detached" });
        assert.ok(await paneButton("Resume").isEnabled());
        assert.deepEqual(
          writes.slice(-2),
          Array(2).fill({
            path: `/api/platform/servers/${servers[0].id}/remove`,
            body: { name: servers[0].id },
          }),
        );

        // Empty lists expose no old records. Back restores the current grant.
        directory = [];
        await closeSide();
        await resume();
        await page.getByText("No servers yet").waitFor();
        assert.equal(await button("Load more").count(), 0);
        assert.equal(await rows.count(), 0);
        entries = [];
        await goTo("Audit");
        await page.getByText("No actions yet").waitFor();
        assert.equal(await auditRows.count(), 0);
        const international = {
          ...servers[0],
          id: "100000000000000011",
          name: "Šiaurės ledas 東京ニットアイスホッケーČeskárepublikazimnístadionpřílišdlouhýnázev",
        };
        directory = [international];
        await page.goBack();
        await resume();
        await rows.getByText(international.name, { exact: true }).waitFor();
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
          await page
            .getByRole("heading", { name: international.name, level: 2 })
            .waitFor();
          await openAction("Remove Sharpen");
          await assertLayerFits(dialog, "Landscape confirmation");
          await dialog.getByRole("textbox").fill(international.name);
          await noOverflow("landscape confirmation");
          await confirm("Remove Sharpen").scrollIntoViewIfNeeded();
          await page.screenshot({ path: `${output}/remove-landscape.png` });
          await confirm("Cancel").click();
          await dialog.waitFor({ state: "hidden" });
          await page.setViewportSize({ width, height });
        }
      }
    }

    // Accounts: find anyone by name, open them, sign them out everywhere.
    if (runs("accounts")) {
      const [skater, long] = accountsFixture;
      const shot = (label) =>
        page.screenshot({ path: `${output}/accounts-${label}-${name}.png` });
      for (const [state, says] of [
        ["none", "No accounts yet"],
        ["down", "Try again"],
      ]) {
        accountList = state;
        await page.goto(`${origin}/platform/accounts`);
        await page.getByText(asSaid(says)).waitFor();
        await noOverflow(`accounts, ${state}`);
        await shot(state);
      }
      accountList = undefined;
      accountQueries.length = 0;
      await page.goto(`${origin}/platform/accounts`);
      const people = page
        .getByRole("table", { name: "Accounts" })
        .locator("tbody tr");
      await people.first().waitFor();
      assert.equal(await people.count(), accountsFixture.length);
      await current("Accounts");
      assert.equal(
        await page.getByRole("heading", { level: 1 }).textContent(),
        "Accounts",
      );
      // A phone lays the ID under the name, and a narrow table leaves it to the
      // account.
      assert.equal(
        await people.getByText(skater.discordId).isVisible(),
        name === "desktop" || width < 768,
        `${name}: the Discord ID column`,
      );
      if (name !== "desktop")
        assert.ok(
          (await people.getByText(long.name).boundingBox()).width > width / 2,
          `${name}: a long name keeps the width of the row`,
        );
      assert.ok(
        (await people.first().locator("img").getAttribute("src")).includes(
          `/avatars/${skater.discordId}/${avatarHash}.png`,
        ),
      );
      assert.equal(await people.locator(".badge").count(), 0);
      assert.equal(accountQueries[0], "", "no query lists the newest");
      await noOverflow("accounts");
      await shot("list");
      const field = page.getByRole("searchbox", {
        name: "Find an account by name or Discord ID",
      });
      assert.ok(
        (await field.boundingBox()).height >= (await targetSize(page)),
        `${name}: the search keeps the control height`,
      );
      // Typing waits 250 ms, then searches once.
      const before = accountQueries.length;
      await field.pressSequentially("ska", { delay: 20 });
      await page.waitForFunction(
        () =>
          document.querySelectorAll(".platform-accounts tbody tr").length === 1,
      );
      assert.deepEqual(accountQueries.slice(before), ["ska"]);
      await shot("search");
      await field.fill(skater.discordId);
      await people.getByText(skater.name, { exact: true }).waitFor();
      await field.fill("nobody");
      await page.getByText(asSaid("No matching accounts.")).waitFor();
      assert.equal(await people.count(), 0);
      await noOverflow("no accounts match");
      await shot("empty");
      await button("Clear search").click();
      await people.nth(1).waitFor();
      assert.equal(await field.inputValue(), "");
      assert.equal(page.url(), `${origin}/platform/accounts`);

      // An account that is signed in.
      await people.getByText(long.name).click();
      await page.getByRole("heading", { level: 2, name: long.name }).waitFor();
      await pane.getByText("Discord ID").first().waitFor();
      await pane.getByText(long.discordId, { exact: true }).waitFor();
      if (!narrow) await current("Accounts");
      const section = page.locator("section.staff-section", {
        has: page.getByRole("heading", {
          name: "Sign-in methods",
          exact: true,
        }),
      });
      await section.getByText("Discord", { exact: true }).waitFor();
      if (name === "desktop") {
        const table = await page
          .getByRole("table", { name: "Accounts" })
          .boundingBox();
        const side = await page.locator(".shell-shell__side").boundingBox();
        assert.ok(
          table.x + table.width <= side.x,
          `${name}: the open account covers no Discord ID`,
        );
      }
      const signOut = section.getByRole("button", {
        name: "Sign out everywhere",
        exact: true,
      });
      assert.ok(await signOut.isEnabled());
      assert.equal(
        await signOut.evaluate((el) => getComputedStyle(el).cursor),
        "pointer",
      );
      assert.ok(
        (await signOut.boundingBox()).height >= (await targetSize(page)),
      );
      assert.equal(await section.locator(".badge, svg").count(), 0);
      assert.equal(
        await pane.getByText(/Remove|Link|Apple|Google|email|demo/i).count(),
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
      assert.ok(rowBox.height >= buttonBox.height - 1);
      // The side is narrow: the button may sit under the heading.
      if (title.y + title.height > buttonBox.y)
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
        .getByText(asSaid("They'll need to sign in again on every device."))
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
      // By key: Safari gives a clicked button no focus to keep.
      await confirmButton.press("Enter");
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
      await page
        .getByText(asSaid(`${long.name} is signed out everywhere.`))
        .waitFor();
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
        name: `Remove email from ${skater.name}?`,
      });
      await removeEmail.click();
      await removal
        .getByText(asSaid("They can no longer sign in with it."))
        .waitFor();
      assert.deepEqual(
        (await removal.getByRole("button").allTextContents()).slice(-2),
        ["Cancel", "Remove email"],
      );
      await noOverflow("remove confirmation");
      await shot("email-confirm");
      await removal.getByRole("button", { name: "Cancel" }).click();
      await removal.waitFor({ state: "hidden" });
      assert.deepEqual(removedMethods, []);
      await removeEmail.click();
      await removal
        .getByRole("button", { name: "Remove email", exact: true })
        .click();
      await page
        .getByText(asSaid(`Email removed from ${skater.name}.`))
        .waitFor();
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
      await page.getByText("No account with this Discord ID").waitFor();
      assert.equal(
        await page
          .getByRole("link", { name: "Accounts", exact: true })
          .last()
          .getAttribute("href"),
        "/platform/accounts",
      );
      await noOverflow("no account");
      await shot("missing");
    }
    if (runs("film")) {
      const film = page.getByRole("list", { name: "Film", exact: true });
      const full = savedFilm;
      const shows = async (state, text, count) => {
        await page.goto(`${origin}/platform/film`);
        await film.getByText(text).waitFor();
        assert.equal(await film.getByRole("listitem").count(), count, state);
        await noOverflow(`saved film, ${state}`);
        await page.screenshot({
          path: `${output}/saved-film-${state}-${name}.png`,
        });
      };
      const filled = "Film in January: 14 saved, 1 failed, 1,320 of 3,600 min";
      await shows("no-machine", filled, 3);
      machine = {
        word: "all",
        tooOld: false,
        failures: [],
        reading: now - hour,
      };
      await shows("failed", filled, 3);
      savedFilm = {
        ...full,
        saved: 0,
        failed: 0,
        minutes: 0,
        last: null,
        unlisted: [],
      };
      await shows("empty", "Film in January: 0 saved, 0 of 3,600 min", 2);
      savedFilm = null;
      await shows("unread", "Couldn’t load saved film", 2);
      savedFilm = full;
      await film.getByRole("button", { name: "Try again" }).click();
      await film.getByText(filled).waitFor();
      machine = { ...machine, failures: [{ at: now, what: "learning" }] };
      learned = {
        night: {
          until: Date.now() - 60_000,
          films: 6,
          gaveWay: 2,
          teaching: [{ part: "numbers", done: 1500, of: 1500 }],
        },
        exceptions: [
          { what: "failed", part: "numbers", bar: "offRoster" },
          { what: "games", part: "numbers", side: "exam", needed: 1 },
        ],
        stuck: now,
        why: "resting",
      };
      // Now, the last night, two exceptions, the failure and the two lines of the month.
      await shows("learning", "Films failed three times", 7);
      await film.getByText("Last night", { exact: true }).waitFor();
      const parts = page.getByRole("list", { name: "Networks", exact: true });
      machine = { ...machine, failures: [], reading: undefined };
      learned = { night: null, exceptions: [], stuck: null };
      await shows("released", filled, 3);
      assert.equal(await parts.getByText("Released").count(), 2);
      networks = {
        word: "itself",
        parts: [
          { part: "numbers", learned: true, since: now - 2 * day },
          released[1],
        ],
      };
      await shows("learned", filled, 3);
      await parts.getByText("Learned").waitFor();
      learned = {
        night: null,
        stuck: null,
        exceptions: [
          { what: "back", part: "numbers", bar: "sure" },
          { what: "games", part: "puck", side: "teach", needed: 3 },
          { what: "games", part: "numbers", side: "trial", needed: 1 },
          { what: "long", films: 2 },
        ],
      };
      await shows("exceptions", "Numbers: went back, fewer sure numbers", 7);
      learned = {
        night: null,
        stuck: null,
        exceptions: [
          { what: "form", part: "numbers", nights: 3 },
          { what: "failed", part: "puck", bar: "longer", trial: true },
          { what: "uncounted" },
        ],
        beside: [
          { part: "numbers", stage: "watch", done: 3, of: 5 },
          { part: "puck", stage: "trial", done: 2, of: 5 },
        ],
      };
      await shows("watch", "Puck: trial failed, too slow", 6);
      await parts.getByText(/, watch 3 of 5 games$/).waitFor();
      await parts.getByText("Released, trial 2 of 5 games").waitFor();
      learned = null;
      await shows("silent", filled, 3);
      // The server of the release before says nothing of networks: the page stands without them.
      const said = networks;
      networks = undefined;
      await shows("older-server", filled, 3);
      assert.equal(
        await page.getByRole("radio", { name: "Released only" }).count(),
        0,
      );
      networks = said;
      await page.reload();
      await page.getByRole("radio", { name: "Released only" }).check();
      await page.getByRole("button", { name: "Save", exact: true }).waitFor();
      await noOverflow("new networks chosen");
      await page.screenshot({
        path: `${output}/saved-film-chosen-${name}.png`,
      });
    }
    if (runs("ratings")) {
      const shows = async (state, text) => {
        await page.goto(`${origin}/platform/ratings`);
        await page.getByText(text, { exact: true }).waitFor();
        await noOverflow(`ratings, ${state}`);
        await page.screenshot({
          path: `${output}/ratings-${state}-${name}.png`,
        });
      };
      await shows("filled", "31 up, 9 down, Not me 4, Didn’t happen 3");
      await page.getByText("78% up", { exact: true }).waitFor();
      // What was judged comes first; the version stands only where it is not the newest.
      const comments = page.getByRole("list", { name: "Comments" });
      const said = (ago) => dateLabel(daysAgo(ago), daysAgo(0));
      const lines = async () =>
        (await comments.locator(".platform-said").allInnerTexts()).map((text) =>
          text.replaceAll("\u00a0", " ").replaceAll("\n", " | "),
        );
      assert.deepEqual(await lines(), [
        `Not me, play, player | ${said(0)}`,
        `Thumbs up, play, captain, words contradict the thumb, earlier version | ${said(1)}`,
      ]);
      // A topic narrows the comments, and an idea opens to the comments it came from.
      await page.getByRole("button", { name: /^Disagreed/ }).click();
      assert.equal((await lines()).length, 1);
      await page.getByRole("button", { name: /^All/ }).click();
      await page.getByRole("button", { name: /^Not read/ }).waitFor();
      const idea = page.getByRole("button", { name: /^Name a sweater/ });
      await idea.click();
      await page
        .getByText("Wrong sweater again, I was on the bench.")
        .waitFor();
      await noOverflow("ratings, idea open");
      await page.screenshot({ path: `${output}/ratings-open-${name}.png` });
      const filled = ratings;
      ratings = { ...filled, unreadSince: daysAgo(4) };
      await shows("not-read-since", `Not read since ${said(4)}`);
      ratings = {
        counts: [],
        comments: [],
        topics: [],
        unreadSince: null,
        next: null,
        missed: false,
      };
      await shows("empty", "No ratings yet");
      ratings = null;
      await shows("unread", "Couldn’t load ratings");
      ratings = filled;
      await page.getByRole("button", { name: "Try again" }).click();
      await comments.waitFor();
    }
    if (runs("inboxes")) {
      await checkInboxes(page, { origin, output, name, noOverflow });
      // Every page of the operator's is one of eight places: one icon each, one marked.
      if (name === "desktop" || name === "tablet")
        for (const [path, here] of [
          ["/platform", "Servers"],
          [`/platform/accounts/${accountsFixture[0].discordId}`, "Accounts"],
          ["/platform/accounts", "Accounts"],
          ["/platform/reports", "Complaints"],
          ["/platform/deletions", "Deletion requests"],
          ["/platform/apps", "App versions"],
          ["/platform/film", "Film"],
          ["/platform/ratings", "Ratings"],
          ["/platform/audit", "Audit"],
          ["/platform/promotion", "Promotions"],
        ]) {
          await page.goto(`${origin}${path}`);
          // A sheet over the page hides the menu from the tree without removing it.
          const places = page
            .getByRole("navigation", { name: "Places", includeHidden: true })
            .first();
          await places.locator("[aria-current]").first().waitFor();
          assert.deepEqual(
            await places
              .getByRole("link", { includeHidden: true })
              .evaluateAll((links) =>
                links.map((link) => [
                  link.textContent.trim(),
                  link.querySelectorAll("svg").length,
                  link.getAttribute("aria-current"),
                ]),
              ),
            [
              "Servers",
              "Accounts",
              "Complaints",
              "Deletion requests",
              "App versions",
              "Film",
              "Ratings",
              "Audit",
              "Promotions",
            ].map((label) => [label, 1, label === here ? "page" : null]),
            path,
          );
        }
    }
    if (runs("promotions")) {
      if (await pane.isVisible()) await closeSide();
      await goTo("Promotions");
      const piece = (label) =>
        page
          .locator(".promotion-page__shelf")
          .getByRole("button", { name: label, exact: true });
      const pick = (label, option) =>
        page
          .getByRole("group", { name: label, exact: true })
          .getByRole("radio", { name: option, exact: true })
          .check();
      const stores = page.getByRole("region", { name: "Stores" });
      await piece("Game-day guide").waitFor();
      if (!narrow) await current("Promotions");
      await noOverflow("shelf");
      await page.screenshot({
        path: `${output}/shelf-${name}.png`,
        fullPage: true,
      });
      await piece("Game-day guide").click();
      await button("All promotions").click();
      await piece("Game-day guide").and(page.locator(":focus")).waitFor();
      await piece("Game-day guide").click();
      const preview = page.locator("img.promotion-page__art");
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
      assert.doesNotMatch(
        await preview.getAttribute("alt"),
        /TestFlight|Google Play/,
      );
      await page.getByLabel("Team name").fill("North Shore");
      await choose("Links", "Available downloads");
      await stores.getByRole("table").waitFor();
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
        const caption = page.getByLabel("Caption", { exact: true });
        const message = await caption.inputValue();
        assert.match(message, /North Shore/);
        for (const app of ["player", "gameday"])
          assert.ok(message.includes(`https://example.test/${app}/flight`));
        assert.doesNotMatch(message, /Google Play|internal-test|closed-test/);
        await button("Copy caption").click();
        assert.equal(await page.evaluate(() => window.savedPost), message);
        await pick("Phone", "Android");
        assert.match(await caption.inputValue(), /Google Play/);
        assert.doesNotMatch(await caption.inputValue(), /TestFlight/);
        await choose("Material", "Game-day guide");
        await pick("Phone", "Both");
        await choose("Material", "Square post");
        await save("Download PNG", "89504e47");
      }
      // Switching away from a paired poster replaces App with Audience.
      await choose("Material", "App poster");
      await pick("App", "Stride");
      await pick("App", "Both");
      await choose("Material", "Handout cards");
      assert.equal(
        await page.getByRole("group", { name: "App", exact: true }).count(),
        0,
      );
      assert.match(
        await preview.getAttribute("alt"),
        /Stride.*Players.*TestFlight.*Google Play/,
      );
      assert.doesNotMatch(await preview.getAttribute("alt"), /Rally/);
      await pick("For", "Captains");
      await preview.evaluate((image) => image.decode());
      assert.match(
        await preview.getAttribute("alt"),
        /Rally.*Captains and Alternates.*TestFlight.*Google Play/,
      );
      assert.doesNotMatch(await preview.getAttribute("alt"), /Stride/);
      await choose("Print size", "Print shop, ⅛ in bleed");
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
      await checkSteps(/Rally.*Captains and Alternates.*iPhone.*TestFlight/);
      await pick("Phone", "Android");
      await checkSteps(/Rally.*Android.*Google Play/);
      await page.screenshot({
        path: `${output}/steps-captains-${name}.png`,
        fullPage: true,
      });
      await choose("Links", "General guides");
      await pick("For", "Players");
      await checkSteps(/Stride.*Players.*Android.*Web guide/);
      await pick("Phone", "iPhone");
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
        await page.getByRole("group", { name: "For", exact: true }).count(),
        0,
      );
      await pick("Phone", "Android");
      await choose("Links", "Available downloads");
      await stores.getByRole("table").waitFor();
      await widgets.evaluate((image) => image.decode());
      assert.match(
        await widgets.getAttribute("alt"),
        /Android.*Stride, Google Play.*Rally, Google Play/,
      );
      await noOverflow("next game widgets");
      await page.screenshot({
        path: `${output}/widgets-${name}.png`,
        fullPage: true,
      });
      await choose("Material", "Widget video");
      const film = page.locator(".promotion-page__video");
      const caption = page.getByLabel("Caption", { exact: true });
      const checkFilm = async (phone, section) => {
        await film.waitFor();
        await page.waitForFunction(() =>
          document
            .querySelector(".promotion-page__video")
            ?.src.startsWith("blob:"),
        );
        assert.equal(await film.getAttribute("autoplay"), null);
        const label = phone === "iPhone" ? "iPhone preview" : "Android";
        assert.equal(
          await film.getAttribute("aria-label"),
          `Next game widgets, ${label}`,
        );
        assert.equal(
          await film.getAttribute("aria-describedby"),
          "widget-sequence",
        );
        const description = await page
          .locator("#widget-sequence")
          .textContent();
        assert.match(description, /7:30.*8:50.*9:18/);
        const text = await caption.inputValue();
        assert.ok(text.includes(`North Shore, Next game widgets, ${label}`));
        assert.ok(text.includes(`#${section}-widget`));
        await noOverflow("widget video");
        if (name === "desktop") {
          if (
            await film.evaluate((video) =>
              video.canPlayType('video/mp4; codecs="avc1.640028"'),
            )
          ) {
            await page.waitForFunction(
              () =>
                document.querySelector(".promotion-page__video")?.readyState >=
                1,
            );
            const timing = await film.evaluate((video) => {
              video.currentTime = 9;
              return [video.duration, video.currentTime, video.paused];
            });
            assert.deepEqual(timing, [18, 9, true]);
            await page.waitForFunction(
              () => !document.querySelector(".promotion-page__video")?.seeking,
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
      assert.match(android, /Stride, Google Play/);
      assert.doesNotMatch(android, /TestFlight|iPhone/);
      await button("Copy caption").click();
      assert.equal(await page.evaluate(() => window.savedPost), android);
      await choose("Links", "General guides");
      await pick("Phone", "iPhone");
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
      assert.match(
        await paired.getAttribute("alt"),
        /Playing and captaining\. Stride, Rally$/,
      );
      await choose("Links", "Available downloads");
      await pick("Phone", "Both");
      await stores.getByRole("table").waitFor();
      await paired.evaluate((image) => image.decode());
      assert.match(
        await paired.getAttribute("alt"),
        /Stride, TestFlight.*Stride, Google Play.*Rally, TestFlight.*Rally, Google Play/,
      );
      await noOverflow("paired guide");
      await page.screenshot({
        path: `${output}/paired-${name}.png`,
        fullPage: true,
      });
      await choose("Material", "Discord posts");
      const post = page.locator(
        ".promotion-page__studio .promotion-page__said",
      );
      // The posts are a list where there is room for one, and a select where not.
      const choosePost = async (title) => {
        const listed = page
          .locator(".promotion-page__posts")
          .getByRole("button", { name: title, exact: true });
        await listed
          .or(page.getByRole("combobox", { name: "Post", exact: true }))
          .first()
          .waitFor();
        if (await listed.isVisible()) await listed.click();
        else await choose("Post", title);
      };
      await choosePost("Add the Stride widget");
      assert.match(await post.textContent(), /Leave by.*Dressed by/);
      assert.doesNotMatch(await post.textContent(), /Roll call/);
      await pick("For", "Captains");
      await choosePost("Add the Rally widget");
      assert.match(await post.textContent(), /As of.*Roll call/);
      await choosePost("Check the roster in Rally");
      assert.match(await post.textContent(), /Google Play/);
      await choose("Links", "KHL LTP internal test");
      const body = await post.textContent();
      assert.match(body, /North Shore/);
      assert.match(body, /internal-test/);
      await button("Copy post").click();
      const copied = await page.evaluate(() => window.savedPost);
      assert.match(copied, /North Shore/);
      assert.match(copied, /internal-test/);
      await noOverflow("Discord post");
      await choose("Links", "General guides");
      assert.doesNotMatch(
        await post.textContent(),
        /internal-test|TestFlight|Google Play/,
      );
    }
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
    // The account menu is on the list, not over an opened account or piece.
    await page.goto(`${origin}/platform`);
    await header.getByRole("button", { name: "My account" }).click();
    await button("Sign out").focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(`${origin}/`);
    await context.close();
  }
  if (runs("update") && !atWidth)
    await checkUpdateStrip({
      browser,
      origin,
      output,
      engine: engine.name(),
    });
} finally {
  await browser.close();
}
assert.deepEqual(failures, []);
console.log(`platform browser check passed: ${output}`);
