// @ts-check

import assert from "node:assert/strict";
import {
  addExercise,
  counted,
  drillRow,
  focusOn,
  hubHeading,
  inMore,
  libraryRow,
  mainPlace,
  reached,
  setDone,
  setGoalie,
  setTile,
  visitHone,
  workoutsPlace,
} from "./hone-menu.mjs";
import { frame as replayFrame } from "./hone-replay-check.mjs";
import { gameId } from "./hone-replay-fixture.mjs";

/** @typedef {import("./hone-browser-fixture.mjs").Harness} Harness */
/** @typedef {import("./hone-browser-fixture.mjs").Traffic} Traffic */
/** @typedef {import("./hone-browser-fixture.mjs").Scenario} Scenario */
/** @typedef {(t:Harness,name:string)=>Promise<void>} Shot */

/** @param {Harness} t */
function controls({ page }) {
  /** @param {string | RegExp} name */
  const button = (name) => page.getByRole("button", { name, exact: true });
  /** @param {string} name */
  const radio = (name) => page.getByRole("radio", { name, exact: true });
  /** @param {string} name */
  const heading = (name) =>
    name === "Hone+"
      ? hubHeading(page, name)
      : page.getByRole("heading", { name, exact: true }).waitFor();
  /** @param {string} name */
  const select = (name) => page.getByRole("combobox", { name, exact: true });
  /** @param {string} name */
  const back = async (name) => {
    await button("Back").click();
    await heading(name);
  };
  /** @param {RegExp} name */
  const audience = async (name) => {
    await select("Team or player").click();
    await page.getByRole("option", { name }).click();
  };
  return { button, radio, heading, select, back, audience };
}

/** The clip drawn in its frame, at the top of the page. Returns its time line.
 * @param {import("playwright").Page} page @param {string} film */
async function framed(page, film) {
  await page
    .locator(`.hone-clip__cut[data-film="${film}"] .hone-reel__cut[data-shown]`)
    .waitFor();
  const time = page.getByRole("slider", { name: "Time of the clip" });
  await time.waitFor();
  assert.equal(await page.evaluate(() => scrollY), 0);
  return time;
}

/** From a player's Reviews to the page of its numbers.
 * @param {Harness["page"]} page @param {string} [counted] */
async function numbers(page, counted) {
  const open = page.getByRole("button", { name: /^Numbers/ });
  await open.waitFor();
  if (counted)
    await page.getByRole("heading", { name: counted, exact: true }).waitFor();
  await open.click();
  await page.getByRole("group", { name: "Game", exact: true }).waitFor();
}

/** What stands beside the page: behind "Details" where there is one.
 * @param {Harness["page"]} page */
async function details(page) {
  const open = page.getByRole("button", { name: "Details", exact: true });
  if (await open.isVisible()) await open.click();
}

/** Opens one of the rows beside a review, where it is not open yet.
 * @param {Harness["page"]} page @param {string} name */
export async function unfold(page, name) {
  const row = page.locator(".hone-frame__also details").filter({
    has: page.locator("summary span", { hasText: name }),
  });
  await row.waitFor();
  if ((await row.getAttribute("open")) === null)
    await row.locator("summary").click();
}

/** @param {Shot} capture */
export function checkPlan(capture) {
  /** @param {Harness} t @param {Traffic} traffic */
  return async function personalWorkout(t, traffic) {
    const { page } = t;
    const { button, heading, back } = controls(t);
    const place = () => named(page, "Workout", "First strides");
    const home = async () => {
      await button("Back").click();
      await workoutsPlace(page);
    };
    /** @param {string} title @param {string} action */
    const edit = async (title, action) => {
      await button(`Actions for ${title}`).click();
      await page.getByRole("menuitem", { name: action, exact: true }).click();
    };
    await visitHone(page, "TrainAway Training");
    await button("First strides").click();
    await button("Use as plan").click();
    await heading("Workout plan");
    await edit("Standing calf raise", "Move up");
    const list = page.getByRole("list", { name: "Exercises", exact: true });
    await list
      .getByRole("listitem")
      .first()
      .getByRole("button", { name: /^Standing calf raise/ })
      .waitFor();
    await edit("Glute bridge", "Remove");
    await list.getByRole("listitem").nth(3).waitFor({ state: "detached" });
    await button("Add exercises").click();
    await page.getByText("Any muscle", { exact: true }).waitFor();
    await counted(page, "Exercises", 84);
    await page
      .getByRole("searchbox", { name: "Find an exercise" })
      .fill("wall sit");
    await button("Add to plan: Wall sit").click();
    await button("Remove from plan: Wall sit").waitFor();
    await back("Workout plan");
    const wallSit = list.getByRole("button", { name: /^Wall sit/ });
    await wallSit.waitFor();
    await capture(t, "away-plan");
    await button("Back").click();
    await place();
    await home();
    await button("Set for the shot").click();
    await button("Use as plan").click();
    const confirm = page.getByRole("dialog", { name: "Replace your plan?" });
    await confirm.getByRole("button", { name: "Keep it" }).click();
    await home();
    await counted(page, "Workout plan", "4 of 12");
    await button("Open plan").click();
    await wallSit.waitFor();
    await button("Start workout").click();
    await heading("My workout");
    await setDone(page, 1, "Standing calf raise");
    await button("Undo set 1, Standing calf raise").waitFor();
    await capture(t, "away-custom");
    await inMore(page, "Discard workout");
    await page
      .getByRole("dialog", { name: "Discard workout?" })
      .getByRole("button", { name: "Discard workout" })
      .click();
    await workoutsPlace(page);
    await button("Set for the shot").click();
    await button("Use as plan").click();
    await confirm.getByRole("button", { name: "Replace" }).click();
    await confirm.waitFor({ state: "detached" });
    await heading("Workout plan");
    await button("Start workout").waitFor();
    assert.deepEqual(
      traffic.writes.map(
        (w) =>
          w.action === "practice" &&
          (w.change.op === "strength" || w.change.op === "workout") &&
          w.change.move,
      ),
      ["copy", "later", "remove", "add", "start", "check", "stop", "copy"],
    );
    assert.deepEqual(t.errors, []);
  };
}

