// @ts-check
// The training scenes of scripts/hone-browser-check.mjs.

import assert from "node:assert/strict";
import { openAccount } from "../account-controls.mjs";
import { open, origin } from "../gameday-harness.mjs";
import { mockHone } from "../hone-browser-fixture.mjs";
import {
  drillRow,
  hubHeading,
  openDoor,
  visitHone,
  workoutsPlace,
} from "../hone-menu.mjs";
import { userAgent } from "../mobile-browser-fixture.mjs";
import { playerUrl, zone } from "../player-checks/fixture.mjs";
import { button, capture, heading, home, radio } from "./frame.mjs";

/** @param {Harness} t @param {Traffic} traffic */
export async function practice(t, traffic) {
  const { page } = t;
  await openDoor(page, "Basics");
  await heading(page, "OnIce Training");
  await drillRow(page, "Three-point handles").waitFor();
  await button(page, "Basics").click();
  await heading(page, "36 drills");
  await page
    .getByRole("searchbox", { name: "Find a drill" })
    .fill("Staggered entry");
  await drillRow(page, "Staggered entry").click();
  await heading(page, "Staggered entry");
  await radio(page, "Solo").click();
  await heading(page, "Carry over the blue line");
  await radio(page, "Pair").click();
  await heading(page, "Staggered entry");
  const sweaters = page.locator(".hone-rink [data-jersey] text");
  assert.deepEqual((await sweaters.allTextContents()).sort(), ["24", "B"]);
  await page
    .locator(".hone-rink")
    .getByText("Blue line", { exact: true })
    .waitFor();
  assert.match(
    (await page
      .locator(".hone-drill-page__beats button")
      .first()
      .textContent()) ?? "",
    /^You start wide with B /,
  );
  const start = button(page, /^Start drill/);
  const [play, add] = await Promise.all([
    start.boundingBox(),
    button(page, "Add to plan").boundingBox(),
  ]);
  assert.ok(play && add && play.height >= 44 && add.height >= 44);
  assert.ok(
    add.y >= play.y + play.height,
    "Add to plan sits clear of Start drill",
  );
  assert.equal(
    await start.evaluate((el) => {
      const text = document.createRange();
      const label = [...el.childNodes].find(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
      );
      if (!label) return 0;
      text.selectNodeContents(label);
      return text.getClientRects().length;
    }),
    1,
    "Start drill stays on one line",
  );
  assert.match(
    (await page.locator(".hone-drill-page__fact").first().textContent()) ?? "",
    /^2 skaters$/,
  );
  await button(page, "Save").click();
  await button(page, "Saved").waitFor();
  await button(page, "Add to plan").click();
  await button(page, "In plan").waitFor();
  assert.deepEqual(
    traffic.writes.map((w) => w.action === "practice" && w.change.op),
    ["favorite", "edit"],
  );
  const edit = traffic.writes[1];
  assert.ok(edit?.action === "practice" && edit.change.op === "edit");
  const { change } = edit;
  assert.equal(change.setup.people, 2);
  assert.deepEqual(change.drills, [0]);
  await button(page, /^Start drill/).click();
  const focus = page.locator('.hone-rink [data-jersey="focus"] text');
  assert.equal(await focus.textContent(), "24");
  const mate = page.locator('.hone-rink [data-jersey="teammate"] text');
  assert.equal(await mate.textContent(), "B");
  await button(page, "Switch roles").click();
  // The reader keeps the color and takes the other's place.
  assert.equal(await focus.textContent(), "24");
  assert.equal(await mate.textContent(), "A");
  await t.context.clock.fastForward("01:00");
  await button(page, "Done").click();
  await page.getByText("In the log", { exact: true }).waitFor();
  await button(page, "Log").click();
  await page.locator("summary.hone-log__row").first().click();
  // The log's own row: the side lists drills of the same name beside it.
  await page
    .locator(".hone-library__log-in button.hone-library__row")
    .filter({ hasText: "Staggered entry" })
    .waitFor();
  assert.equal(await page.locator("summary.hone-log__row").count(), 1);
  assert.equal(traffic.writes.length, 3, "The session is logged once");
  const completion = traffic.writes[2];
  assert.ok(completion?.action === "practice");
  assert.ok(
    completion.change.op === "complete" &&
      completion.change.elapsed &&
      completion.change.elapsed >= 60,
  );
  const { elapsed, ...details } = completion.change;
  assert.deepEqual(details, {
    op: "complete",
    drills: [0],
    people: 2,
    goalie: false,
  });
  await radio(page, "Sessions").click();
  await heading(page, "34 sessions");
  const [header, catalog] = await Promise.all([
    page.locator(".hone-library__top").boundingBox(),
    page.locator(".hone-library").boundingBox(),
  ]);
  assert.ok(header && catalog);
  assert.equal(
    header.width,
    catalog.width,
    "Opening the log must not narrow the catalog header",
  );
}

