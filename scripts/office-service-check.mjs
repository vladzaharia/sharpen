import assert from "node:assert/strict";
import { assertLayerFits, fixtureMedia } from "./browser-media.mjs";
import { officeRead } from "./office-home-fixture.mjs";
import { asSaid } from "./said.mjs";
import { administrator, staffProfile } from "./staff-fixture.mjs";

const north = "100000000000000002";

export async function checkOfficeService(browser, origin, fixture, output) {
  const page = await browser.newPage({
    viewport: { width: 320, height: 568 },
    timezoneId: "Europe/Helsinki",
    reducedMotion: "reduce",
    hasTouch: true,
    serviceWorkers: "block",
  });
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  await fixtureMedia(page);
  const dashboard = structuredClone(fixture);
  const [game, series] = dashboard.sessions;
  const booked = game.reservations[0];
  const long = "Anaïs Dubois-Hämäläinen · 国际曲棍球协会";
  Object.assign(booked, {
    player_name: long,
    outcome: "not-sharpened",
    completed_at: Date.now(),
  });
  series.seriesId = "weekly";
  dashboard.settings.timeZone = "Pacific/Chatham";
  const spare = { id: "100000000000000004", name: "evening-skates" };
  dashboard.channels.push(spare);
  const writes = [];
  let refusal;
  let unavailable = false;
  await page.route(`${origin}/api/**`, async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const json = (value) => route.fulfill({ json: value });
    if (pathname === "/api/profile")
      return staffProfile(route, fixture.enabledModules);
    if (pathname === "/api/servers")
      return json({
        servers: [{ id: north, name: "North Shore", ...administrator }],
      });
    if (pathname === "/api/apps") return json({ apps: [] });
    if (pathname === "/api/setup") return json({ offered: false });
    if (pathname === "/api/tours") return json({ available: [], progress: {} });
    if (pathname === "/api/event-roster")
      return route.fulfill({
        status: 404,
        json: { error: "Session no longer available." },
      });
    if (pathname === "/api/dashboard")
      return unavailable
        ? route.fulfill({ status: 400, json: { error: "Report unavailable." } })
        : json(dashboard);
    // Reports reads the server's totals.
    if (pathname === "/api/settings" && searchParams.get("home") === "1")
      return json(officeRead(searchParams, dashboard));
    if (pathname === "/api/action") {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (refusal) return route.fulfill({ status: 400, json: refusal });
      if (body.action === "cancel-session") series.cancelled = true;
      return json({ saved: true });
    }
    // The list of places counts teams, suspensions and games; this check has none to name.
    if (
      [
        "/api/team/overview",
        "/api/team/suspensions",
        "/api/team/overview-games",
        "/api/team/players",
        "/api/team/league",
        "/api/settings",
      ].includes(pathname)
    )
      return route.fulfill({ status: 403, json: { error: "Denied." } });
    failures.push(pathname);
    return route.abort();
  });
  const by = (role, name, within = page) =>
    within.getByRole(role, { name, exact: true });
  const button = (name, within) => by("button", name, within);
  const photo = (name) =>
    page.screenshot({ path: `${output}/office-${name}.png` });
  const sessions = `${origin}/sessions?guild=${north}`;
  // The chosen session stands beside the list, or in a sheet where it is narrow.
  let detail;
  const side = (session) =>
    by("complementary", session.description)
      .or(by("region", session.description))
      .or(by("dialog", session.description))
      // A sheet holds the region of the same name; either is the session.
      .first();
  const open = (session) => {
    detail = side(session);
    return by("link", session.description, page.getByRole("main"));
  };
  const refresh = async () => {
    const next = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/dashboard",
    );
    await page.evaluate(() =>
      window.dispatchEvent(new Event("visibilitychange")),
    );
    await next;
  };
  const closeTask = () =>
    page.waitForFunction(() => !window.history.state?.workDialog);
  const menu = async (name) => {
    await button(name === "Edit session" ? "Edit" : name, detail).press(
      "Enter",
    );
    const dialog = by(
      "dialog",
      name === "Cancel session" ? /^Cancel .+\?$/ : name,
    );
    await dialog.waitFor();
    return dialog;
  };
  try {
    await page.goto(sessions);
    await open(game).press("Enter");
    for (const [width, height, scale] of [
      [1440, 900, 1],
      [320, 568, 2],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        (value) =>
          (document.documentElement.style.fontSize = `${value * 100}%`),
        scale,
      );
      await detail.waitFor();
      await assertLayerFits(
        width === 320 ? by("dialog", game.description) : detail,
        `Session side at ${width}`,
      );
      await photo(`session-${width}`);
    }
    // Back and the close button leave the pane, and focus returns to the row.
    await page.goBack();
    await open(game).and(page.locator(":focus")).waitFor();

    await page.evaluate(() =>
      document.documentElement.style.removeProperty("font-size"),
    );
    await open(series).tap();
    const edit = await menu("Edit session");
    const title = edit.locator('[name="description"]');
    await title.fill("My draft");
    series.capacity++;
    await refresh();
    const rebase = button("Keep my edits", edit);
    await rebase.waitFor();
    assert.ok(await button("Save", edit).isDisabled());
    await rebase.tap();
    assert.equal(await title.inputValue(), "My draft");
    assert.equal(
      await edit.locator('[name="slots"]').inputValue(),
      String(series.capacity),
    );
    await page.goBack();
    // Leaving a changed draft asks first.
    await button(
      /^Discard( changes)?$/,
      by("dialog", "Discard changes?"),
    ).tap();
    await edit.waitFor({ state: "hidden" });
    await detail.waitFor();
    const channel = await menu("Change channel");
    await channel.locator(`input[value="${spare.id}"]`).check();
    refusal = { error: "Channel unavailable." };
    await button("Post there", channel).tap();
    await channel.getByText(asSaid(refusal.error)).waitFor();
    refusal = undefined;
    await button("Post there", channel).tap();
    await channel.waitFor({ state: "hidden" });
    await closeTask();
    assert.equal(writes.length, 2);
    assert.equal(writes[1].channelId, spare.id);
    assert.equal(writes[1].expectedSession.channelId, series.channelId);
    const keep = await menu("Cancel session");
    await button("Keep session", keep).tap();
    await closeTask();
    assert.equal(writes.length, 2);
    const cancel = await menu("Cancel session");
    await by("radio", "This and following", cancel).check();
    await cancel
      .getByRole("button", { name: /^Cancel (\d+ )?sessions?$/ })
      .tap();
    await closeTask();
    await detail.getByText("Cancelled", { exact: true }).waitFor();
    assert.equal(writes[2].scope, "following");
    assert.equal(writes[2].expectedSession.capacity, series.capacity);
    assert.equal(
      await detail
        .getByRole("button", { name: /^(Edit|Cancel session|Change channel)$/ })
        .count(),
      0,
    );

    await page.goBack();
    await detail.waitFor({ state: "hidden" });
    await by("link", "Schedule").tap();
    // Scheduling stands beside the list, on a phone as a sheet over it.
    const scheduling = page.locator(".grind-plan__side");
    await scheduling.locator('[name="description"]').fill("Sunday practice");
    await scheduling.locator('[name="date"]').fill("2030-02-03");
    await scheduling.locator('[name="time"]').fill("18:30");
    await by("radio", "Monthly", scheduling).check();
    await by("combobox", "On", scheduling).selectOption("weekday");
    await by("combobox", "Ends", scheduling).selectOption("date");
    await scheduling.locator('[name="until"]').fill("2030-04-29");
    await scheduling.locator('[name="until"]').blur();
    // The first Sunday of February, March and April, each listed.
    const dates = scheduling
      .getByRole("list")
      .filter({ hasText: /Mar/ })
      .getByRole("listitem");
    await dates.nth(2).waitFor();
    assert.equal(await dates.count(), 3);
    await button("Schedule", scheduling).tap();
    await by("heading", "Sessions").waitFor();
    assert.equal(writes[3].repeat.monthly, "weekday");
    assert.deepEqual(writes[3].repeat.end, {
      kind: "date",
      date: "2030-04-29",
    });

    assert.equal(await button("More actions").count(), 0);
    await button("Session tools").tap();
    await by("menuitem", "Add sessions from a file").tap();
    const importing = page.locator(".grind-plan__side");
    const lines = importing.locator("textarea");
    const event = "2030-02-08 | 18:30 | Friday skate | 4";
    await lines.fill(`${event}\n2030-02-10 | 20:00 | Sunday practice | 999`);
    // Something typed asks before the side closes.
    await button("Close", importing).tap();
    const discard = by("alertdialog", "Discard changes?").or(
      by("dialog", "Discard changes?"),
    );
    await button("Keep editing", discard).tap();
    await discard.waitFor({ state: "hidden" });
    // A line that cannot be read is listed, and nothing can be sent until it is fixed.
    await button("Fix line 2", importing).waitFor();
    await by("heading", "To fix", importing).waitFor();
    assert.ok(await button("Add sessions", importing).isDisabled());
    assert.equal(writes.length, 4);
    await lines.fill(`${event}\n2030-02-10 | 20:00 | Sunday practice | 6`);
    await by("heading", "Sessions", importing).waitFor();
    await importing
      .getByRole("listitem")
      .filter({ hasText: "Sunday practice" })
      .waitFor();
    await button("Add sessions", importing).tap();
    await lines.waitFor({ state: "hidden" });
    await by("heading", "Sessions").waitFor();
    assert.deepEqual(
      writes[4].sessions.map((item) => item.slots),
      [4, 6],
    );

    await page.goto(`${origin}/events/100000000000000099?guild=${north}`);
    await page.getByText("Session not found").waitFor();
    await by("link", "Sessions", page.locator("main")).tap();
    await by("heading", "Sessions").waitFor();

    // The previous export disappears during a rejected refresh or a loss of access.
    await page.goto(`${sessions}&view=reports&by=people`);
    await by("region", "Sharpenings by person").waitFor();
    // A person opens beside the report.
    await page.locator(".grind-reports__table th a").first().click();
    await page.waitForURL(/view=reports.*side=person/);
    assert.equal(await page.locator(".grind-reports__table").count(), 1);
    await page.goBack();
    await page.waitForURL((url) => !url.searchParams.has("side"));
    unavailable = true;
    await refresh();
    await page.getByText("Couldn’t load reports").waitFor();
    assert.ok(await button("Export CSV").isDisabled());
    unavailable = false;
    await refresh();
    await by("region", "Sharpenings by person").waitFor();
    dashboard.enabledModules = [];
    await refresh();
    await page.getByText("Sharpening access required").waitFor();
    assert.equal(await button("Export CSV").count(), 0);
    assert.equal(await page.locator("table").count(), 0);
    dashboard.enabledModules = fixture.enabledModules;
    await checkStock({
      page,
      origin,
      dashboard,
      by,
      button,
      writes,
      closeTask,
    });
    await checkLabels(page, origin, by, button);
    assert.deepEqual(failures, []);
  } finally {
    await page.close();
  }
}
async function checkStock({
  page,
  origin,
  dashboard,
  by,
  button,
  writes,
  closeTask,
}) {
  const [empty, low] = dashboard.hollows.filter((ring) => ring.enabled);
  empty.cycles_used = empty.cycle_capacity;
  low.cycles_used = low.cycle_capacity - 7;
  dashboard.ringHistory = [
    {
      hollow_id: low.id,
      ring_uses: 32,
      cycles_used: 316,
      cycle_capacity: 320,
      replaced_at: Date.UTC(2028, 3, 7, 11),
    },
  ];
  const before = writes.length;
  await page.goto(`${origin}/hollows?guild=${north}`);
  const history = button("Ring history");
  await history.press("Enter");
  const log = by("dialog", "Ring history");
  await log.getByText("32 pairs, 316 of 320 cycles").waitFor();
  await page.keyboard.press("Escape");
  await history.and(page.locator(":focus")).waitFor();
  await closeTask();
  // A wide screen reads the rings as a table; a narrow one as rows that open.
  const wide = page.viewportSize().width >= 1100;
  const cut = (ring) => ring.label.replace(/["″]$/, "″");
  const stock = by(wide ? "table" : "list", "Rings on offer");
  await stock.getByText("Empty", { exact: true }).waitFor();
  await (wide
    ? button(cut(empty), stock)
    : stock.getByRole("button", { name: new RegExp(`${cut(empty)}.*Empty`) })
  ).tap();
  const details = by("dialog", cut(empty));
  await details.getByText(`of ${empty.cycle_capacity} cycles left`).waitFor();
  await button("Replace ring", details).tap();
  const replace = by("dialog", "Replace this ring?");
  await button("Keep ring", replace).tap();
  await closeTask();
  // The ring stays at the side under the question.
  await button("Close", details).tap();
  await details.waitFor({ state: "hidden" });
  assert.equal(writes.length, before);
  if (wide) {
    await button(`Actions for ${cut(low)}`, stock).tap();
    await by("menuitem", "Replace ring").tap();
  } else {
    await stock
      .getByRole("button", { name: new RegExp(`${cut(low)}.*cycles`) })
      .tap();
    await button("Replace ring", by("dialog", cut(low))).tap();
  }
  await replace.getByText("thrown away").waitFor();
  await replace.getByText("7", { exact: true }).waitFor();
  // This question leaves no mark in the history for closeTask to wait for.
  const sent = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/action",
  );
  await button("Replace ring", replace).tap();
  await sent;
  await closeTask();
  assert.equal(writes.length, before + 1);
  const replacement = writes.at(-1);
  assert.equal(replacement.action, "replace-ring");
  assert.equal(replacement.hollow, low.id);
  assert.equal(replacement.generation, low.generation);
  assert.equal(replacement.equipmentEpoch, dashboard.equipment.epoch);

  dashboard.requests = Array.from({ length: 200 }, (_, index) => ({
    ...dashboard.requests[index % 2 ? 0 : 2],
    user_id: String(100000000000000000n + BigInt(index)),
    name: `Player ${index + 1}`,
  }));
  // Closing a pane is a step back in history: let it land before leaving.
  await page.waitForFunction(
    () => !history.state?.layers?.ids.length && !history.state?.workDialog,
  );
  await page.goto(`${origin}/requests?guild=${north}`);
  await page.getByText("Latest 200 requests").waitFor();
  const search = by("searchbox", "Find a request");
  await search.fill("Player 153");
  await page
    .getByRole("button", { name: /^Actions for / })
    .and(page.getByRole("button", { name: /Player 153/ }))
    .waitFor();
  assert.equal(
    await page.getByRole("button", { name: /^Actions for / }).count(),
    1,
  );
  await page.getByText("Of the latest 200").waitFor();
  await search.fill("No such name");
  await page.getByText("No requests match").waitFor();
  await button("Clear filters").tap();
  await page.getByText("Latest 200 requests").waitFor();
  assert.equal(await search.inputValue(), "");
  assert.equal(writes.length, before + 1);
}

async function checkLabels(page, origin, by, button) {
  const now = Date.now();
  const inventory = Array.from({ length: 101 }, (_, index) => ({
    code: String(100000000000 + index),
    label: "Game skates",
    batch_id: "spring",
    created_at: now,
    player_name: null,
    player_number: null,
    revoked_at: null,
    profile_id: null,
  }));
  await page.route(`${origin}/api/labels**`, (route) => {
    const q = new URL(route.request().url()).searchParams;
    const start = Number(q.get("offset"));
    const labels = inventory.filter((row) =>
      row.code.includes(q.get("q") || ""),
    );
    return route.fulfill({
      json: {
        csrf: "fixture-csrf",
        timeZone: "Pacific/Chatham",
        labels: labels.slice(start, start + 100),
        batches: [
          { batch_id: "spring", created_at: now, count: inventory.length },
        ],
        total: labels.length,
      },
    });
  });
  await page.goto(`${origin}/labels?guild=${north}`);
  await page.getByText("1–100 of 101").waitFor();
  assert.equal(await button("Print batch").count(), 0);
  // The bar's own place is called Next too: this is the list's.
  await page
    .getByRole("main")
    .getByRole("link", { name: "Next", exact: true })
    .tap();
  await by("link", `Unassigned, ${inventory[100].code}`).waitFor();
  await page.getByText("101 of 101").waitFor();
  await by("link", "Previous").tap();
  await by("link", `Unassigned, ${inventory[0].code}`).waitFor();
  const search = by("searchbox", "Find a label");
  await search.fill("no such code");
  await page.getByText("No labels match", { exact: true }).waitFor();
  await button("Clear filters").tap();
  await page.getByText("1–100 of 101").waitFor();
  assert.equal(await search.inputValue(), "");
}
