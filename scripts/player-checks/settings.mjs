import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { settingsIndex } from "../mobile-browser-fixture.mjs";
import {
  actionDone,
  guildId,
  mePayload,
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  setTextScale,
  teams,
} from "./fixture.mjs";

const widths = [390, 820, 1440];
const heights = { 320: 568, 390: 844, 820: 1180, 1440: 900 };

const me = (o = {}) => ({
  csrf: "csrf",
  now: PINNED_NOW,
  guildId,
  ...mePayload(),
  kind: "skater",
  positions: ["W", "C", "D"],
  teams,
  dutyOptIns: [{ teamId: "t1", duties: ["beer", "water"] }],
  gameDay: false,
  phone: "+12065550199",
  phoneSource: { by: "self", refused: false },
  prefs: { subRequests: "any", subPositions: ["C", "D"], reminders: "all" },
  ...o,
});

async function open(browser, origin, width, payload, refusing) {
  const context = await browser.newContext({
    viewport: { width, height: heights[width] },
  });
  const page = await context.newPage();
  await fixtureMedia(page);
  const state = await mockPlayer(page, origin, {});
  // What each write saved, so the next read shows it.
  const saved = { ...payload };
  await page.route(`${origin}/api/player/me*`, (route) =>
    route.fulfill({ json: saved }),
  );
  await page.route(`${origin}/api/player/action*`, async (route) => {
    const body = route.request().postDataJSON();
    state.actions.push(body);
    if (refusing?.(body))
      return route.fulfill({
        status: 400,
        json: {
          error: "Enter a valid phone number.",
          field: "phone",
        },
      });
    if (body.action === "duty-opt-in") {
      const row = saved.dutyOptIns.find((r) => r.teamId === body.teamId);
      const duties = new Set(row?.duties);
      if (body.on) duties.add(body.duty);
      else duties.delete(body.duty);
      saved.dutyOptIns = [
        ...saved.dutyOptIns.filter((r) => r.teamId !== body.teamId),
        { teamId: body.teamId, duties: [...duties] },
      ];
    }
    if (body.action === "phone-save") {
      saved.phone = body.phone || null;
      saved.phoneSource = {
        by: body.phone ? "self" : null,
        refused: !body.phone,
      };
    }
    if (body.action === "settings-save") {
      if (body.subWindow) {
        const { until, expectedVersion } = body.subWindow;
        saved.prefs = {
          ...saved.prefs,
          subAvailableUntil: until ?? undefined,
          subVersion: expectedVersion + 1,
        };
      }
      for (const field of ["reminders", "subRequests", "subPositions"]) {
        if (body[field] !== undefined)
          saved.prefs = { ...saved.prefs, [field]: body[field] };
      }
      if (body.positions) {
        const { kind, ...ranks } = body.positions;
        saved.kind = kind;
        saved.ranking = kind === "goalie" ? null : ranks;
        saved.positions =
          kind === "goalie"
            ? []
            : ["C", "W", "D"]
                .filter((p) => ranks[p] != null)
                .sort((a, b) => ranks[a] - ranks[b]);
      }
    }
    return route.fulfill({ json: { saved: true } });
  });
  return { page, context, state, saved };
}

const noOverflow = async (page, label) =>
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    `${label}: wider than the viewport`,
  );

/** Waits until every finite animation on the page has finished. */
const settled = (page) =>
  page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (a) =>
          a.playState === "finished" ||
          a.effect?.getTiming().iterations === Number.POSITIVE_INFINITY,
      ),
  );

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const dutyTeam = (page) => page.getByRole("combobox", { name: "Duty team" });
const positionsRow = (page) =>
  page
    .getByRole("list", { name: "Player", exact: true })
    .getByRole("listitem")
    .filter({ has: button(page, "Edit positions") });