/** @param {Harness} t @param {Traffic} traffic */
export async function savedSession(t, traffic) {
  const { page } = t;
  await button(page, "Group plan").click();
  await heading(page, /^No drills ?yet$/);
  await button(page, "Build a plan").click();
  await button(page, "Build a plan").click();
  await button(page, "Start session").waitFor();
  const named = await page
    .getByRole("list", { name: "Session plan", exact: true })
    // The first button of a row is its handle.
    .locator('button[aria-label$=" min"]')
    .first()
    .getAttribute("aria-label");
  const first = named?.replace(/, \d+ min$/, "");
  assert.ok(first);
  await button(page, "Back").click();
  await hubHeading(page, "Training");
  await button(page, "Start session").click();
  await page.getByRole("heading", { name: /^Drill 1 of/ }).waitFor();
  await page.getByText(first, { exact: true }).first().waitFor();
  await button(page, "End session").click();
  await page
    .getByRole("dialog", { name: "End session?" })
    .getByRole("button", { name: "End session", exact: true })
    .click();
  await hubHeading(page, "Training");
  assert.deepEqual(
    traffic.writes.map((w) => w.action === "practice" && w.change.op),
    ["build"],
  );
}

/** @param {Harness} t @param {Traffic} traffic */
export async function practiceDraft(t, traffic) {
  const { page } = t;
  const origin = page.url();
  await visitHone(page, "OnIce Training");
  /** @param {string} name */
  const tab = (name) => page.getByRole("radio", { name, exact: true });
  // A phone's way into a plan with no drills yet is beside the drills.
  const mine = page.getByRole("button", { name: /^My plan/ });
  const drills = async () => {
    await tab("Drills").click();
    await mine.waitFor();
  };
  // A tab is a step of its own inside the editor: Back over it asks nothing.
  const sessions = async () => {
    await page.evaluate(() => history.back());
    await tab("Sessions").and(page.locator(":checked")).waitFor();
  };
  await drills();
  await mine.click();
  const minutes = page.getByRole("spinbutton", {
    name: "Minutes",
    exact: true,
  });
  // The setup is a sheet over a phone's plan, and the plan keeps its draft.
  const setup = async () => {
    await button(page, "Build a plan").click();
    return minutes.inputValue();
  };
  const close = async () => {
    await button(page, "Close").click();
    await minutes.waitFor({ state: "detached" });
  };
  await setup();
  await minutes.fill("42");
  await close();
  await page.goBack();
  await mine.waitFor();
  await page.goForward();
  assert.equal(await setup(), "42");
  await close();
  await page.goBack();
  await mine.waitFor();
  await sessions();
  const training = page.url();
  // The first Back stays in the practice editor. Leaving it asks once.
  await page.evaluate(() => history.back());
  const discard = page.getByRole("dialog", {
    name: "Discard changes?",
  });
  await discard
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  await discard.waitFor({ state: "detached" });
  await page.waitForURL(training);
  // The question took a history entry of its own, so nothing lies ahead: the
  // draft is reached through its button.
  await drills();
  await mine.click();
  assert.equal(await setup(), "42");
  await close();
  // The plan is a sheet over the page with Hone+, closed like any other.
  await button(page, "Close").click();
  await mine.waitFor();
  await sessions();
  await page.evaluate(() => history.back());
  await discard.getByRole("button", { name: "Discard", exact: true }).click();
  await page.waitForURL(origin);
  await discard.waitFor({ state: "detached" });
  assert.deepEqual(traffic.writes, []);
}

/** A team pressed over an unsaved plan, then refused, is not left marked.
 * @param {Harness} t */
export async function draftKeepsTeam(t) {
  const { page } = t;
  await visitHone(page, "OnIce Training");
  await page.getByRole("radio", { name: "Drills", exact: true }).click();
  await page.getByRole("button", { name: /^Group plan/ }).click();
  // The setup is a sheet over the plan, and the plan keeps its draft.
  await button(page, "Build a plan").click();
  const minutes = page.getByRole("spinbutton", {
    name: "Minutes",
    exact: true,
  });
  await minutes.fill("42");
  await button(page, "Close").click();
  await minutes.waitFor({ state: "detached" });
  // With Hone+ the plan is a sheet of its own, and its draft outlives it.
  await button(page, "Close").click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  const before = page.url();
  const account = await openAccount(page);
  const team = account.getByRole("group", { name: "Team", exact: true });
  const other = team.getByRole("button", { name: /Other Team/ });
  await other.click();
  const discard = page.getByRole("dialog", {
    name: "Discard changes?",
  });
  await discard
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  await discard.waitFor({ state: "detached" });
  assert.equal(page.url(), before);
  assert.equal(await other.getAttribute("aria-pressed"), "false");
  assert.equal(await team.getByRole("button", { pressed: true }).count(), 1);
}

/** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
export async function trainingLinks(t, traffic, options) {
  const { page, size } = t;
  const title = "OnIce Training";
  await visitHone(page, title);
  await heading(page, title);
  const sessions = page.url();
  await radio(page, "Drills").click();
  const search = page.getByRole("searchbox", {
    name: "Find a drill",
    exact: true,
  });
  await search.fill("Staggered entry");
  const drills = page.url();
  assert.equal(new URL(drills).searchParams.get("section"), "library");
  assert.notEqual(drills, sessions);
  await drillRow(page, "Staggered entry").click();
  await heading(page, "Staggered entry");
  assert.equal(new URL(page.url()).searchParams.get("detail"), "2s");
  await radio(page, "Solo").click();
  await heading(page, "Carry over the blue line");
  const link = new URL(page.url());
  assert.equal(link.searchParams.get("team"), "t1");
  assert.equal(link.searchParams.get("section"), "0");
  assert.equal(link.searchParams.get("detail"), "1s");
  assert.equal(link.searchParams.has("q"), false);
  await page.goBack();
  await search.waitFor();
  assert.equal(page.url(), drills);
  assert.equal(await search.inputValue(), "Staggered entry");
  await page.goBack();
  await radio(page, "Sessions").and(page.locator(":checked")).waitFor();
  assert.equal(page.url(), sessions);
  await page.goForward();
  await search.waitFor();
  await page.goForward();
  await heading(page, "Carry over the blue line");
  assert.equal(page.url(), link.href);
  await page.reload();
  await heading(page, "Carry over the blue line");
  await button(page, "Back").click();
  await search.waitFor();
  assert.equal(page.url(), drills);

  // Pasting the address gives a teammate no access to the sender's history.
  const other = await open(size, undefined, { timezoneId: zone });
  try {
    const fresh = await mockHone(other, origin, options);
    await other.page.goto(link.href);
    await heading(other.page, "Carry over the blue line");
    assert.equal(
      await other.page.getByRole("radio", { name: "Solo" }).isChecked(),
      true,
    );
    await capture(other, "linked-drill");
    assert.deepEqual(fresh.writes, []);
    assert.deepEqual(other.errors, []);
  } finally {
    await other.context.close();
  }
  assert.deepEqual(traffic.writes, []);
  assert.deepEqual(t.errors, []);
}

/** Enter from an installed Stride window with the offer still on Home, then
 * with the last offer dismissed. Neither path should leave a bottom panel. */
export async function checkTrainingFromHome() {
  const t = await open(["installed", 1484, 978], undefined, {
    hasTouch: true,
    timezoneId: zone,
    userAgent: userAgent("Stride", "iOS"),
  });
  const { page } = t;
  try {
    const traffic = await mockHone(t, origin, {
      tier: "plus",
      scenario: "day",
    });
    await page.goto(playerUrl(origin));
    const offer = page.getByRole("button", {
      name: /^Sharpen before the game\?/,
    });
    for (const dismiss of [false, true]) {
      if (dismiss) await home(page).click();
      await offer.waitFor();
      if (dismiss) {
        await offer.click();
        await button(page, "No thanks").click();
        await button(page, "No thanks").waitFor({ state: "detached" });
        assert.equal(await offer.count(), 0);
      }
      await visitHone(page, "TrainAway Training");
      await workoutsPlace(page);
      await page
        .getByRole("list", { name: "Workouts", exact: true })
        .getByRole("button", { name: "First strides", exact: true })
        .waitFor();
      await capture(t, dismiss ? "after-offer" : "with-offer");
      assert.equal(
        await page
          .locator(".player-home__stream, .player-row, .app-dock")
          .count(),
        0,
      );
      const bars = await page.evaluate(() =>
        Array.from(document.elementsFromPoint(innerWidth / 2, innerHeight - 22))
          .filter((element) => {
            const { width, height } = element.getBoundingClientRect();
            return (
              height > 0 &&
              height < 120 &&
              width > innerWidth * 0.8 &&
              !element.textContent?.trim() &&
              getComputedStyle(element).borderRadius !== "0px"
            );
          })
          .map((element) => element.className),
      );
      assert.deepEqual(bars, [], "Empty bar over the workouts");
    }
    assert.deepEqual(traffic.writes, []);
    assert.deepEqual(traffic.replays, []);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.context.close();
  }
}

