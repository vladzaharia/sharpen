// @ts-check
import assert from "node:assert/strict";
import sharp from "sharp";
import {
  gameId,
  partSeconds,
  scoutClip,
  viewer,
} from "./hone-replay-fixture.mjs";

/** @typedef {import("playwright").Page} Page */
/** @typedef {import("./hone-browser-fixture.mjs").Harness} Harness */
/** @typedef {import("./hone-browser-fixture.mjs").Traffic} Traffic */
/** @param {Page | import("playwright").Locator} page @param {string} name */
const button = (page, name) => page.getByRole("button", { name, exact: true });
/** @param {Page} page @param {string} name */
const radio = (page, name) => page.getByRole("radio", { name, exact: true });
/** @param {Page} page */
const clock = (page) => page.getByRole("slider", { name: "Game clock" });

/** @param {Page} page */
export async function privateScreen(page) {
  // The film room also contains an independent lesson with public references.
  const root = page.locator(".hone-scrimmages, .replay-room, .hr-games");
  const copy = await root.evaluate((el) => {
    const words = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) words.push(walker.currentNode.textContent);
    for (const node of el.querySelectorAll(
      "[aria-label],[title],[aria-valuetext]",
    )) {
      words.push(
        node.getAttribute("aria-label"),
        node.getAttribute("title"),
        node.getAttribute("aria-valuetext"),
      );
    }
    return words.join(" ");
  });
  assert.ok(copy.trim());
  assert.doesNotMatch(
    copy,
    /https?:\/\/|[$€£¢]|\b(?:usd|dollars?|costs?|budgets?|charges?|credits?|prices?|pricing|paid|billing|fees?|openai|anthropic)\b/i,
  );
  assert.equal(
    await root
      .locator("a[href], iframe, video[src], source[src], [download]")
      .count(),
    0,
  );
}

