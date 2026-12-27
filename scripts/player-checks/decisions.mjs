import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { asSaid } from "../said.mjs";
import {
  guildId,
  homePayload,
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  settle,
} from "./fixture.mjs";
import { payload } from "./game.mjs";

async function checkNoteLayout(page) {
  const original = page.viewportSize();
  await page.setViewportSize({ width: 883, height: 370 });
  await page
    .getByRole("main")
    .getByRole("button", { name: "Add note" })
    .click();
  const sheet = page.getByRole("dialog");
  const timing = sheet.getByRole("switch", { name: "Leaves early" });
  const note = sheet.getByRole("textbox", { name: "Note" });
  const audience = sheet.getByText("Captains and Alternates see it.");
  await note.waitFor();
  await audience.waitFor();
  // Measure before interacting. Focusing the textarea scrolls it past the sticky actions.
  const layout = async () => {
    // setViewportSize can resolve before visualViewport.resize updates the
    // layer. Wait for that resize, then read all boxes in the same layout.
    const { height } = page.viewportSize();
    await page.waitForFunction(
      (target) =>
        Math.abs(
          document.querySelector("[role=dialog]").getBoundingClientRect()
            .bottom - target,
        ) < 0.5,
      height,
    );
    await settle(page);
    const { body, field, text, select, footer } = await sheet.evaluate(
      (dialog) => {
        const box = (selector) =>
          dialog.querySelector(selector).getBoundingClientRect().toJSON();
        return {
          body: box(".pgame-note__body"),
          field: box("textarea"),
          text: box("#pgame-who-sees"),
          select: box(".pgame-note__timing"),
          footer: box(".layer-footer"),
        };
      },
    );
    assert.ok(
      [field, text, select, footer].every((box) => box.width && box.height) &&
        Math.max(field.bottom, text.bottom) < footer.top &&
        footer.bottom <= height,
      "The note and its audience must be visible above Save",
    );
    return { body, field, text, select };
  };
  const wide = await layout();
  // The two columns start on one line: the controls have no label of their own.
  assert.ok(Math.abs(wide.select.top - wide.body.top) < 1);
  assert.ok(wide.text.top > wide.field.bottom);
  await timing.click();
  assert.deepEqual((await layout()).field, wide.field);
  await page.setViewportSize({ width: 667, height: 320 });
  const short = await layout();
  assert.ok(Math.abs(short.select.top - short.body.top) < 1);
  assert.ok(short.text.bottom < short.field.top);
  await page.setViewportSize({ width: 390, height: 844 });
  const compact = await layout();
  assert.ok(compact.field.top >= compact.select.bottom);
  await page.keyboard.press("Escape");
  // The changed timing is asked about before it is dropped.
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await sheet.waitFor({ state: "hidden" });
  await page.setViewportSize(original);
  // The poster takes its size again in the frame after the window has its own.
  await page.evaluate(async ({ width, height }) => {
    const frame = () => new Promise(requestAnimationFrame);
    while (innerWidth !== width || innerHeight !== height) await frame();
    await frame();
    await frame();
  }, original);
}