async function checkSections(page, payload) {
  // App, player and messaging controls share a single page.
  for (const title of [
    "Trips",
    "Player",
    "Duties",
    "Discord reminders",
    "Sub requests",
    "Account",
    "Sign-in methods",
  ])
    await page.getByRole("heading", { name: title, exact: true }).waitFor();
  for (const label of ["App", "Player", "Messages"])
    assert.equal(await button(page, label).count(), 0);
  assert.equal(await dutyTeam(page).count(), payload.teams.length > 1 ? 1 : 0);
  const headings = page.locator(".app-preferences h2");
  const nav = await settingsIndex(page);
  if (nav) {
    const links = nav.getByRole("button");
    for (const link of [links.last(), links.first()]) {
      await link.press("Enter");
      await page
        .getByRole("heading", { name: await link.textContent(), exact: true })
        .and(page.locator(":focus"))
        .waitFor();
      await link.and(nav.locator('[aria-current="location"]')).waitFor();
      assert.ok(
        await link.evaluate((el) => {
          const page = el.closest(".app-page").getBoundingClientRect();
          const box = el.getBoundingClientRect();
          return box.top >= page.top && box.bottom <= page.bottom + 1;
        }),
        "The active section is visible above the app navigation",
      );
    }
    await page
      .locator(".app-page")
      .evaluate((el) => el.scrollTo({ top: 0, behavior: "instant" }));
    return;
  }
  const jump = button(page, "Settings sections");
  const menu = page.getByRole("menu", { name: "Settings sections" });
  const choices = menu.getByRole("menuitem");
  const openSections = async () => {
    await jump.press("Enter");
    await choices.first().and(page.locator(":focus")).waitFor();
  };
  await openSections();
  assert.deepEqual(
    await choices.allTextContents(),
    await headings.allTextContents(),
  );
  await page.keyboard.press("Escape");
  await jump.and(page.locator(":focus")).waitFor();
  await openSections();
  await page.keyboard.press("End");
  await choices.last().and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Enter");
  await headings.last().and(page.locator(":focus")).waitFor();
  await jump.click();
  await menu.getByRole("menuitem", { name: "Trips" }).click();
  await headings.first().and(page.locator(":focus")).waitFor();
  await page
    .locator(".app-page")
    .evaluate((el) => el.scrollTo({ top: 0, behavior: "instant" }));
}

async function selectRank(page, position, rank) {
  await page
    .getByRole("dialog")
    .getByRole("combobox", { name: position, exact: true })
    .click();
  await page.getByRole("option", { name: rank, exact: true }).click();
}

async function responsiveSections(browser, origin) {
  const data = me();
  data.prefs.subRequests = "off";
  const { page, context, state } = await open(browser, origin, 820, data);
  try {
    await page.goto(`${playerUrl(origin, "/settings")}&tab=subs`);
    const nav = page.getByRole("navigation", { name: "Settings sections" });
    const jump = button(page, "Settings sections");
    const focused = (el) => el.and(page.locator(":focus")).waitFor();
    // Multiple headings share the last scroll position on a tall tablet.
    await button(nav, "Jump to Sign-in methods").waitFor();
    await focused(page.getByRole("heading", { name: "Sub requests" }));
    await button(nav, "Jump to Sub requests")
      .and(nav.locator('[aria-current="location"]'))
      .waitFor();
    assert.equal(await button(nav, "Jump to Sub positions").count(), 0);
    await button(nav, "Jump to Trips").focus();
    await setTextScale(page, 200);
    await focused(jump);
    await jump.press("Enter");
    const menu = page.getByRole("menu", { name: "Settings sections" });
    await focused(menu.getByRole("menuitem").first());
    await setTextScale(page, null);
    await menu.waitFor({ state: "hidden" });
    await nav.locator("button:focus").waitFor();
    await page.setViewportSize({ width: 980, height: 420 });
    const last = nav.getByRole("button").last();
    await last.click();
    await focused(page.getByRole("heading", { name: "Sign-in methods" }));
    await last.and(nav.locator('[aria-current="location"]')).waitFor();
    const link = page.url();
    assert.equal(new URL(link).searchParams.get("tab"), "sign-in-methods");
    await page.goBack();
    await focused(page.getByRole("heading", { name: "Sub requests" }));
    assert.equal(new URL(page.url()).searchParams.get("tab"), "subs");
    await page.goForward();
    await focused(page.getByRole("heading", { name: "Sign-in methods" }));
    assert.equal(page.url(), link);
    await page.setViewportSize({ width: 390, height: 844 });
    await jump.waitFor();
    assert.equal(await nav.count(), 0);
    assert.equal(state.actions.length, 0);
  } finally {
    await context.close();
  }
}

