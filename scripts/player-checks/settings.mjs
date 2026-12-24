import assert from "node:assert/strict";
import { toPlace } from "../account-controls.mjs";
import { fixtureMedia } from "../browser-media.mjs";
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
const dutyTeam = (page) => page.getByRole("radiogroup", { name: "Team" });
const sheet = (page) => page.getByRole("dialog", { name: "Settings" });
const heading = (scope, name) =>
  scope.getByRole("heading", { name, exact: true });
/** One choice of a row of choices. */
const choice = (scope, group, name) =>
  scope
    .getByRole("radiogroup", { name: group, exact: true })
    .getByRole("radio", { name, exact: true });
const pick = (scope, group, name) => choice(scope, group, name).click();
const phoneField = (page) =>
  page.getByRole("textbox", { name: "Phone number" });
const inView = (target) =>
  target.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const hit = document.elementFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    );
    return box.top >= 0 && box.bottom <= innerHeight && node.contains(hit);
  });

async function checkSections(page, payload) {
  // App, player and messaging controls share a single sheet.
  const titles = ["Sub requests", "Discord reminders", "Duties", "Positions"];
  for (const title of titles) await heading(page, title).waitFor();
  for (const label of ["App", "Player", "Messages"])
    assert.equal(await button(page, label).count(), 0);
  assert.equal(await dutyTeam(page).count(), payload.teams.length > 1 ? 1 : 0);
  // The sheet lists its own parts, and each entry takes the focus there.
  const index = page.getByRole("navigation", { name: "Settings", exact: true });
  const names = [
    "Sub requests",
    "Reminders",
    "Duties",
    "Positions",
    "Phone",
    "More",
  ];
  assert.deepEqual(await index.getByRole("button").allTextContents(), names);
  for (const name of ["More", "Sub requests"]) {
    await button(index, name).press("Enter");
    await page
      .getByRole("region", { name })
      .and(page.locator(":focus"))
      .waitFor();
  }
  const more = page.getByRole("list", { name: "More" });
  await more.getByRole("link", { name: "Credits" }).waitFor();
  await more.getByRole("link", { name: "Report" }).waitFor();
  await more.getByRole("link", { name: "Sign-in and account" }).waitFor();
}