export default async function decisions({ browser, origin, output }) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  await fixtureMedia(page);
  const state = await mockPlayer(page, origin, {});
  const now = PINNED_NOW;
  const detail = payload("day", now);
  const row = detail.game;
  // The detail fixture deliberately includes a legacy Discord place. The
  // current Worker sends plain text on Home.
  row.place = detail.rink;
  // No published spot: leaving one is asked about first, which the game and home checks prove.
  row.spot = null;
  const initial = { ...row.mine };
  row.startsAt = now + 300;
  row.endsAt = row.startsAt + 3600;
  detail.hero.game = row;
  const home = homePayload("day", now);
  home.hero = detail.hero;
  home.stream = [];
  const endpoint = `${origin}/api/player`;
  const envelope = () => ({ csrf: "csrf", guildId, now: state.now });
  await page.route(`${endpoint}?*`, (route) =>
    route.fulfill({ json: { ...home, ...envelope() } }),
  );
  await page.route(`${endpoint}/games/*`, (route) =>
    route.fulfill({ json: { ...detail, ...envelope() } }),
  );
  await page.route(`${endpoint}/action*`, async (route) => {
    const body = route.request().postDataJSON();
    state.actions.push(body);
    await state.hold;
    if (body.action === "cant-do-it") {
      if (state.refuse) {
        state.refuse = false;
        return route.fulfill({
          status: 400,
          json: { error: "Couldn’t pass that duty." },
        });
      }
      detail.duties = [];
      return route.fulfill({ json: { passed: true } });
    }
    if (
      body.expectedVersion !== (row.mine?.version ?? null) ||
      body.expectedStartsAt !== row.startsAt
    )
      return route.fulfill({
        status: 409,
        json: { error: "Answers changed." },
      });
    const status = body.status ?? row.mine?.status;
    const version = (row.mine?.version ?? -1) + 1;
    row.mine = {
      ...initial,
      ...row.mine,
      status,
      version,
      note: body.note ?? row.mine?.note ?? "",
    };
    row.reconfirm = false;
    row.waitlist =
      state.waiting && status === "in" ? { place: 3, seat: "skater" } : null;
    detail.runningLate = status === "in";
    if (state.waiting) row.spot = "Waiting for a place in the lineup";
    return route.fulfill({
      json: {
        answer: {
          gameId: row.id,
          status,
          timing: "on_time",
          note: row.mine.note,
          version,
          waitlisted: row.waitlist?.place ?? null,
          changed: true,
        },
        offer: null,
      },
    });
  });
  const goto = async (path = "") =>
    page.goto(playerUrl(origin, path), { waitUntil: "domcontentloaded" });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const main = page.getByRole("main");
  const answers = main.getByRole("group", { name: /^Your answer for / });
  const choice = (name) => answers.getByRole("button", { name, exact: true });
  const chosen = (name) =>
    answers.getByRole("button", { name, exact: true, pressed: true });
  const settled = async (name) => {
    await chosen(name).waitFor();
    await answers.and(page.locator(":not([aria-busy])")).waitFor();
  };
  // A duty and the way to pass it on stand with the rest of the night, under Details.
  const passDuty = async () => {
    await button("Can’t do it, Beer").click();
    await page
      .getByRole("alertdialog")
      .or(page.getByRole("dialog"))
      .getByRole("button", { name: "Can’t do it", exact: true })
      .click();
  };
  await goto();
  await page.getByRole("link", { name: "Game details" }).first().click();
  await page.waitForURL(`${playerUrl(origin, "/games/g1")}&origin=home`);
  await checkNoteLayout(page);
  const pending = Promise.withResolvers();
  state.hold = pending.promise;
  await answers.waitFor();
  // Where the answers and the note stand on the page, wherever it has scrolled to.
  // Running late stands before the note only when I am in, so the note keeps its line and may move along it.
  const targets = async () => {
    const origin = await main.boundingBox();
    return Promise.all(
      [
        ...(await answers.getByRole("button").all()).map((control) => ({
          control,
          still: true,
        })),
        ...(
          await main.getByRole("button", { name: /^(Add|Edit) note$/ }).all()
        ).map((control) => ({ control, still: false })),
      ].map(async ({ control, still }) => {
        const box = await control.boundingBox();
        return [
          ...(still ? [box.x - origin.x, box.width] : []),
          box.y - origin.y,
          box.height,
        ].map(Math.round);
      }),
    );
  };
  await page.evaluate(() => document.fonts.ready);
  await settle(page);
  const before = await targets();
  assert.equal(before.length, 4);
  await choice("In").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await answers.and(page.locator('[aria-busy="true"]')).waitFor();
  assert.ok(
    await choice("Maybe").evaluate((el) => el === document.activeElement),
  );
  await settle(page);
  assert.deepEqual(await targets(), before);
  // The choice moves at once and reads as pressed, as a kept answer does: busy and
  // the waiting mark are what say that it is not saved yet.
  assert.equal(await answers.locator("[data-on]").innerText(), "Maybe");
  await chosen("Maybe").waitFor();
  assert.equal(await answers.locator('[aria-pressed="true"]').count(), 1);
  assert.equal(await answers.locator(".ui-slab__wait").count(), 1);
  assert.equal(
    await answers.evaluate((el) => getComputedStyle(el).opacity),
    "1",
  );
  pending.resolve();
  await settled("Maybe");
  await settle(page);
  assert.deepEqual(await targets(), before);
  assert.equal(await answers.locator(".ui-slab__wait").count(), 0);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await settled("Out");
  await settle(page);
  assert.deepEqual(await targets(), before);
  assert.deepEqual(
    state.actions.map((a) => [a.status, a.expectedVersion]),
    [
      ["maybe", 1],
      ["out", 2],
    ],
  );
  await button("Add note").click();
  await page.getByRole("textbox").fill("a".repeat(61));
  assert.equal(await page.getByRole("dialog").getByRole("combobox").count(), 0);
  await button("Save").click();
  await button("Edit note").waitFor();
  await page.getByText(asSaid("Note saved.")).first().waitFor();
  assert.equal(state.actions.at(-1).note.length, 60);
  assert.equal("timing" in state.actions.at(-1), false);
  state.refuse = true;
  await page.getByRole("button", { name: /^Details/ }).click();
  await passDuty();
  await page.getByText(asSaid("Couldn’t pass that duty.")).waitFor();
  await passDuty();
  await page
    .locator(".toast--success")
    .getByText(/passed/)
    .waitFor();
  await page.clock.fastForward(6000);
  await page.locator(".toast--success:visible").waitFor({ state: "hidden" });
  assert.equal(await page.locator(".toast--error:visible").count(), 0);
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  row.previousStartsAt = row.startsAt - 86400;
  row.mine = { ...initial, status: "maybe", version: 4 };
  row.reconfirm = true;
  await page.reload();
  // The old time is struck out, the new one stands beside it.
  await main.getByText("The time moved").waitFor();
  await main
    .getByRole("deletion")
    .filter({ hasText: /Wed Dec 9/ })
    .waitFor();
  await main.getByRole("button", { name: "Maybe", exact: true }).click();
  await page.getByText(asSaid("Maybe for today.")).first().waitFor();
  assert.equal(state.actions.at(-1).action, "still-in");
  assert.equal(state.actions.at(-1).expectedVersion, 4);
  row.previousStartsAt = null;
  row.mine = null;
  state.waiting = true;
  await page.setViewportSize({ width: 320, height: 568 });
  await page.reload();
  await answers.waitFor();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
    return document.fonts.ready;
  });
  // Answers that do not fit side by side stand up in the next frame.
  await answers.and(page.locator("[data-tall]")).waitFor();
  await settle(page);
  // What matters here is the place under the finger: bring the answers on screen first.
  const onScreen = async () =>
    Promise.all(
      (await answers.getByRole("button").all()).map(async (control) =>
        Object.values(await control.boundingBox()),
      ),
    );
  await choice("Out").scrollIntoViewIfNeeded();
  const held = await onScreen();
  await choice("In").click();
  await settled("In");
  await page.getByText(/3rd on the skater waitlist/).waitFor();
  await button("Running late").waitFor();
  await settle(page);
  // To the half pixel: rounding each box apart turns a sub-pixel settle into a move.
  const moved = (await onScreen()).flatMap((box, i) =>
    box.map((value, j) => Math.abs(value - held[i][j])),
  );
  assert.ok(Math.max(...moved) < 0.5, "the answers stay under the finger");
  await page.evaluate(() =>
    document.documentElement.style.removeProperty("font-size"),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  row.waitlist.place = 1;
  state.now += 21;
  await page.clock.fastForward(21000);
  await page.getByText(/1st on the skater waitlist/).waitFor();
  row.waitlist = null;
  row.spot = null;
  state.now += 21;
  await page.clock.fastForward(21000);
  await page.getByText(asSaid("Moved in.")).waitFor();
  assert.equal(
    await page
      .getByRole("main")
      .getByText(/waitlist/i)
      .count(),
    0,
  );
  await page.clock.fastForward(6000);
  await page.getByText(asSaid("Moved in.")).waitFor({ state: "hidden" });
  assert.equal(
    await page
      .locator(".toast-title:visible")
      .filter({ hasText: /waitlist/i })
      .count(),
    0,
  );
  await goto();
  await button("Running late").waitFor();
  await settle(page);
  await page.screenshot({ path: `${output}/decisions-before-1440.png` });
  state.now = row.startsAt;
  row.state = "started";
  detail.hero.stage = "started";
  await page.clock.fastForward(260000);
  // The puck has dropped: Next leads to the game, and nothing is answered any more.
  await main.getByRole("link", { name: "Game", exact: true }).waitFor();
  assert.equal(await button("Running late").count(), 0);
  assert.equal(await answers.count(), 0);
  await context.close();
}