/** Choices among the workouts' filters, which stand in a task over the list.
 * @param {Harness} t @param {[string, string][]} picks @param {string} left */
async function sift({ page }, picks, left) {
  await page.getByRole("button", { name: /^Filters/ }).click();
  const task = page
    .getByRole("dialog", { name: "Filters" })
    .or(page.getByRole("region", { name: "Filters" }));
  await task.waitFor();
  const clear = task.getByRole("button", { name: "Clear", exact: true });
  if (await clear.isEnabled()) await clear.click();
  for (const [group, option] of picks)
    await task
      .getByRole("group", { name: group, exact: true })
      .getByRole("button", { name: option, exact: true })
      .click();
  await task.getByRole("button", { name: `Show ${left}`, exact: true }).click();
  await task.waitFor({ state: "hidden" });
}

/** The page of one exercise or skill: its kind above, its own name as the heading.
 * @param {import("playwright").Page} page @param {string} kind @param {string} title */
async function named(page, kind, title) {
  await page
    .locator(".hone-workouts__place .ui-band__name")
    .getByText(kind, { exact: true })
    .waitFor();
  await page
    .getByRole("heading", {
      name: new RegExp(title.split(" ").join("\\s*"), "i"),
      level: 1,
    })
    .waitFor();
}

/** One choice among the library's filters, which stand in a task over the list.
 * @param {Harness} t @param {string} group @param {string} option @param {string} left */
async function filterBy({ page }, group, option, left) {
  await page.getByRole("button", { name: /^Filters/ }).click();
  const task = page
    .getByRole("dialog", { name: "Filters" })
    .or(page.getByRole("region", { name: "Filters" }));
  await task
    .getByRole("group", { name: group, exact: true })
    .getByRole("button", { name: option, exact: true })
    .click();
  await task.getByRole("button", { name: `Show ${left}`, exact: true }).click();
  await task.waitFor({ state: "hidden" });
}

/** The demo and its steps: a lesson's board, or a drill page's rink and moments.
 * @param {Harness} t @param {string} step */
async function landscape(
  t,
  step,
  [frame, demo, steps] = [
    ".hone-drill-page__beats",
    ".hone-drill-page__rink",
    ".hone-drill-page__beats",
  ],
) {
  if (t.size[0] !== "phone") return;
  const { page } = t;
  const board = page.locator(frame);
  try {
    for (const size of [
      { width: 568, height: 320 },
      { width: 844, height: 390 },
    ]) {
      await page.setViewportSize(size);
      // The turned page is laid out first, else the scroll belongs to the old one.
      await page.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          ),
      );
      await board.evaluate((node) =>
        node.scrollIntoView({ block: "center", behavior: "instant" }),
      );
      if (typeof step === "number") {
        const moment = page.locator(steps).getByRole("button").nth(step);
        await moment.click();
        assert.equal(await moment.getAttribute("aria-current"), "step");
      } else await controls(t).button(step).click();
      const chart = await page.locator(demo).boundingBox();
      const tools = await page.locator(steps).boundingBox();
      // What a person sees of the page: its main pane, less the header over its top and the
      // bar across its bottom. A wide phone has neither bar nor header in the way.
      const pane = await page.getByRole("main").boundingBox();
      const header = await page.locator(".shell-header").boundingBox();
      const bar = await page.locator(".shell-bar").boundingBox();
      assert.ok(chart && tools && pane);
      const top = Math.max(0, pane.y, header ? header.y + header.height : 0);
      const bottom = Math.min(
        pane.y + pane.height,
        bar ? Math.min(size.height, bar.y) : size.height,
      );
      assert.ok(
        chart.x + chart.width <= tools.x,
        "Keep the demo beside its steps",
      );
      for (const box of [chart, tools]) {
        assert.ok(
          box.y >= top && box.y + box.height <= bottom,
          `Show the demo and controls together at ${size.width}px`,
        );
      }
    }
  } finally {
    await page.setViewportSize({ width: t.size[1], height: t.size[2] });
  }
}

/** @param {Shot} capture */
export function checkDraft(capture) {
  /** @param {Harness} t @param {Traffic} traffic */
  return async function lines(t, traffic) {
    const { page } = t;
    const { button } = controls(t);
    // The games wait under their own line on the home.
    await page
      .locator('.hone-home [data-job="games"] button.ui-strip__press')
      .click();
    await page
      .locator('.hone-home [data-job="games"]')
      .getByRole("button", { name: /^Why these lines/ })
      .click();
    // At the side from 1100 px, a sheet below it.
    const sheet = page
      .getByRole("dialog", { name: "Why these lines" })
      .or(page.getByRole("region", { name: "Why these lines" }));
    await sheet.getByText(/shared ice in multiple sessions/).waitFor();
    assert.doesNotMatch(
      (await sheet.textContent()) ?? "",
      /Hollander|Reilly|rating|Swap players/,
    );
    await capture(t, "rally-lines");
    await sheet.getByRole("link", { name: "Open lineup" }).click();
    // Rally keeps the reasons with the lineup's setup.
    await button("Lineup setup").click();
    await page.getByRole("button", { name: /^Why these lines/ }).click();
    assert.equal(new URL(page.url()).searchParams.get("tab"), "lineup");
    await sheet.getByText("Hollander", { exact: true }).waitFor();
    await sheet.getByText("Less experience together").waitFor();
    await sheet.getByText("Scouting only").waitFor();
    await capture(t, "rally-compare");
    await button("Swap players").click();
    const confirm = page.getByRole("dialog", {
      name: "Swap Hollander and Reilly?",
    });
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await button("Swap players").waitFor();
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    // The swap Rally showed is noted once. Nothing moved, and the home notes nothing.
    assert.deepEqual(
      t.writes.map(({ opId, ...write }) => write),
      [
        {
          action: "roster-advice-seen",
          gameId: "g-hero",
          evidenceVersion: 10,
          expectedRevision: 3,
        },
      ],
    );
    assert.deepEqual(traffic.writes, []);
    assert.deepEqual(t.errors, []);
  };
}