export default async function ({ browser, origin, output }) {
  await responsiveSections(browser, origin);
  await exactRanks(browser, origin, output);
  await emptyPreferences(browser, origin);
  for (const width of widths) {
    {
      const { page, context, state } = await open(browser, origin, width, me());
      await page.goto(`${playerUrl(origin, "/settings")}&tab=subs`);
      const signal = page.getByRole("switch", { name: "Available to sub" });
      await signal.waitFor();
      // A direct invitation brings the request choices into view at all widths.
      const requests = page.getByRole("heading", { name: "Sub requests" });
      await requests.and(page.locator(":focus")).waitFor();
      await page.evaluate(() => document.fonts.ready);
      assert.ok(
        await requests.evaluate((heading) => {
          const frame = heading.closest(".app");
          const bar = frame
            .querySelector(".app-header")
            .getBoundingClientRect();
          const rect = heading.getBoundingClientRect();
          return (
            frame.scrollTop === 0 &&
            rect.top >= bar.bottom &&
            rect.top < innerHeight / 2
          );
        }),
        "The target is clear of the fixed app header",
      );
      await page
        .getByText(/will see your availability if you share it/)
        .waitFor();
      assert.equal(await signal.isChecked(), false);
      assert.equal(state.actions.length, 0, "a link cannot grant availability");
      await context.setOffline(true);
      await signal.click();
      await page.getByText("Waiting for connection").waitFor();
      assert.equal(state.actions.length, 0);
      await button(page, "Cancel").click();
      await signal.click();
      await page.getByText("Waiting for connection").waitFor();
      await context.setOffline(false);
      await page.getByText("Available until 10:00 PM PST").waitFor();
      await page.getByText(/can see your availability\./).waitFor();
      assert.equal(await signal.isChecked(), true);
      assert.deepEqual(
        state.actions.map((a) => a.subWindow),
        [{ until: PINNED_NOW + 10 * 3600, expectedVersion: 0 }],
      );
      await noOverflow(page, "sub availability");
      await settled(page);
      await page.screenshot({
        path: `${output}/sub-availability-${width}.png`,
        fullPage: true,
      });
      await signal.click();
      await page.getByText("Availability hidden.").waitFor();
      assert.deepEqual(state.actions.at(-1).subWindow, {
        until: null,
        expectedVersion: 1,
      });
      await context.close();
    }
    for (const [name, payload] of [
      ["skater", me()],
      ["goalie", me({ kind: "goalie", positions: [], teams: [teams[0]] })],
    ]) {
      const { page, context } = await open(browser, origin, width, payload);
      await page.goto(playerUrl(origin, "/settings"), {
        waitUntil: "domcontentloaded",
      });
      await page
        .getByRole("button", { name: /^(Edit|Add) phone number$/ })
        .waitFor();
      assert.equal(
        await page.getByRole("textbox", { name: "Phone" }).count(),
        0,
      );
      assert.equal(await page.getByText("(206) 555-0199").count(), 0);
      await page
        .getByRole("button", { name: /^(Edit|Add) phone number$/ })
        .click();
      await page
        .getByRole("dialog")
        .getByText("Your Captains, Alternates and managers see it.")
        .waitFor();
      await button(page.getByRole("dialog"), "Cancel").click();
      await settled(page);
      await checkSections(page, payload);
      await noOverflow(page, `settings ${name} ${width}`);
      await page.screenshot({
        path: `${output}/settings-${name}-${width}.png`,
        fullPage: true,
      });
      await context.close();
    }
    for (const [name, payload, line] of [
      [
        "captain",
        me({ phoneSource: { by: "captain", refused: false } }),
        "A Captain saved it",
      ],
      [
        "refused",
        me({ phone: null, phoneSource: { by: null, refused: true } }),
        "Nobody can add one for you.",
      ],
    ]) {
      const { page, context } = await open(browser, origin, width, payload);
      await page.goto(playerUrl(origin, "/settings"), {
        waitUntil: "domcontentloaded",
      });
      await page
        .getByRole("button", { name: /^(Edit|Add) phone number$/ })
        .waitFor();
      assert.equal(
        await page.getByRole("textbox", { name: "Phone" }).count(),
        0,
      );
      assert.equal(await page.getByText("(206) 555-0199").count(), 0);
      await page.getByText(line, { exact: true }).waitFor();
      await page
        .getByRole("button", { name: /^(Edit|Add) phone number$/ })
        .click();
      await page
        .getByRole("dialog")
        .getByText("Your Captains, Alternates and managers see it.")
        .waitFor();
      await button(page.getByRole("dialog"), "Cancel").click();
      await settled(page);
      await checkSections(page, payload);
      await noOverflow(page, `settings ${name} ${width}`);
      await page.screenshot({
        path: `${output}/settings-phone-${name}-${width}.png`,
        fullPage: true,
      });
      await context.close();
    }
    for (const kind of ["failure", "loading"]) {
      const context = await browser.newContext({
        viewport: { width, height: heights[width] },
      });
      const page = await context.newPage();
      await fixtureMedia(page);
      await mockPlayer(page, origin, {});
      const pending = Promise.withResolvers();
      await page.route(`${origin}/api/player/me*`, async (route) => {
        if (kind === "loading") {
          await pending.promise;
          return route.fulfill({ json: me() });
        }
        return route.fulfill({
          status: 500,
          json: { error: "Couldn’t load that." },
        });
      });
      await page.goto(playerUrl(origin, "/settings"), {
        waitUntil: "domcontentloaded",
      });
      if (kind === "failure")
        await page.getByRole("button", { name: /try again/i }).waitFor();
      else await page.locator(".player-loading").waitFor();
      await noOverflow(page, `settings ${kind} ${width}`);
      await page.screenshot({
        path: `${output}/settings-${kind}-${width}.png`,
        fullPage: true,
      });
      if (kind === "loading") {
        pending.resolve();
        await button(page, "Edit positions").waitFor();
      }
      await context.close();
    }
  }

  // Large text, native radio navigation and thumb-sized switches.
  {
    const { page, context, state } = await open(browser, origin, 320, me());
    await page.goto(playerUrl(origin, "/settings"), {
      waitUntil: "domcontentloaded",
    });
    const all = page.getByRole("radio", { name: /^All/ });
    await all.waitFor();
    await setTextScale(page, 150);
    await settled(page);
    await noOverflow(page, "settings at 150%");
    await page.screenshot({ path: `${output}/settings-large-320.png` });
    const profile = page.locator('.app-nav [aria-current="page"]');
    assert.equal(await profile.textContent(), "Settings");
    assert.ok(
      await page.getByRole("switch").evaluateAll((nodes) =>
        nodes.every((node) => {
          const box = node.getBoundingClientRect();
          return box.height >= 44 && box.width >= 44 && box.right <= innerWidth;
        }),
      ),
    );
    await all.focus();
    await page.keyboard.press("ArrowDown");
    await page.getByText("Reminders: game day.").waitFor();
    assert.equal(state.actions.at(-1).reminders, "gameday");
    const gameDay = page.getByRole("radio", { name: /^Game day/ });
    assert.ok(await gameDay.isChecked());
    assert.ok(
      await gameDay.evaluate((node) => node === document.activeElement),
    );
    // The longest label can use its own line without splitting the word.
    await setTextScale(page, 200);
    await page.evaluate(() => document.fonts.ready);
    const scorekeeper = page.getByRole("switch", { name: "Scorekeeper" });
    await scorekeeper.scrollIntoViewIfNeeded();
    assert.ok(
      await scorekeeper.evaluate((control) => {
        const label = control.labels[0];
        const range = document.createRange();
        range.selectNodeContents(label);
        const box = control.getBoundingClientRect();
        return (
          range.getClientRects().length === 1 &&
          box.right <= innerWidth &&
          box.height >= 44
        );
      }),
    );
    await noOverflow(page, "settings at 200%");
    await context.close();
  }
  {
    const { page, context } = await open(
      browser,
      origin,
      390,
      me({ personId: null, registered: false, teams: [] }),
    );
    await page.goto(playerUrl(origin, "/settings"), {
      waitUntil: "domcontentloaded",
    });
    await page.getByText("No profile yet.").waitFor();
    const link = page.getByRole("link", { name: "Open my profile" });
    assert.equal(
      new URL(await link.getAttribute("href"), origin).href,
      playerUrl(origin, "/profile"),
    );
    await context.close();
  }

  // Writes, from the phone.
  const { page, state, context, saved } = await open(
    browser,
    origin,
    390,
    me(),
    (body) => body.action === "phone-save" && body.phone === "(206) 555-0000",
  );
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(playerUrl(origin, "/settings"), {
    waitUntil: "domcontentloaded",
  });
  const phone = page.getByRole("textbox", { name: "Phone" });
  await button(page, "Edit phone number").click();
  await phone.waitFor();
  assert.equal(await phone.inputValue(), "(206) 555-0199", "saved number");
  assert.equal(
    await page.getByText("A Captain saved it").count(),
    0,
    "no role line for my own number",
  );
  await button(page.getByRole("dialog"), "Cancel").click();
  assert.equal(await phone.count(), 0);
  assert.equal(state.actions.length, 0);
  assert.equal(
    await page.getByRole("radio", { name: /^All/ }).isChecked(),
    true,
    "reminders start on the saved level",
  );
  const actionUrl = `${origin}/api/player/action*`;
  const center = page.getByRole("switch", { name: "Center", exact: true });
  const wing = page.getByRole("switch", { name: "Wing", exact: true });
  assert.equal(await center.isChecked(), true);
  assert.equal(await wing.isChecked(), false);

  // All positions share one save. Keep its opener focused and block further edits.
  const positionsReceived = Promise.withResolvers();
  const releasePositions = Promise.withResolvers();
  await page.route(
    actionUrl,
    async (route) => {
      positionsReceived.resolve();
      await releasePositions.promise;
      await route.fallback();
    },
    { times: 1 },
  );
  await wing.press("Space");
  await positionsReceived.promise;
  try {
    assert.equal(await wing.getAttribute("aria-busy"), "true");
    assert.equal(await wing.isDisabled(), true);
    assert.equal(await center.isDisabled(), true);
    await page.keyboard.press("Space");
    assert.equal(await wing.isChecked(), true);
    assert.ok(await wing.evaluate((node) => node === document.activeElement));
  } finally {
    releasePositions.resolve();
  }
  await page
    .getByText(/Sub at/)
    .first()
    .waitFor();
  assert.equal(state.actions.length, 1);
  assert.deepEqual(state.actions.at(-1).subPositions, ["C", "W", "D"]);
  assert.ok(await wing.evaluate((node) => node === document.activeElement));
  assert.ok(await center.isEnabled());
  await button(page, "Edit phone number").click();
  const save = button(page, "Save");
  const clear = page.getByRole("button", { name: "Clear" });

  // The number formats as it is typed; Save waits for a whole number.
  await phone.fill("2065550142");
  assert.equal(await phone.inputValue(), "(206) 555-0142");
  await phone.fill("1 206 555 0142");
  assert.equal(await phone.inputValue(), "(206) 555-0142");
  await phone.fill("20655");
  assert.equal(await save.isDisabled(), true);
  await phone.blur();
  await page.getByText(/Enter 10 digits/).waitFor();
  assert.equal(await phone.getAttribute("aria-invalid"), "true");
  assert.equal(await clear.isDisabled(), false);
  await phone.fill("2065550142");
  assert.equal(await phone.getAttribute("aria-invalid"), null);
  await save.click();
  await page.getByText("Phone saved.").waitFor();
  const phoneWrite = state.actions.find((a) => a.action === "phone-save");
  assert.equal(phoneWrite.phone, "(206) 555-0142");
  assert.match(phoneWrite.requestId, /^[0-9a-f-]{36}$/);
  await phone.waitFor({ state: "hidden" });
  assert.equal(await phone.count(), 0);
  await button(page, "Edit phone number").click();
  assert.equal(await phone.inputValue(), "(206) 555-0142");
  assert.equal(await save.isDisabled(), true);

  // A refused number says why under the field and keeps what was typed.
  await phone.fill("2065550000");
  await save.click();
  await page
    .locator(".field-error")
    .getByText("Enter a valid phone number.")
    .waitFor();
  assert.equal(await phone.inputValue(), "(206) 555-0000");

  // Clear sends an empty number and empties the field.
  await clear.click();
  const confirm = page.getByRole("dialog", { name: "Clear phone number?" });
  await button(confirm, "Cancel").click();
  assert.equal(await phone.inputValue(), "(206) 555-0000");
  assert.notEqual(state.actions.at(-1).phone, "");
  await clear.click();
  await confirm.getByText("Only you can add a number again.").waitFor();
  await page.keyboard.press("Escape");
  await confirm.waitFor({ state: "hidden" });
  assert.equal(await phone.inputValue(), "(206) 555-0000");
  assert.notEqual(state.actions.at(-1).phone, "");
  await clear.click();
  await button(confirm, "Clear").click();
  await page.getByText("Phone cleared.").waitFor();
  await page.getByText("Nobody can add one for you.").waitFor();
  assert.equal(state.actions.at(-1).phone, "");
  await button(page, "Add phone number").click();
  assert.equal(await phone.inputValue(), "");

  // A gateway failure is also ambiguous. Editing the form starts a different write.
  const phoneAttempts = [];
  const unavailable = (route) => {
    phoneAttempts.push(route.request().postDataJSON());
    return route.fulfill({ status: 503, json: { error: "Please retry." } });
  };
  await page.route(actionUrl, unavailable);
  for (const digits of ["2065550141", "2065550141", "2065550142"]) {
    await phone.fill(digits);
    const posted = actionDone(page, (body) => body.action === "phone-save");
    await save.click();
    await posted;
  }
  await page.unroute(actionUrl, unavailable);
  assert.equal(phoneAttempts[0].requestId, phoneAttempts[1].requestId);
  assert.notEqual(phoneAttempts[1].requestId, phoneAttempts[2].requestId);

  await button(page.getByRole("dialog"), "Cancel").click();

  // The Test DM queues one DM and says so.
  const testDm = page.getByRole("button", { name: "Test DM", exact: true });
  await testDm.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${output}/settings-test-dm-390.png` });
  // The server accepted the first press, but the connection dropped before the receipt.
  const receipts = new Set();
  const requests = [];
  const sendDm = async (route) => {
    const body = route.request().postDataJSON();
    if (body.action !== "test-dm") return route.fallback();
    requests.push(body.requestId);
    receipts.add(body.requestId);
    if (requests.length === 1) return route.abort("connectionreset");
    if (requests.length === 2) saved.testDmAvailableAt = PINNED_NOW + 60;
    else delete saved.testDmAvailableAt;
    return route.fulfill({ json: { sent: true } });
  };
  await page.route(actionUrl, sendDm);
  await testDm.click();
  await page
    .getByText("Couldn’t save that.", { exact: true })
    .first()
    .waitFor();
  const sent = actionDone(page, (body) => body.action === "test-dm");
  await testDm.click();
  await sent;
  await page.getByText("Test DM sent", { exact: true }).waitFor();
  assert.match(requests[0], /^[0-9a-f-]{36}$/);
  assert.equal(receipts.size, 1, "the retry replays the accepted test DM");
  await page.getByText(/Test DM sent a moment ago\./).waitFor();
  assert.ok(await testDm.isDisabled());
  await page.clock.fastForward(61000);
  await page
    .getByText(/Test DM sent a moment ago\./)
    .waitFor({ state: "hidden" });
  const another = actionDone(page, (body) => body.action === "test-dm");
  await testDm.click();
  await another;
  assert.equal(
    receipts.size,
    2,
    "a new press after the receipt sends a new DM",
  );
  await page.unroute(actionUrl, sendDm);
  // A successful press stays locked through the next settings read.
  await testDm.and(page.locator(":enabled")).waitFor();
  assert.equal(await testDm.isDisabled(), false, "ready for another press");

  // The rink shows both possible wings until a specific first choice is made.
  const spots = () =>
    page
      .locator(".settings .line-diagram [data-active]")
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("data-place")).sort(),
      );
  assert.deepEqual(await spots(), ["LW", "RW"]);

  // A rank swap and a role change each require their own explicit save.
  await button(page, "Edit positions").click();
  await selectRank(page, "Center", "1st");
  await page.getByText("Use each rank once").waitFor();
  assert.ok(await save.isDisabled());
  await selectRank(page, "Wing", "2nd");
  assert.equal(state.actions.filter((a) => a.positions).length, 0);
  await save.click();
  await page.getByText("Center first.").waitFor();
  assert.deepEqual(await spots(), ["C"]);
  const ranked = state.actions.find((a) => a.positions);
  assert.deepEqual(ranked.positions, { kind: "skater", C: 1, W: 2, D: 3 });
  await button(page, "Edit positions").click();
  await button(page.getByRole("dialog"), "Goalie").click();
  assert.equal(await page.getByRole("dialog").getByRole("combobox").count(), 0);
  assert.equal(state.actions.filter((a) => a.positions).length, 1);
  await save.click();
  await page.getByText("Goalie first.").waitFor();
  assert.deepEqual(state.actions.at(-1).positions, { kind: "goalie" });
  assert.deepEqual(await spots(), ["G"]);
  assert.equal(
    await page.getByRole("button", { name: /Move .* up/ }).count(),
    0,
  );

  // Hold the first change while another switch on the same team saves independently.
  const pucks = page.getByRole("switch", { name: "Pucks" }).first();
  assert.equal(await pucks.isChecked(), false);
  const received = Promise.withResolvers();
  const release = Promise.withResolvers();
  const hold = async (route) => {
    if (route.request().postDataJSON().duty !== "pucks")
      return route.fallback();
    received.resolve();
    await release.promise;
    await route.fallback();
  };
  await page.route(actionUrl, hold);
  await pucks.click();
  await received.promise;
  try {
    assert.equal(
      await pucks.isChecked(),
      true,
      "the pending choice is visible",
    );
    assert.equal(await pucks.isDisabled(), true);
    assert.equal(await pucks.getAttribute("aria-busy"), "true");
    assert.ok(await pucks.evaluate((node) => node === document.activeElement));
    const beer = page.getByRole("switch", { name: "Beer" }).first();
    await beer.click();
    await page.getByText("Blue Team · Beer off.", { exact: true }).waitFor();
    assert.equal(await beer.isChecked(), false);
    assert.equal(
      await pucks.isChecked(),
      true,
      "the other read preserves the pending pick",
    );
  } finally {
    release.resolve();
  }
  await page.getByText(/Pucks on\./).waitFor();
  const duty = state.actions.at(-1);
  await page.unroute(actionUrl, hold);
  assert.equal(duty.action, "duty-opt-in");
  assert.equal(duty.teamId, "t1");
  assert.equal(duty.duty, "pucks");
  assert.equal(duty.on, true);
  assert.equal(await pucks.isChecked(), true);
  assert.equal(
    await page.getByRole("switch", { name: "Beer" }).first().isChecked(),
    false,
  );

  await dutyTeam(page).click();
  await page.getByRole("option", { name: "Purple Team" }).click();
  assert.equal(await pucks.isChecked(), false);
  await pucks.click();
  await page.waitForFunction(
    () =>
      !document.querySelector(
        'input[role="switch"]:is(:disabled, [aria-disabled="true"])',
      ),
  );
  assert.equal(state.actions.at(-1).teamId, "t2");

  // Reminders and sub requests say what they bring and write one value.
  await page.getByRole("heading", { name: "Discord reminders" }).waitFor();
  await page.getByText("Game day", { exact: true }).click();
  await page.getByText("Reminders: game day.").waitFor();
  assert.equal(state.actions.at(-1).reminders, "gameday");
  await page.getByText("My teams", { exact: true }).click();
  await page.getByText("Sub requests: my teams.").waitFor();
  assert.equal(state.actions.at(-1).subRequests, "teams");

  await page.getByText("Off", { exact: true }).click();
  await page.getByText("Sub requests: off.").waitFor();
  assert.equal(
    await page.getByRole("heading", { name: "Sub positions" }).count(),
    0,
  );

  // A failed write restores the control.
  await dutyTeam(page).getByText("Purple Team").waitFor();
  await page.route(`${origin}/api/player/action*`, (route) =>
    route.fulfill({ status: 400, json: { error: "Couldn’t save that." } }),
  );
  await page.getByRole("switch", { name: "Snacks" }).first().click();
  await page.getByText("Couldn’t save that.").first().waitFor();
  await page.waitForFunction(
    () =>
      !document.querySelector(
        'input[role="switch"]:is(:disabled, [aria-disabled="true"])',
      ) &&
      ![...document.querySelectorAll('input[role="switch"]')].some(
        (i) => i.closest("li")?.textContent === "Snacks" && i.checked,
      ),
  );
  assert.deepEqual(errors, []);
  await context.close();
}

async function emptyPreferences(browser, origin) {
  const { page, context, state } = await open(
    browser,
    origin,
    390,
    me({
      positions: [],
      ranking: null,
      prefs: { subRequests: "teams", subPositions: [], reminders: "all" },
    }),
  );
  try {
    await page.goto(`${playerUrl(origin, "/settings")}&team=t2`);
    await dutyTeam(page).getByText("Purple Team").waitFor();
    await button(page, "Edit positions").click();
    const dialog = page.getByRole("dialog", { name: "Positions" });
    await dialog.waitFor();
    assert.equal(await dialog.locator(".field-error").count(), 0);
    assert.ok(await button(dialog, "Save").isDisabled());
    await button(dialog, "Cancel").click();

    const position = (name) => page.getByRole("switch", { name, exact: true });
    for (const name of ["Center", "Wing", "Defense", "Goalie"])
      assert.ok(await position(name).isChecked());
    assert.equal(state.actions.length, 0);
    for (const [name, expected] of [
      ["Goalie", ["C", "W", "D"]],
      ["Defense", ["C", "W"]],
      ["Wing", ["C"]],
    ]) {
      await position(name).click();
      await position(name)
        .and(page.locator(':enabled:not([aria-disabled="true"])'))
        .waitFor();
      assert.deepEqual(state.actions.at(-1).subPositions, expected);
    }
    assert.ok(await position("Center").isDisabled());
    await page.getByText("Choose Off to stop requests.").waitFor();
    // At the end of the list a toast can obscure the Goalie switch.
    const goalie = position("Goalie");
    await goalie.scrollIntoViewIfNeeded();
    assert.ok(
      await goalie.evaluate((node) => {
        const r = node.getBoundingClientRect();
        const hit = document.elementFromPoint(
          r.left + r.width / 2,
          r.top + r.height / 2,
        );
        return node === hit || hit?.closest("label")?.control === node;
      }),
    );
    await page.getByText("Off", { exact: true }).click();
    await page.getByText("Sub requests: off.").waitFor();
    assert.equal(await position("Center").count(), 0);
    assert.equal(state.actions.length, 4);
    assert.equal(state.actions.at(-1).subRequests, "off");
    await page.getByRole("link", { name: "Calendar", exact: true }).click();
    await page
      .getByRole("heading", { name: "Calendar", exact: true })
      .waitFor();
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await dutyTeam(page).getByText("Purple Team").waitFor();
  } finally {
    await context.close();
  }
}

async function exactRanks(browser, origin, output) {
  for (const precise of [true, false]) {
    const payload = me({
      positions: ["W", "C"],
      ...(precise ? { ranking: { W: 1, C: 3, D: null } } : {}),
      teams: [],
      prefs: undefined,
    });
    const { page, state, context } = await open(browser, origin, 390, payload);
    try {
      await page.goto(playerUrl(origin, "/settings"));
      const summary = positionsRow(page);
      await summary.waitFor();
      assert.equal(
        await page.getByRole("heading", { name: "Discord reminders" }).count(),
        0,
      );
      assert.equal(
        await page.getByRole("heading", { name: "Duties" }).count(),
        0,
      );
      assert.equal(
        await summary.locator(".list-row__meta").textContent(),
        precise ? "Wing 1st · Center 3rd" : "Wing 1st · Center 2nd",
      );
      await button(page, "Edit positions").click();
      const dialog = page.getByRole("dialog", { name: "Positions" });
      await dialog
        .getByRole("combobox", { name: "Defense" })
        .getByText("No")
        .waitFor();
      const save = button(dialog, "Save");
      assert.ok(await save.isDisabled());
      await selectRank(page, "Wing", "No");
      await dialog.getByText("Pick a 1st choice").waitFor();
      assert.ok(await save.isDisabled());
      await button(dialog, "Goalie").click();
      await button(dialog, "Skater").click();
      await dialog.getByText("Pick a 1st choice").waitFor();
      await button(dialog, "Cancel").click();
      assert.equal(state.actions.length, 0);
      await button(page, "Edit positions").click();
      await selectRank(page, "Center", precise ? "2nd" : "3rd");
      await page.screenshot({
        path: `${output}/rank-gap-${precise ? "exact" : "legacy"}.png`,
      });
      await save.click();
      await dialog.waitFor({ state: "hidden" });
      assert.deepEqual(
        state.actions.map((a) => a.positions),
        [{ kind: "skater", C: precise ? 2 : 3, W: 1, D: null }],
      );
      assert.equal(
        await summary.locator(".list-row__meta").textContent(),
        precise ? "Wing 1st · Center 2nd" : "Wing 1st · Center 3rd",
      );
    } finally {
      await context.close();
    }
  }
}
