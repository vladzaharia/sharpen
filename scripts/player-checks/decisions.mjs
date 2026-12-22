import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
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
    .locator(".pgame-mine")
    .getByRole("button", { name: "Add note" })
    .click();
  const sheet = page.getByRole("dialog");
  const timing = sheet.getByRole("combobox", { name: "Timing" });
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
        document.querySelector(".modal-viewport")?.getBoundingClientRect()
          .bottom === target,
      height,
    );
    await settle(page);
    const { field, text, select, footer } = await sheet.evaluate((dialog) => {
      const box = (selector) =>
        dialog.querySelector(selector).getBoundingClientRect().toJSON();
      return {
        field: box("textarea"),
        text: box("#pgame-who-sees"),
        select: box('[role="combobox"]'),
        footer: box(".layer-footer"),
      };
    });
    assert.ok(
      [field, text, select, footer].every((box) => box.width && box.height) &&
        Math.max(field.bottom, text.bottom) < footer.top &&
        footer.bottom <= height,
      "The note and its audience must be visible above Save",
    );
    return { field, text, select };
  };
  const wide = await layout();
  assert.ok(Math.abs(wide.select.top - wide.field.top) < 1);
  assert.ok(wide.text.top > wide.field.bottom);
  await timing.click();
  await page
    .getByRole("option", { name: "Running late, leaves early" })
    .click();
  assert.deepEqual((await layout()).field, wide.field);
  await page.setViewportSize({ width: 667, height: 320 });
  const short = await layout();
  assert.ok(Math.abs(short.select.top - short.field.top) < 1);
  assert.ok(short.text.bottom < short.field.top);
  await page.setViewportSize({ width: 390, height: 844 });
  const compact = await layout();
  assert.ok(compact.field.top >= compact.select.bottom);
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await page.setViewportSize(original);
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
  const radio = (name) =>
    page.locator(".pgame-mine").getByRole("radio", { name, exact: true });
  await goto();
  await page.locator(".player-hero__game").click();
  await page.waitForURL(`${playerUrl(origin, "/games/g1")}&origin=home`);
  await checkNoteLayout(page);
  const pending = Promise.withResolvers();
  state.hold = pending.promise;
  await page.locator(".pgame-mine").waitFor();
  const answerBar = page.locator(".pgame-mine__bar");
  const targets = () =>
    answerBar.locator("label,button").evaluateAll((controls) =>
      controls.map((el) => {
        const box = el.getBoundingClientRect();
        const parent = el.closest(".pgame-mine").getBoundingClientRect();
        return [box.x - parent.x, box.y - parent.y, box.width, box.height].map(
          Math.round,
        );
      }),
    );
  await page.evaluate(() => document.fonts.ready);
  const before = await targets();
  await radio("In").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await page.locator('.player-answer[aria-disabled="true"]').waitFor();
  assert.ok(
    await radio("Maybe").evaluate((el) => el === document.activeElement),
  );
  assert.deepEqual(await targets(), before);
  // The choice moves at once; what is saved stays checked until the answer.
  assert.equal(
    await answerBar.locator("[data-on] input").inputValue(),
    "maybe",
  );
  assert.equal(await answerBar.locator("input:checked").inputValue(), "in");
  assert.equal(await answerBar.locator(".ui-slab__wait").count(), 1);
  assert.equal(
    await answerBar
      .locator(".player-answer")
      .evaluate((el) => getComputedStyle(el).opacity),
    "1",
  );
  pending.resolve();
  await page
    .locator('.player-answer[aria-disabled="false"] input[value=maybe]:checked')
    .waitFor();
  assert.deepEqual(await targets(), before);
  assert.equal(await answerBar.locator(".ui-slab__wait").count(), 0);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await page
    .locator('.player-answer[aria-disabled="false"] input[value=out]:checked')
    .waitFor();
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
  assert.equal(state.actions.at(-1).note.length, 60);
  assert.equal("timing" in state.actions.at(-1), false);
  state.refuse = true;
  await button("Can't do it").click();
  await page.getByText("Couldn’t pass that duty.").waitFor();
  await button("Can't do it").click();
  await page
    .locator(".toast--success")
    .getByText(/passed\./)
    .waitFor();
  await page.clock.fastForward(6000);
  await page.locator(".toast--success:visible").waitFor({ state: "hidden" });
  assert.equal(await page.locator(".toast--error:visible").count(), 0);
  row.previousStartsAt = row.startsAt - 86400;
  row.mine = { ...initial, status: "maybe", version: 4 };
  row.reconfirm = true;
  await page.reload();
  await page.getByText(/was Wed Dec 9/).waitFor();
  await button("Still maybe").click();
  await page.getByText("Maybe for Thursday.").first().waitFor();
  assert.equal(state.actions.at(-1).action, "still-in");
  assert.equal(state.actions.at(-1).expectedVersion, 4);
  row.previousStartsAt = null;
  row.mine = null;
  state.waiting = true;
  await page.setViewportSize({ width: 320, height: 568 });
  await page.reload();
  await answerBar.waitFor();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
    return document.fonts.ready;
  });
  // Answers that do not fit side by side stand up in the next frame.
  await answerBar.locator(".answer-control[data-tall]").waitFor();
  const stacked = await targets();
  await page.locator(".pgame-mine").getByText("In", { exact: true }).click();
  await page.getByText(/3rd on the skater waitlist/).waitFor();
  await button("Running late").waitFor();
  assert.deepEqual(
    await targets(),
    stacked,
    "new context follows the answer targets",
  );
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
  await page.getByText("Moved in.").waitFor();
  assert.equal(
    await page
      .locator(".pgame-mine")
      .getByText(/waitlist/i)
      .count(),
    0,
  );
  await page.clock.fastForward(6000);
  await page.getByText("Moved in.").waitFor({ state: "hidden" });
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
  await page
    .locator(".player-hero")
    .getByText("In progress", { exact: true })
    .waitFor();
  assert.equal(await button("Running late").count(), 0);
  assert.equal(await page.locator(".player-ice").getByRole("radio").count(), 0);
  await context.close();
}
