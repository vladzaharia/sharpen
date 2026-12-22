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
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const dialog = page.getByRole("dialog");
    const button = (name, root = page) =>
      root.getByRole("button", { name, exact: true });
    const inside = (name) => button(name, dialog);
    const pairPicker = dialog.getByRole("combobox", {
      name: "Pair",
      exact: true,
    });
    const select = async (name, choice) => {
      await dialog.getByRole("combobox", { name, exact: true }).click();
      await page.getByRole("option", { name: choice }).click();
    };
    const shot = async (name, fullPage = false) => {
      await settled(page);
      await noOverflow(page, `${name} ${width}`);
      await page.screenshot({
        path: `${output}/skate-${name}-${width}.png`,
        fullPage,
      });
    };
    const add = async (name, interval) => {
      await dialog.getByLabel("Pair name on this device").fill(name);
      await dialog
        .getByRole("spinbutton", { name: "Outings between sharpenings" })
        .fill(interval);
      await inside("Add pair").click();
    };
    const pageLog = () =>
      page.evaluate(() => {
        const key = Object.keys(localStorage).find((key) =>
          key.startsWith("sharpen-skates:v1:"),
        );
        return key ? JSON.parse(localStorage.getItem(key)) : null;
      });
    const url = playerUrl(origin, "/sharpening");
    await page.goto(`${url}&skates=log`);
    await dialog.getByRole("heading", { name: "Add pair" }).waitFor();
    assert.equal(await pageLog(), null);
    await add("Home ice", "1");
    await dialog.getByRole("heading", { name: "Log a skate" }).waitFor();
    assert.equal((await pageLog()).entries.length, 0);
    assert.equal(await pairPicker.textContent(), "Home ice");
    assert.equal(
      await dialog.getByLabel("Time", { exact: true }).inputValue(),
      "12:00",
    );
    await shot("outing");
    await select("Outing", /^Game/);
    await inside("Log a skate").click();
    await page.getByText("Sharpening due", { exact: true }).waitFor();
    await page.getByText("Outing logged.", { exact: true }).waitFor();
    await page.waitForURL(url);
    const first = (await pageLog()).pairs[0];
    assert.match(first.id, /^[a-f0-9-]{36}$/);
    await page.reload();
    await page.getByText("1 of 1 outing", { exact: true }).waitFor();
    await button("Link sharpening").click();
    await dialog
      .getByRole("combobox", { name: "Completed sharpening" })
      .click();
    await page.getByRole("option", { name: /5\/8/ }).waitFor();
    await shot("cut");
    assert.equal(await page.getByRole("option").count(), 2);
    await page.getByRole("option", { name: /5\/8/ }).click();
    await inside("Link sharpening").click();
    await page.getByText("0 of 1 outing", { exact: true }).waitFor();
    assert.equal(
      await page.getByText("Sharpening due", { exact: true }).count(),
      0,
    );
    await button("Add pair").click();
    await add("Backup", "6");
    await page.getByText("0 of 6 outings", { exact: true }).waitFor();
    await page.goto(`${url}&skates=log&pair=${first.id}`);
    await pairPicker.waitFor();
    assert.equal(await pairPicker.textContent(), "Home ice");
    assert.equal((await pageLog()).entries.length, 2);
    await inside("Log a skate").click();
    await page.getByText("Sharpening due", { exact: true }).waitFor();
    await page.getByText("Outing logged.", { exact: true }).waitFor();
    await page
      .getByText("Home ice", { exact: true })
      .evaluate((name) => name.scrollIntoView({ block: "center" }));
    await shot("log", true);
    await button("View log").click();
    await dialog.getByRole("heading", { name: "Skate log" }).waitFor();
    const historyUrl = new URL(page.url());
    assert.equal(historyUrl.searchParams.get("skates"), "history");
    assert.equal(historyUrl.searchParams.has("pair"), false);
    await page.goBack();
    await dialog.waitFor({ state: "hidden" });
    await page.goForward();
    await dialog.getByRole("heading", { name: "Skate log" }).waitFor();
    assert.equal(page.url(), historyUrl.href);
    await shot("entries");
    await inside("Edit").first().click();
    await select("Pair", "Backup");
    await inside("Save changes").click();
    await dialog.getByRole("heading", { name: "Skate log" }).waitFor();
    assert.equal(
      (await pageLog()).entries.at(-1).pairId,
      (await pageLog()).pairs[1].id,
    );
    await inside("Edit").first().click();
    await inside("Remove outing").click();
    await page.getByRole("dialog", { name: "Remove outing?" }).waitFor();
    await inside("Remove outing").click();
    await dialog.getByRole("heading", { name: "Skate log" }).waitFor();
    assert.equal((await pageLog()).entries.length, 2);
    state.sharpening.history[0].outcome = "not-sharpened";
    await page.goto(`${url}&skates=log&pair=gone`);
    await pairPicker.waitFor();
    assert.equal(await inside("Log a skate").isDisabled(), true);
    await inside("Go back").click();
    await page.getByText("1 of 1 outing", { exact: true }).waitFor();
    assert.deepEqual(
      (await pageLog()).entries.map((entry) => entry.kind),
      ["game"],
    );
    // A second account on the same device has a different private log.
    state.profileExtra = { discord_id: "200000000000000009" };
    state.sharpening.viewer = { discordId: state.profileExtra.discord_id };
    await page.reload();
    await button("Add pair").waitFor();
    assert.equal(await page.getByText("Home ice", { exact: true }).count(), 0);
    assert.equal(await button("View log").count(), 0);
    assert.deepEqual(state.actions, []);
    assert.deepEqual(errors, []);
    await context.close();
  }
}

