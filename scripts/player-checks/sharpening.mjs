import assert from "node:assert/strict";
import { openAccount } from "../account-controls.mjs";
import { assertTouchLink, fixtureMedia } from "../browser-media.mjs";
import {
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  sharpeningPayload,
} from "./fixture.mjs";

const widths = [390, 820, 1440];
const heights = { 390: 844, 820: 1180, 1440: 900 };

async function open(
  browser,
  origin,
  width,
  initial,
  timezoneId = "America/Los_Angeles",
) {
  const context = await browser.newContext({
    viewport: { width, height: heights[width] },
    timezoneId,
  });
  const page = await context.newPage();
  await fixtureMedia(page);
  const state = await mockPlayer(page, origin, {
    ...initial,
  });
  return { page, state, context };
}

// Waits for every finite animation (entrances, pops) to end, so a screenshot shows the settled page.
const settled = (page) =>
  page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );

const noOverflow = async (page, label) =>
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    `${label}: wider than the viewport`,
  );

/** A task stands in a sheet, or beside the page when there is room. */
const panel = (page, name) =>
  page
    .getByRole("dialog", { name, exact: true })
    .or(page.getByRole("region", { name, exact: true }));

// The list is both down the page and in the pane; one of the two shows.
const shown = (root, words, options) =>
  root.getByText(words, options).filter({ visible: true });

const addPair = async (form, name, every) => {
  await form.getByRole("textbox", { name: "Name" }).fill(name);
  await form
    .getByRole("spinbutton", { name: "Skates between sharpenings" })
    .fill(every);
  await form.getByRole("button", { name: "Add pair", exact: true }).click();
};

const stored = (page) =>
  page.evaluate(() => {
    const key = Object.keys(localStorage).find((key) =>
      key.startsWith("sharpen-skates:v1:"),
    );
    return key ? JSON.parse(localStorage.getItem(key)) : null;
  });

const toast = (page, words) =>
  shown(page, words, typeof words === "string" ? { exact: true } : undefined)
    .first()
    .waitFor();

const watchErrors = (page) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
};

const emptyRead = (now) =>
  sharpeningPayload(now, {
    saved: null,
    current: null,
    sessions: [],
    reservations: [],
    requests: [],
    history: [],
  });

const states = (now) => ({
  full: { sharpening: sharpeningPayload(now) },
  empty: { sharpening: emptyRead(now) },
  // A single saved hollow needs only one row.
  partial: {
    sharpening: sharpeningPayload(now, { current: null, requests: [] }),
  },
  unregistered: {
    meFields: { registered: false },
    sharpening: sharpeningPayload(now, {
      registered: false,
      saved: null,
      current: null,
      reservations: [],
      requests: [],
      history: [],
    }),
  },
  failure: { sharpeningFail: true },
  loading: { sharpening: sharpeningPayload(now), slow: 4000 },
});