/** @param {Shot} capture */
export function checkProgress(capture) {
  /** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
  return async function progress(t, traffic, { staff, goalie }) {
    const { page } = t;
    const { heading, button } = controls(t);
    const home = "Hone+";
    const title = "Reviews";
    const back = controls(t).back;
    await visitHone(page, title);
    await heading(title);
    const summary = page.getByRole("region", { name: "Overall review" });
    const advice = page.locator(".hr-advice");
    const period = page.getByRole("group", { name: "Game", exact: true });
    const every = period.getByRole("button", {
      name: "All dates",
      exact: true,
    });
    // A player opens their own numbers from Reviews. A captain finds the
    // player under Players, and every date of theirs behind Compare dates.
    if (staff) {
      await button("Players").click();
      await page.getByRole("button", { name: /You/ }).first().click();
      await button("Compare dates").click();
    } else await numbers(page);
    /** The figures and the advice stand in two folded parts beside the result. */
    const overall = async () => {
      await period
        .getByRole("button", { pressed: true })
        .filter({ hasText: "All dates" })
        .waitFor();
      await unfold(page, "Numbers");
      await summary.waitFor();
      await unfold(page, "Follow-up");
      await advice.waitFor();
    };
    await overall();
    const notes = (await advice.textContent()) ?? "";
    // Every game is counted together, and no run of games is set against another.
    assert.match(
      notes,
      goalie
        ? /What to watch[\s\S]*18 of 30 shots across 6 games/
        : /What to watch[\s\S]*18 of 30 entries across 6 games/,
    );
    assert.doesNotMatch(notes, /Progress|up from|down from|previous/);
    assert.match(notes, goalie ? /Next shot/ : /Next shift/);
    const dates = summary.getByRole("list", { name: "By game" });
    assert.equal(await dates.getByRole("button").count(), 6);
    assert.match(
      (await dates.getByRole("listitem").first().textContent()) ?? "",
      goalie ? /Set at release, 4 of 5/ : /On-time entries, 4 of 5/,
    );
    const timed = summary.locator(".game-figures div").first();
    assert.equal(
      await timed.locator("dt").textContent(),
      staff ? "Games timed" : "Games",
    );
    assert.equal(await timed.locator("dd").textContent(), staff ? "3" : "6");
    await capture(t, goalie ? "progress-goalie" : "progress-skater");
    const wrapped = await summary
      .locator(".game-figures strong")
      .evaluateAll((nodes) =>
        nodes
          .filter((n) => {
            const range = document.createRange();
            range.selectNodeContents(n);
            return (
              range.getClientRects().length > 1 ||
              n.scrollWidth > (n.parentElement?.clientWidth ?? 0) + 1
            );
          })
          .map((n) => n.textContent),
      );
    assert.deepEqual(wrapped, []);
    // A game chosen here is the page of its date.
    const wolves = async () => {
      await page.getByRole("heading", { name: /, Wolves$/ }).waitFor();
      const at = new URL(page.url()).searchParams;
      assert.equal(at.get("section"), "reviews");
      assert.equal(at.get("game"), "round-5");
      await page
        .getByText(
          goalie ? "Set at release, 2 of 5" : "On-time entries, 2 of 5",
        )
        .first()
        .waitFor();
    };
    await button("Choose a game").click();
    await page.getByRole("menuitem", { name: /Wolves/ }).click();
    await wolves();
    assert.equal(await summary.count(), 0);
    // A captain holds the three latest reports; a player's own reach back.
    const onIce = page.getByRole("heading", {
      name: "On the ice",
      exact: true,
    });
    assert.equal(await onIce.count(), staff ? 0 : 1);
    assert.equal(
      await page.getByRole("button", { name: /^Watch (?!replay$)/ }).count(),
      0,
    );
    await capture(t, goalie ? "dated-goalie" : "dated-skater");
    await back(title);
    await overall();
    assert.equal(await advice.textContent(), notes);
    if (staff) {
      await controls(t).audience(/Ice Owls/);
      await heading(title);
      await summary.waitFor({ state: "detached" });
      await controls(t).audience(/Hollander/);
      await overall();
    }
    await unfold(page, "Numbers");
    await dates.getByRole("button").last().click();
    await wolves();
    await back(title);
    await overall();
    await every.waitFor();
    // Out again: the player's page and Players for a captain, then Reviews.
    await back(title);
    if (staff) {
      await button("Compare dates").waitFor();
      await button("Back").click();
      await button("Players").waitFor();
      assert.equal(await summary.count(), 0);
    }
    await back(home);
    assert.deepEqual(
      traffic.replays.filter((read) => read.kind === "movie"),
      [],
    );
    assert.deepEqual(traffic.clips, []);
    assert.deepEqual(traffic.writes, []);
    assert.deepEqual(t.errors, []);
  };
}