export default async function ({ browser, origin, output }) {
  await skateLog({ browser, origin, output });
  const now = PINNED_NOW;
  for (const width of widths) {
    for (const [name, initial] of Object.entries(states(now))) {
      const { page, context } = await open(browser, origin, width, {
        now,
        ...initial,
      });
      await page.goto(playerUrl(origin, "/sharpening"), {
        waitUntil: "domcontentloaded",
      });
      if (name === "loading") await page.locator(".player-loading").waitFor();
      else if (name === "failure")
        await page.getByRole("button", { name: /try again/i }).waitFor();
      else if (name === "empty") {
        const empty = page.getByText("No sessions open.", { exact: true });
        const skates = page.getByRole("heading", { name: "My skates" });
        await skates.waitFor();
        assert.equal(await page.locator(".player-sharp .empty").count(), 1);
        assert.equal(
          await page.getByRole("region", { name: "My next slot" }).count(),
          0,
        );
        const emptyBox = await empty.boundingBox();
        const panelBox = await skates
          .locator("xpath=ancestor::section")
          .boundingBox();
        assert.equal(
          emptyBox.x,
          panelBox.x,
          "the empty state aligns with My skates",
        );
        assert.ok(panelBox.y > emptyBox.y);
        assert.equal(await page.getByText("Not set").count(), 1);
      } else if (name === "partial") {
        await page.getByText("Hollow", { exact: true }).waitFor();
        assert.equal(await page.getByText("On skates").count(), 0);
        assert.equal(await page.getByText("Not set").count(), 0);
        assert.equal(await page.locator(".player-sharp__hollow").count(), 1);
        await page
          .getByRole("heading", { name: "Skate log", exact: true })
          .waitFor();
        await page.getByText("Track outings between sharpenings.").waitFor();
        assert.equal(await page.getByText("5/8").first().isVisible(), true);
      } else if (name === "unregistered") {
        await page.getByText("You’re not registered yet.").waitFor();
        assert.equal(
          await page.getByRole("link", { name: "Register" }).count(),
          1,
        );
        for (const button of await page
          .getByRole("button", { name: "Reserve" })
          .all())
          assert.equal(await button.isDisabled(), true);
        // The directory names the place for everyone; the page shows no panel.
        assert.equal(
          await page.getByRole("main").getByText("My skates").count(),
          0,
        );
      } else {
        await page.locator(".player-sharp__when").first().waitFor();
        // Every open session shows; the one I hold is the card above, not a row.
        assert.equal(await page.getByText("Blue Team vs Wolves").count(), 1);
        await assertTouchLink(
          page.locator(".player-sharp__opening a.player-teams").first(),
        );
        assert.equal(await page.getByText("Open skate").count(), 1);
        assert.equal(await page.getByText("1 slot left").count(), 1);
        assert.equal(await page.getByText("3 slots left").count(), 1);
        assert.equal(await page.getByText("Full", { exact: true }).count(), 1);
        assert.equal(
          await page.getByText("Closed", { exact: true }).count(),
          1,
        );
        const reserve = page.getByRole("button", { name: "Reserve" });
        assert.equal(await reserve.count(), 4);
        // Soonest first: Closed, the game's session, Open skate, Full.
        assert.equal(await reserve.nth(0).isDisabled(), true);
        assert.equal(await reserve.nth(1).isEnabled(), true);
        assert.equal(await reserve.nth(2).isEnabled(), true);
        assert.equal(await reserve.nth(3).isDisabled(), true);
        const next = page.getByRole("region", { name: "My next slot" });
        assert.equal(
          await next.getByRole("img", { name: "12:10 PM" }).count(),
          1,
        );
        assert.equal(
          await next.evaluate((node) => getComputedStyle(node).borderTopWidth),
          "0px",
        );
        assert.match(await next.textContent(), /12:10\s*PM PT/);
        assert.equal(await page.locator(".calendar-visitor").count(), 0);
        // My slot: number, hollow, Change and Cancel.
        await page.getByText("Slot 3").waitFor();
        await page.getByText("Sharpened last").waitFor();
        await page.getByRole("button", { name: "Change" }).waitFor();
        await page.getByRole("button", { name: "Cancel" }).waitFor();
        // My skates holds both hollows, my request and its Withdraw.
        await page.getByText("On skates").waitFor();
        await page.getByText('Requested FIRE 3/8"').waitFor();
        await page.getByText("For outdoor ice").waitFor();
        await page.getByRole("button", { name: "Withdraw" }).waitFor();
        await page.getByRole("button", { name: "Request hollow" }).waitFor();
        // History: outcome and passes.
        await page.getByText("2 passes").waitFor();
        await page.getByText("Sharpened", { exact: true }).first().waitFor();
        await page.getByText("Not sharpened").waitFor();
      }
      await settled(page);
      await noOverflow(page, `sharpening ${name} ${width}`);
      // A fact line holds only facts: bare text there starts inside the clipped gutter and is cut.
      assert.equal(
        await page.evaluate(
          () =>
            [...document.querySelectorAll(".player-facts")].filter((line) =>
              [...line.childNodes].some(
                (node) => node.nodeType === 3 && node.textContent.trim(),
              ),
            ).length,
        ),
        0,
        `sharpening ${name} ${width}: bare text in a fact line`,
      );
      await page.screenshot({
        path: `${output}/sharpening-${name}-${width}.png`,
        fullPage: true,
      });
      if (name === "unregistered") {
        await page.getByRole("link", { name: "Register" }).click();
        await page.waitForURL(playerUrl(origin, "/profile"));
        await page.getByRole("button", { name: "Register" }).waitFor();
      }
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
    const next = page.getByRole("region", { name: "My next slot" });
    const dialog = page.getByRole("dialog");
    const checkSlot = async (where) => {
      const text = await where.textContent();
      assert.match(text, /Sat Dec 12/);
      assert.match(text, /12:03\s*AM PT/);
      assert.match(text, /Sat 3:03\s*AM EST/);
    };
    await checkSlot(next);
    await next.getByRole("button", { name: "Cancel" }).click();
    await checkSlot(dialog);
    await dialog.getByRole("button", { name: "Keep slot" }).click();
    await next.getByRole("button", { name: "Change" }).click();
    await page.getByRole("dialog", { name: "Change reservation" }).waitFor();
    await checkSlot(dialog);
    await dialog.getByRole("combobox", { name: "Hollow", exact: true }).click();
    await page.getByRole("option", { name: '1/2"' }).click();
    await dialog.getByText("Fri Dec 11 · 11:58 PM PT").waitFor();
    await dialog.getByText("Sat 2:58 AM EST").waitFor();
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
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await page.getByText("Reservation updated for Fri 11:58 PM PT.").waitFor();
    const saved = state.actions.filter(({ action }) => action === "reserve");
    assert.equal(saved.length, 1);
    assert.equal(saved[0].sessionId, mine.sessionId);
    assert.equal(saved[0].changeConfirmed, true);
    assert.equal(state.sharpening.reservations.length, 1);
    await next.getByText("Sat 2:58 AM EST").waitFor();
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
    await page.getByText("Slot 3").waitFor();
    const dialog = page.getByRole("dialog");
    const gone = () =>
      page.waitForFunction(() => !document.querySelector("[role=dialog]"));
    const wrote = (name) => state.actions.filter((a) => a.action === name);
    const reserveGame = () =>
      page
        .locator(".player-row", { hasText: "Blue Team vs Wolves" })
        .getByRole("button", { name: "Reserve" });
    const shot = async (name) => {
      await settled(page);
      await page.screenshot({
        path: `${output}/sharpening-${name}-${width}.png`,
        fullPage: true,
      });
    };

    // Reserve. Opening the layer reserves nothing.
    await reserveGame().click();
    await page.getByRole("dialog", { name: "Reserve slot" }).waitFor();
    await dialog.getByText("Hollow on skates").waitFor();
    assert.equal(wrote("reserve").length, 0);
    // The saved hollow differs from the one on the skates: the change and its cost show.
    await dialog.getByText("10 passes per blade").waitFor();
    await dialog.getByRole("img").waitFor();
    await shot("reserve");
    await dialog.getByRole("button", { name: "Go back" }).click();
    await gone();
    assert.equal(state.actions.length, 0);

    // A refusal keeps the layer and says so.
    state.refuse = "fail";
    await reserveGame().click();
    await dialog.getByRole("button", { name: "Confirm reservation" }).click();
    await page.getByText("Couldn’t save that.").first().waitFor();
    assert.equal(await dialog.isVisible(), true);
    assert.equal(
      await dialog
        .getByRole("button", { name: "Confirm reservation" })
        .isEnabled(),
      true,
    );
    // A toast may sit over the footer on a phone: send the click to the control itself.
    await dialog
      .getByRole("button", { name: "Confirm reservation" })
      .dispatchEvent("click");
    await page.getByText("Reserved Sun 12 PM PT.").waitFor();
    await gone();
    const sent = wrote("reserve").at(-1);
    assert.equal(sent.sessionId, "s-game");
    assert.equal(sent.hollow, "radius-5_8");
    assert.equal(sent.changeConfirmed, true);
    assert.match(sent.requestId, /^[0-9a-f-]{36}$/);
    // The server's answer is what shows: two slots now, the later one a plain row, not a panel of one.
    await page
      .locator(".player-facts")
      .filter({ hasText: /^Slot \dHollow/ })
      .first()
      .waitFor();
    assert.equal(await page.getByText("Also booked").count(), 0);
    await shot("reserved");

    // Change reopens the layer for that session with its hollow.
    await page.getByRole("button", { name: "Change" }).first().click();
    await page.getByRole("dialog", { name: "Change reservation" }).waitFor();
    await dialog.getByRole("button", { name: "Save changes" }).waitFor();
    await page.getByText(/^Reserved /).waitFor({ state: "hidden" });
    await dialog.getByText("Hollow on skates").waitFor();
    await shot("change");
    await dialog.getByRole("button", { name: "Go back" }).click();
    await gone();

    // Cancel asks first; a refusal keeps the dialog; the receipt follows.
    await page
      .getByRole("button", { name: "Cancel", exact: true })
      .first()
      .click();
    await dialog.getByText(/Cancel slot \d\?/).waitFor();
    assert.equal(wrote("cancel-reservation").length, 0);
    await shot("cancel");
    await dialog.getByRole("button", { name: "Keep slot" }).click();
    await gone();
    assert.equal(wrote("cancel-reservation").length, 0);
    await page
      .getByRole("button", { name: "Cancel", exact: true })
      .first()
      .click();
    state.refuse = "fail";
    await dialog.getByRole("button", { name: "Cancel slot" }).click();
    await dialog.getByText("Couldn’t save that.").waitFor();
    assert.equal(
      await dialog.getByRole("button", { name: "Cancel slot" }).isEnabled(),
      true,
    );
    await dialog
      .getByRole("button", { name: "Cancel slot" })
      .dispatchEvent("click");
    await page.getByText(/Cancelled slot \d, /).waitFor();
    await gone();
    const cancelled = wrote("cancel-reservation").at(-1);
    assert.equal(cancelled.sessionId, "s-game");
    assert.equal(cancelled.slot, 1);
    assert.match(cancelled.requestId, /^[0-9a-f-]{36}$/);
    assert.notEqual(
      cancelled.requestId,
      wrote("cancel-reservation")[0].requestId,
    );
    await page.waitForFunction(
      () => document.querySelectorAll(".player-sharp__facts").length === 1,
    );

    // Request a hollow that is not stocked.
    await page.getByRole("button", { name: "Request hollow" }).click();
    await dialog.getByLabel("Note").waitFor();
    await dialog.getByText("Sharpeners see your note.").waitFor();
    assert.equal(
      await dialog.getByLabel("Note").getAttribute("maxlength"),
      "200",
    );
    // The hollow I already asked for is not offered again.
    await dialog.getByRole("combobox", { name: "Hollow" }).click();
    assert.equal(
      await page.getByRole("option", { name: 'FIRE 3/8"' }).count(),
      0,
    );
    await page.getByRole("option", { name: '3/4"' }).click();
    await dialog.getByLabel("Note").fill("For outdoor ice, please");
    await shot("request");
    await dialog
      .getByRole("button", { name: "Request hollow" })
      .dispatchEvent("click");
    await page.getByText('Requested 3/4".').waitFor();
    await gone();
    const requested = wrote("request-hollow").at(-1);
    assert.equal(requested.hollow, "radius-3_4");
    assert.equal(requested.note, "For outdoor ice, please");
    await page.getByText("For outdoor ice, please").waitFor();
    // Nothing is left to request.
    assert.equal(
      await page.getByRole("button", { name: "Request hollow" }).count(),
      0,
    );

    // Withdraw has no dialog: one click, the receipt, the row gone.
    await page
      .getByRole("button", { name: "Withdraw" })
      .first()
      .dispatchEvent("click");
    await page.getByText(/Withdrew /).waitFor();
    const withdrawn = wrote("withdraw-request").at(-1);
    assert.match(withdrawn.requestId, /^[0-9a-f-]{36}$/);
    await page.waitForFunction(
      () => document.querySelectorAll(".player-sharp__request").length === 1,
    );
    await shot("withdrawn");
    assert.deepEqual(errors, []);
    await context.close();
  }
}
