// @ts-check
import assert from "node:assert/strict";
import { frame as replayFrame } from "./hone-replay-check.mjs";
import { gameId } from "./hone-replay-fixture.mjs";

/** @typedef {import("./hone-browser-fixture.mjs").Harness} Harness */
/** @typedef {import("./hone-browser-fixture.mjs").Traffic} Traffic */
/** @typedef {import("./hone-browser-fixture.mjs").Scenario} Scenario */
/** @typedef {(t:Harness,name:string)=>Promise<void>} Shot */

/** @param {Harness} t */
function controls({ page }) {
  /** @param {string} name */
  const button = (name) => page.getByRole("button", { name, exact: true });
  /** @param {string} name */
  const heading = (name) =>
    page.getByRole("heading", { name, exact: true }).waitFor();
  /** @param {string} name */
  const select = (name) => page.getByRole("combobox", { name, exact: true });
  /** @param {string} name */
  const back = async (name) => {
    await button("Back").click();
    await heading(name);
  };
  return { button, heading, select, back };
}

/** @param {Harness} t @param {string} step */
async function landscape(t, step) {
  if (t.size[0] !== "phone") return;
  const { page } = t;
  const board = page.locator(".hone-board");
  try {
    for (const size of [
      { width: 568, height: 320 },
      { width: 844, height: 390 },
    ]) {
      await page.setViewportSize(size);
      await board.evaluate((node) =>
        node.scrollIntoView({ block: "center", behavior: "instant" }),
      );
      await controls(t).button(step).click();
      const chart = await board.locator(":scope > svg").boundingBox();
      const tools = await board.locator(".hone-tools").boundingBox();
      const pane = await page.locator(".app-page").boundingBox();
      assert.ok(chart && tools && pane);
      assert.ok(
        chart.x + chart.width <= tools.x,
        "Keep the demo beside its steps",
      );
      for (const box of [chart, tools]) {
        assert.ok(
          box.y >= pane.y && box.y + box.height <= pane.y + pane.height,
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
    await button("Why these lines").click();
    const sheet = page.getByRole("dialog", { name: "Why these lines" });
    await sheet.getByText(/shared ice in multiple sessions/).waitFor();
    assert.doesNotMatch(
      (await sheet.textContent()) ?? "",
      /Kim Lee|Max Hill|rating|Swap players/,
    );
    await capture(t, "rally-lines");
    await sheet.getByRole("link", { name: "Open lineup" }).click();
    await page.getByRole("button", { name: /^Why these lines/ }).click();
    assert.equal(new URL(page.url()).searchParams.get("tab"), "lineup");
    await sheet.getByText("Kim Lee", { exact: true }).waitFor();
    await sheet.getByText("Less experience together").waitFor();
    await sheet.getByText("Scouting only").waitFor();
    await capture(t, "rally-compare");
    await button("Swap players").click();
    const confirm = page.getByRole("dialog", {
      name: "Swap Kim Lee and Max Hill?",
    });
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await button("Swap players").waitFor();
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    assert.deepEqual(t.writes, []);
    assert.deepEqual(traffic.writes, []);
    assert.deepEqual(t.errors, []);
  };
}

/** @param {Shot} capture */
export function checkCoaching(capture) {
  /** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
  return async function coaching(t, traffic, { staff }) {
    const { page } = t;
    const { button, heading, back, select } = controls(t);
    const home = staff ? "Team coaching" : "My coaching";
    const id = staff ? "rally" : "stride";
    await button("Findings").click();
    await heading("Findings");
    const audience = select(staff ? "Team or player" : "Review");
    await audience.waitFor();
    if (staff) await audience.selectOption({ index: 1 });
    else assert.equal(await audience.inputValue(), "personal");
    await select("Footage").selectOption("old");
    await page.getByText("2 of 3", { exact: true }).waitFor();
    assert.equal(await button("Watch clip").count(), 0);
    await button("History").click();
    await heading("Film room");
    await back("Findings");
    assert.equal(await select("Footage").inputValue(), "old");
    await select("Footage").selectOption("");
    await page.getByText("3 of 5", { exact: true }).waitFor();
    await capture(t, `${id}-findings`);
    assert.deepEqual(traffic.clips, []);
    await button("Watch clip").click();
    await page.locator('video[src^="blob:"][aria-label*="Improve"]').waitFor();
    assert.deepEqual(traffic.clips, ["second"]);
    await back("Findings");
    await back(home);
    await button("Coaching").click();
    await heading("What to practice");
    await capture(t, `${id}-coaching`);
    await button("Open drill").click();
    await heading(staff ? "Low outlet" : "Staggered entry");
    assert.equal(
      await button(staff ? "Trio" : "Pair").getAttribute("aria-pressed"),
      "true",
    );
    await back("What to practice");
    await back(home);
    await button("Video").click();
    await heading("Game video");
    assert.equal(await button("Manage film").count(), staff ? 1 : 0);
    await capture(t, `${id}-video`);
    assert.deepEqual(traffic.clips, ["second"]);
    assert.deepEqual(traffic.replays, [], "Browsing clips must not load video");
    await page
      .getByRole("button", { name: /^Watch 0:37 ·/ })
      .first()
      .click();
    if (staff) {
      const slider = page.getByRole("slider", { name: "Game clock" });
      await replayFrame(page, "blue");
      assert.equal(await slider.inputValue(), "33");
      assert.equal(await slider.getAttribute("max"), "41");
      assert.deepEqual(traffic.clips, ["second"]);
      assert.equal(traffic.replays[0]?.id, "team-0");
      assert.ok(traffic.replays.every((r) => r.id === "team-0"));
    } else {
      await page.locator('video[src^="blob:"][aria-label*="Repeat"]').waitFor();
      assert.deepEqual(traffic.clips, ["second", "first"]);
      assert.deepEqual(
        traffic.replays,
        [],
        "A standalone clip never needs an archive",
      );
    }
    await back("Game video");
    const before = traffic.replays.length;
    await page.getByRole("button", { name: /^Watch replay ·/ }).click();
    await replayFrame(page, "blue");
    assert.equal(traffic.replays[before]?.id, gameId);
    assert.ok(traffic.replays.slice(before).every((r) => r.id === gameId));
    await back("Game video");
    await back(home);
    await button("OnIce").click();
    await heading("On the ice");
    await capture(t, `${id}-ice`);
    await button("Entering the zone").click();
    await heading("Entering the zone");
    await button("Staggered entry").click();
    await heading("Staggered entry");
    await back("Entering the zone");
    await back("On the ice");
    await back(home);
    if (!staff) {
      await button("Coaching").click();
      await heading("What to practice");
      await button("Watch clip").click();
      await page
        .locator('video[src^="blob:"][aria-label*="Improve"]')
        .waitFor();
      assert.equal(traffic.clips.at(-1), "second");
      await back("What to practice");
      await select("Footage").selectOption("old");
      await button("History").waitFor();
      assert.equal(await button("Watch clip").count(), 0);
      await back(home);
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
    const { button, heading, select, back } = controls(t);
    const id = staff ? "rally" : "stride";
    await button("Goalies").click();
    await heading("Goaltending");
    await heading("In net");
    const markers = page.locator(".hl-reading .ui-progress-label");
    assert.deepEqual(await markers.allTextContents(), [
      "Set at release",
      "Pucks held",
      "Second efforts",
    ]);
    await capture(t, `${id}-goalies`);
    const history = button("History · Second efforts");
    await history.press("Enter");
    await heading("Film room");
    await button("Back").press("Enter");
    await heading("In net");
    assert.equal(
      await history.evaluate((e) => e === document.activeElement),
      true,
    );
    await button("Goalie coaching").click();
    await heading("What to practice");
    await select("Focus").selectOption("reset");
    await heading("Reset after the save");
    await button("Open drill").click();
    await heading("Reset after the save");
    await page.getByText(/full goalie gear · Low shots/).waitFor();
    await capture(t, `${id}-save`);
    await landscape(t, "Read");
    await back("What to practice");
    assert.equal(await select("Focus").inputValue(), "reset");
    await back("Goaltending");
    await button("Practice").click();
    await button("Crease basics").waitFor();
    assert.equal(await page.getByText(/No shots$/).count(), 3);
    await capture(t, `${id}-crease`);
    await button("Trio").click();
    assert.equal(
      await page
        .getByRole("list", { name: "Goalie sessions" })
        .getByRole("button")
        .count(),
      3,
    );
    await button("Goalie drills").click();
    await heading("Drill library");
    await button("Cover a slow feed").click();
    await heading("Cover a slow feed");
    await page.getByText(/full goalie gear · Slow feeds/).waitFor();
    await back("Drill library");
    await back("Goaltending");
    assert.equal(await button("Trio").getAttribute("aria-pressed"), "true");
    await button("TrainAway").click();
    await heading("Off-ice training");
    assert.equal(await button("Goalie").getAttribute("aria-pressed"), "true");
    await back("Goaltending");
    await back(staff ? "Team coaching" : "My coaching");
    await button("OnIce").click();
    await heading("On the ice");
    await button("Goalies").click();
    await heading("In the crease");
    await button("Findings").click();
    await heading("In net");
    assert.deepEqual(traffic.writes, []);
    assert.deepEqual(traffic.clips, []);
    assert.deepEqual(t.errors, []);
  };
}

/** @param {Shot} capture */
export function checkAway(capture) {
  /** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
  return async function away(t, traffic, { staff }) {
    const { page } = t;
    const { button, heading, back, select } = controls(t);
    const name = staff ? "rally" : "stride";
    const home = staff ? "Team coaching" : "My coaching";
    const workouts = "Off-ice training";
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
      const wraps = await page
        .locator(".hone-destinations button")
        .evaluateAll((items) =>
          items
            .filter((item) => {
              const text = item.lastChild;
              if (!text) return true;
              const range = document.createRange();
              range.selectNodeContents(text);
              return range.getClientRects().length !== 1;
            })
            .map((b) => b.textContent),
        );
      assert.deepEqual(wraps, []);
    }
    await button("TrainAway").click();
    await heading(workouts);
    await page.getByRole("list", { name: "Workouts" }).waitFor();
    assert.equal(
      await page
        .getByRole("list", { name: "Workouts" })
        .getByRole("button")
        .count(),
      7,
    );
    if (t.size[0] === "phone") {
      await capture(t, `${name}-large-workouts`);
      assert.equal(await page.locator(".ha-minutes:visible").count(), 7);
      await page.evaluate(() =>
        document.documentElement.style.removeProperty("font-size"),
      );
      await page.setViewportSize({ width: t.size[1], height: t.size[2] });
    }
    await capture(t, `${name}-workouts`);
    await button("Exercises").click();
    await heading("26 exercises");
    await capture(t, `${name}-exercises`);
    await button("Goalie").click();
    await heading("26 exercises");
    await button("Filters").click();
    const gear = select("Equipment");
    await gear.click();
    await page
      .getByRole("option", { name: "No equipment", exact: true })
      .click();
    await heading("12 exercises");
    await page
      .getByRole("searchbox", { name: "Search exercises" })
      .fill("bird");
    await heading("1 exercise");
    await button("Bird dog").click();
    await heading("Bird dog");
    const cue = page.locator('.hone-board .hone-cue [aria-hidden="false"]');
    assert.match((await cue.textContent()) ?? "", /Reach one arm/);
    const start = await button("Start exercise").boundingBox();
    await button("Move").click();
    assert.match((await cue.textContent()) ?? "", /line up with your trunk/);
    assert.deepEqual(await button("Start exercise").boundingBox(), start);
    const model = page.locator(".hone-board svg.ha-figure");
    const scene = await model.innerHTML();
    const slider = page.getByRole("slider", { name: "Movement" });
    assert.equal(await slider.inputValue(), "50");
    await button("Change angle").click();
    assert.notEqual(await model.innerHTML(), scene);
    const speed = button("Half speed · 1× to 0.5×");
    assert.equal(await speed.textContent(), "1×");
    await speed.click();
    assert.equal(await speed.getAttribute("aria-pressed"), "true");
    assert.equal(await speed.textContent(), "0.5×");
    await button("Save exercise").click();
    await button("Unsave exercise").waitFor();
    await capture(t, `${name}-bird-dog`);
    await landscape(t, "Move");
    await back(workouts);
    assert.equal(
      await page
        .getByRole("searchbox", { name: "Search exercises" })
        .inputValue(),
      "bird",
    );
    await button("Clear filters").click();
    await button("Saved").click();
    await heading("1 exercise");
    await button("Skater").click();
    await heading("0 exercises");
    await button("Clear filters").click();
    await button("Bodyweight squat").click();
    await button("Start exercise").click();
    await heading("Set 1 of 2");
    await button("Complete set").click();
    await heading("Set 2 of 2");
    await capture(t, `${name}-workout`);
    await back("Bodyweight squat");
    await t.context.clock.fastForward("02:00");
    await button("Resume Bodyweight squat").click();
    await page.getByText("Rest complete", { exact: true }).waitFor();
    await page.reload();
    await heading(home);
    assert.ok(
      await button("Resume workout").evaluate((button) => {
        const rect = button.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom <= innerHeight;
      }),
    );
    await button("Resume workout").click();
    await heading("Set 2 of 2");
    await button("Undo set").click();
    await heading("Set 1 of 2");
    await button("Complete set").click();
    await heading("Set 2 of 2");
    await button("Finish workout").click();
    await heading(workouts);
    await button("Remove Bodyweight squat from log").click();
    const dialog = page.getByRole("dialog", {
      name: "Remove workout from log?",
    });
    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    await page.getByText("No workouts logged.").waitFor();
    await button("Workouts").click();
    await page
      .getByText("Advanced · No equipment", { exact: true })
      .first()
      .waitFor();
    await button("First strides").click();
    await heading("First strides");
    await button("Start workout").click();
    await button("End workout").click();
    await page
      .getByRole("dialog", { name: "End without logging?" })
      .getByRole("button", { name: "End workout" })
      .click();
    await heading(workouts);
    assert.deepEqual(
      traffic.writes.map(
        (w) =>
          w.action === "practice" &&
          w.change.op === "strength" &&
          w.change.move,
      ),
      ["save", "start", "set", "undo", "set", "set", "forget", "start", "stop"],
    );
    assert.deepEqual(t.errors, []);
  };
}
