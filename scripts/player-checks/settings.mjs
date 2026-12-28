import assert from "node:assert/strict";
import { toPlace } from "../account-controls.mjs";
import { fixtureMedia } from "../browser-media.mjs";
import { asSaid } from "../said.mjs";
import {
  actionDone,
  guildId,
  mePayload,
  mockPlayer,
  openGroup,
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

/** Positions and the number are on My profile; their old address leads there. */
const toProfile = async (page, origin, group) => {
  await page.goto(`${playerUrl(origin, "/settings")}&tab=player`, {
    waitUntil: "domcontentloaded",
  });
  await openGroup(page, group);
};
const toSettings = (page, origin) =>
  page.goto(playerUrl(origin, "/settings"), { waitUntil: "domcontentloaded" });
/** One of the panels that Settings lists, opened by its own address. */
const toPanel = (page, origin, side) =>
  page.goto(`${playerUrl(origin, "")}&side=${side}`, {
    waitUntil: "domcontentloaded",
  });
const panel = (page, name) => page.getByRole("dialog", { name, exact: true });

async function checkSections(page, payload) {
  // Settings is only the list; nothing is set in it.
  const rows = page.locator(".stride-settings");
  for (const name of [
    /^Sub requests/,
    /^Discord reminders/,
    /^Duties/,
    /^Credits/,
    /^Blocked people/,
    "Report a person or content",
    "Account",
  ])
    await rows.getByRole("link", { name }).waitFor();
  await rows.getByText("Any team", { exact: true }).waitFor();
  const on = payload.dutyOptIns.flatMap((row) => row.duties).length;
  await rows.getByText(`${on} on`, { exact: true }).waitFor();
  for (const label of ["App", "Player", "Messages"])
    assert.equal(await button(page, label).count(), 0);
  assert.equal(await rows.getByRole("link", { name: "My profile" }).count(), 0);
  assert.equal(await rows.locator("input").count(), 0);
  assert.equal(await dutyTeam(page).count(), 0);
  // A phone shows the whole list at once, when the sheet has come up.
  await settled(page);
  assert.ok(await inView(rows.getByRole("link").last()), "the list fits");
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
      ]) {
        await page.goto(`${playerUrl(origin, "/settings")}&tab=${tab}`);
        await panel(page, title).waitFor();
        await page.evaluate(() => document.fonts.ready);
        await settled(page);
        assert.ok(
          await inView(heading(page, title)),
          `${title} is in view at ${width}`,
        );
        // It is a panel of its own, with nothing of the others and no way to a list it did not
        // come from.
        assert.equal(
          await panel(page, title).getByRole("heading", { level: 2 }).count(),
          1,
        );
        assert.equal(await sheet(page).count(), 0);
        assert.equal(await button(page, "Back to Settings").count(), 0);
      }
    }
    // Each row opens its panel; the way back leads to the row it was opened by.
    await toSettings(page, origin);
    for (const [name, title] of [
      [/^Sub requests/, "Sub requests"],
      [/^Discord reminders/, "Discord reminders"],
      [/^Duties/, "Duties"],
      [/^Credits/, "Credits"],
      [/^Blocked people/, "Blocked people"],
    ]) {
      const row = sheet(page).getByRole("link", { name });
      await row.press("Enter");
      const inner = panel(page, title);
      await inner.waitFor();
      // The way back is the first thing to reach.
      const back = button(inner, "Back to Settings");
      await settled(page);
      // The sheet reclaims focus as the row leaves. The panel gives it
      // back on the next frame. Enter must go to the actual focus target.
      await page.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          ),
      );
      await back.and(page.locator(":focus")).waitFor();
      await page.keyboard.press("Enter");
      await sheet(page).waitFor();
      await row.and(page.locator(":focus")).waitFor();
    }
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
      const signal = page.getByRole("switch", { name: "Available to sub" });
      await signal.waitFor();
      assert.equal(await signal.isChecked(), false);
      assert.equal(state.actions.length, 0, "a link cannot grant availability");
      await context.setOffline(true);
      await signal.press("Space");
      await page.getByText("Turns on when connected").waitFor();
      assert.equal(state.actions.length, 0);
      // Pressed again it is as it was, with nothing left to send.
      await signal.press("Space");
      await page.getByText(/^Turns (on|off) when connected$/).waitFor({
        state: "detached",
      });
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
      await toProfile(page, origin, "Phone");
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
      await toSettings(page, origin);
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
      await toProfile(page, origin, "Phone");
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
      await noOverflow(page, `profile ${name} ${width}`);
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
        await page
          .locator(".stride-settings")
          .getByRole("link", { name: /^Duties/ })
          .waitFor();
      }
      await context.close();
    }
  }

  // Large text, native radio navigation and thumb-sized switches.
  {
    const { page, context, state } = await open(browser, origin, 320, me());
    await toSettings(page, origin);
    await sheet(page)
      .getByRole("link", { name: /^Duties/ })
      .waitFor();
    await setTextScale(page, 200);
    await settled(page);
    await noOverflow(page, "the list at 200%");
    await toPanel(page, origin, "reminders");
    const all = choice(page, "Discord reminders", "Everything");
    await all.waitFor();
    await setTextScale(page, 150);
    await settled(page);
    await noOverflow(page, "settings at 150%");
    await page.screenshot({ path: `${output}/settings-large-320.png` });
    await all.focus();
    await page.keyboard.press("ArrowDown");
    await page.getByText(asSaid("Reminders: your night.")).waitFor();
    assert.equal(state.actions.at(-1).reminders, "gameday");
    const gameDay = choice(page, "Discord reminders", "Your night");
    assert.ok(await gameDay.isChecked());
    assert.ok(
      await gameDay.evaluate((node) => node === document.activeElement),
    );
    await setTextScale(page, 200);
    await noOverflow(page, "reminders at 200%");
    for (const side of ["sub-requests", "duties"]) {
      await toPanel(page, origin, side);
      await page.getByRole("switch").first().waitFor();
      await setTextScale(page, 150);
      await settled(page);
      await noOverflow(page, `${side} at 150%`);
      assert.ok(
        await page.getByRole("switch").evaluateAll(
          (nodes) =>
            nodes.length > 0 &&
            nodes.every((node) => {
              const box = node.getBoundingClientRect();
              return (
                box.height >= 44 && box.width >= 44 && box.right <= innerWidth
              );
            }),
        ),
      );
    }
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
    await toPanel(page, origin, "sub-requests");
    await heading(page, "No profile yet").waitFor();
    const link = page.getByRole("link", { name: "Open my profile" });
    const to = new URL(await link.getAttribute("href"), origin);
    assert.equal(to.pathname, "/apps/player/me");
    assert.equal(to.searchParams.get("side"), null);
    await link.click();
    await heading(page, "Register").waitFor();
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
  await toPanel(page, origin, "sub-requests");
  const phone = phoneField(page);
  const save = button(page, "Save");
  const clear = button(page, "Clear");
  assert.equal(state.actions.length, 0);
  const actionUrl = `${origin}/api/player/action*`;
  const center = page.getByRole("switch", { name: "Center", exact: true });
  const wing = page.getByRole("switch", { name: "Wing", exact: true });
  await center.waitFor();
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

  await toProfile(page, origin, "Phone");
  await phone.waitFor();
  assert.equal(await phone.inputValue(), "(206) 555-0199", "saved number");
  assert.equal(
    await page.getByText("A Captain saved it").count(),
    0,
    "no role line for my own number",
  );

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
  await button(page, "Close").click();
  const discard = page.getByRole("dialog", { name: "Discard changes?" });
  await discard.waitFor();
  await button(discard, "Keep editing").click();
  assert.equal(await phone.inputValue(), "(206) 555-0142");
  await save.click();
  await page.getByText("Number saved").first().waitFor();
  const phoneWrite = state.actions.find((a) => a.action === "phone-save");
  assert.equal(phoneWrite.phone, "(206) 555-0142");
  assert.match(phoneWrite.requestId, /^[0-9a-f-]{36}$/);
  // Saved, the group closes; opened again it holds the number.
  await phone.waitFor({ state: "hidden" });
  await toProfile(page, origin, "Phone");
  await phone.waitFor();
  assert.equal(await phone.inputValue(), "(206) 555-0142");

  // A refused number says why under the field and keeps what was typed.
  await phone.fill("2065550000");
  await save.click();
  await page
    .locator(".field-error")
    .getByText(asSaid("Enter a valid phone number."))
    .waitFor();
  assert.equal(await phone.inputValue(), "(206) 555-0000");

  // Clear sends an empty number and empties the field.
  await clear.click();
  const confirm = page.getByRole("dialog", {
    name: "Clear phone number?",
  });
  await confirm.getByText(asSaid("Only you can add a number again.")).waitFor();
  await button(confirm, "Keep number").click();
  await confirm.waitFor({ state: "hidden" });
  assert.notEqual(state.actions.at(-1).phone, "");
  await clear.click();
  await confirm.waitFor();
  await page.keyboard.press("Escape");
  await confirm.waitFor({ state: "hidden" });
  await phone.waitFor();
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

  await toPanel(page, origin, "reminders");
  await choice(page, "Discord reminders", "Everything").waitFor();
  assert.equal(
    await choice(page, "Discord reminders", "Everything").isChecked(),
    true,
    "reminders start on the saved level",
  );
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
  await page.getByText(asSaid("No answer. Try again.", true)).first().waitFor();
  const sent = actionDone(page, (body) => body.action === "test-dm");
  await testDm.click();
  await sent;
  await page.getByText("Test DM sent", { exact: true }).waitFor();
  assert.match(requests[0], /^[0-9a-f-]{36}$/);
  assert.equal(receipts.size, 1, "the retry replays the accepted test DM");
  await page.getByText(/Test DM sent a moment ago\./).waitFor();
  assert.ok(await testDm.isDisabled());
  // A read after that minute no longer names it.
  delete saved.testDmAvailableAt;
  // The page's clock stands still between these steps, and a busy machine may draw the
  // countdown before it listens to that clock: a step it missed is made again.
  const waits = page.getByText(/Test DM sent a moment ago\./);
  for (let step = 0; step < 10; step++) {
    await page.clock.fastForward(61000);
    if (
      await waits.waitFor({ state: "hidden", timeout: 1000 }).then(
        () => true,
        () => false,
      )
    )
      break;
  }
  await waits.waitFor({ state: "hidden" });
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

  await toProfile(page, origin, "Positions");
  // A taken rank is swapped, so each is used once; a goalie has none.
  const ranked = (position, name) => choice(page, position, name).isChecked();
  await pick(page, "Center", "1st");
  await choice(page, "Wing", "2nd")
    .and(page.locator(":checked"))
    .waitFor({ state: "attached" });
  assert.ok(await ranked("Center", "1st"));
  const keepPositions = page.getByRole("button", { name: "Save", exact: true });
  await keepPositions.click();
  await page.getByText("Positions saved").waitFor({ state: "attached" });
  await keepPositions.waitFor({ state: "detached" });
  assert.deepEqual(state.actions.findLast((a) => a.positions).positions, {
    kind: "skater",
    C: 1,
    W: 2,
    D: 3,
  });
  await toProfile(page, origin, "Positions");
  await pick(page, "You play", "Goalie");
  // The ranks keep their place for a goalie, and nothing can press them.
  await page.locator(".stride-settings__ranks[inert]").waitFor();
  // Skater brings the ranks back, and nothing is sent before Save.
  const sentBefore = state.actions.length;
  await pick(page, "You play", "Skater");
  assert.ok(await ranked("Center", "1st"));
  assert.ok(await ranked("Defense", "3rd"));
  await pick(page, "You play", "Goalie");
  assert.equal(
    state.actions.length,
    sentBefore,
    "only Save sends the positions",
  );
  const goalieSaved = actionDone(page, (body) => body.positions);
  await keepPositions.click();
  await goalieSaved;
  await keepPositions.waitFor({ state: "detached" });
  assert.deepEqual(state.actions.at(-1).positions, { kind: "goalie" });

  await toPanel(page, origin, "duties");
  // Hold the first change while another switch on the same team saves independently.
  const pucks = page.getByRole("switch", { name: "Pucks" }).first();
  await pucks.waitFor();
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
    await page.getByText(asSaid("Blue Team, Beer off.", true)).waitFor();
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
  await toPanel(page, origin, "reminders");
  await pick(page, "Discord reminders", "Your night");
  await page
    .getByText(asSaid("Reminders: your night."))
    .waitFor({ state: "attached" });
  assert.equal(state.actions.at(-1).reminders, "gameday");
  await toPanel(page, origin, "sub-requests");
  await pick(page, "Sub requests", "Your teams");
  await page
    .getByText(asSaid("Sub requests: your teams."))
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
  await page
    .getByText(asSaid("Sub requests: off."))
    .waitFor({ state: "attached" });
  await heading(page, "Sub positions").waitFor({ state: "hidden" });
  await settled(page);
  // The foot of a sheet may stand on a part of a pixel.
  assert.ok(
    Math.abs((await top()) - before) < 1,
    "nothing above the fold moves",
  );
  assert.equal(
    await page.getByRole("button", { name: "Available to sub" }).count(),
    0,
  );
  // Nothing folded away is reached by Tab.
  await choice(page, "Sub requests", "Off").focus();
  // Safari on a Mac steps over buttons unless Option is held.
  await page.keyboard.press(
    process.env.SHARPEN_BROWSER === "webkit" && process.platform === "darwin"
      ? "Alt+Tab"
      : "Tab",
  );
  assert.ok(
    await page.evaluate(() => {
      const at = document.activeElement;
      return (
        !at.closest("[inert]") &&
        (at === document.body || at.checkVisibility()) &&
        !at.matches('[role="switch"]')
      );
    }),
  );

  // A failed write restores the control. The team chosen last is still chosen.
  await toPanel(page, origin, "duties");
  await choice(page, "Team", "Purple Team")
    .and(page.locator(":checked"))
    .waitFor({ state: "attached" });
  await page.route(`${origin}/api/player/action*`, (route) =>
    route.fulfill({ status: 400, json: { error: "Couldn’t save that." } }),
  );
  await page.getByRole("switch", { name: "Snacks" }).first().click();
  await page.getByText(asSaid("Couldn’t save that.")).first().waitFor();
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
    await page.goto(`${playerUrl(origin, "/settings")}&tab=duties&team=t2`);
    const team = choice(page, "Team", "Purple Team");
    await team.and(page.locator(":checked")).waitFor({ state: "attached" });
    await toPanel(page, origin, "sub-requests");
    const position = (name) => page.getByRole("switch", { name, exact: true });
    await position("Center").waitFor();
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
    await page
      .getByText("Keep one position, or turn sub requests off")
      .first()
      .waitFor();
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
    await page
      .getByText(asSaid("Sub requests: off."))
      .waitFor({ state: "attached" });
    await position("Center").waitFor({ state: "hidden" });
    assert.equal(state.actions.length, 4);
    assert.equal(state.actions.at(-1).subRequests, "off");
    // The chosen team is still chosen after the panel is closed and opened.
    await page.keyboard.press("Escape");
    await panel(page, "Sub requests").waitFor({ state: "hidden" });
    await toPlace(page, "All settings");
    await sheet(page)
      .getByRole("link", { name: /^Duties/ })
      .click();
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
      await toProfile(page, origin, "Positions");
      const is = async (position, rank) =>
        assert.ok(
          await choice(page, position, rank).isChecked(),
          `${position} ${rank}`,
        );
      // A position left out is never added.
      await is("Wing", "1st");
      await is("Center", precise ? "3rd" : "2nd");
      await is("Defense", "No");
      const keepPositions = page.getByRole("button", {
        name: "Save",
        exact: true,
      });
      await pick(page, "Wing", "No");
      await keepPositions.click();
      await page.getByText("Pick a 1st choice").waitFor();
      assert.equal(state.actions.length, 0, "no order without a 1st choice");
      await pick(page, "Wing", "1st");
      await pick(page, "Center", precise ? "2nd" : "3rd");
      const saved = actionDone(page, (body) => body.positions);
      await keepPositions.click();
      await saved;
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