/** @param {Shot} capture */
export function checkCoaching(capture) {
  /** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
  return async function coaching(t, traffic, { staff }) {
    const { page } = t;
    const { button, radio, heading, back } = controls(t);
    const home = "Hone+";
    const id = staff ? "rally" : "stride";
    await visitHone(page, "Reviews");
    await heading("Reviews");
    const param = (name) => new URL(page.url()).searchParams.get(name);
    /** The page of one game date, as its title names it.
     * @param {string} name */
    const dated = async (name) => {
      await heading(name);
      assert.equal(param("section"), "reviews");
    };
    const ownClips = page.getByRole("list", { name: "Clips", exact: true });
    // A captain finds a player's numbers on the player's page, under Players;
    // a player counts the habit on Reviews, with the games behind Numbers.
    const title = "Reviews";
    const own = page.getByText("On-time entries, 3 of 5").first();
    if (staff) {
      await button("Players").click();
      await page.getByRole("button", { name: /You/ }).first().click();
      await own.waitFor();
      assert.equal(param("player"), "p1");
      await page.getByRole("button", { name: /^Numbers/ }).click();
      await page
        .getByRole("dialog", { name: "Numbers", exact: true })
        .getByRole("button", { name: /Northshore/ })
        .click();
      await dated("Wed Dec 9, Northshore");
      assert.match(param("subject") ?? "", /^player-/);
      await back(title);
      await own.waitFor();
      await button("Follow-up").click();
      // The player's habit and its drill, not a page saying the film is gone.
      await page
        .getByRole("button", { name: /^Start / })
        .first()
        .waitFor();
      await back(title);
      await own.waitFor();
      await button("Compare dates").click();
    } else await numbers(page, "3 of 5");
    const rate = page.locator(".hone-frame__rate");
    const period = page.getByRole("group", { name: "Game", exact: true });
    const chosen = period.getByRole("button", { pressed: true });
    const summary = page.getByRole("region", { name: "Overall review" });
    const overall = async () => {
      await chosen.filter({ hasText: "All dates" }).waitFor();
      await rate.getByText("3 of 5", { exact: true }).waitFor();
      await unfold(page, "Numbers");
      await summary.waitFor();
      assert.equal(await page.locator(".hr-overview").count(), 0);
    };
    await overall();
    await capture(t, `${id}-findings`);
    // All dates, then the games, newest first: the Falcons game is the older one.
    const older = period.getByRole("button").last();
    // A game chosen here is the page of its date.
    const oneDate = async () => {
      await dated("Sat Oct 31, Falcons");
      assert.equal(param("game"), "old");
      await page.getByText("On-time entries, 2 of 3").first().waitFor();
    };
    await older.click();
    await oneDate();
    assert.equal(await summary.count(), 0);
    assert.equal(
      await page.getByRole("button", { name: /^Watch (?!replay$)/ }).count(),
      0,
    );
    // A captain's date of one player has no Follow-up: it is on the player.
    if (!staff) {
      await button("Follow-up").click();
      await heading("What to practice");
      await back("Sat Oct 31, Falcons");
      await oneDate();
    }
    await back(title);
    await overall();
    const byGame = page
      .getByRole("list", { name: "By game" })
      .getByRole("button");
    assert.equal(await byGame.count(), 2);
    await byGame.last().press("Enter");
    await oneDate();
    await back(title);
    await overall();
    assert.equal(
      await byGame.last().evaluate((e) => e === document.activeElement),
      true,
    );
    if (!staff) {
      await button("Reviews").click();
      await heading("Reviews");
      await period
        .getByRole("button", { name: "All dates", exact: true })
        .waitFor();
      assert.equal(param("subject"), "team");
      await back(title);
      await overall();
    }
    await unfold(page, "Follow-up");
    await button("Staggered entry").click();
    await heading("Staggered entry");
    await back(title);
    await overall();
    // A film is read again by each page that draws it: what counts is which.
    const films = () => [...new Set(traffic.clips)];
    // A captain has watched the player's film on the way here. A wide page
    // draws the clips beside the numbers, so a player's may be read there too.
    if (staff) assert.deepEqual(films(), ["second"]);
    else if ((page.viewportSize()?.width ?? 0) < 1200)
      assert.deepEqual(films(), []);
    else assert.ok(films().every((film) => film === "second"));
    await unfold(page, "Follow-up");
    await button("Watch clip, On-time entries").click();
    await framed(page, "second");
    assert.deepEqual(films(), ["second"]);
    await back(title);
    await overall();
    // Numbers was opened from a page before it, so the way home leads there.
    const leave = async () => {
      await back(title);
      if (!staff) await back(home);
    };
    // Coaching is no page of the menu: it is Follow-up of Reviews.
    const coaching = async () => {
      await visitHone(page, "Reviews");
      await button("Follow-up").click();
    };
    await leave();
    await coaching();
    await heading("What to practice");
    await capture(t, `${id}-coaching`);
    await button(/^Start /).click();
    await button("Pause").waitFor();
    await page.goBack();
    await page
      .getByRole("dialog", { name: "End session?" })
      .getByRole("button", { name: /^(End session|Leave without logging)$/ })
      .click();
    await heading("What to practice");
    await leave();
    // All film is chosen from Reviews, and each recording is its game date.
    await visitHone(page, "Reviews");
    await heading("Reviews");
    assert.equal(await button("Manage film").count(), staff ? 1 : 0);
    // Whose clips and which recording are one choice.
    const whose = async (index, landed = "Wed Dec 9, Northshore") => {
      await page.getByRole("button", { name: /^Choose clips/ }).click();
      const sheet = page
        .getByRole("dialog", { name: "Choose clips", exact: true })
        .or(page.getByRole("region", { name: "Choose clips", exact: true }));
      await sheet
        .getByRole("radio")
        .nth(index)
        .locator("xpath=ancestor::label")
        .click();
      await sheet
        .getByRole("list", { name: "Recording" })
        .getByRole("button")
        .first()
        .click();
      await sheet.waitFor({ state: "detached" });
      await heading(landed);
    };
    const night = page.locator("dl").filter({ hasText: "Ice time" });
    if (!staff) {
      await whose(1);
      assert.equal(await night.count(), 0);
      await whose(0);
      assert.match((await night.textContent()) ?? "", /Ice time12:00Shifts15/);
    } else {
      await whose(1);
      assert.match(param("subject") ?? "", /^player-/);
      // Another club's film has no game date of ours: its own page holds it.
      await whose(2, "Reviewed clips");
      assert.match(param("subject") ?? "", /^club-/);
      assert.equal(await night.count(), 0);
      await whose(0);
      assert.equal(param("subject"), "team");
    }
    await capture(t, `${id}-video`);
    await button("What to do").click();
    const drill = staff ? "Leaving the zone" : "Entering the zone";
    const related = button(drill);
    await related.press("Enter");
    await heading(drill);
    await back("Wed Dec 9, Northshore");
    await page.waitForFunction(
      (name) => document.activeElement?.textContent?.includes(name),
      drill,
    );
    await button("What happened").click();
    assert.deepEqual(films(), ["second"]);
    assert.deepEqual(
      traffic.replays.filter((read) => read.kind === "movie"),
      [],
      "Browsing clips must not load video",
    );
    await ownClips.getByRole("button").last().click();
    if (staff) {
      // A clip cut from the replay loads it only when it is played.
      await button("Play").click();
      const time = await framed(page, gameId);
      assert.equal(await time.getAttribute("min"), "33");
      assert.equal(await time.getAttribute("max"), "41");
      assert.deepEqual(films(), ["second"]);
      assert.ok(traffic.replays.length);
      assert.ok(traffic.replays.every((r) => r.id === gameId));
    } else {
      await framed(page, "first");
      assert.deepEqual(films(), ["second", "first"]);
      assert.deepEqual(
        traffic.replays.filter((read) => read.kind === "movie"),
        [],
        "A standalone clip never needs an archive",
      );
    }
    const before = traffic.replays.length;
    await button("Watch replay").click();
    await replayFrame(page, "blue");
    assert.equal(traffic.replays[before]?.id, gameId);
    assert.ok(traffic.replays.slice(before).every((r) => r.id === gameId));
    await back("Wed Dec 9, Northshore");
    await visitHone(page, "OnIce Training");
    await heading("OnIce Training");
    await capture(t, `${id}-ice`);
    await radio("Skills").click();
    await libraryRow(page, "Skills", "Entering the zone").click();
    await heading("Entering the zone");
    await button("Staggered entry").click();
    await heading("Staggered entry");
    await back("Entering the zone");
    await back("OnIce Training");
    await libraryRow(page, "Skills", "Entering the zone").waitFor();
    await back(home);
    if (!staff) {
      await coaching();
      await heading("What to practice");
      await details(page);
      await button("Watch clip").click();
      await framed(page, "second");
      assert.equal(traffic.clips.at(-1), "second");
      await back("What to practice");
      // The older of the two dates has no clip left to watch.
      await page
        .getByRole("group", { name: "Footage", exact: true })
        .getByRole("button")
        .last()
        .click();
      await heading("Sat Oct 31, Falcons");
      await page
        .getByText("No clips left")
        .filter({ visible: true })
        .first()
        .waitFor();
      await button("Compare dates").waitFor();
      assert.equal(await button("Watch clip").count(), 0);
      // A game that has gone: the one way on stands in the first screen.
      const gone = new URL(page.url());
      gone.searchParams.set("section", "coaching");
      gone.searchParams.set("game", "gone");
      await page.goto(gone.href);
      await page.getByText("Nothing from this game yet").waitFor();
      const on = await page
        .getByRole("button", { name: "Dates", exact: true })
        .boundingBox();
      const tall = page.viewportSize()?.height ?? 0;
      assert.ok(on && on.y + on.height <= tall, `Dates ends below ${tall}`);
    }
    assert.deepEqual(traffic.writes, []);
    assert.deepEqual(t.errors, []);
  };
}

