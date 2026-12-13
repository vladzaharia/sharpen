import assert from "node:assert/strict";
import { assertTouchLink, fixtureMedia } from "../browser-media.mjs";
import { mockPlayer, playerUrl, setTextScale } from "./fixture.mjs";

const widths = [390, 820, 1440];
const heights = { 320: 568, 390: 844, 820: 1180, 1440: 900 };
// Thursday Dec 10 2026, noon in Los Angeles. The browser sits in Auckland, so a page that used the device's zone would be a day ahead.
const NOW = new Date("2026-12-10T20:00:00Z");

async function open(browser, origin, width, initial = {}, options = {}) {
  const context = await browser.newContext({
    viewport: { width, height: heights[width] },
    timezoneId: "Pacific/Auckland",
    ...options,
  });
  const page = await context.newPage();
  await page.clock.setFixedTime(NOW);
  await fixtureMedia(page);
  const state = await mockPlayer(page, origin, {
    today: "2026-12-10",
    ...initial,
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return { page, state, context, errors };
}

const noOverflow = async (page, label) =>
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    `${label}: wider than the viewport`,
  );

const shot = async (page, output, name, width) => {
  await settled(page);
  await noOverflow(page, `${name} ${width}`);
  await page.screenshot({
    path: `${output}/schedule-${name}-${width}.png`,
    fullPage: true,
  });
};

/** The column (0 is Monday) a day sits in, counted from the grid's own children. */
const column = (page, day) =>
  page.evaluate((key) => {
    const grid = document.querySelector(".sched-cal__grid");
    const kids = [...grid.children];
    return kids.indexOf(grid.querySelector(`[data-day="${key}"]`)) % 7;
  }, day);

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

export default async function ({ browser, origin, output }) {
  // Large text must reflow inside the page, even while the viewport itself is fixed.
  {
    const { page, context } = await open(browser, origin, 320, {
      events: true,
      waitlistSeat: "goalie",
    });
    await page.goto(playerUrl(origin, "/schedule"), {
      waitUntil: "domcontentloaded",
    });
    await page.locator(".sched-list--agenda").waitFor();
    await setTextScale(page, 150);
    const waiting = page.locator(".sched-row", {
      hasText: "2nd on the goalie waitlist",
    });
    await waiting.waitFor();
    assert.equal(
      await waiting.getByRole("radio", { name: "In", exact: true }).isChecked(),
      true,
    );
    assert.equal(
      await waiting
        .getByRole("radio", { name: "Out", exact: true })
        .isEnabled(),
      true,
    );
    assert.ok(
      await waiting.evaluate(
        (node) => node.scrollWidth <= node.clientWidth + 1,
      ),
    );
    await waiting.scrollIntoViewIfNeeded();
    await shot(page, output, "goalie-waitlist", 320);
    await page.locator(".player-page").evaluate((node) => node.scrollTo(0, 0));
    const filter = page.getByRole("button", { name: "Filter", exact: true });
    const bar = page.locator(".sched-bar");
    await shot(page, output, "large", 320);
    assert.ok(
      await bar.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    );
    await filter.click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Done" })
      .click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Month", exact: true }).click();
    const selected = page.locator('.sched-cell[aria-pressed="true"]');
    await selected.focus();
    await page.keyboard.press("ArrowRight");
    await page.getByRole("heading", { name: "Mon Dec 14" }).waitFor();
    await page.waitForFunction(
      () => document.activeElement?.getAttribute("data-day") === "2026-12-14",
    );
    await shot(page, output, "large-month", 320);
    assert.ok(
      await page
        .locator(".sched-cell")
        .evaluateAll(
          (nodes) =>
            nodes.length === 31 &&
            nodes.every(
              (node) =>
                node.getBoundingClientRect().width >= 44 &&
                node.getBoundingClientRect().left >= 0 &&
                node.getBoundingClientRect().right <= innerWidth &&
                node.scrollWidth <= node.clientWidth + 1,
            ),
        ),
    );
    await context.close();
  }
  // Sharpening reservations sit in the agenda, with the slot and hollow.
  for (const width of widths) {
    const { page, context, errors } = await open(browser, origin, width, {
      scheduleSharpening: true,
      scheduleNow: true,
    });
    await page.goto(playerUrl(origin, "/schedule"), {
      waitUntil: "domcontentloaded",
    });
    const row = page.locator(".sched-row", { hasText: "Sharpening" }).first();
    await row.waitFor();
    await row.getByText(/Slot 2/).waitFor();
    await assertTouchLink(row.getByRole("link", { name: "Sharpening" }));
    await assertTouchLink(page.locator(".sched-body a.player-teams").first());
    await row.getByText(/1\/2 inch/).waitFor();
    await shot(page, output, "sharpening", width);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Team events: the answer control on the open and the answered one only, the counts in words, the bar on the unanswered one.
  for (const width of widths) {
    const { page, state, context, errors } = await open(
      browser,
      origin,
      width,
      { events: true },
    );
    await page.goto(playerUrl(origin, "/schedule"), {
      waitUntil: "domcontentloaded",
    });
    const rowOf = (title) => page.locator(".sched-row", { hasText: title });
    const [open_, answered, ended, cancelled] = [
      "Team dinner",
      "Skills night",
      "Film review",
      "Pond hockey",
    ].map(rowOf);
    await open_.waitFor();
    for (const row of [open_, answered])
      assert.equal(await row.getByRole("radiogroup").count(), 1);
    for (const row of [ended, cancelled])
      assert.equal(await row.getByRole("radiogroup").count(), 0);
    await cancelled.getByText("Cancelled", { exact: true }).waitFor();
    await answered.getByText("6 in, 2 maybe", { exact: true }).waitFor();
    await ended.getByText("4 in, 1 maybe, 1 out", { exact: true }).waitFor();
    assert.equal(await open_.getByText(/\d+ (in|maybe|out)/).count(), 0);
    await answered.locator(".is-chosen", { hasText: "In" }).waitFor();
    for (const [row, bar] of [
      [open_, true],
      [answered, false],
      [ended, false],
      [cancelled, false],
    ])
      assert.equal(
        await row.evaluate((el) => el.matches(".sched-row--rail")),
        bar,
      );
    await shot(page, output, "events", width);

    // Answering saves, and the saved answer is what a fresh read shows.
    await open_.getByText("Maybe", { exact: true }).click();
    await open_.locator(".is-chosen", { hasText: "Maybe" }).waitFor();
    await page.waitForFunction(
      () =>
        ![...document.querySelectorAll(".sched-row--rail")].some((el) =>
          el.textContent.includes("Team dinner"),
        ),
    );
    const sent = state.actions.at(-1);
    assert.equal(sent.action, "event-answer");
    assert.equal(sent.eventId, "ev-open");
    assert.equal(sent.answer, "maybe");
    assert.match(sent.requestId, /^[0-9a-f-]{36}$/);
    await page.reload({ waitUntil: "domcontentloaded" });
    await open_.locator(".is-chosen", { hasText: "Maybe" }).waitFor();
    await open_.getByText("1 maybe", { exact: true }).waitFor();
    assert.equal(
      await open_.evaluate((el) => el.matches(".sched-row--rail")),
      false,
    );
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Every state at phone, tablet and desktop.
  for (const width of widths) {
    const { page, context, errors } = await open(browser, origin, width);
    await page.goto(playerUrl(origin, "/schedule"), {
      waitUntil: "domcontentloaded",
    });
    const list = page.locator(".sched-list--agenda");
    await list.waitFor();
    assert.equal(await page.locator("h1").textContent(), "Schedule");
    assert.equal(await list.getAttribute("aria-label"), "Dec 10 to Dec 16");
    assert.equal(await page.locator(".sched-row").count(), 5);
    assert.equal(
      await page
        .getByText("2nd on the skater waitlist", { exact: true })
        .count(),
      1,
      "waitlist place",
    );
    await shot(page, output, "agenda", width);

    // The filter: a sheet below 64rem, a column from it.
    if (width < 1024) {
      await page.getByRole("button", { name: "Filter" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await shot(page, output, "filter", width);
      await dialog.getByLabel(/^Games/).check();
      await dialog.getByRole("button", { name: "Done" }).click();
      await page.waitForFunction(
        () => !document.querySelector("[role=dialog]"),
      );
      assert.equal(await page.locator(".sched-row").count(), 1);
      await page.getByRole("button", { name: "Filter · 1" }).waitFor();
      assert.match(await page.locator(".sched-fline").textContent(), /Games/);
      await shot(page, output, "filtered", width);
      await page
        .locator(".sched-fline")
        .getByRole("button", { name: "Clear" })
        .click();
    } else {
      assert.equal(
        await page.getByRole("button", { name: /^Filter/ }).count(),
        0,
      );
      await page
        .locator(".sched-side")
        .getByLabel(/^Games/)
        .check();
      assert.equal(await page.locator(".sched-row").count(), 1);
      await shot(page, output, "filtered", width);
      await page
        .locator(".sched-side")
        .getByRole("button", { name: "Clear" })
        .click();
    }
    await page.waitForFunction(
      () => document.querySelectorAll(".sched-row").length === 5,
    );

    // A filter with no matches still gives a way to recover.
    const narrow = width < 1024;
    if (narrow) await page.getByRole("button", { name: "Filter" }).click();
    const filter = narrow
      ? page.getByRole("dialog")
      : page.locator(".sched-side");
    await filter.getByLabel(/^Ice times/).check();
    await filter.getByLabel(/^Iceplex/).check();
    if (narrow) await filter.getByRole("button", { name: "Done" }).click();
    await page.getByText("Nothing matches the filter.").waitFor();
    if (narrow)
      await page.getByRole("button", { name: "Filter · 2" }).waitFor();
    else await filter.waitFor();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await list.waitFor();
    assert.equal(await page.locator(".sched-row").count(), 5);

    // The month: December, then January across the turn of the year.
    await page.getByRole("button", { name: "Month" }).click();
    await page.getByRole("heading", { name: "December 2026" }).waitFor();
    assert.equal(await page.locator(".sched-cal__grid button").count(), 31);
    assert.equal(await page.locator(".sched-cal__grid i").count(), 1);
    assert.equal(await column(page, "2026-12-01"), 1, "Dec 1 is a Tuesday");
    await page.getByRole("button", { name: /^Thu Dec 10/ }).waitFor();
    assert.equal(
      await page
        .locator('.sched-cal__grid [aria-current="date"]')
        .getAttribute("data-day"),
      "2026-12-10",
      "today is read in the payload's zone",
    );
    await page
      .getByRole("button", { name: "Sun Dec 13, game against Owls" })
      .waitFor();
    await page.getByRole("button", { name: "Fri Dec 11, 2 more" }).waitFor();
    await page
      .getByRole("button", {
        name: "Mon Dec 21, game against Bears, cancelled",
      })
      .click();
    await page.getByRole("heading", { name: "Mon Dec 21" }).waitFor();
    await page.getByText("Kraken ice times not out yet").waitFor();
    assert.equal(
      await page.getByRole("link", { name: "Arena site" }).count(),
      1,
    );
    await page.getByText("Ice times through Dec 20").waitFor();
    await page.getByRole("button", { name: /^Sun Dec 13/ }).click();
    await shot(page, output, "month-dec", width);

    await page.getByRole("button", { name: "Next month" }).click();
    await page.getByRole("heading", { name: "January 2027" }).waitFor();
    await page.getByText("Kraken ice times not out yet").waitFor();
    assert.equal(await page.locator(".sched-cal__grid i").count(), 4);
    assert.equal(await column(page, "2027-01-01"), 4, "Jan 1 is a Friday");
    assert.equal(await column(page, "2026-12-31").catch(() => -1), -1);
    assert.ok(
      (await page.locator(".sched-cal__grid button").count()) === 31,
      "January has 31 days",
    );
    await page.getByRole("heading", { name: "Fri Jan 1" }).waitFor();
    await shot(page, output, "month-jan", width);

    // The week the clocks change: Sun Mar 14 2027, shown in the Los Angeles zone from an Auckland browser.
    for (let n = 0; n < 2; n++)
      await page.getByRole("button", { name: "Next month" }).click();
    await page.getByRole("heading", { name: "March 2027" }).waitFor();
    assert.equal(await page.locator(".sched-cal__grid i").count(), 0);
    assert.equal(await column(page, "2027-03-14"), 6, "Mar 14 is a Sunday");
    await page
      .getByRole("button", { name: "Sat Mar 13, game against Owls" })
      .click();
    await page.locator(".sched-daysec").getByText("7:15 PM").waitFor();
    await page
      .getByRole("button", { name: "Wed Mar 17, game against Ice Hogs" })
      .click();
    await page.locator(".sched-daysec").getByText("7:15 PM").waitFor();
    await shot(page, output, "month-march", width);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Empty, failure, loading.
  for (const width of widths) {
    for (const [name, initial] of [
      ["empty", { empty: true }],
      ["failure", { scheduleFail: true }],
      ["loading", { slow: 4000 }],
    ]) {
      const { page, context } = await open(browser, origin, width, initial);
      await page.goto(playerUrl(origin, "/schedule"), {
        waitUntil: "domcontentloaded",
      });
      if (name === "loading") await page.locator(".sched-loading").waitFor();
      else if (name === "failure")
        await page.getByRole("button", { name: /try again|retry/i }).waitFor();
      else {
        const empty = page.locator(".sched-main .empty");
        await empty
          .getByText("Nothing scheduled for Dec 10 to Dec 16.")
          .waitFor();
        assert.equal(
          await page.getByRole("button", { name: /^Filter/ }).count(),
          0,
        );
        assert.equal(
          await page.getByRole("complementary", { name: "Filter" }).count(),
          0,
        );
        await page.getByRole("button", { name: "Month" }).click();
        await page.getByRole("heading", { name: "December 2026" }).waitFor();
        await page.getByText("Nothing scheduled.", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Week" }).click();
        await shot(page, output, name, width);
        await empty.getByRole("button", { name: "Next 7 days" }).click();
        await empty
          .getByText("Nothing scheduled for Dec 10 to Dec 23.")
          .waitFor();
        await context.close();
        continue;
      }
      await shot(page, output, name, width);
      await context.close();
    }
  }

  // Ice times off: no ice kinds and no arenas in the filter.
  {
    const { page, context } = await open(browser, origin, 390, {
      scheduleNoIce: true,
    });
    await page.goto(playerUrl(origin, "/schedule"), {
      waitUntil: "domcontentloaded",
    });
    await page.locator(".sched-list--agenda").waitFor();
    await page.getByRole("button", { name: "Filter" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    assert.equal(await dialog.getByLabel(/^Drop in/).count(), 0);
    assert.equal(await dialog.getByText("Arena").count(), 0);
    await context.close();
  }

  // An area with no regions shows its arenas with no heading.
  {
    const { page, context } = await open(browser, origin, 390);
    await page.goto(playerUrl(origin, "/schedule"), {
      waitUntil: "domcontentloaded",
    });
    await page.locator(".sched-list--agenda").waitFor();
    await page.getByRole("button", { name: "Filter" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/^Kraken/).waitFor();
    assert.equal(await dialog.locator(".nav-heading").count(), 0);
    await context.close();
  }

  // Regions: arenas sit under their region's heading, in the order given, and an arena with no region comes last without one.
  for (const width of widths) {
    const { page, context, errors } = await open(browser, origin, width, {
      scheduleRegions: true,
    });
    await page.goto(playerUrl(origin, "/schedule"), {
      waitUntil: "domcontentloaded",
    });
    await page.locator(".sched-list--agenda").waitFor();
    // A sheet below 64rem, a column from it.
    const narrow = width < 1024;
    if (narrow) await page.getByRole("button", { name: "Filter" }).click();
    const dialog = narrow
      ? page.getByRole("dialog")
      : page.locator(".sched-side");
    await dialog.waitFor();
    const sections = await dialog
      .getByRole("group", { name: /Sound$/ })
      .evaluateAll((groups) =>
        groups.map((group) => ({
          heading: group.querySelector(".nav-heading")?.textContent,
          arenas: [...group.querySelectorAll(".sched-check span")].map(
            (one) => one.textContent,
          ),
        })),
      );
    assert.deepEqual(sections, [
      { heading: "South Sound", arenas: ["Iceplex"] },
      { heading: "North Sound", arenas: ["Kraken"] },
    ]);
    assert.equal(await dialog.locator(".nav-heading").count(), 2);
    // The unregioned arena is the last one and sits under no heading.
    const last = await dialog
      .locator(".sched-group")
      .last()
      .evaluate((fieldset) => {
        const tail = fieldset.lastElementChild;
        return {
          heading: tail.querySelector(".nav-heading"),
          label: tail.textContent,
        };
      });
    assert.equal(last.heading, null);
    assert.match(last.label, /^Glacier/);
    await dialog.getByLabel(/^Iceplex/).check();
    await page.locator(".sched-check input:checked").first().waitFor();
    await shot(page, output, "filter-regions", width);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Reduced motion: no animation runs.
  {
    const { page, context } = await open(
      browser,
      origin,
      390,
      {},
      {
        reducedMotion: "reduce",
      },
    );
    await page.goto(playerUrl(origin, "/schedule"), {
      waitUntil: "domcontentloaded",
    });
    await page.locator(".sched-row").first().waitFor();
    assert.equal(
      await page
        .locator(".sched-row")
        .first()
        .evaluate((row) => getComputedStyle(row).animationName),
      "none",
    );
    await context.close();
  }

  // Writes, from the phone.
  const { page, state, context, errors } = await open(browser, origin, 390);
  await page.goto(playerUrl(origin, "/schedule"), {
    waitUntil: "domcontentloaded",
  });
  await page.locator(".sched-list--agenda").waitFor();

  // "Next 7 days" widens the list; past two weeks it reads the longer range.
  for (const to of ["Dec 23", "Dec 30"]) {
    await page.getByRole("button", { name: "Next 7 days" }).click();
    await page.waitForFunction(
      (label) =>
        document
          .querySelector(".sched-list--agenda")
          ?.getAttribute("aria-label") === `Dec 10 to ${label}`,
      to,
    );
  }
  assert.ok(
    state.reads.some(
      (read) =>
        read.includes("from=2026-12-10") && read.includes("to=2026-12-30"),
    ),
  );

  // Answering a game from its row: the version rides along.
  const game = page.locator(".sched-row", { hasText: "Owls" }).first();
  assert.equal(
    await game.getByRole("radio", { name: "In", exact: true }).isChecked(),
    true,
  );
  await game.getByText("Maybe", { exact: true }).click();
  await page
    .getByText(/Maybe for Sunday\./)
    .first()
    .waitFor();
  const answered = state.actions.at(-1);
  assert.equal(answered.action, "answer");
  assert.equal(answered.status, "maybe");
  assert.equal(answered.expectedVersion, 1);
  assert.match(answered.requestId, /^[0-9a-f-]{36}$/);

  // Going on an ice time: a Drop in asks Skater or Goalie first.
  const drop = page
    .locator(".sched-row", { hasText: "Kraken" })
    .filter({ hasText: "Drop in" })
    .first();
  await drop.getByRole("button", { name: "Going" }).click();
  const picking = page.waitForResponse(
    (response) =>
      response.url().includes("/api/player/action") &&
      response.request().method() === "POST",
  );
  await drop.getByRole("button", { name: "Skater" }).click();
  await picking;
  const picked = state.actions.at(-1);
  assert.equal(picked.action, "ice-pick");
  assert.equal(picked.going, true);
  assert.equal(picked.as, "skater");
  assert.match(picked.requestId, /^[0-9a-f-]{36}$/);

  // A full ice time shows Full and joins the waitlist.
  const full = page.locator(".sched-row", { hasText: "Iceplex" }).first();
  await full.getByText("Full").waitFor();
  await full.getByRole("button", { name: "Waitlist" }).click();
  const joining = page.waitForResponse(
    (response) =>
      response.url().includes("/api/player/action") &&
      response.request().method() === "POST",
  );
  await full.getByRole("button", { name: "Skater" }).click();
  await joining;
  assert.equal(state.actions.at(-1).action, "ice-pick");

  // A refused write says so and leaves the control usable.
  state.refuse = "fail";
  assert.equal(
    await game.getByRole("radio", { name: "Maybe", exact: true }).isChecked(),
    true,
  );
  await game.getByText("Out", { exact: true }).click();
  await page.getByText("Couldn’t save that.").first().waitFor();
  await game.locator("fieldset.player-answer[aria-disabled=false]").waitFor();
  assert.equal(
    await game.getByRole("radio", { name: "Maybe", exact: true }).isChecked(),
    true,
  );
  assert.equal(
    await game.getByRole("radio", { name: "Out", exact: true }).isEnabled(),
    true,
  );

  // The row opens its game.
  await game.getByRole("link", { name: /vs Owls/ }).click();
  await page.waitForURL(/\/apps\/player\/games\//);
  assert.deepEqual(errors, []);
  await context.close();
}