export async function skateLog({ browser, origin, output }) {
  for (const width of widths) {
    const now = PINNED_NOW;
    const { page, context, state } = await open(
      browser,
      origin,
      width,
      {
        now,
        sharpening: sharpeningPayload(now, {
          appearances: [
            { gameId: "game-id", at: now - 10 * 86400, practice: false },
            { gameId: "practice-id", at: now - 18000, practice: true },
          ],
        }),
      },
      "America/New_York",
    );
    const errors = watchErrors(page);
    const task = (name) => panel(page, name);
    const button = (name, root = page) =>
      root.getByRole("button", { name, exact: true });
    const shot = async (name) => {
      await settled(page);
      await noOverflow(page, `${name} ${width}`);
      await page.screenshot({ path: `${output}/skate-${name}-${width}.png` });
    };
    const pageLog = () => stored(page);
    const url = playerUrl(origin, "/sharpening");
    const form = task("Log a skate");
    const picked = (root) =>
      root
        .getByRole("radiogroup", { name: "Pair" })
        .getByRole("radio", { name: "Home ice" })
        .isChecked();
    const rows = () => task("Skate log").getByRole("listitem");
    await page.goto(`${url}&skates=log`);
    await task("Add pair").waitFor();
    assert.equal(await pageLog(), null);
    await addPair(task("Add pair"), "Home ice", "1");
    await form.waitFor();
    assert.equal((await pageLog()).entries.length, 0);
    assert.equal(await picked(form), true);
    assert.equal(
      await form.getByLabel("Time", { exact: true }).inputValue(),
      "12:00",
    );
    await shot("outing");
    await form.getByRole("combobox", { name: "Skate", exact: true }).click();
    await page.getByRole("option", { name: /^Game/ }).click();
    await button("Log a skate", form).click();
    await toast(page, "Skate logged");
    await page.waitForURL(url);
    const first = (await pageLog()).pairs[0];
    assert.match(first.id, /^[a-f0-9-]{36}$/);
    await page.reload();
    // The game was before the shop's last sharpening, linked or not.
    await shown(page, /^0 of 1 skate$/)
      .first()
      .waitFor();
    assert.equal(await shown(page, "Due", { exact: true }).count(), 0);

    // A sharpening is put under the pair it was for.
    await button("Link sharpening").first().click();
    const link = task("Link sharpening");
    const cuts = link
      .getByRole("list", { name: "Sharpening" })
      .getByRole("button");
    await cuts.first().waitFor();
    assert.equal(await cuts.count(), 2);
    assert.equal(await button("Link sharpening", link).isDisabled(), true);
    await shot("cut");
    await cuts.filter({ hasText: "5/8" }).click();
    await button("Link sharpening", link).click();
    await toast(page, /linked to Home ice/);
    await shown(page, /^0 of 1 skate$/)
      .first()
      .waitFor();
    assert.equal(await shown(page, "Due", { exact: true }).count(), 0);
    // Twice the same: a linked sharpening is not offered again.
    await button("Link sharpening").first().click();
    await cuts.first().waitFor();
    assert.equal(await cuts.count(), 1);
    await button("Close", link).click();
    await link.waitFor({ state: "hidden" });

    // Refusals of the pair form: the name is taken, the value is out of range.
    await button("Add pair").first().click();
    const add = task("Add pair");
    await addPair(add, "home ice", "6");
    await add.getByRole("alert").filter({ hasText: /name/i }).waitFor();
    assert.equal((await pageLog()).pairs.length, 1);
    for (const value of ["0", "100000", "1.5"]) {
      await addPair(add, "Backup", value);
      assert.equal(
        await add
          .getByRole("spinbutton", { name: "Skates between sharpenings" })
          .evaluate((input) => input.validity.valid),
        false,
        `${value} is out of range`,
      );
      assert.equal((await pageLog()).pairs.length, 1);
    }
    await addPair(add, "Backup", "6");
    await toast(page, "Backup added");
    await shown(page, /^0 of 6 skates$/)
      .first()
      .waitFor();

    // A shortcut preselects the pair and writes nothing until it is submitted.
    await page.goto(`${url}&skates=log&pair=${first.id}`);
    await form.waitFor();
    assert.equal(await picked(form), true);
    assert.equal((await pageLog()).entries.length, 2);
    await button("Log a skate", form).click();
    await toast(page, "Skate logged");
    await shown(page, "Due", { exact: true }).waitFor();
    await shot("log");

    // The open log has an address: Back closes it, Forward brings it back.
    await button("Skate log").first().click();
    const list = task("Skate log");
    await list.waitFor();
    const historyUrl = new URL(page.url());
    assert.equal(historyUrl.searchParams.get("skates"), "history");
    assert.equal(historyUrl.searchParams.has("pair"), false);
    await page.goBack();
    await list.waitFor({ state: "hidden" });
    await page.goForward();
    await list.waitFor();
    assert.equal(page.url(), historyUrl.href);
    await shot("entries");

    // A changed entry returns to the log.
    await rows().first().getByRole("button").click();
    const edit = task("Edit skate");
    await edit.getByRole("radio", { name: "Backup" }).click();
    await button("Save changes", edit).click();
    await toast(page, "Skate log saved");
    await list.waitFor();
    assert.equal(
      (await pageLog()).entries.at(-1).pairId,
      (await pageLog()).pairs[1].id,
    );
    // Removal asks first; keeping changes nothing.
    await rows().first().getByRole("button").click();
    await button("Remove skate", edit).click();
    const confirm = page.getByRole("dialog", { name: "Remove this skate?" });
    await button("Keep", confirm).click();
    await confirm.waitFor({ state: "hidden" });
    assert.equal((await pageLog()).entries.length, 3);
    await button("Remove skate", edit).click();
    await button("Remove skate", confirm).click();
    await toast(page, "Skate removed");
    await list.waitFor();
    assert.equal((await pageLog()).entries.length, 2);
    await button("Close", list).click();
    await list.waitFor({ state: "hidden" });
    assert.equal(page.url(), url);

    // A history row that is no longer sharpened takes its linked cut with it.
    state.sharpening.history[0].outcome = "not-sharpened";
    await page.goto(`${url}&skates=log&pair=gone`);
    await form.waitFor();
    assert.equal(await button("Log a skate", form).isDisabled(), true);
    await button("Close", form).click();
    await form.waitFor({ state: "hidden" });
    await shown(page, /^1 of 1 skate$/)
      .first()
      .waitFor();
    assert.deepEqual(
      (await pageLog()).entries.map((entry) => entry.kind),
      ["game"],
    );

    // A pair goes only when its removal is confirmed, and its skates with it.
    await button("Edit Home ice").click();
    const pair = task("Edit pair");
    await button("Remove pair", pair).click();
    const removal = page.getByRole("dialog", { name: "Remove this pair?" });
    await button("Keep", removal).click();
    await removal.waitFor({ state: "hidden" });
    assert.equal((await pageLog()).pairs.length, 2);
    await button("Remove pair", pair).click();
    await button("Remove pair", removal).click();
    await toast(page, "Pair removed");
    await pair.waitFor({ state: "hidden" });
    assert.equal((await pageLog()).pairs.length, 1);
    assert.deepEqual((await pageLog()).entries, []);

    // Older skates come on request.
    await page.evaluate((at) => {
      const key = Object.keys(localStorage).find((key) =>
        key.startsWith("sharpen-skates:v1:"),
      );
      const log = JSON.parse(localStorage.getItem(key));
      log.entries = Array.from({ length: 15 }, (_, index) => ({
        id: crypto.randomUUID(),
        pairId: log.pairs[0].id,
        at: at - index * 86400,
        kind: "outing",
      }));
      localStorage.setItem(key, JSON.stringify(log));
    }, now);
    await page.goto(`${url}&skates=history`);
    await list.waitFor();
    await rows().first().waitFor();
    assert.equal(await rows().count(), 12);
    await button("Show older", list).click();
    assert.equal(await rows().count(), 15);

    // A second account on the same device has a different private log.
    state.profileExtra = { discord_id: "200000000000000009" };
    state.sharpening.viewer = { discordId: state.profileExtra.discord_id };
    await page.goto(url);
    await button("Add pair").first().waitFor();
    assert.equal(await shown(page, "Backup", { exact: true }).count(), 0);
    assert.equal(await button("Skate log").count(), 0);
    assert.deepEqual(state.actions, []);
    assert.deepEqual(errors, []);
    await context.close();
  }
}

