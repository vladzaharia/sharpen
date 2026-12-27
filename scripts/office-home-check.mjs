import assert from "node:assert/strict";
import { openClubs } from "./account-controls.mjs";
import { assertLayerFits } from "./browser-media.mjs";
import { officeRead } from "./office-home-fixture.mjs";
import { refreshOffice } from "./office-navigation.mjs";
import { administrator, staffProfile } from "./staff-fixture.mjs";

const north = "100000000000000002";
const harbor = "100000000000000009";
const source = JSON.stringify([
  "8c82ab0a-2f09-4ed5-a304-207680419327",
  "results",
]);
const history = [
  {
    id: source,
    name: "North Shore",
    task: "Results",
    attempts: Array.from({ length: 12 }, (_, i) => ({
      id: String(i + 1),
      at: Date.UTC(2030, 0, 1, 12, -i),
      outcome: i % 6 === 0 ? "Failed" : "Updated",
      reason: i === 0 ? "Incomplete league data" : undefined,
    })),
  },
  {
    id: "members",
    name: "Discord",
    task: "Members",
    attempts: [
      { id: "2", at: Date.UTC(2030, 0, 1, 11), outcome: "Updated" },
      { id: "1", at: Date.UTC(2030, 0, 1, 10), outcome: "Failed" },
    ],
  },
  {
    id: "rink",
    name: "Community rink",
    task: "Schedule",
    attempts: [
      {
        id: "3",
        at: Date.UTC(2030, 0, 1, 10),
        outcome: "Retrying",
        retryAt: Date.UTC(2030, 0, 1, 13),
      },
    ],
  },
];