/** @param {Shot} capture */
export function checkNet(capture) {
  /** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
  return async function goaltending(t, traffic, { staff }) {
    const { page } = t;
    const { button, radio, heading, back } = controls(t);
    const id = staff ? "rally" : "stride";
    if (!staff) await setGoalie(page, true);
    await visitHone(page, "OnIce Training");
    if (staff) await button("Goalie").click();
    await heading("OnIce Training");
    await heading("21 sessions");
    // The goalie side opens the one Reviews page.
    await button("Reviews").click();
    await heading("Reviews");
    // A captain reads a goalie's numbers on the goalie's own page.
    const ownNet = async () => {
      await numbers(page);
      const period = page.getByRole("group", { name: "Game", exact: true });
      const chosen = period.getByRole("button", { pressed: true });
      await chosen.filter({ hasText: "All dates" }).waitFor();
      const markers = page.locator(".hr-trend strong > :first-child");
      await unfold(page, "Follow-up");
      await heading("In net");
      assert.deepEqual(await markers.allTextContents(), [
        "Set at release",
        "Pucks held",
        "Second efforts",
      ]);
      await capture(t, `${id}-goalies`);
      // The Falcons game is the older one.
      const older = period.getByRole("button").last();
      // One date has its own page, and the way back returns to the numbers.
      const oneGame = async () => {
        await heading("Sat Oct 31, Falcons");
        await page.getByText("Set at release").first().waitFor();
      };
      await older.click();
      await oneGame();
      assert.equal(await page.locator(".hr-overall").count(), 0);
      // Its habit and the drill for it, started from there.
      await button("Follow-up").click();
      await heading("What to practice");
      await page.getByText("Across and set").first().waitFor();
      await button(/^Start drill/)
        .first()
        .waitFor();
      await button("Back").click();
      await oneGame();
      await button("Back").click();
      await chosen.filter({ hasText: "All dates" }).waitFor();
      await unfold(page, "Follow-up");
      await heading("In net");
      const history = button("History, Second efforts");
      await history.press("Enter");
      await heading("Reviews");
      await button("Back").press("Enter");
      await heading("In net");
      assert.equal(
        await history.evaluate((e) => e === document.activeElement),
        true,
      );
      await button("Goalie coaching").click();
      await heading("Reviews");
      await button(/^Habits/).click();
      await page
        .getByRole("dialog", { name: "Habits" })
        .getByRole("button", { name: "Second efforts" })
        .click();
      await page.getByText("Reset after the save").first().waitFor();
      // The drill runs at once, and leads back to where it was started.
      await button(/^Start drill/)
        .first()
        .click();
      await button("Pause").waitFor();
      await button("End session").click();
      await page
        .getByRole("dialog", { name: "End session?" })
        .getByRole("button", { name: /^(End session|Leave without logging)$/ })
        .click();
      await heading("Reviews");
      await page.getByText("Reset after the save").first().waitFor();
      await back("Reviews");
      await back("Reviews");
    };
    const theirNet = async () => {
      await page.getByRole("button", { name: /You/ }).first().click();
      await button("Compare dates").waitFor();
      await capture(t, `${id}-goalies`);
      await page.getByRole("button", { name: /^Numbers/ }).click();
      await page
        .getByRole("dialog", { name: "Numbers", exact: true })
        .getByRole("button", { name: /Northshore/ })
        .click();
      await heading("Wed Dec 9, Northshore");
      await page.getByText("Set at release").first().waitFor();
      // The drill runs at once, and leads back to the date.
      await button(/^Start drill/)
        .first()
        .click();
      await button("Pause").waitFor();
      await button("End session").click();
      await page
        .getByRole("dialog", { name: "End session?" })
        .getByRole("button", { name: /^(End session|Leave without logging)$/ })
        .click();
      await heading("Wed Dec 9, Northshore");
      await back("Reviews");
      await back("Reviews");
    };
    await (staff ? theirNet : ownNet)();
    await back("OnIce Training");
    await libraryRow(page, "Sessions", "Crease basics").waitFor();
    await capture(t, `${id}-crease`);
    await filterBy(t, "Group", "Trio", "7 sessions");
    await heading("7 sessions");
    await radio("Drills").click();
    await heading("36 drills");
    await drillRow(page, "Cover a slow feed").click();
    await heading("Cover a slow feed");
    await page.getByText(/full goalie gear$/).waitFor();
    await page
      .getByRole("listitem")
      .filter({ hasText: /^Slow feeds/ })
      .waitFor();
    assert.equal(
      await page.locator('.hone-rink [data-jersey="focus"] text').textContent(),
      staff ? "G" : "24",
    );
    await capture(t, `${id}-save`);
    await landscape(t, 1);
    await back("OnIce Training");
    await radio("Skills").click();
    await heading("42 skills");
    await libraryRow(page, "Skills", "Post play").click();
    await heading("Post play");
    await back("OnIce Training");
    await heading("42 skills");
    if (staff) assert.equal(await radio("Log").count(), 0);
    else await radio("Log").click();
    await radio("Sessions").click();
    if (staff) assert.equal(await button("TrainAway").count(), 0);
    else {
      await button("TrainAway").click();
      await workoutsPlace(page);
      await counted(page, "Pick your own", 20);
      await back("OnIce Training");
    }
    await back("Hone+");
    if (!staff) await setGoalie(page, false);
    await visitHone(page, "OnIce Training");
    await heading("OnIce Training");
    await radio("Skills").click();
    await heading("40 skills");
    assert.equal(await libraryRow(page, "Skills", "Post play").count(), 0);
    // The library now offers the goalie view from here; a skater starts outside it.
    await page
      .getByRole("button", { name: "Goalie", exact: true, pressed: false })
      .waitFor();
    await radio("Drills").click();
    await heading("36 drills");
    assert.equal(await drillRow(page, "Cover a slow feed").count(), 0);
    assert.deepEqual(
      traffic.writes.map((w) => w.action === "practice" && w.change),
      staff
        ? []
        : [
            { op: "position", position: "goalie" },
            { op: "position", position: "skater" },
          ],
    );
    // The pages of the film cut their clips from one recording.
    assert.deepEqual([...new Set(traffic.clips)], staff ? [] : ["first"]);
    assert.deepEqual(t.errors, []);
  };
}

/** @param {Shot} capture */
export function checkAway(capture) {
  /** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
  return async function away(t, traffic) {
    const { page } = t;
    const { button, radio, heading, back } = controls(t);
    const name = "stride";
    const home = "Hone+";
    if (t.size[0] === "phone") {
      await page.setViewportSize({ width: 320, height: 720 });
      await page.evaluate(() =>
        document.documentElement.style.setProperty(
          "font-size",
          "200%",
          "important",
        ),
      );
      await capture(t, `${name}-large-home`);
      assert.equal(await page.locator(".hone-destinations").count(), 0);
    }
    await visitHone(page, "TrainAway Training");
    await workoutsPlace(page);
    const rows = page
      .getByRole("list", { name: "Workouts", exact: true })
      .getByRole("listitem");
    await counted(page, "Pick your own", 34);
    assert.equal(await rows.count(), 34);
    for (const [role, left] of [
      ["Skater", 14],
      ["Goalie", 20],
    ]) {
      await sift(t, [["Position", `${role}`]], `${left} workouts`);
      assert.equal(await rows.count(), left);
    }
    await sift(t, [], "34 workouts");
    if (t.size[0] === "phone") {
      await capture(t, `${name}-large-workouts`);
      assert.ok(
        await button("Workout plan")
          .getByText("Workout plan", { exact: true })
          .isVisible(),
      );
      assert.equal(await rows.getByText(/^\d+ min$/).count(), 34);
      await page.evaluate(() =>
        document.documentElement.style.removeProperty("font-size"),
      );
      await page.setViewportSize({ width: t.size[1], height: t.size[2] });
    }
    await capture(t, `${name}-workouts`);
    const beforeGuide = traffic.writes.length;
    await button("Workout guide").click();
    await heading("Workout guide");
    await capture(t, `${name}-workout-guide`);
    const poses = page.getByRole("slider", { name: "Movement" });
    await poses.fill("50");
    await button(/^Angle, /).click();
    assert.equal(await poses.inputValue(), "50");
    await capture(t, `${name}-guide-movement`);
    await landscape(t, "Muscles", [
      ".hone-workouts__player",
      ".hone-workouts__stage",
      ".hone-workouts__deck",
    ]);
    await button("Bird dog").click();
    await named(page, "Exercise", "Bird dog");
    await back("Workout guide");
    await button("Build one").click();
    await heading("Build one");
    await back("Workout guide");
    await button("My routines").click();
    await heading("TrainAway Training");
    await back("Workout guide");
    await button("Back").click();
    await workoutsPlace(page);
    assert.equal(traffic.writes.length, beforeGuide);
    await radio("Skills").click();
    await counted(page, "All skills", 13);
    await capture(t, `${name}-away-skills`);
    const skills = page.getByRole("list", { name: "Skills", exact: true });
    await skills.getByRole("button", { name: /^Tracking/ }).click();
    await named(page, "Gym and ice", "Tracking");
    await button("On the ice: tracking through traffic").last().click();
    await heading("Tracking through traffic");
    await button("Back").click();
    await named(page, "Gym and ice", "Tracking");
    await page
      .getByRole("list", { name: "Exercises", exact: true })
      .getByRole("button", { name: /^Bird dog/ })
      .click();
    await named(page, "Exercise", "Bird dog");
    await button("Back").click();
    await named(page, "Gym and ice", "Tracking");
    await button("Back").click();
    await counted(page, "All skills", 13);
    assert.equal(await radio("Skills").isChecked(), true);
    await radio("Exercises").click();
    await page.getByText("Any muscle", { exact: true }).waitFor();
    await counted(page, "Exercises", 84);
    await capture(t, `${name}-exercises`);
    assert.equal(await button("Goalie").count(), 0);
    await sift(t, [["Equipment", "No equipment"]], "48 exercises");
    await counted(page, "Exercises", 48);
    const search = page.getByRole("searchbox", { name: "Find an exercise" });
    await search.fill("bird");
    await counted(page, "Exercises", 1);
    const tile = (/** @type {string} */ title) =>
      page
        .locator(".hone-workouts__tiles")
        .getByRole("button", { name: new RegExp(`^${title} \\d`) });
    await tile("Bird dog").click();
    await named(page, "Exercise", "Bird dog");
    const cue = page.locator(".ui-steps li[aria-current]");
    // Its place in the field: a press further down scrolls the page.
    const placed = () =>
      button("Start exercise").evaluate((node) => {
        const field = node.closest(".hone-workouts__place");
        const from = field?.getBoundingClientRect().top ?? 0;
        const { x, y, width, height } = node.getBoundingClientRect();
        return [x, y - from, width, height].map(Math.round);
      });
    const start = await placed();
    const slider = page.getByRole("slider", { name: "Movement" });
    await slider.fill("0");
    assert.match((await cue.textContent()) ?? "", /Reach one arm/);
    await page.getByRole("button", { name: /line up with your trunk/ }).click();
    assert.match((await cue.textContent()) ?? "", /line up with your trunk/);
    assert.equal(await slider.inputValue(), "50");
    assert.deepEqual(await placed(), start);
    const model = page.locator(".hone-workouts__stage svg").first();
    const scene = await model.innerHTML();
    await button(/^Angle, /).click();
    await page.waitForFunction(
      (was) =>
        document.querySelector(".hone-workouts__stage svg")?.innerHTML !== was,
      scene,
    );
    const speed = button("Half speed");
    assert.equal(await speed.textContent(), "1×");
    await speed.click();
    assert.equal(await speed.getAttribute("aria-pressed"), "true");
    assert.equal(await speed.textContent(), "½×");
    await button("Save").click();
    await button("Saved").waitFor();
    await capture(t, `${name}-bird-dog`);
    await landscape(t, "Muscles", [
      ".hone-workouts__player",
      ".hone-workouts__stage",
      ".hone-workouts__deck",
    ]);
    await button("Back").click();
    await counted(page, "Exercises", 1);
    assert.equal(await search.inputValue(), "bird");
    await search.fill("");
    await sift(t, [], "84 exercises");
    await button("Saved").click();
    await counted(page, "Exercises", 1);
    await search.fill("squat");
    await counted(page, "Exercises", 0);
    await button("Show all").click();
    await search.fill("squat");
    await tile("Bodyweight squat").click();
    await button("Start exercise").click();
    await setDone(page, 1, "Bodyweight squat");
    await button("Undo set 1, Bodyweight squat").waitFor();
    await capture(t, `${name}-workout`);
    await button("Close").click();
    await named(page, "Exercise", "Bodyweight squat");
    await t.context.clock.fastForward("02:00");
    await button("Resume Bodyweight squat").click();
    await page.getByText("Rest complete", { exact: true }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("detail"), "active");
    await page.reload();
    await button("Undo set 1, Bodyweight squat").waitFor();
    await button("Close").click();
    await named(page, "Exercise", "Bodyweight squat");
    await visitHone(page, "Overview");
    await heading(home);
    // The workout left half way stands on the first screen of the Overview.
    const resume = button(/^Resume workout/);
    await resume.waitFor();
    assert.ok(
      await resume.evaluate((button) => {
        const rect = button.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom <= innerHeight;
      }),
    );
    await resume.click();
    await button("Undo set 1, Bodyweight squat").waitFor();
    await button("Undo set 1, Bodyweight squat").click();
    await setDone(page, 1, "Bodyweight squat");
    await button("Undo set 1, Bodyweight squat").waitFor();
    // The rest runs out by itself, and the next set takes the main action.
    await t.context.clock.fastForward("02:00");
    await setDone(page, 2, "Bodyweight squat");
    await button("Undo set 2, Bodyweight squat").waitFor();
    await inMore(page, "Finish workout");
    await heading("All two sets");
    await button("Done").click();
    const logged = page.getByRole("list", { name: "Workouts", exact: true });
    await logged.getByRole("button", { name: /Bodyweight squat/ }).click();
    await button("Remove").click();
    const dialog = page.getByRole("dialog", {
      name: "Remove this workout?",
    });
    await dialog
      .getByRole("button", { name: "Remove workout", exact: true })
      .click();
    await button("Browse workouts").waitFor();
    await radio("Workouts").click();
    await counted(page, "Pick your own", 34);
    await button(/^Filters/).click();
    const task = page
      .getByRole("dialog", { name: "Filters" })
      .or(page.getByRole("region", { name: "Filters" }));
    for (const [group, option] of [
      ["Difficulty", "Advanced"],
      ["Intensity", "High"],
    ])
      await task
        .getByRole("group", { name: group, exact: true })
        .getByRole("button", { name: option, exact: true })
        .click();
    await task.getByRole("button", { name: "Show 7 workouts" }).click();
    await task.waitFor({ state: "hidden" });
    const cards = page
      .getByRole("list", { name: "Workouts", exact: true })
      .getByRole("listitem");
    await cards.first().waitFor();
    for (const card of await cards.allTextContents())
      assert.match(card, /Advanced/);
    assert.equal(await cards.count(), 7);
    // The row has room for how hard; how intense stands on the workout's page.
    await cards.first().getByRole("button").click();
    await page.getByText("High intensity", { exact: true }).waitFor();
    await button("Back").click();
    await sift(t, [], "34 workouts");
    await page
      .getByRole("list", { name: "Workouts", exact: true })
      .getByRole("button", { name: /^First strides/ })
      .click();
    await named(page, "Workout", "First strides");
    await button("Start workout").click();
    await inMore(page, "Discard workout");
    await page
      .getByRole("dialog", { name: "Discard workout?" })
      .getByRole("button", { name: "Discard workout" })
      .click();
    await workoutsPlace(page);
    assert.deepEqual(
      traffic.writes.map(
        (w) =>
          w.action === "practice" &&
          (w.change.op === "strength" || w.change.op === "workout") &&
          w.change.move,
      ),
      [
        "save",
        "start",
        "check",
        "uncheck",
        "check",
        "check",
        "finish",
        "forget",
        "start",
        "stop",
      ],
    );
    assert.deepEqual(t.errors, []);
  };
}