/** The first read fails: what is kept on the device stays usable. */
async function unread({ browser, origin, output }) {
  for (const width of widths) {
    const { page, state, context } = await open(browser, origin, width, {
      now: PINNED_NOW,
      sharpening: sharpeningPayload(PINNED_NOW),
    });
    const errors = watchErrors(page);
    const url = playerUrl(origin, "/sharpening");
    await page.goto(`${url}&skates=log`);
    await addPair(panel(page, "Add pair"), "Home ice", "6");
    await panel(page, "Log a skate")
      .getByRole("button", { name: "Log a skate", exact: true })
      .click();
    await toast(page, "Skate logged");
    state.sharpeningFail = true;
    await page.goto(url);
    await page.getByRole("button", { name: /try again/i }).waitFor();
    await shown(page, /^1 of 6 skates$/)
      .first()
      .waitFor();
    await page
      .getByRole("button", { name: "Skate log", exact: true })
      .first()
      .click();
    const list = panel(page, "Skate log");
    await list.getByRole("listitem").first().waitFor();
    await list
      .getByRole("button", { name: "Log a skate", exact: true })
      .click();
    await panel(page, "Log a skate")
      .getByRole("button", { name: "Log a skate", exact: true })
      .click();
    await toast(page, "Skate logged");
    await list.waitFor();
    assert.equal((await stored(page)).entries.length, 2);
    await noOverflow(page, `unread ${width}`);
    await page.screenshot({
      path: `${output}/sharpening-unread-${width}.png`,
      fullPage: true,
    });
    assert.deepEqual(errors, []);
    await context.close();
  }
}