async function responsiveSections(browser, origin) {
  const data = me();
  data.prefs.subRequests = "off";
  const { page, context, state } = await open(browser, origin, 820, data);
  try {
    // A link lands on the part it names, at every width.
    for (const [width, height] of [
      [820, 1180],
      [980, 420],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      for (const [tab, title] of [
        ["subs", "Sub requests"],
        ["discord-reminders", "Discord reminders"],
        ["duties", "Duties"],
        ["player", "Positions"],
      ]) {
        await page.goto(`${playerUrl(origin, "/settings")}&tab=${tab}`);
        await heading(page, title).waitFor();
        await page.evaluate(() => document.fonts.ready);
        await settled(page);
        assert.ok(
          await inView(heading(page, title)),
          `${title} is in view at ${width}`,
        );
      }
    }
    // A view inside the sheet leads back to it, and Escape leads to Next.
    const credits = page.getByRole("link", { name: "Credits" });
    await credits.press("Enter");
    const inner = page.getByRole("dialog", { name: "Credits" });
    await inner.waitFor();
    await button(inner, "Settings").press("Enter");
    await sheet(page).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("tab"), null);
    await page.keyboard.press("Escape");
    await sheet(page).waitFor({ state: "hidden" });
    assert.ok(!new URL(page.url()).pathname.endsWith("/settings"));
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
      // A direct invitation brings the request choices into view at all widths.
      const requests = heading(page, "Sub requests");
      await requests.waitFor();
      await page.evaluate(() => document.fonts.ready);
      await settled(page);
      assert.ok(await inView(requests), "The target is in view, uncovered");
      const row = page.getByRole("button", { name: "Available to sub" });
      const value = page
        .getByRole("list", { name: "Available to sub" })
        .getByRole("listitem");
      await value.getByText("Off", { exact: true }).waitFor();
      assert.equal(state.actions.length, 0, "a link cannot grant availability");
      // The switch itself is in the account center, which the row opens.
      await row.press("Enter");
      const signal = page.getByRole("switch", { name: "Available to sub" });
      await signal.waitFor();
      assert.equal(await signal.isChecked(), false);
      await context.setOffline(true);
      await signal.press("Space");
      await page.getByText("Turns on when connected").waitFor();
      assert.equal(state.actions.length, 0);
      await button(page, "Cancel").click();
      await signal.press("Space");
      await page.getByText("Turns on when connected").waitFor();
      await context.setOffline(false);
      await page
        .getByRole("switch", { name: "Available to sub", checked: true })
        .waitFor();
      await page.getByText("Turns on when connected").waitFor({
        state: "hidden",
      });
      assert.deepEqual(
        state.actions.map((a) => a.subWindow),
        [{ until: PINNED_NOW + 10 * 3600, expectedVersion: 0 }],
      );
      await noOverflow(page, "sub availability");
      await settled(page);
      await page.screenshot({
        path: `${output}/sub-availability-${width}.png`,
      });
      await signal.press("Space");
      await signal.and(page.locator(":not(:checked)")).waitFor();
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
      await phoneField(page).waitFor();
      assert.equal(
        await phoneField(page).inputValue(),
        payload.phone ? "(206) 555-0199" : "",
      );
      // Who sees the number is said beside it.
      await page
        .getByText(/Your Captains, Alternates and managers see it\./)
        .waitFor();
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
        "A Captain saved it. Your Captains, Alternates and managers see it.",
      ],
      [
        "refused",
        me({ phone: null, phoneSource: { by: null, refused: true } }),
        "Nobody but you can add one again. Your Captains, Alternates and managers see it.",
      ],
    ]) {
      const { page, context } = await open(browser, origin, width, payload);
      await page.goto(playerUrl(origin, "/settings"), {
        waitUntil: "domcontentloaded",
      });
      await phoneField(page).waitFor();
      assert.equal(
        await phoneField(page).inputValue(),
        payload.phone ? "(206) 555-0199" : "",
      );
      await page.getByText(line, { exact: true }).waitFor();
      // Who sees the number is said beside it.
      await page
        .getByText(/Your Captains, Alternates and managers see it\./)
        .waitFor();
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
        await page
          .getByRole("button", { name: /try again/i })
          .first()
          .waitFor();
      else await page.locator(".stride-settings").getByRole("status").waitFor();
      await noOverflow(page, `settings ${kind} ${width}`);
      await page.screenshot({
        path: `${output}/settings-${kind}-${width}.png`,
        fullPage: true,
      });
      if (kind === "loading") {
        pending.resolve();
        await heading(page, "Positions").waitFor();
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
    const all = choice(page, "Discord reminders", "Everything");
    await all.waitFor();
    await setTextScale(page, 150);
    await settled(page);
    await noOverflow(page, "settings at 150%");
    await page.screenshot({ path: `${output}/settings-large-320.png` });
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
    await page.getByText("Reminders: your night.").waitFor();
    assert.equal(state.actions.at(-1).reminders, "gameday");
    const gameDay = choice(page, "Discord reminders", "Your night");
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
    await heading(page, "No profile yet").waitFor();
    const link = page.getByRole("link", { name: "Open my profile" });
    // It opens beside the page one is on, in place of the settings.
    const to = new URL(await link.getAttribute("href"), origin);
    assert.equal(to.pathname, new URL(page.url()).pathname);
    assert.equal(to.searchParams.get("side"), "profile");
    await link.click();
    await page.getByRole("dialog", { name: "Register" }).waitFor();
    assert.equal(new URL(page.url()).pathname, to.pathname);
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
  const phone = phoneField(page);
  const save = button(page, "Save");
  const clear = button(page, "Clear");
  await phone.waitFor();
  assert.equal(await phone.inputValue(), "(206) 555-0199", "saved number");
  assert.equal(
    await page.getByText("A Captain saved it").count(),
    0,
    "no role line for my own number",
  );
  assert.equal(state.actions.length, 0);
  assert.equal(
    await choice(page, "Discord reminders", "Everything").isChecked(),
    true,
    "reminders start on the saved level",
  );
  const actionUrl = `${origin}/api/player/action*`;
  const center = page.getByRole("switch", { name: "Center", exact: true });
  const wing = page.getByRole("switch", { name: "Wing", exact: true });
  assert.equal(await center.isChecked(), true);
  assert.equal(await wing.isChecked(), false);

  // A position shows its new answer while it saves, and keeps the focus.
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

  // The number formats as it is typed; only a whole number is sent.
  await phone.fill("2065550142");
  assert.equal(await phone.inputValue(), "(206) 555-0142");
  await phone.fill("1 206 555 0142");
  assert.equal(await phone.inputValue(), "(206) 555-0142");
  await phone.fill("20655");
  await save.click();
  await page.getByText(/Enter 10 digits/).waitFor();
  assert.equal(await phone.getAttribute("aria-invalid"), "true");
  assert.equal(state.actions.length, 1);
  await phone.fill("2065550142");
  assert.equal(await phone.getAttribute("aria-invalid"), null);
  // A typed number is not dropped without asking.
  await page.keyboard.press("Escape");
  const discard = page.getByRole("dialog", { name: "Discard changes?" });
  await discard.waitFor();
  await button(discard, "Cancel").click();
  assert.equal(await phone.inputValue(), "(206) 555-0142");
  await save.click();
  await page.getByText("Number saved").first().waitFor();
  const phoneWrite = state.actions.find((a) => a.action === "phone-save");
  assert.equal(phoneWrite.phone, "(206) 555-0142");
  assert.match(phoneWrite.requestId, /^[0-9a-f-]{36}$/);
  assert.equal(await phone.inputValue(), "(206) 555-0142");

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
  const confirm = page.getByRole("dialog", {
    name: "Clear phone number?",
  });
  await confirm.getByText("Only you can add a number again.").waitFor();
  await button(confirm, "Keep number").click();
  await confirm.waitFor({ state: "hidden" });
  assert.notEqual(state.actions.at(-1).phone, "");
  await clear.click();
  await confirm.waitFor();
  await page.keyboard.press("Escape");
  await confirm.waitFor({ state: "hidden" });
  await sheet(page).waitFor();
  assert.notEqual(state.actions.at(-1).phone, "");
  await clear.click();
  await button(confirm, "Clear").click();
  await page.getByText("Your phone number is deleted").first().waitFor();
  await page.getByText(/Nobody but you can add one again\./).waitFor();
  assert.equal(state.actions.at(-1).phone, "");
  assert.equal(await phone.inputValue(), "");
  await phone.and(page.locator(":focus")).waitFor();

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

  await phone.fill("");

  // The Test DM queues one DM and says so.
  const testDm = page.getByRole("button", {
    name: "Send me a test DM",
    exact: true,
  });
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

  // A taken rank is swapped, so each is used once; a goalie has none.
  const ranked = (position, name) => choice(page, position, name).isChecked();
  await pick(page, "Center", "1st");
  await page.getByText("Positions saved").waitFor({ state: "attached" });
  await choice(page, "Wing", "2nd")
    .and(page.locator(":checked"))
    .waitFor({ state: "attached" });
  assert.ok(await ranked("Center", "1st"));
  assert.deepEqual(state.actions.findLast((a) => a.positions).positions, {
    kind: "skater",
    C: 1,
    W: 2,
    D: 3,
  });
  const goalieSaved = actionDone(page, (body) => body.positions);
  await pick(page, "You play", "Goalie");
  await goalieSaved;
  await page
    .getByRole("radiogroup", { name: "Center", exact: true })
    .waitFor({ state: "hidden" });
  assert.deepEqual(state.actions.at(-1).positions, { kind: "goalie" });
  const skaterSaved = actionDone(page, (body) => body.positions);
  await pick(page, "You play", "Skater");
  await skaterSaved;
  assert.deepEqual(state.actions.at(-1).positions, {
    kind: "skater",
    C: 1,
    W: 2,
    D: 3,
  });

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
    await page.getByText("Blue Team, Beer off.", { exact: true }).waitFor();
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

  await pick(page, "Team", "Purple Team");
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
  await pick(page, "Discord reminders", "Your night");
  await page.getByText("Reminders: your night.").waitFor({ state: "attached" });
  assert.equal(state.actions.at(-1).reminders, "gameday");
  await pick(page, "Sub requests", "My teams");
  await page
    .getByText("Sub requests: my teams.")
    .waitFor({ state: "attached" });
  assert.equal(state.actions.at(-1).subRequests, "teams");
  await page.getByText("Only teams that list you as a sub").waitFor();

  const top = () =>
    heading(page, "Sub requests").evaluate(
      (node) => node.getBoundingClientRect().top,
    );
  // In view first, so the press itself scrolls nothing.
  await choice(page, "Sub requests", "Off").scrollIntoViewIfNeeded();
  const before = await top();
  await pick(page, "Sub requests", "Off");
  await page.getByText("Sub requests: off.").waitFor({ state: "attached" });
  await heading(page, "Sub positions").waitFor({ state: "hidden" });
  await settled(page);
  assert.equal(await top(), before, "nothing above the fold moves");
  assert.equal(
    await page.getByRole("button", { name: "Available to sub" }).count(),
    0,
  );
  // Nothing folded away is reached by Tab.
  await choice(page, "Sub requests", "Off").focus();
  await page.keyboard.press("Tab");
  assert.equal(
    await page.evaluate(
      () => document.activeElement.closest("[data-part]")?.dataset.part,
    ),
    "reminders",
  );

  // A failed write restores the control.
  assert.ok(await choice(page, "Team", "Purple Team").isChecked());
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
    const team = choice(page, "Team", "Purple Team");
    await team.and(page.locator(":checked")).waitFor({ state: "attached" });
    // No rank is made up for a person who chose none.
    for (const name of ["Center", "Wing", "Defense"])
      assert.ok(await choice(page, name, "No").isChecked());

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
    // The last position stays on, and pressing it says what to do instead.
    await position("Center").click();
    await page.getByText("Turn sub requests off instead").first().waitFor();
    assert.ok(await position("Center").isChecked());
    assert.equal(state.actions.length, 3);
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
    await pick(page, "Sub requests", "Off");
    await page.getByText("Sub requests: off.").waitFor({ state: "attached" });
    await position("Center").waitFor({ state: "hidden" });
    assert.equal(state.actions.length, 4);
    assert.equal(state.actions.at(-1).subRequests, "off");
    // The chosen team is still chosen after the sheet is closed and opened.
    await page.keyboard.press("Escape");
    await sheet(page).waitFor({ state: "hidden" });
    await toPlace(page, "All settings");
    await team.and(page.locator(":checked")).waitFor({ state: "attached" });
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
      await heading(page, "Positions").waitFor();
      assert.equal(await heading(page, "Discord reminders").count(), 0);
      assert.equal(await heading(page, "Duties").count(), 0);
      const is = async (position, rank) =>
        assert.ok(
          await choice(page, position, rank).isChecked(),
          `${position} ${rank}`,
        );
      // A position left out is never added.
      await is("Wing", "1st");
      await is("Center", precise ? "3rd" : "2nd");
      await is("Defense", "No");
      await pick(page, "Wing", "No");
      await page.getByText("Pick a 1st choice").waitFor();
      await pick(page, "You play", "Goalie");
      assert.equal(state.actions.at(-1).positions.kind, "goalie");
      await pick(page, "You play", "Skater");
      await page.getByText("Pick a 1st choice").waitFor();
      assert.equal(state.actions.length, 1, "no order without a 1st choice");
      const saved = actionDone(page, (body) => body.positions);
      await pick(page, "Wing", "1st");
      await saved;
      await pick(page, "Center", precise ? "2nd" : "3rd");
      await page.getByText("Positions saved").waitFor({ state: "attached" });
      await page.screenshot({
        path: `${output}/rank-gap-${precise ? "exact" : "legacy"}.png`,
      });
      assert.deepEqual(state.actions.at(-1).positions, {
        kind: "skater",
        C: precise ? 2 : 3,
        W: 1,
        D: null,
      });
    } finally {
      await context.close();
    }
  }
}