/** The same place: half a pixel rounds up once and down the next time.
 * @param {number[]} now @param {number[]} before @param {string} message */
const stays = (now, before, message) =>
  assert.ok(
    now.every((side, at) => Math.abs(side - before[at]) <= 1),
    `${message}: ${before} became ${now}`,
  );

/** @param {Shot} capture */
export function checkWorkout(capture) {
  /** @param {Harness} t @param {Traffic} traffic */
  return async function workoutLog(t, traffic) {
    const { page } = t;
    const { button, heading, back } = controls(t);
    await visitHone(page, "TrainAway Training");
    await button("Start empty").click();
    await addExercise(page, "Bodyweight squat");
    const field = (/** @type {string} */ name) =>
      page.getByRole("textbox", { name, exact: true });
    const row = "Set 1, Bodyweight squat, ";
    // An exercise without equipment has its weight in the set, not on the page.
    assert.equal(await field(`${row}lb`).count(), 0);
    await setTile(page, 1, "Bodyweight squat").click();
    await field(`${row}lb`).fill("14.5");
    await button("Save").click();
    // On a wide page the set stands beside its task until the task has closed.
    await button("Save").waitFor({ state: "detached" });
    await field(`${row}reps`).fill("9");
    await reached(page, "running");
    const place = await mainPlace(page);
    // From the keyboard, the focus stays on the main action while each press is saved.
    await button("Set done").press("Enter");
    await button("Undo set 1, Bodyweight squat").waitFor();
    await focusOn(page, "Go now");
    stays(await mainPlace(page), place, "nothing jumps into a rest");
    await reached(page, "resting");
    await button("15 s rest").click();
    // A press does not wait for a disabled button: the rest is saved first.
    await button("Go now").and(page.locator(":enabled")).press("Enter");
    await focusOn(page, "Set done");
    stays(await mainPlace(page), place, "nor out of it");
    await inMore(page, "Pause workout");
    await button("Resume").waitFor();
    assert.equal(await button("Set done").count(), 0);
    await reached(page, "paused");
    const first = setTile(page, 1, "Bodyweight squat");
    const kept = "Set 1, Bodyweight squat, 9 reps, 14.5 lb, Working, done";
    await page.reload();
    await button("Resume").waitFor();
    assert.equal(await first.getAttribute("aria-label"), kept);
    await button("Close").click();
    await workoutsPlace(page);
    await button("Workout guide").click();
    await heading("Workout guide");
    await button("Resume My workout").click();
    await button("Resume").click();
    await button("Set done").waitFor();
    assert.equal(await first.getAttribute("aria-label"), kept);
    await inMore(page, "Add set");
    await setTile(page, 3, "Bodyweight squat").waitFor();
    await inMore(page, "Rest, notes and supersets");
    await field("Exercise note").fill("Feet planted");
    await field("Rest (seconds)").fill("20");
    await button("Save").click();
    await button("Rest 20 s").waitFor();
    await capture(t, "workout-edited");
    await inMore(page, "Finish workout");
    await page
      .getByRole("dialog", { name: "Finish early?" })
      .getByRole("button", { name: "Finish workout" })
      .press("Enter");
    await heading("1 of 3 sets");
    await focusOn(page, "Done");
    await button("Done").click();
    await page
      .getByRole("list", { name: "Workouts", exact: true })
      .getByRole("button", { name: /My workout/ })
      .click();
    await heading("My workout");
    assert.equal(
      await page
        .getByRole("list", { name: "What you did", exact: true })
        .getByRole("listitem")
        .count(),
      1,
    );
    await page.getByText(/14.5 lb × 9 reps, Feet planted/).waitFor();
    await button("Repeat workout").click();
    await button("Set done").waitFor();
    assert.equal(await field(`${row}lb`).inputValue(), "14.5");
    assert.equal(await field(`${row}reps`).inputValue(), "9");
    assert.equal(await setTile(page, 2, "Bodyweight squat").count(), 0);
    await inMore(page, "Discard workout");
    await button("Discard workout").click();
    await button("Build one").click();
    await page
      .getByRole("radiogroup", { name: "Position", exact: true })
      .getByRole("radio", { name: "Goalie", exact: true })
      .check();
    await button("Another").click();
    const list = page.getByRole("list", { name: "In it", exact: true });
    const original = await list.textContent();
    await list.getByRole("button").first().click();
    await back("Build one");
    assert.equal(await list.textContent(), original);
    await capture(t, "workout-on-demand");
    await button("Customize").click();
    await field("Routine name").fill("Goalie warm-up");
    await button("Save routine").click();
    await button("Goalie warm-up").click();
    await button("Start workout").click();
    await heading("Goalie warm-up");
    await button("Set done")
      .or(button(/^Start \d+ s$/))
      .waitFor();
    await page.locator(".hone-workout__stage svg").first().waitFor();
    const moves = traffic.writes.map((w) =>
      w.action === "practice" && "move" in w.change ? w.change.move : null,
    );
    assert.deepEqual(moves, [
      "empty",
      "insert",
      "update",
      "check",
      "extend-rest",
      "skip-rest",
      "pause",
      "resume",
      "add-set",
      "configure",
      "finish",
      "repeat",
      "stop",
      "save-routine",
      "use-routine",
    ]);
    assert.deepEqual(t.errors, []);
  };
}