/** A refusal that no later read shows takes the session off the list for good. */
async function spent({ browser, origin }) {
  for (const [words, mark] of [
    ["Your sharpening for this event is already recorded.", "Sharpened"],
    ["Offer ended", "Offer ended"],
  ]) {
    const { page, context } = await open(browser, origin, 390, {
      now: PINNED_NOW,
      sharpening: sharpeningPayload(PINNED_NOW),
    });
    await page.route("**/api/player/action*", (route) =>
      route.fulfill({ status: 400, json: { error: words } }),
    );
    await page.goto(playerUrl(origin, "/sharpening"));
    await page.getByRole("button", { name: /^Reserve, .*Wolves/ }).click();
    await page.getByRole("button", { name: /^Reserve( \d.*)?$/ }).click();
    await page.getByRole("alert").filter({ hasText: words }).waitFor();
    const sessions = page.getByRole("list", { name: "Session" });
    const gone = sessions.getByRole("button", { name: /Wolves/ });
    // Choosing another clears the refusal, and the spent one stays shut.
    await sessions.getByRole("button", { name: /Open skate/ }).click();
    assert.equal(await gone.isDisabled(), true);
    assert.match(await gone.textContent(), new RegExp(mark));
    await context.close();
  }
}

export default async function ({ browser, origin, output }) {
  await skateLog({ browser, origin, output });
  await unread({ browser, origin, output });
  await spent({ browser, origin });
  const now = PINNED_NOW;
  for (const width of widths) {
    for (const [name, initial] of Object.entries(states(now))) {
      const { page, context } = await open(browser, origin, width, {
        now,
        ...initial,
      });
      const errors = watchErrors(page);
      const reserve = page.getByRole("button", { name: /^Reserve, / });
      await page.goto(playerUrl(origin, "/sharpening"), {
        waitUntil: "domcontentloaded",
      });
      if (name === "loading")
        await page
          .getByRole("status")
          .filter({ hasText: /loading/i })
          .waitFor();
      else if (name === "failure")
        await page.getByRole("button", { name: /try again/i }).waitFor();
      else if (name === "empty") {
        await shown(page, "No sessions open", { exact: true }).waitFor();
        assert.equal(await reserve.count(), 0);
      } else if (name === "partial") {
        // No hollow is known to be on the skates, so none is claimed: it is asked.
        await page.getByRole("button", { name: /^Change$/ }).waitFor();
        await reserve.and(page.locator(":enabled")).first().click();
        await page
          .getByRole("combobox", { name: "On your skates now" })
          .waitFor();
        assert.equal(
          await page
            .getByRole("button", { name: /^Reserve( \d.*)?$/ })
            .isDisabled(),
          true,
        );
      } else if (name === "unregistered") {
        await page.getByRole("link", { name: "Register" }).waitFor();
        await reserve.first().waitFor();
        for (const each of await reserve.all())
          assert.equal(await each.isDisabled(), true);
      } else {
        await reserve.first().waitFor();
        // Soonest first: Closed, the game's session, Open skate, Full.
        assert.equal(await reserve.count(), 4);
        for (const [index, enabled] of [false, true, true, false].entries())
          assert.equal(
            await reserve.nth(index).isEnabled(),
            enabled,
            `${index}`,
          );
        await assertTouchLink(
          page.getByRole("link", { name: /Wolves/ }).first(),
        );
        for (const words of [
          /1 slot left/,
          /3 slots left/,
          /Full$/,
          /Closed$/,
          /Slot 3/,
          /For outdoor ice/,
          /2 passes/,
        ])
          await shown(page, words).first().waitFor();
        await page.getByRole("img", { name: "12:10 PM" }).waitFor();
        for (const control of ["Change", "Cancel slot", "Request hollow"])
          await page
            .getByRole("button", { name: control, exact: true })
            .first()
            .waitFor();
        await page.getByRole("button", { name: /^Withdraw / }).waitFor();
        await shown(page, "Sharpened", { exact: true }).first().waitFor();
        await shown(page, "Not sharpened").waitFor();
        // At home there is one clock.
        assert.equal(await page.locator(".calendar-visitor").count(), 0);
      }
      await settled(page);
      await noOverflow(page, `sharpening ${name} ${width}`);
      await page.screenshot({
        path: `${output}/sharpening-${name}-${width}.png`,
        fullPage: true,
      });
      if (name === "unregistered") {
        await page.getByRole("link", { name: "Register" }).click();
        await page.waitForURL(
          (to) => to.searchParams.get("side") === "profile",
        );
        await page.getByRole("button", { name: "Register" }).waitFor();
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
  }
  // The session starts Friday. My second slot and the device clock are on Saturday.
  const startsAt = Date.parse("2026-12-12T07:58:00Z") / 1000;
  const sharpening = sharpeningPayload(now);
  const mine = sharpening.reservations[0];
  Object.assign(mine, { slot: 2, startsAt, at: startsAt + 300, change: false });
  sharpening.sessions.find((s) => s.id === mine.sessionId).startsAt = startsAt;
  sharpening.current = sharpening.saved;
  const traveller = await open(
    browser,
    origin,
    390,
    {
      now,
      sharpening,
      enabledModules: ["sharpening"],
    },
    "America/New_York",
  );
  try {
    const { page, state } = traveller;
    await page.goto(playerUrl(origin, "/sharpening"), {
      waitUntil: "domcontentloaded",
    });
    const dialog = page.getByRole("dialog");
    const checkSlot = async (where) => {
      await where.getByText("Sat 3:03 AM EST").first().waitFor();
      const text = await where.textContent();
      assert.match(text, /Sat (Dec )?12/);
      assert.match(text, /12:03/);
      // The rink's time stands alone: only the reader's own names its zone.
      assert.doesNotMatch(text, /\dPT|leftPT/);
    };
    const main = page.getByRole("main");
    const change = page.getByRole("button", { name: "Change", exact: true });
    await change.waitFor();
    await checkSlot(main);
    await page
      .getByRole("button", { name: "Cancel slot", exact: true })
      .click();
    await checkSlot(dialog);
    await dialog.getByRole("button", { name: "Keep slot" }).click();
    // A step takes the focus with it, and gives it back to what opened it.
    const focused = () =>
      page.evaluate(() => document.activeElement?.textContent);
    await change.press("Enter");
    await page.getByRole("heading", { name: "Change hollow" }).waitFor();
    assert.equal(await focused(), "Change hollow");
    await page.getByRole("button", { name: "Go back" }).press("Enter");
    await change.waitFor();
    assert.equal(await focused(), "Change");
    await change.press("Enter");
    await page
      .getByRole("group", { name: "Hollow, deepest first" })
      .getByRole("button", { name: /1\/2/ })
      .click();
    state.onReserve = () => {
      state.profileExtra = {
        reservations: [
          {
            session_id: mine.sessionId,
            slot: 2,
            description: "Late skate",
            starts_at: startsAt + 600,
            session_starts_at: startsAt,
            hollow_change: 1,
            hollow_id: "radius-1_2",
          },
        ],
      };
    };
    await page.getByRole("button", { name: /^Save / }).click();
    await toast(page, /^Changed /);
    const saved = state.actions.filter(({ action }) => action === "reserve");
    assert.equal(saved.length, 1);
    assert.equal(saved[0].sessionId, mine.sessionId);
    assert.equal(saved[0].hollow, "radius-1_2");
    assert.equal(saved[0].changeConfirmed, true);
    assert.equal(state.sharpening.reservations.length, 1);
    await shown(main, /1\/2/).first().waitFor();
    await (await openAccount(page))
      .getByRole("link", { name: "My profile" })
      .click();
    const booking = page
      .getByRole("list", { name: "Reservations", exact: true })
      .getByRole("listitem")
      .filter({ hasText: "Late skate" });
    await booking.getByText("Slot 3", { exact: true }).waitFor();
    await booking.getByText("Fri Dec 11 · 11:58 PM PT").waitFor();
    await booking.getByText("Sat 2:58 AM EST").waitFor();
  } finally {
    await traveller.context.close();
  }

  // Every write from the phone and from a desktop: reserve, cancel, request, withdraw.
  for (const width of widths) {
    const { page, state, context } = await open(browser, origin, width, {
      now,
      sharpening: sharpeningPayload(now),
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(playerUrl(origin, "/sharpening"), {
      waitUntil: "domcontentloaded",
    });
    const dialog = page.getByRole("dialog");
    const wrote = (name) => state.actions.filter((a) => a.action === name);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const reserveGame = () => button(/^Reserve, .*Wolves/).click();
    const confirm = page.getByRole("button", { name: /^Reserve( \d.*)?$/ });
    const change = button("Change");
    await change.waitFor();
    const shot = async (name) => {
      await settled(page);
      await noOverflow(page, `${name} ${width}`);
      await page.screenshot({
        path: `${output}/sharpening-${name}-${width}.png`,
        fullPage: true,
      });
    };

    // Reserve. Opening the form reserves nothing.
    await reserveGame();
    await confirm.waitFor();
    assert.equal(wrote("reserve").length, 0);
    // The saved hollow differs from the one on the skates: both show.
    await shown(page, /5\/8.*was.*7\/16/).waitFor();
    await shot("reserve");
    await button("Go back").click();
    await change.waitFor();
    assert.equal(state.actions.length, 0);

    // A refusal keeps the form and says so.
    state.refuse = "fail";
    await reserveGame();
    await confirm.click();
    await page
      .getByRole("alert")
      .filter({ hasText: "Couldn’t save that." })
      .waitFor();
    assert.equal(await confirm.isEnabled(), true);
    await confirm.click();
    await toast(page, /^Reserved /);
    await change.waitFor();
    const sent = wrote("reserve").at(-1);
    assert.equal(sent.sessionId, "s-game");
    assert.equal(sent.hollow, "radius-5_8");
    assert.equal(sent.changeConfirmed, true);
    assert.match(sent.requestId, /^[0-9a-f-]{36}$/);
    // What the server answers is what shows: the sooner slot, and the other below.
    await page.getByRole("button", { name: /^Change (?!hollow)./ }).waitFor();
    await shot("reserved");

    // Change opens with the slot's own hollow; unchanged, there is nothing to save.
    await change.click();
    const save = page.getByRole("button", { name: /^Save / });
    await save.waitFor();
    assert.equal(await save.isDisabled(), true);
    await shot("change");
    await button("Go back").click();
    await change.waitFor();

    // Cancel asks first; a refusal keeps the dialog; the receipt follows.
    await button("Cancel slot").click();
    await dialog.waitFor();
    assert.equal(wrote("cancel-reservation").length, 0);
    await shot("cancel");
    await dialog.getByRole("button", { name: "Keep slot" }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(wrote("cancel-reservation").length, 0);
    await button("Cancel slot").click();
    state.refuse = "fail";
    await dialog.getByRole("button", { name: "Cancel slot" }).click();
    await dialog.getByText("Couldn’t save that.").waitFor();
    assert.equal(
      await dialog.getByRole("button", { name: "Cancel slot" }).isEnabled(),
      true,
    );
    await dialog.getByRole("button", { name: "Cancel slot" }).click();
    await toast(page, "Slot cancelled");
    await dialog.waitFor({ state: "hidden" });
    const cancelled = wrote("cancel-reservation").at(-1);
    assert.equal(cancelled.sessionId, "s-game");
    assert.equal(cancelled.slot, 1);
    assert.match(cancelled.requestId, /^[0-9a-f-]{36}$/);
    assert.notEqual(
      cancelled.requestId,
      wrote("cancel-reservation")[0].requestId,
    );
    await page
      .getByRole("button", { name: /^Change (?!hollow)./ })
      .waitFor({ state: "hidden" });

    // Request a hollow that is not stocked.
    await button("Request hollow").first().click();
    const note = page.getByRole("textbox", { name: "Note" });
    await note.waitFor();
    await shown(page, "Sharpeners see your note.").waitFor();
    assert.equal(await note.getAttribute("maxlength"), "300");
    // The hollow I already asked for is not offered again.
    const choices = page.getByRole("group", {
      name: "Hollows not on offer, deepest first",
    });
    assert.equal(
      await choices.getByRole("button", { name: /3\/8/ }).count(),
      0,
    );
    await choices.getByRole("button", { name: /3\/4/ }).click();
    await note.fill("For outdoor ice, please");
    await shot("request");
    await button(/^Request .*3\/4/).click();
    await toast(page, /^Requested .*3\/4/);
    const requested = wrote("request-hollow").at(-1);
    assert.equal(requested.hollow, "radius-3_4");
    assert.equal(requested.note, "For outdoor ice, please");
    await shown(page, /For outdoor ice, please/).waitFor();
    // Nothing is left to request.
    await button("Request hollow").first().waitFor({ state: "hidden" });

    // Withdraw has no dialog: one click, the receipt, the row gone.
    const withdraw = button(/^Withdraw /);
    assert.equal(await withdraw.count(), 2);
    await withdraw.first().click();
    await toast(page, /^Withdrew /);
    const withdrawn = wrote("withdraw-request").at(-1);
    assert.match(withdrawn.requestId, /^[0-9a-f-]{36}$/);
    await withdraw.nth(1).waitFor({ state: "hidden" });
    assert.equal(await withdraw.count(), 1);
    assert.equal(await page.getByRole("dialog").count(), 0);
    await shot("withdrawn");

    // Older sharpenings come on request.
    const older = button("Show older");
    assert.equal(await older.count(), 0);
    state.sharpening.history = Array.from({ length: 15 }, (_, index) => ({
      ...state.sharpening.history[0],
      sessionId: `s-old-${index}`,
      at: now - (index + 1) * 86400,
    }));
    await page.reload();
    await older.waitFor();
    const sharpened = shown(page, "Sharpened", { exact: true });
    const before = await sharpened.count();
    await older.click();
    await older.waitFor({ state: "hidden" });
    assert.equal((await sharpened.count()) - before, 3);
    assert.deepEqual(errors, []);
    await context.close();
  }
}