// Check decoded pixels in the composited surface. The renderer may use
// WebGL or Canvas 2D, and radio state alone cannot detect a blank frame.
/** @param {Page} page @param {"red"|"green"|"blue"} color */
export async function frame(page, color) {
  const surface = page.locator(".hone-replay-surface");
  await surface.waitFor();
  await page.locator(".rp-wait").waitFor({ state: "hidden" });
  const image = await surface.screenshot({ animations: "disabled" });
  const pixels = await sharp(image)
    .resize(9, 9, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();
  const offset = (4 * 9 + 4) * 3;
  const center = [...pixels.subarray(offset, offset + 3)];
  const channel = ["red", "green", "blue"].indexOf(color);
  const value = center[channel] ?? 0;
  assert.ok(
    value > 135 && center.every((n, i) => i === channel || value > n + 30),
    `Expected ${color} center, got ${center}`,
  );
}

/** @param {Traffic["replays"]} reads @param {number} seconds @param {number} [part] */
function paired(reads, seconds, part = Math.floor(seconds / partSeconds)) {
  assert.deepEqual(
    new Set(reads.filter((r) => r.part === part).map((r) => r.kind)),
    new Set(["movie", "map"]),
    `Video and map at ${seconds}s`,
  );
}

/** @param {Page} page @param {boolean} [open] */
async function settings(page, open = true) {
  const trigger = button(page, "Replay settings");
  if (((await trigger.getAttribute("aria-expanded")) === "true") !== open)
    await trigger.click();
  const panel = page.getByRole("region", { name: "Replay settings" });
  assert.equal(await panel.isVisible(), open);
}

/** @param {Page} page */
async function checkPlaybackRow(page) {
  const toolbar = page.getByRole("group", { name: "Playback", exact: true });
  const compact = await toolbar.evaluate((root) => {
    const boxes = [
      ...root.querySelectorAll(
        ".rp-transport button, .rp-camera .ui-choice, .rp-extras button",
      ),
    ]
      .map((el) => el.getBoundingClientRect())
      .filter((box) => box.width);
    const first = boxes[0];
    return (
      first &&
      root.scrollWidth <= root.clientWidth &&
      boxes.every(
        (box, i) =>
          Math.abs(box.top + box.height / 2 - first.top - first.height / 2) <=
            1 &&
          box.width >= 44 &&
          (i === 0 || boxes[i - 1].right <= box.left + 0.5),
      )
    );
  });
  assert.ok(compact, "One row of separate playback targets");
}

/** @param {Page} page */
async function checkSystemText(page) {
  const size = page.viewportSize();
  assert.ok(size);
  const previous = await page.evaluate(
    () => document.documentElement.style.fontSize,
  );
  try {
    for (const [width, font] of [
      [320, 12],
      [430, 12],
      [390, 32],
    ]) {
      await page.evaluate((n) => {
        document.documentElement.style.fontSize = `${n}px`;
      }, font);
      await page.setViewportSize({ ...size, width });
      await checkPlaybackRow(page);
      await settings(page);
      if (font === 32) {
        const speed = page.getByRole("combobox", { name: "Playback speed" });
        await speed.selectOption("0.25");
        assert.ok(
          await speed.evaluate((el) => {
            const css = getComputedStyle(el);
            const context = document.createElement("canvas").getContext("2d");
            if (!context) return false;
            context.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
            const padding =
              Number.parseFloat(css.paddingLeft) +
              Number.parseFloat(css.paddingRight);
            return (
              context.measureText("0.25×").width + padding <= el.clientWidth
            );
          }),
          "Playback speed fits at twice the text size",
        );
        await speed.selectOption("1");
      }
      for (const group of [
        ".rp-camera .ui-choice",
        ".rp-zoom button",
        ".rp-step button",
      ]) {
        const aligned = await page.locator(group).evaluateAll((nodes) => {
          const boxes = nodes.map((el) => el.getBoundingClientRect());
          return (
            boxes.length >= 2 &&
            boxes.every((box) => box.width >= 44 && box.top === boxes[0].top)
          );
        });
        assert.ok(aligned, `Keep ${group} together at ${width}px`);
      }
      await settings(page, false);
    }
  } finally {
    await page.evaluate((old) => {
      document.documentElement.style.fontSize = old;
    }, previous);
    await page.setViewportSize(size);
  }
}

/** @param {Harness} t @param {Traffic} traffic @param {string} action @param {string} id @param {number} at */
async function openReplay({ page, errors }, traffic, action, id, at) {
  const start = traffic.replays.length;
  await button(page, action).click();
  const name = id === gameId ? "Game replays" : "Scrimmage replay";
  await page.getByRole("heading", { level: 1, name, exact: true }).waitFor();
  await clock(page).waitFor();
  await frame(page, "blue");
  assert.deepEqual(errors, []);
  assert.equal(Number(await clock(page).inputValue()), at, action);
  await button(page, "Play").waitFor();
  await checkPlaybackRow(page);
  assert.equal(
    await page.getByRole("switch", { name: "Mark skaters" }).count(),
    0,
  );
  if (await radio(page, "Auto").isVisible())
    assert.ok(await radio(page, "Auto").isChecked());
  else {
    await settings(page);
    assert.ok(await radio(page, "Auto").isChecked());
    await button(page, "Zoom in").press("Escape");
    assert.equal(
      await button(page, "Replay settings").getAttribute("aria-expanded"),
      "false",
    );
  }
  const reads = traffic.replays.slice(start);
  assert.equal(reads[0]?.kind, "index");
  assert.ok(
    reads.every((r) => r.id === id),
    "Only the selected recording may load",
  );
  paired(reads, at);
  await privateScreen(page);
}

/** @param {Page} page @param {Traffic} traffic */
async function controls(page, traffic) {
  const before = traffic.replays.length;
  await radio(page, "Pano").click();
  assert.ok(await radio(page, "Pano").isChecked());
  assert.ok(await button(page, "Zoom in").isDisabled());
  await frame(page, "red");
  const marks = page.getByRole("switch", { name: "Mark skaters" });
  const skater = button(page, "Follow #85 · Light blue 1 of 1 in Auto");
  assert.equal(await skater.count(), 0);
  await marks.check();
  await skater.click();
  assert.ok(await radio(page, "Auto").isChecked());
  assert.ok(
    await button(page, "Pan and zoom video").evaluate(
      (b) => b === document.activeElement,
    ),
  );
  assert.equal(await clock(page).inputValue(), "0");
  await frame(page, "green");
  await button(page, "Stop following").click();
  // #85 is outside the opening blue crop. Reframe the same paused
  // picture via the number list without another media fetch.
  const picker = page.getByRole("combobox", { name: "Follow a jersey" });
  await picker.selectOption({ label: "#85 · Light blue" });
  await frame(page, "green");
  await page
    .getByRole("region", { name: "Sightings of #85 · Light blue" })
    .waitFor();
  await button(page, "Stop following").click();
  await marks.uncheck();
  await picker.waitFor({ state: "hidden" });
  await radio(page, "Pano").click();
  await radio(page, "Auto").click();
  assert.ok(await radio(page, "Auto").isChecked());
  await frame(page, "blue");
  await button(page, "Zoom in").click();
  await button(page, "Reset camera").click();
  assert.equal(await clock(page).inputValue(), "0");
  assert.equal(
    traffic.replays.slice(before).filter((r) => r.kind !== "sightings").length,
    0,
    "Reframing must reuse the decoded video",
  );

  assert.equal(
    traffic.replays.slice(before).filter((r) => r.kind === "sightings").length,
    1,
  );
  await button(page, "Follow #").press("Enter");
  await picker.waitFor();
  assert.ok(await marks.isChecked());
  assert.ok(await picker.evaluate((node) => node === document.activeElement));
  await picker.selectOption({ label: "#85 · Purple · 0:33" });
  await button(page, "Stop following").waitFor();
  assert.equal(await clock(page).inputValue(), "33.1");
  await page
    .getByRole("region", { name: "Sightings of #85 · Purple" })
    .waitFor();
  await button(page, "Stop following").click();
  await picker.selectOption({ label: "#0 · Color unclear · 0:41" });
  await button(page, "Stop following").waitFor();
  await frame(page, "green");
  assert.equal(await clock(page).inputValue(), "41.1");
  await button(page, "Stop following").click();
  await picker.selectOption({ label: "#85 · Light blue · 0:02" });
  await button(page, "Stop following").waitFor();
  assert.equal(await clock(page).inputValue(), "2.1");
  await button(page, "Next sighting").click();
  await button(page, "Stop following").waitFor();
  assert.equal(await clock(page).inputValue(), "12.1");
  await frame(page, "green");
  await button(page, "Previous sighting").click();
  await button(page, "Stop following").waitFor();
  assert.equal(await clock(page).inputValue(), "2.1");
  await marks.uncheck();
  await picker.waitFor({ state: "hidden" });
  await settings(page, false);
  await clock(page).fill("76");
  await frame(page, "green");
  assert.equal(Number(await clock(page).inputValue()), 76);
  paired(traffic.replays.slice(before), 76);
  await button(page, "Play").click();
  await page.waitForFunction(() => {
    const input = document.querySelector('input[aria-label="Game clock"]');
    return input instanceof HTMLInputElement && input.valueAsNumber > 76;
  });
  await button(page, "Pause").click();
  await button(page, "Play").waitFor();
  assert.ok(Number(await clock(page).inputValue()) > 76);
}

/** @param {Harness} t @param {Traffic} traffic @param {string} action @param {number} at @param {()=>Promise<void>} [capture] */
export async function checkScrimmageReplay(t, traffic, action, at, capture) {
  const { page } = t;
  const date = page.getByRole("combobox", { name: "Scrimmage date" });
  const jersey = page.getByRole("combobox", { name: "Jersey" });
  const day = await date.inputValue();
  const number = await jersey.inputValue();
  await openReplay(t, traffic, action, `scrimmage-${day}`, at);
  if (number) {
    await page.getByRole("region", { name: "Player view" }).waitFor();
    assert.equal(
      await page
        .getByRole("combobox", { name: "Number and color" })
        .inputValue(),
      "",
    );
  }
  if (capture) {
    if (t.size[1] >= 1100) {
      const video = await page.locator(".replay-room .rp-stage").boundingBox();
      const cues = await page.locator(".replay-room .rp-stack").boundingBox();
      assert.ok(
        video && cues && video.x + video.width <= cues.x,
        "Keep the full video beside the play list on desktop",
      );
    }
    await capture();
    if (t.size[0] === "phone") await checkSystemText(page);
    await settings(page);
    if (number)
      await page.getByRole("switch", { name: "Mark skaters" }).uncheck();
    await controls(page, traffic);
  }
  if (number === "0") {
    await radio(page, "Shifts").click();
    await button(page, "Shift 2 · #0").click();
    const shift = page.getByRole("combobox", { name: "Time on ice" });
    await shift.waitFor();
    assert.equal(await clock(page).getAttribute("min"), "210");
    assert.equal(await clock(page).getAttribute("max"), "298");
    assert.equal(await button(page, "Completed pass").count(), 0);
    await shift.selectOption({ label: "Shift 1 · #0" });
    await frame(page, "blue");
    assert.equal(await clock(page).getAttribute("min"), "0");
    assert.equal(await clock(page).getAttribute("max"), "119");
    await button(page, "Goal for · 1–0").click();
    await frame(page, "blue");
    assert.equal(await clock(page).inputValue(), "24");
    await shift.selectOption({ label: "Full game" });
    assert.equal(await clock(page).getAttribute("max"), "430");
    const events = page.getByRole("combobox", { name: "Show events" });
    await events.selectOption({ label: "During shifts · #0" });
    await button(page, "Completed pass").waitFor();
    assert.equal(await button(page, "Shift 2 · #0").count(), 0);
    await radio(page, "Shifts").click();
    await button(page, "Play all shifts").click();
    await page.getByText("Shift 1 of 2", { exact: true }).waitFor();
    await button(page, "Pause").click();
    await clock(page).fill("118.5");
    await frame(page, "green");
    await button(page, "Play").click();
    await page.getByText("Shift 2 of 2", { exact: true }).waitFor();
    await button(page, "Pause").click();
    await button(page, "Stop after shift").click();
    assert.equal(await button(page, "Play all shifts").count(), 1);
    assert.equal(await clock(page).getAttribute("min"), "210");
    assert.ok(Number(await clock(page).inputValue()) >= 210);
    await privateScreen(page);
  }
  await button(page, "Back").click();
  await date.waitFor();
  assert.equal(await date.inputValue(), day);
  assert.equal(await jersey.inputValue(), number);
  assert.equal(await clock(page).count(), 0);
}

/** @param {Page} page @param {string} name @param {number} at @param {"green"|"blue"} color */
async function freeze(page, name, at, color) {
  const controls = page.getByRole("group", { name: "Freeze frames" });
  const stop = button(controls, name);
  await stop.click();
  await frame(page, color);
  assert.equal(await clock(page).inputValue(), String(at));
  assert.equal(await stop.getAttribute("aria-current"), "step");
  assert.equal(await controls.locator('[aria-current="step"]').count(), 1);
  await button(page.locator(".rp-screen"), "Play").waitFor();
}

/** @param {Page} page @param {Traffic} traffic @param {()=>Promise<void>} [capture] */
async function scoutReplay(page, traffic, capture) {
  const start = traffic.replays.length;
  await button(page, "Scouting").click();
  await button(page, "Ice Hogs vs Blue Team").click();
  const watch = button(page, "Inside pressure · Watch clip · Ice Hogs");
  await watch.waitFor();
  assert.equal(traffic.replays.length, start);
  await watch.click();
  const slider = clock(page);
  const bounds = async () => [
    Number(await slider.getAttribute("min")),
    Number(await slider.getAttribute("max")),
  ];
  await frame(page, "blue");
  assert.deepEqual(await bounds(), [160, 170]);
  paired(traffic.replays.slice(start), 160, 8);
  await freeze(page, "After 2:47", 167, "green");
  await page.getByText("Is the middle open?", { exact: true }).waitFor();
  assert.equal(await button(page, "Next clip").count(), 0);
  assert.equal(await button(page, "Previous clip").count(), 0);
  const panels = await page.locator(".hr-film").evaluate((root) => {
    const lesson = root.querySelector(".hr-teaching")?.getBoundingClientRect();
    const history = root.querySelector(".hr-games")?.getBoundingClientRect();
    const screen = root.querySelector(".rp-screen")?.getBoundingClientRect();
    if (!lesson || !history || !screen) return;
    return {
      stacked: lesson.bottom <= history.top + 1,
      lesson: lesson.width,
      history: history.width,
      replay: screen.width,
      available: root.clientWidth,
    };
  });
  assert.ok(panels);
  if (panels.available < 850) assert.ok(panels.stacked, JSON.stringify(panels));
  if (!panels.stacked)
    assert.ok(panels.replay > panels.lesson, JSON.stringify(panels));
  await capture?.();
  await button(page, "Watch in context").click();
  assert.deepEqual(await bounds(), [100, 230]);
  await freeze(page, "Decision 2:44", 164, "blue");
  await slider.fill("102");
  assert.equal(
    await page.locator('.rp-stops [aria-current="step"]').count(),
    0,
  );
  await frame(page, "blue");
  await slider.fill("226");
  await frame(page, "green");
  await button(page, "Back to clip").click();
  await frame(page, "blue");
  assert.deepEqual(await bounds(), [160, 170]);
  assert.equal(await slider.inputValue(), "160");
  const reads = traffic.replays.slice(start);
  assert.ok(reads.every((r) => r.id === scoutClip.id));
  paired(reads, 102, 2);
  paired(reads, 226, 14);
  const player = page.locator(".rp-screen");
  await button(player, "Play").click();
  await button(player, "Pause").waitFor();
  await button(page, "Avoid").click();
  await button(player, "Play").waitFor();
  await privateScreen(page);
  for (const heading of ["Game review", "Scouting", "Team coaching"]) {
    await button(page, "Back").click();
    await page
      .getByRole("heading", { name: heading, exact: true, level: 1 })
      .waitFor();
  }
}

/** @param {Harness} t @param {Traffic} traffic @param {import("./hone-browser-fixture.mjs").Scenario} [options] @param {(t:Harness, name: string)=>Promise<void>} [capture] */
export async function checkGameReplay(t, traffic, { staff } = {}, capture) {
  await openReplay(t, traffic, "Game replays", gameId, 0);
  assert.equal(await clock(t.page).getAttribute("max"), "3600");
  if (!staff && t.size[0] === "phone") {
    // Losing the viewer grant on the next part must also remove prior pixels.
    await t.context.clearCookies({ name: viewer.name });
    await clock(t.page).fill("86");
    await t.page.getByText("Replay unavailable.", { exact: true }).waitFor();
    assert.equal(await t.page.locator(".hone-replay-surface").count(), 0);
    assert.ok(
      traffic.replays.some((r) => r.kind === "denied" && r.id === gameId),
    );
    await t.context.addCookies([
      { ...viewer, url: new URL(t.page.url()).origin },
    ]);
    const before = traffic.replays.length;
    await button(t.page, "Retry").click();
    await frame(t.page, "blue");
    assert.equal(traffic.replays[before]?.kind, "index");
    paired(traffic.replays.slice(before), 0);
  }
  const { page } = t;
  await button(page, "Completed pass").click();
  await frame(page, "blue");
  assert.equal(await clock(page).inputValue(), "14");
  await button(page, "After 0:15.4").click();
  await frame(page, "green");
  assert.equal(await clock(page).inputValue(), "15.4");
  await button(page, "Back to timeline").click();
  assert.equal(await clock(page).getAttribute("max"), "3600");
  await page
    .getByRole("combobox", { name: "Show events" })
    .selectOption({ label: "Puck control" });
  await button(page, "Our puck").click();
  assert.equal(await clock(page).inputValue(), "36");
  await page
    .getByRole("combobox", { name: "Show events" })
    .selectOption({ label: "All events" });
  await button(page, "Contact to review").waitFor();
  await button(page, "Player view").click();
  const jerseyMap = page.getByRole("combobox", { name: "Number and color" });
  await jerseyMap.selectOption({ label: "#85 · Light blue" });
  const map = page.locator(".rp-sheet");
  await map.waitFor();
  await page.getByText("150 positions", { exact: true }).waitFor();
  await button(page, "Stop following").waitFor();
  assert.equal(await clock(page).inputValue(), "29.8");
  await page
    .getByText("Following #85 · Light blue", { exact: true })
    .waitFor({ state: "attached" });
  await map.scrollIntoViewIfNeeded();
  await capture?.(t, staff ? "rally-heat" : "stride-heat");
  await radio(page, "Skate line").click();
  await button(page, "Previous position").click();
  await page.locator(".rp-sheet polyline").waitFor({ state: "attached" });
  assert.equal(await clock(page).inputValue(), "29.6");
  await settings(page);
  await page.getByRole("switch", { name: "Skater trail" }).check();
  await settings(page, false);
  await map.scrollIntoViewIfNeeded();
  await capture?.(t, staff ? "rally-line" : "stride-line");
  await jerseyMap.selectOption({ label: "#85 · Purple" });
  await page.getByText("50 positions", { exact: true }).waitFor();
  await page
    .getByText("Following #85 · Purple", { exact: true })
    .waitFor({ state: "attached" });
  assert.equal(await clock(page).inputValue(), "30");
  await map.click();
  const landed = Number(await clock(page).inputValue());
  assert.ok(landed >= 30 && landed < 40);
  const chart = page.getByRole("region", { name: "Jersey timeline" });
  const paths = button(chart, "Puck paths");
  await settings(page);
  const trail = page.getByRole("switch", { name: "Puck trail" });
  assert.equal(await trail.isChecked(), false);
  await paths.press("Home");
  await paths.press("Enter");
  await page
    .locator(".rp-sheet .rp-puck-dots circle")
    .first()
    .waitFor({ state: "attached" });
  assert.equal(await clock(page).inputValue(), "30.4");
  assert.equal(await trail.isChecked(), true);
  await button(page, "Next path · 0:34.2").click();
  await button(page, "Next path · 0:30.4").waitFor();
  assert.equal(await clock(page).inputValue(), "34.2");
  await trail.uncheck();
  await settings(page, false);
  assert.equal(await page.locator(".rp-sheet .rp-puck-dots").count(), 0);
  await chart.scrollIntoViewIfNeeded();
  const fit = button(chart, "Fit marks");
  assert.equal(await fit.getAttribute("aria-pressed"), "true");
  await fit.click();
  assert.equal(await fit.getAttribute("aria-pressed"), "false");
  await fit.click();
  assert.equal(await fit.getAttribute("aria-pressed"), "true");
  await button(chart, "Jersey sightings").press("Home");
  await button(chart, "Jersey sightings").press("ArrowRight");
  await button(chart, "Jersey sightings").press("Enter");
  await page
    .getByText("Following #85 · Purple", { exact: true })
    .waitFor({ state: "attached" });
  assert.equal(await clock(page).inputValue(), "30.2");
  await chart.scrollIntoViewIfNeeded();
  await capture?.(t, staff ? "rally-chart" : "stride-chart");
  const filter = page.getByRole("combobox", { name: "Show events" });
  await filter.selectOption({ label: "In view · #85 · Purple" });
  assert.equal(await button(page, "Completed pass").count(), 0);
  assert.equal(await button(page, "Contact to review").count(), 0);
  assert.equal(await chart.locator('[data-mark="highlight"]').count(), 1);
  assert.equal(
    await page.locator('.rp-event-marks [data-kind="highlight"]').count(),
    1,
  );
  await button(page, "Shot").click();
  await button(page, "Watch highlight").waitFor();
  await map.waitFor();
  assert.equal(await clock(page).inputValue(), "32");
  await button(page, "Back to timeline").click();
  assert.equal(await filter.inputValue(), "visible");
  assert.ok(await radio(page, "Skate line").isChecked());
  assert.ok(
    await button(page, "Shot").evaluate((b) => document.activeElement === b),
  );
  // A coaching review and a linked drill return must preserve the exact
  // number-and-color scope rather than falling through to later footage.
  await button(page, "Outlet support").first().click();
  await button(page, "Low outlet").click();
  await page
    .getByRole("heading", { name: "Low outlet", exact: true })
    .waitFor();
  await button(page, "Back").click();
  await button(page, "All moments").waitFor();
  await chart.waitFor();
  assert.equal(await button(page, "Next moment").count(), 0);
  await button(page, "All moments").click();
  assert.equal(await filter.inputValue(), "visible");
  assert.equal(await button(page, "Completed pass").count(), 0);
  await filter.selectOption({ label: "All events" });
  assert.equal(await chart.locator('[data-mark="highlight"]').count(), 3);
  assert.equal(
    await page.locator('.rp-event-marks [data-kind="highlight"]').count(),
    3,
  );
  await privateScreen(page);
  await button(page, "Player view").click();
  await settings(page);
  await page.getByRole("switch", { name: "Mark skaters" }).uncheck();
  await settings(page, false);
  await button(page, "Outlet support").first().click();
  await frame(page, "blue");
  assert.equal(await clock(page).inputValue(), "33");
  await freeze(page, "Before 0:34", 34, "blue");
  await page
    .getByText("Where is the nearest opponent’s stick?", { exact: true })
    .waitFor();
  await freeze(page, "After 0:40", 40, "blue");
  await freeze(page, "Decision 0:37", 37, "green");
  await page
    .getByText("Is the passing lane clear before the first pass?", {
      exact: true,
    })
    .waitFor();
  const jersey = page.getByRole("group", { name: "Jersey frames" });
  assert.equal(await jersey.count(), 0);
  assert.equal(await button(page, "Low outlet").count(), 1);
  assert.equal(
    await page.locator(".rp-inline-advice").count(),
    t.size[1] >= 1100 ? 0 : 1,
  );
  if (t.size[1] < 1100)
    await page
      .locator(".rp-inline-advice")
      .getByRole("heading", { name: "Team focus", exact: true })
      .waitFor();
  await capture?.(t, staff ? "rally-frames" : "stride-frames");
  await button(page, "Low outlet").click();
  await page
    .getByRole("heading", { name: "Low outlet", exact: true })
    .waitFor();
  await button(page, "Back").click();
  await frame(page, "green");
  assert.equal(await clock(page).inputValue(), "37");
  await button(page, "Next moment").click();
  await frame(page, "green");
  assert.equal(
    await page.getByRole("group", { name: "Freeze frames" }).count(),
    0,
  );
  await button(page, "Freeze at 1:32").click();
  await frame(page, "blue");
  await button(page, "All moments").click();
  assert.equal(await clock(page).getAttribute("max"), "3600");
  assert.equal(await clock(page).inputValue(), "92");
  if (!staff) {
    await button(page, "Wall receptions").click();
    await frame(page, "blue");
    if (t.size[1] < 1100)
      await page
        .locator(".rp-inline-advice")
        .getByRole("heading", { name: "My focus", exact: true })
        .waitFor();
    // The default director is opposite each print. Require the decoded
    // shirt view at both timestamps, then the director at the decision.
    await button(jersey, "Show #19 · Blue at 1:54.2").click();
    await frame(page, "green");
    assert.equal(await clock(page).inputValue(), "114.2");
    await button(jersey, "Show #19 · Blue at 1:58.0").click();
    await frame(page, "blue");
    assert.equal(await clock(page).inputValue(), "118");
    await capture?.(t, "stride-print");
    await freeze(page, "Decision 1:57", 117, "green");
    await button(page, "All moments").click();
    assert.equal(await jersey.count(), 0);
  } else {
    assert.equal(await button(page, "Wall receptions").count(), 0);
  }
  await button(t.page, "Back").click();
  await button(t.page, "Game replays").waitFor();
  if (staff)
    await scoutReplay(
      t.page,
      traffic,
      capture && (() => capture(t, "scout-frames")),
    );
  assert.deepEqual(traffic.clips, []);
  assert.deepEqual(traffic.writes, []);
}