/** A running session asks before the menu or the browser's Back takes it away,
 * and staying keeps it with its time. @param {Harness} t */
export async function asksBeforeLeaving({ page, context }) {
  const time = page.locator(".hone-runner__time .ui-segment");
  await button(page, "Pause").click();
  const full = await time.getAttribute("aria-label");
  await button(page, "Go on").click();
  await context.clock.fastForward("00:05");
  await button(page, "Pause").click();
  const left = await time.getAttribute("aria-label");
  assert.notEqual(left, full);
  const address = page.url();
  const asked = page.getByRole("dialog", { name: "End session?" });
  for (const leave of [
    () => button(page, "End session").click(),
    () => page.evaluate(() => history.back()),
  ]) {
    await leave();
    await asked
      .getByRole("button", { name: "Keep going", exact: true })
      .click();
    await asked.waitFor({ state: "hidden" });
    assert.equal(page.url(), address);
    assert.equal(await time.getAttribute("aria-label"), left);
  }
}

/** @param {Harness} t @param {Traffic} traffic */
export async function teamPractice(t, traffic) {
  const { page } = t;
  const current = new URL(page.url());
  for (const section of ["away", "log", "onice"]) {
    current.searchParams.set("section", section);
    current.searchParams.set("detail", "log");
    await page.goto(current.href);
    await heading(page, section === "onice" ? "OnIce Training" : "Hone+");
    assert.equal(await page.locator(".hone-library__log").count(), 0);
    assert.equal(await radio(page, "Log").count(), 0);
  }
  // It holds what the team works on, so it leads the library.
  await button(page, "See drills").click();
  await heading(page, "Give and go");
  await button(page, "Start session").click();
  await button(page, "Switch roles").click();
  await capture(t, "rally-running");
  await asksBeforeLeaving(t);
  await button(page, "Next").click();
  await button(page, "End session").click();
  await page.getByRole("dialog", { name: "End session?" }).waitFor();
  assert.equal(await button(page, "Log what you did").count(), 0);
  await button(page, "Keep going").click();
  // Next and Done share a place, and a press just after a change is ignored.
  await t.context.clock.fastForward("00:01");
  await button(page, "Next").click();
  await t.context.clock.fastForward("00:01");
  await button(page, "Done").click();
  await heading(page, "Give and go");
  await button(page, "Back").click();
  await radio(page, "Drills").click();
  await page
    .getByRole("searchbox", { name: "Find a drill" })
    .fill("Staggered entry");
  await drillRow(page, "Staggered entry").click();
  await button(page, "Save").click();
  await button(page, "Saved").waitFor();
  await button(page, "Add to plan").click();
  await button(page, "In plan").waitFor();
  await capture(t, "rally-saved-drill");
  assert.deepEqual(
    traffic.writes.map((w) => w.action === "practice" && w.change.op),
    ["favorite", "edit"],
  );
  assert.deepEqual(t.errors, []);
}

/** @param {Harness} t @param {Traffic} traffic */
export async function savedInRally(t, traffic) {
  const { page } = t;
  await visitHone(page, "OnIce Training");
  await radio(page, "Log").click();
  await heading(page, "Saved in Rally");
  await page.locator(".hone-library__log summary").click();
  await page
    .locator(".hone-library__log-in")
    .getByRole("button", { name: /^Staggered entry/ })
    .waitFor();
  await capture(t, "rally-history-ice");
  await button(page, "Remove from log").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Remove( \w+)?$/ })
    .click();
  await page.getByText(/Nothing\s*logged/i).waitFor();
  await visitHone(page, "TrainAway Training");
  await radio(page, "Log").click();
  await heading(page, "Saved in Rally");
  await page
    .getByRole("list", { name: "Saved in Rally" })
    .getByRole("button", { name: /Bodyweight squat/ })
    .click();
  await heading(page, "Bodyweight squat");
  assert.equal(await button(page, "Repeat workout").count(), 0);
  await capture(t, "rally-history-away");
  await button(page, "Back").click();
  await page
    .getByRole("list", { name: "Saved in Rally" })
    .getByRole("button", { name: /Bodyweight squat/ })
    .click();
  await button(page, "Remove").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Remove( \w+)?$/ })
    .click();
  await page.getByText(/Nothing\s*logged\s*yet/i).waitFor();
  assert.deepEqual(
    traffic.writes.map((w) => w.action === "practice" && w.change),
    [
      { op: "forget-rally", kind: "ice", revision: 12, id: "old" },
      { op: "forget-rally", kind: "away", revision: 13, id: "old" },
    ],
  );
  assert.deepEqual(t.errors, []);
}