export async function checkOfficeHome(browser, origin, fixture, output) {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 320, height: 568 },
    reducedMotion: "reduce",
    timezoneId: "Europe/Stockholm",
  });
  const page = await context.newPage();
  const failures = [];
  let live = administrator;
  let ringCount = null;
  let fail;
  let rows = history;
  let holdHome;
  page.on("pageerror", (error) => failures.push(error.message));
  await page.route(`${origin}/api/**`, async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const guild = searchParams.get("guild");
    const json = (payload) => route.fulfill({ json: payload });
    if (pathname === "/api/profile")
      return staffProfile(route, fixture.enabledModules, live);
    if (pathname === "/api/servers")
      return json({
        servers: [
          { id: north, name: "North Shore", ...administrator },
          { id: harbor, name: "Harbor Hockey", ...administrator },
        ],
      });
    if (pathname === "/api/apps") return json({ apps: [] });
    if (pathname === "/api/setup") return json({ offered: false });
    if (pathname === "/api/tours") return json({ available: [], progress: {} });
    // The week: coming games, open sessions, held changes and whether the server is paused.
    if (pathname === "/api/team/overview-games")
      return json({ teams: [], games: [], likely: [] });
    if (pathname === "/api/team/league")
      return json({ csrf: "", teams: [], held: [], features: {} });
    // A session tomorrow: a week with nothing in it offers no list, whatever the hour.
    if (pathname === "/api/dashboard")
      return json({
        ...fixture,
        sessions: [
          ...fixture.sessions,
          {
            ...fixture.sessions[0],
            id: "100000000000000084",
            cancelled: false,
            startsAt: Math.floor(Date.now() / 1000) + 86_400,
          },
        ],
      });
    if (pathname === "/api/team/players")
      return json({ guildId: guild, manager: true, players: [] });
    if (pathname === "/api/settings" && route.request().method() === "GET") {
      if (!searchParams.has("home") && !searchParams.has("sync"))
        return json({ scope: "manager", paused: false });
      if (fail && searchParams.has(fail))
        return route.fulfill({
          status: 400,
          json: { error: "Read failed." },
        });
      if (searchParams.has("sync") && live.manager)
        return json(guild === north ? rows : []);
      const data = officeRead(
        searchParams,
        fixture,
        fixture.enabledModules,
        live,
      );
      if (data && searchParams.has("home")) {
        if (data.sharpening) data.sharpening.lowRings = ringCount;
        const hold = holdHome;
        if (hold) {
          holdHome = undefined;
          await hold.promise;
        }
        return json(data);
      }
    }
    // The list of places asks for the teams; this check has none to name.
    if (["/api/team/overview", "/api/team/suspensions"].includes(pathname))
      return route.fulfill({ status: 403, json: { error: "Denied." } });
    failures.push(`Unexpected read or write ${pathname}`);
    return route.fulfill({ status: 403, json: { error: "Denied." } });
  });
  const refresh = () => refreshOffice(page);
  const main = page.getByRole("main");
  const rowOf = (words) =>
    main.getByRole("listitem").filter({ hasText: words });
  const failed = rowOf("North Shore results failed");
  const sources = main.getByRole("list", { name: "Sources" });
  const row = sources.getByRole("button", { name: "North Shore" });
  const sheet = page.getByRole("dialog", { name: "Results" });
  const noOverflow = async (label) => {
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
      label,
    );
  };
  try {
    const home = `${origin}/dashboard?guild=${north}`;
    await page.goto(home);
    await failed.waitFor();
    const problem = rowOf("ring life");
    await problem.waitFor();
    ringCount = 1;
    await problem.getByRole("button", { name: "Try again" }).click();
    await main.getByText("1 low ring").waitFor();
    await noOverflow("320 px Home");

    // A failed refetch must remove its previous result. History is independent.
    fail = "sync";
    await refresh();
    const failure = main
      .getByRole("alert")
      .filter({ hasText: "Couldn’t load sync history" });
    await failure.waitFor();
    assert.equal(await failed.count(), 0);
    await main.getByText("1 low ring").waitFor();
    fail = undefined;
    await failure.getByRole("button", { name: "Try again" }).click();
    await failed.waitFor();
    fail = "home";
    await refresh();
    const unread = main
      .getByRole("alert")
      .filter({ hasText: "Couldn’t load this week" });
    await unread.waitFor();
    assert.equal(await failed.count(), 0);
    assert.equal(await rowOf("1 low ring").count(), 0);
    fail = undefined;
    await unread.getByRole("button", { name: "Try again" }).click();
    await failed.waitFor();

    await failed.getByRole("link", { name: "Details" }).tap();
    await sheet.waitFor();
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    const all = main.getByRole("button", { name: /^All \d+$/ });
    const failing = main.getByRole("button", { name: /^Failed \d+$/ });
    await failing.tap();
    await row.waitFor();
    assert.equal(await sources.getByRole("listitem").count(), 1);
    await all.tap();
    await main.getByText("Recovered", { exact: true }).waitFor();
    assert.equal(await sources.getByRole("listitem").count(), 3);
    // Every attempt kept has its slat, and a retry says when, in the server's zone.
    const listed = sources.getByRole("listitem");
    assert.equal(
      await listed
        .filter({ hasText: "North Shore" })
        .locator("[data-outcome]")
        .count(),
      12,
    );
    assert.match(
      await listed.filter({ hasText: "Community rink" }).textContent(),
      /Retrying .*5:00\sAM/,
    );
    await row.focus();
    await page.keyboard.press("Enter");
    await sheet.waitFor();
    assert.equal(new URL(page.url()).searchParams.get("source"), source);
    assert.equal(await sheet.getByRole("listitem").count(), 12);
    await sheet.getByText("Incomplete league data").waitFor();
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    await sources.locator("button:focus").waitFor();
    await page.evaluate(
      () => (document.documentElement.style.fontSize = "200%"),
    );
    await row.tap();
    await sheet.waitFor();
    await assertLayerFits(sheet, "Sync at 200%");
    await page.screenshot({ path: `${output}/sync-sheet-200.png` });
    await page.goBack();
    await sheet.waitFor({ state: "hidden" });
    await noOverflow("320 px Sync history at 200%");

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() =>
      document.documentElement.style.removeProperty("font-size"),
    );
    await page.goto(
      `${origin}/sync-history?guild=${north}&source=${encodeURIComponent(source)}`,
    );
    await page.getByRole("heading", { name: "Results" }).waitFor();
    rows = [history[1]];
    await refresh();
    await page.waitForURL((url) => !url.searchParams.has("source"));
    await sources.getByRole("button", { name: "Discord" }).waitFor();
    await failing.tap();
    await main.getByText("Nothing failed").waitFor();
    await all.tap();
    // Nothing to filter while there is no history.
    rows = [];
    await refresh();
    await main.getByText("Nothing has synced yet").waitFor();
    assert.equal(await failing.count(), 0);

    // Return an old manager response only after the same person's grant changes.
    rows = history;
    const hold = Promise.withResolvers();
    holdHome = hold;
    const [previous] = await Promise.all([
      page.waitForRequest((request) =>
        new URL(request.url()).searchParams.has("home"),
      ),
      page.waitForResponse((response) =>
        new URL(response.url()).searchParams.has("sync"),
      ),
      page.goto(home),
    ]);
    live = {
      ...administrator,
      manager: false,
      administrator: false,
      scheduler: false,
    };
    await refresh();
    await failed.waitFor({ state: "detached" });
    assert.equal(holdHome, undefined);
    hold.resolve();
    await previous.response();
    assert.equal(await failed.count(), 0);
    live = administrator;
    await refresh();
    await failed.waitFor();
    await openClubs(page, "North Shore");
    await page
      .getByRole("region", { name: "Switch server" })
      .getByRole("button", { name: "Harbor Hockey" })
      .click();
    await page.waitForURL((url) => url.searchParams.get("guild") === harbor);
    await main.getByText("1 low ring").waitFor();
    await main.getByRole("link", { name: "Sessions", exact: true }).waitFor();
    assert.equal(await failed.count(), 0);
    for (const link of await main.getByRole("link").all())
      assert.equal(
        new URL(await link.getAttribute("href"), origin).searchParams.get(
          "guild",
        ),
        harbor,
      );
    await page.goto(`${origin}/sync-history?guild=${harbor}`);
    await main.getByText("Nothing has synced yet").waitFor();
    assert.deepEqual(failures, []);

    // A member stays at the office's address and is told why, with a way out.
    // Scheduling alone is staff too: it leads to Sessions, so the member has none.
    live = {
      ...administrator,
      administrator: false,
      manager: false,
      operator: false,
      scheduler: false,
    };
    await page.goto(home);
    await main.getByText("Staff access required", { exact: true }).waitFor();
    await main.getByRole("link", { name: "My apps", exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, "/dashboard");
    // One place: the search keys open nothing.
    await page.keyboard.press("/");
    assert.equal(
      await page.getByRole("navigation", { name: "Everything" }).count(),
      0,
    );
  } finally {
    await context.close();
  }
}
