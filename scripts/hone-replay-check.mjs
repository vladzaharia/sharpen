// @ts-check
import assert from "node:assert/strict";
import sharp from "sharp";
import { hubHeading, openDoor, visitHone } from "./hone-menu.mjs";
import {
  dates,
  gameId,
  partSeconds,
  scoutClip,
  viewer,
} from "./hone-replay-fixture.mjs";
import { dayName, scrimmagePage } from "./hone-scrimmage-page.mjs";

/** @typedef {import("playwright").Page} Page */
/** @typedef {import("./hone-browser-fixture.mjs").Harness} Harness */
/** @typedef {import("./hone-browser-fixture.mjs").Traffic} Traffic */
/** @param {Page | import("playwright").Locator} page @param {string} name */
const button = (page, name) => page.getByRole("button", { name, exact: true });
/** @param {Page} page @param {string} name */
const radio = (page, name) => page.getByRole("radio", { name, exact: true });
/** The film page's controls. @param {Page} page */
const film = (page) => page.getByRole("region", { name: "Film", exact: true });
/** @param {Page} page @param {"Play"|"Pause"} name */
const playback = (page, name) => button(page.locator(".hone-keys"), name);
/** The other ways to watch. @param {Page} page @param {string} name */
const way = (page, name) =>
  button(page.getByRole("navigation", { name: "Ways to watch" }), name).click();
/** Takes the paused film to a second the way a hand on the keys does.
 * The line is pressed first: it loads nothing but what it lands on. Arrow
 * keys on the page keep whatever range the film is held to.
 * @param {Page} page @param {number} at */
async function goTo(page, at) {
  await page.evaluate(() =>
    /** @type {HTMLElement} */ (document.activeElement)?.blur(),
  );
  // A film inside another page hears its keys only from within it.
  const inside = page.locator(".hone-finding .hone-keys__play");
  const embedded = (await inside.count()) > 0;
  /** @param {string} key */
  const press = (key) =>
    embedded ? inside.press(key) : page.keyboard.press(key);
  // The keys step 5 s and 0.2 s. A time off that grid starts again from 0.
  const off = (at - (await seconds(page))) / 0.2;
  if (Math.abs(off - Math.round(off)) > 0.01)
    // A shift holds the film: stop where j no longer moves it.
    for (let last = Infinity; (await seconds(page)) < last; ) {
      last = await seconds(page);
      await press("j");
    }
  for (let i = 0; i < 900; i++) {
    const off = at - (await seconds(page));
    if (Math.abs(off) < 0.05) return;
    const [back, on] = Math.abs(off) >= 4.95 ? ["j", "l"] : [",", "."];
    await press(off > 0 ? on : back);
  }
  assert.fail(`Could not reach ${at}s, at ${await seconds(page)}s`);
}
/** @param {Page} page @param {string=} profile */
/** The film's clock, in seconds, as the console states it.
 * @param {import("playwright").Page} page */
export const seconds = async (page) =>
  Number(
    (
      await page.locator(".hone-keys__clock time").getAttribute("datetime")
    )?.slice(2, -1),
  );
/** A time read off the film, to within a pointer's precision.
 * @param {number} actual @param {number} expected */
export const near = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 0.05, `${actual} != ${expected}`);
/** Where a time sits on the whole game's line.
 * @param {import("playwright").Page} page @param {number} at */
export async function linePoint(page, at) {
  const line = page.getByRole("slider", { name: /^The whole game/ });
  await line.scrollIntoViewIfNeeded();
  const box = await line.boundingBox();
  const length = Number(await line.getAttribute("aria-valuemax"));
  assert.ok(box && length > 0);
  return { x: box.x + (box.width * at) / length, y: box.y + box.height / 2 };
}
/** @param {import("playwright").Page} page @param {number} at */
export async function seek(page, at) {
  const point = await linePoint(page, at);
  await page.mouse.click(point.x, point.y);
}
/** @param {import("playwright").Page} page @param {string | RegExp} name */
export async function angleIs(page, name) {
  const source = typeof name === "string" ? name : `(${name.source})`;
  await page
    .getByRole("button", { name: new RegExp(`^Angle, ${source}$`) })
    .waitFor();
}
/** @param {import("playwright").Page} page @param {string} name */
export async function chooseAngle(page, name) {
  await page.getByRole("button", { name: /^Angle, / }).click();
  await page
    .getByRole("group", { name: "Angle", exact: true })
    .getByRole("button", { name, exact: true })
    .click();
  await angleIs(page, name);
}
/** @param {import("playwright").Page} page @param {string} speed */
export async function chooseSpeed(page, speed) {
  const settings = page
    .getByRole("region", { name: "Film", exact: true })
    .getByRole("button", { name: /^Settings/ });
  await settings.click();
  await page
    .getByRole("region", { name: "Settings", exact: true })
    .getByRole("radio", { name: speed, exact: true })
    .check();
  await settings.click();
}

export async function privateScreen(page, profile) {
  // The film room also contains an independent lesson with public references.
  const root = page.locator(".hone-scrim, .hone-room, .hr-games").first();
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
  assert.deepEqual(
    await root
      .locator("a[href]")
      .evaluateAll((links) =>
        links.map((a) => [
          a.textContent,
          a.getAttribute("href") &&
            new URL(a.getAttribute("href") ?? "", location.href).href,
        ]),
      ),
    profile ? [["Review my roster match", profile]] : [],
  );
  assert.equal(
    await root.locator("iframe, video[src], source[src], [download]").count(),
    0,
  );
}

// Check decoded pixels in the composited surface. The renderer may use
// WebGL or Canvas 2D, and radio state alone cannot detect a blank frame.
/** @param {Page} page @param {"red"|"green"|"blue"} color */
export async function frame(page, color) {
  // A still picture draws its own film beside the one that plays.
  const surface = page.locator(".hone-replay-surface:not(.hone-reel__film)");
  await surface.waitFor();
  await page.locator(".hone-glass__wait").waitFor({ state: "hidden" });
  // The header must not stand over what is sampled.
  await surface.evaluate((el) => el.scrollIntoView({ block: "center" }));
  // The picture bleeds past the screen's sides, where an element's own shot
  // is taken from the wrong place; sample the part that is on screen.
  const box = await surface.boundingBox();
  const screen = page.viewportSize();
  assert.ok(box && screen);
  const x = Math.max(box.x, 0);
  const y = Math.max(box.y, 0);
  const clip = {
    x,
    y,
    width: Math.min(box.x + box.width, screen.width) - x,
    height: Math.min(box.y + box.height, screen.height) - y,
  };
  const channel = ["red", "green", "blue"].indexOf(color);
  // The clock moves before the sought frame is drawn, and until then the
  // surface holds the last picture or none. Look again until it is drawn.
  for (const end = Date.now() + 5_000; ; ) {
    const image = await page.screenshot({ animations: "disabled", clip });
    const pixels = await sharp(image)
      .resize(9, 9, { fit: "fill" })
      .removeAlpha()
      .raw()
      .toBuffer();
    const offset = (4 * 9 + 4) * 3;
    const center = [...pixels.subarray(offset, offset + 3)];
    const value = center[channel] ?? 0;
    if (value > 135 && center.every((n, i) => i === channel || value > n + 30))
      return;
    assert.ok(Date.now() < end, `Expected ${color} center, got ${center}`);
  }
}

// Pause is available while playback is still buffering. Require the decoded
// clock to advance by a full fixture frame after the first picture arrived.
/** @param {Page} page @param {number} at */
async function advancing(page, at) {
  const pause = playback(page, "Pause");
  await pause.waitFor();
  await page.locator(".hone-glass__wait").waitFor({ state: "hidden" });
  const first = await seconds(page);
  assert.ok(
    first >= at - 0.05 &&
      Math.floor(first / partSeconds) === Math.floor(at / partSeconds),
    `Expected playback from ${at}s, got ${first}s`,
  );
  await page.waitForFunction((from) => {
    const time = document.querySelector(".hone-keys__clock time");
    return Number(time?.getAttribute("datetime")?.slice(2, -1)) >= from + 0.1;
  }, first);
  return pause;
}

/** @param {Page} page @param {number} at */
async function pauseAfterProgress(page, at) {
  const pause = await advancing(page, at);
  await pause.click();
  await playback(page, "Play").waitFor();
  assert.ok((await seconds(page)) > at);
}

// Never press Play to get past a stalled open. Return to the requested
// exposure while paused so pixel and camera checks have a stable clock.
/** `opened` runs once playback has been seen, before the clock is put back:
 * the keys that put it back can pass through other parts.
 * @param {Page} page @param {number} at @param {() => void=} opened */
export async function checkAutoplay(page, at, opened) {
  await pauseAfterProgress(page, at);
  opened?.();
  await goTo(page, at);
  await page.locator(".hone-glass__wait").waitFor({ state: "hidden" });
  await playback(page, "Play").waitFor();
  near(await seconds(page), at);
}

// Exercise the real paused decoder in both cases. Only the autoplay policy
// is simulated, and only until the first picture is on screen.
/** The way back to Hone+: the shell's header holds it on a phone.
 * @param {Page} page */
const up = (page) => page.getByRole("button", { name: /^Back( to Hone\+)?$/ });

/** @param {Page} page @param {"hidden"|"blocked"} reason */
async function manualOpen(page, reason) {
  const policy = await page.evaluateHandle((reason) => {
    const play = HTMLMediaElement.prototype.play;
    const muted = /** @type {boolean[]} */ ([]);
    const hidden = Object.getOwnPropertyDescriptor(document, "hidden");
    if (reason === "hidden")
      Object.defineProperty(document, "hidden", {
        value: true,
        configurable: true,
      });
    HTMLMediaElement.prototype.play = function () {
      // The deck's own video lies loose in the body; every other is in a page.
      if (
        !(this instanceof HTMLVideoElement) ||
        (this.isConnected && this.parentElement !== document.body)
      )
        return play.call(this);
      muted.push(this.muted);
      return Promise.reject(
        new DOMException("Autoplay blocked", "NotAllowedError"),
      );
    };
    return () => {
      HTMLMediaElement.prototype.play = play;
      if (reason === "hidden") {
        if (hidden) Object.defineProperty(document, "hidden", hidden);
        else Reflect.deleteProperty(document, "hidden");
      }
      return muted;
    };
  }, reason);
  let attempts;
  try {
    await button(page, "Game replays").click();
    await frame(page, "blue");
    await playback(page, "Play").waitFor();
    assert.equal(await seconds(page), 0);
  } finally {
    attempts = await policy.evaluate((restore) => restore());
    await policy.dispose();
  }
  assert.deepEqual(attempts, reason === "hidden" ? [] : [true], reason);
  await playback(page, "Play").click();
  await pauseAfterProgress(page, 0);
  await up(page).click();
  await button(page, "Game replays").waitFor();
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
  const trigger = film(page).locator(".hone-keys [data-settings]");
  if (((await trigger.getAttribute("aria-expanded")) === "true") !== open)
    await trigger.click();
  const panel = page.getByRole("region", { name: "Settings", exact: true });
  assert.equal(await panel.isVisible(), open);
}

/** @param {Page} page */
async function checkPlaybackRow(page) {
  // Measured as laid out: the row is drawn at a slant.
  const row = await page.locator(".hone-keys").evaluate((root) => ({
    over: root.scrollWidth - root.clientWidth,
    keys: [...root.querySelectorAll("button")]
      .filter((el) => el.offsetWidth)
      .map((el) => [
        el.getAttribute("aria-label"),
        el.offsetLeft,
        el.offsetLeft + el.offsetWidth,
        el.offsetTop + el.offsetHeight / 2,
        el.offsetWidth,
      ]),
  }));
  const where = JSON.stringify(row);
  assert.ok(row.over <= 0 && row.keys.length, where);
  row.keys.forEach(([, left, , middle, width], i) => {
    assert.ok(Math.abs(middle - row.keys[0][3]) <= 1, `One row: ${where}`);
    assert.ok(width >= 43.5, `Targets 44 wide: ${where}`);
    assert.ok(!i || row.keys[i - 1][2] <= left + 0.5, `Separate: ${where}`);
  });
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
      const panel = page.getByRole("region", { name: "Settings", exact: true });
      if (font === 32) {
        const clipped = await panel.getByRole("radio").evaluateAll((radios) =>
          radios
            .map((radio) => radio.closest("label") ?? radio.parentElement)
            .filter(
              (label) => label && label.scrollWidth > label.clientWidth + 1,
            )
            .map((label) => label?.textContent),
        );
        assert.deepEqual(
          clipped,
          [],
          "Playback speed fits at twice the text size",
        );
      }
      for (const names of [
        ["Zoom out", "Zoom in"],
        ["Back 0.2 seconds", "Forward 0.2 seconds"],
      ]) {
        const [a, b] = await Promise.all(
          names.map((name) => button(panel, name).boundingBox()),
        );
        assert.ok(
          a && b && a.width >= 44 && b.width >= 44 && Math.abs(a.y - b.y) < 1,
          `Keep ${names} together at ${width}px`,
        );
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

/** One kind of event, by its name before the count. @param {Page} page @param {string} name */
const kind = (page, name) =>
  page
    .getByRole("group", { name: "Show", exact: true })
    .getByRole("button", { name: new RegExp(`^${name},`) });
/** Whose events are listed. @param {Page} page @param {string|RegExp} name */
const whose = (page, name) =>
  page
    .getByRole("radiogroup", { name: "Whose" })
    .getByRole("radio", { name, exact: typeof name === "string" })
    .check({ force: true });

/** @param {Harness} t @param {Traffic} traffic @param {string} action @param {string} id @param {number} at */
async function openReplay({ page, errors }, traffic, action, id, at) {
  const start = traffic.replays.length;
  await button(page, action).click();
  const title = page.locator(".hone-room__name b");
  await title.waitFor();
  assert.ok(
    (await title.textContent())?.trim(),
    "The page is headed by the game",
  );
  // Whoever asked to watch gets the film, playing, a player too.
  const ways = page.getByRole("navigation", { name: "Ways to watch" });
  const heat = ways.getByRole("button", { name: "Heat map", exact: true });
  assert.equal(await heat.and(page.locator("[aria-pressed=true]")).count(), 0);
  /** @type {Traffic["replays"]} */
  let opened = [];
  await checkAutoplay(page, at, () => {
    opened = traffic.replays.slice(start);
  });
  await frame(page, "blue");
  assert.deepEqual(errors, []);
  near(await seconds(page), at);
  await checkPlaybackRow(page);
  assert.equal(
    await page.getByRole("switch", { name: "Mark skaters" }).count(),
    0,
  );
  await angleIs(page, "Auto");
  await settings(page);
  await button(page, "Zoom in").press("Escape");
  assert.equal(
    await film(page)
      .locator(".hone-keys [data-settings]")
      .getAttribute("aria-expanded"),
    "false",
  );
  const reads = traffic.replays.slice(start);
  assert.equal(reads[0]?.kind, "index");
  assert.ok(
    reads.every((r) => r.id === id),
    "Only the selected recording may load",
  );
  const part = Math.floor(at / partSeconds);
  assert.ok(
    opened.every(
      (r) => r.part === undefined || r.part === part || r.part === part + 1,
    ),
    "Only the requested part and its successor may load on open",
  );
  paired(opened, at);
  await privateScreen(page);
}

/** @param {Page} page @param {Traffic} traffic @param {string} id */
async function controls(page, traffic, id) {
  const before = traffic.replays.length;
  // Autoplay primes the next part. Its first requests can reach the route
  // handler after Pause. Never allow a second fetch or a current-part read.
  const pending = new Set(["movie", "map"]);
  for (const read of traffic.replays) {
    if (read.id === id && read.part === 1) pending.delete(read.kind);
  }
  await settings(page, false);
  await chooseAngle(page, "Pano");
  await frame(page, "red");
  await settings(page);
  assert.ok(await button(page, "Zoom in").isDisabled());
  await settings(page, false);
  const marks = page.getByRole("switch", { name: "Mark skaters" });
  const skater = button(page, "Follow #85 · Light blue 1 of 1 in Auto");
  assert.equal(await skater.count(), 0);
  await settings(page);
  await marks.check();
  await settings(page, false);
  await skater.click();
  await angleIs(page, "Auto");
  assert.ok(
    await button(page, "Pan and zoom video").evaluate(
      (b) => b === document.activeElement,
    ),
  );
  near(await seconds(page), 0);
  await frame(page, "green");
  await button(page, "Stop following").click();
  await chooseAngle(page, "Pano");
  await chooseAngle(page, "Auto");
  await frame(page, "blue");
  await settings(page);
  await button(page, "Zoom in").click();
  await button(page, "Reset").click();
  near(await seconds(page), 0);
  await settings(page, false);
  // The key S asks for a number: settings open with the picker focused.
  await page.evaluate(() =>
    /** @type {HTMLElement} */ (document.activeElement)?.blur(),
  );
  await page.keyboard.press("s");
  const picker = page.getByRole("combobox", { name: "Follow a jersey" });
  await picker.waitFor();
  await page.waitForFunction(
    () =>
      document.activeElement?.getAttribute("aria-label") === "Follow a jersey",
  );
  const stop = button(
    page.getByRole("region", { name: "Settings", exact: true }),
    "Stop",
  );
  const reframing = [];
  for (const read of traffic.replays.slice(before)) {
    if (read.id === id && read.part === 1 && pending.delete(read.kind))
      continue;
    reframing.push(read);
  }
  assert.deepEqual(
    reframing,
    [{ id, kind: "sightings" }],
    "Reframing must reuse the decoded video",
  );
  await picker.selectOption({ label: "#85 · Purple · 0:33" });
  await stop.waitFor();
  near(await seconds(page), 33.1);
  await stop.click();
  await picker.selectOption({ label: "#0 · Color unclear · 0:41" });
  await stop.waitFor();
  await frame(page, "green");
  near(await seconds(page), 41.1);
  await stop.click();
  await picker.selectOption({ label: "#85 · Light blue · 0:02" });
  await stop.waitFor();
  near(await seconds(page), 2.1);
  await settings(page, false);
  await way(page, "Skate line");
  await button(page, "On film").click();
  const seen = page.getByRole("region", {
    name: "Sightings of #85 · Light blue",
  });
  await seen.waitFor();
  await button(seen, "Next sighting").click();
  await seen.waitFor();
  await page.waitForFunction(
    () =>
      document
        .querySelector(".hone-keys__clock time")
        ?.getAttribute("datetime") === "PT12.100S",
  );
  if (await page.getByRole("dialog").isVisible())
    await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await frame(page, "green");
  // Wide, the list is a task over the side pane, over the key that opened it,
  // and it stays. A sheet has closed and the key opens it again.
  if (!(await seen.isVisible())) await button(page, "On film").click();
  await button(seen, "Previous sighting").click();
  await page.waitForFunction(
    () =>
      document
        .querySelector(".hone-keys__clock time")
        ?.getAttribute("datetime") === "PT2.100S",
  );
  await page.keyboard.press("Escape");
  await seen.waitFor({ state: "hidden" });
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await way(page, "Film");
  await settings(page);
  await marks.uncheck();
  await picker.waitFor({ state: "hidden" });
  await settings(page, false);
  await goTo(page, 76);
  await frame(page, "green");
  near(await seconds(page), 76);
  paired(traffic.replays.slice(before), 76);
  await playback(page, "Play").click();
  await pauseAfterProgress(page, 76);
}

// Asked for, the heat map takes the film's place on a phone and plays on.
/** @param {Page} page */
async function heatPlaysOn(page) {
  const ways = page.getByRole("navigation", { name: "Ways to watch" });
  const heat = ways.getByRole("button", { name: "Heat map", exact: true });
  if (!(await heat.count()) || (await heat.isDisabled())) return;
  await way(page, "Film");
  await playback(page, "Play").click();
  await advancing(page, await seconds(page));
  await heat.click();
  const from = await seconds(page);
  await page.waitForFunction((from) => {
    const time = document.querySelector(".hone-keys__clock time");
    return Number(time?.getAttribute("datetime")?.slice(2, -1)) >= from + 0.5;
  }, from);
  await way(page, "Film");
  await playback(page, "Pause").click();
  await playback(page, "Play").waitFor();
}

/** The replay room, opened at the film's second. A named moment plays the
 * film in the page first.
 * @param {Harness} t @param {Traffic} traffic @param {string} moment @param {number} at @param {()=>Promise<void>} [capture] */
export async function checkScrimmageReplay(t, traffic, moment, at, capture) {
  const { page } = t;
  const scrim = scrimmagePage(page);
  const day = await scrim.day();
  const number = await scrim.jersey();
  const id = `scrimmage-${dates.find((date) => dayName(date) === day)}`;
  const from = moment ? await scrim.plays(moment, at) : at;
  await openReplay(t, traffic, "Watch replay", id, from);
  if (capture) {
    await capture();
    if (t.size[0] === "phone") await checkSystemText(page);
    await controls(page, traffic, id);
  }
  if (number === "0") {
    await way(page, "Events");
    await whose(page, /shifts$/);
    // Asked for by its number, the shift is the one chosen; the whole game
    // gives it up and counts them.
    await page.getByText("Shift 2 of 2", { exact: true }).waitFor();
    await whose(page, "Game");
    await whose(page, /shifts$/);
    await page.getByText("2 shifts", { exact: true }).waitFor();
    const next = button(page, "Next shift");
    await next.click();
    await page.getByText("Shift 1 of 2", { exact: true }).waitFor();
    await next.click();
    await page.getByText("Shift 2 of 2", { exact: true }).waitFor();
    // The shift holds the film: it cannot be skipped out of either end.
    await goTo(page, 210);
    assert.ok(await button(page, "Back 5 seconds").isDisabled());
    assert.equal(await button(page, "Completed pass").count(), 0);
    await button(page, "Previous shift").click();
    await page.getByText("Shift 1 of 2", { exact: true }).waitFor();
    await frame(page, "blue");
    await goTo(page, 0);
    assert.ok(await button(page, "Back 5 seconds").isDisabled());
    await button(page, "Goal for · 1–0").click();
    await frame(page, "blue");
    near(await seconds(page), 24);
    await whose(page, "Game");
    await whose(page, /shifts$/);
    await button(page, "Completed pass").waitFor();
    await button(page, "Play all").click();
    await page.getByText("Shift 1 of 2", { exact: true }).waitFor();
    await pauseAfterProgress(page, 0);
    await goTo(page, 118);
    await frame(page, "green");
    await playback(page, "Play").click();
    await page.getByText("Shift 2 of 2", { exact: true }).waitFor();
    await pauseAfterProgress(page, 210);
    await button(page, "Stop after shift").click();
    assert.equal(await button(page, "Play all").count(), 1);
    assert.ok((await seconds(page)) >= 210);
    await privateScreen(page);
    await keepsPlace(page);
  }
  await heatPlaysOn(page);
  await up(page).click();
  await scrim.date.waitFor();
  assert.equal(await scrim.day(), day);
  assert.equal(await scrim.jersey(), number);
  assert.equal(await page.locator(".hone-keys").count(), 0);
}

/** A pressed row hands the focus to its question and gets it back, and the
 * same answer read again moves neither the person nor full screen.
 * @param {Page} page */
async function keepsPlace(page) {
  const goal = "Completed pass";
  const focused = () =>
    page.evaluate(() => {
      const at = document.activeElement;
      return [
        at?.getAttribute("aria-label") ?? at?.getAttribute("data-jump"),
        at && getComputedStyle(at).outlineStyle,
      ];
    });
  await way(page, "Events");
  await whose(page, "Game");
  // Safari gives a pressed button no focus, so there the row is pressed with a
  // key, and the question then wears the ring a key brings.
  const byKey = page.context().browser()?.browserType().name() === "webkit";
  const row = button(page, goal);
  await (byKey ? row.press("Enter") : row.click());
  assert.deepEqual(await focused(), ["Question", byKey ? "solid" : "none"]);
  await way(page, "Film");
  assert.ok((await focused())[0], "The pressed row has the focus again");
  await way(page, "Events");
  await button(page, goal).click();
  await way(page, "Events");
  const readAgain = await rereads(page);
  const room = page.locator(".hone-room");
  await readAgain();
  assert.ok(
    await page.locator(".hone-events__list").isVisible(),
    "Still on Events",
  );
  await page.evaluate(() =>
    /** @type {HTMLElement} */ (document.activeElement).blur(),
  );
  await page.keyboard.press("f");
  assert.equal(await room.getAttribute("data-full"), "true");
  await readAgain();
  assert.equal(await room.getAttribute("data-full"), "true");
  await page.keyboard.press("Escape");
  await readAgain.done();
  await way(page, "Film");
}

/** The line of a clip that stands by itself. @param {Page} page */
const line = (page) => page.getByRole("slider", { name: /^Game clock/ });
/** @param {Page} page */
const bounds = async (page) => [
  Number(await line(page).getAttribute("aria-valuemin")),
  Number(await line(page).getAttribute("aria-valuemax")),
];

/** The question takes the focus that its own controls leave behind.
 * @param {Page} page */
const onQuestion = (page) =>
  page.waitForFunction(
    () => document.activeElement?.getAttribute("aria-label") === "Question",
  );

/** A question asks before it says anything: answered as a coach would.
 * "Which way does the puck go?" has no yes or no, only its answer to show.
 * @param {Page} page @param {"No"|"Show the answer"} [said] */
async function answer(page, said = "No") {
  if (said === "Show the answer") return button(page, said).click();
  await page
    .getByRole("radiogroup", { name: "Your answer" })
    .getByRole("radio", { name: said, exact: true })
    // The choice is taken as it is made: the row of choices leaves with it.
    .click({ force: true });
  await page.getByText(`You said ${said}`, { exact: true }).waitFor();
}

/** Every later `/hone` read brings an answer that differs. Returns "come back
 * to the window", done when that read is on the page. @param {Page} page */
async function rereads(page) {
  await page.evaluate(() => {
    const real = window.fetch;
    let reads = 0;
    window.addEventListener("rereads-over", () => (window.fetch = real), {
      once: true,
    });
    window.fetch = async (input, init) => {
      const answer = await real(input, init);
      const at = input instanceof Request ? input.url : String(input);
      if (!/\/hone\?/.test(at)) return answer;
      return Response.json({ ...(await answer.json()), now: ++reads });
    };
    // iPhone has no element full screen: the page fills the window itself.
    Element.prototype.requestFullscreen = undefined;
  });
  const readAgain = async () => {
    const answered = page.waitForResponse((r) => /\/hone\?/.test(r.url()));
    await page.evaluate(() =>
      window.dispatchEvent(new Event("visibilitychange")),
    );
    await answered;
    await page.waitForTimeout(500);
  };
  // The made-up times would outlive this check, and film is ordered by them.
  readAgain.done = async () => {
    await page.evaluate(() => window.dispatchEvent(new Event("rereads-over")));
    await readAgain();
  };
  return readAgain;
}

/** A coaching question left open stays where it was left when the window is
 * read again. @param {Page} page */
async function staysAway(page) {
  await way(page, "Events");
  await button(page, "Outlet support").first().click();
  await page.getByRole("region", { name: "Question" }).waitFor();
  await way(page, "Events");
  const readAgain = await rereads(page);
  await readAgain();
  assert.ok(
    await page.locator(".hone-events__list").isVisible(),
    "Coming back opened the question again",
  );
  await readAgain.done();
}

/** @param {Page} page @param {"The moment"|"Freeze frames"} group @param {string} name @param {number} at @param {"green"|"blue"} color */
async function freeze(page, group, name, at, color) {
  const controls = page.getByRole("group", { name: group });
  const stop = button(controls, name);
  await stop.click();
  await frame(page, color);
  near(await seconds(page), at);
  assert.equal(await stop.getAttribute("aria-pressed"), "true");
  assert.equal(await controls.locator('[aria-pressed="true"]').count(), 1);
  await playback(page, "Play").waitFor();
}

/** @param {Page} page @param {Traffic} traffic @param {()=>Promise<void>} [capture] */
async function scoutReplay(page, traffic, capture) {
  const start = traffic.replays.length;
  await openDoor(page, "Scouting");
  await button(page, "Ice Hogs Opponents").click();
  await button(page, "Ice Hogs vs Blue Team").click();
  const watch = button(page, "Game film · 2:44 · Inside pressure");
  await watch.waitFor();
  assert.equal(traffic.replays.length, start);
  await watch.click();
  await checkAutoplay(page, 160);
  await frame(page, "blue");
  assert.deepEqual(await bounds(page), [160, 170]);
  const opening = traffic.replays.slice(start);
  paired(opening, 160, 8);
  assert.ok(
    opening.every((r) => r.part === undefined || r.part === 8),
    "A selected clip must not preload surrounding footage",
  );
  await freeze(page, "Freeze frames", "After 2:47", 167, "green");
  await page.getByText("Is the middle open?", { exact: true }).waitFor();
  assert.equal(await button(page, "Next clip").count(), 0);
  assert.equal(await button(page, "Previous clip").count(), 0);
  const panels = await page.locator(".hone-finding").evaluate((root) => {
    const lesson = root
      .querySelector(".hone-finding__teaching")
      ?.getBoundingClientRect();
    const history = root.querySelector(".hr-games")?.getBoundingClientRect();
    const screen = root
      .querySelector(".hone-room__view")
      ?.getBoundingClientRect();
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
  await button(page, "Watch in the game").click();
  // The clip opens out to the whole recording, as the game line does.
  assert.deepEqual(await bounds(page), [0, 3600]);
  await freeze(page, "Freeze frames", "Decision 2:44", 164, "blue");
  // Away from the three frames, the row says which side of them the film is on.
  const stands = () =>
    page
      .getByRole("group", { name: "Freeze frames" })
      .locator('[aria-pressed="true"] b')
      .allTextContents();
  await goTo(page, 102);
  assert.deepEqual(await stands(), ["Before"]);
  await frame(page, "blue");
  await goTo(page, 226);
  assert.deepEqual(await stands(), ["After"]);
  await frame(page, "green");
  await button(page, "Back to the clip").click();
  await frame(page, "blue");
  assert.deepEqual(await bounds(page), [160, 170]);
  near(await seconds(page), 160);
  const reads = traffic.replays.slice(start);
  assert.ok(reads.every((r) => r.id === scoutClip.id));
  paired(reads, 102, 2);
  paired(reads, 226, 14);
  await playback(page, "Play").click();
  await advancing(page, 160);
  await page.getByRole("radio", { name: "What to do", exact: true }).click();
  // The drawn play takes the film's place, so the film must have stopped.
  await page
    .locator('.hone-finding[data-side="do"]')
    .first()
    .waitFor({ state: "attached" });
  await page.waitForFunction(() =>
    [...document.querySelectorAll("video")].every((v) => v.paused),
  );
  await privateScreen(page);
  for (const heading of ["Game review", "Scouting"]) {
    await button(page, "Back").click();
    await page
      .getByRole("heading", { name: heading, exact: true, level: 1 })
      .waitFor();
  }
  // Beside the open menu the overview is one press away, so no arrow stands here.
  if ((page.viewportSize()?.width ?? 0) < 768)
    await button(page, "Back").click();
  else await visitHone(page, "Overview");
  await hubHeading(page, "Hone+");
}

/** The line runs the whole recording, not the clip last watched.
 * @param {Page} page */
const gameLong = async (page) =>
  assert.equal(
    await page
      .getByRole("slider", { name: /^The whole game/ })
      .getAttribute("aria-valuemax"),
    "3600",
  );

/** Follows #85 in one color. @param {Page} page @param {string} color */
async function wear(page, color) {
  await page.getByRole("button", { name: /^Choose jersey/ }).click();
  await page
    .getByRole("radiogroup", { name: "Jersey color" })
    .getByRole("radio", { name: color, exact: true })
    .check({ force: true });
  await page
    .getByRole("group", { name: "Jerseys", exact: true })
    .getByRole("button", { name: /^#85/ })
    .click();
  await page
    .getByRole("button", { name: `Choose jersey, now #85 · ${color}` })
    .waitFor();
}

/** @param {Harness} t @param {Traffic} traffic @param {import("./hone-browser-fixture.mjs").Scenario} [options] @param {(t:Harness, name: string)=>Promise<void>} [capture] */
export async function checkGameReplay(t, traffic, { staff } = {}, capture) {
  await openReplay(t, traffic, "Game replays", gameId, 0);
  await gameLong(t.page);
  if (!staff && t.size[0] === "phone") {
    // Losing the viewer grant on the next part must also remove prior pixels.
    await t.context.clearCookies({ name: viewer.name });
    const beforeSeek = traffic.replays.length;
    await seek(t.page, 86);
    await t.page.getByText("Replay unavailable", { exact: true }).waitFor();
    assert.equal(await t.page.locator(".hone-replay-surface").count(), 0);
    const denied = traffic.replays.slice(beforeSeek);
    assert.ok(denied.some((r) => r.kind === "denied" && r.id === gameId));
    assert.ok(!denied.some((r) => r.part === 8 && r.kind !== "denied"));
    // The page keeps the shape of the keys, but none of them works.
    assert.equal(
      await t.page.locator(".hone-keys:not([inert] .hone-keys)").count(),
      0,
    );
    await t.context.addCookies([
      { ...viewer, url: new URL(t.page.url()).origin },
    ]);
    const before = traffic.replays.length;
    await button(t.page, "Try again").click();
    await checkAutoplay(t.page, 0);
    await frame(t.page, "blue");
    // The rejected map and movie can finish in either order.
    const retry = traffic.replays
      .slice(before)
      .filter((r) => r.kind !== "denied");
    assert.equal(retry[0]?.kind, "index");
    assert.ok(retry.every((r) => r.id === gameId));
    paired(retry, 0);
  }
  const { page } = t;
  await way(page, "Events");
  await button(page, "Completed pass").click();
  await frame(page, "blue");
  near(await seconds(page), 14);
  await button(page, "After 0:15.4").click();
  await frame(page, "green");
  near(await seconds(page), 15.4);
  await way(page, "Events");
  await gameLong(page);
  await kind(page, "Puck").click();
  await page.getByRole("button", { name: /Our puck/ }).click();
  near(await seconds(page), 36);
  await way(page, "Events");
  await kind(page, "All").click();
  await button(page, "Contact to review").waitFor();
  await way(page, "Heat map");
  await wear(page, "Light blue");
  const map = page.getByRole("button", {
    name: /^Jump to a position on the /,
  });
  await page
    .getByRole("button", { name: /heat map, 150 positions$/ })
    .waitFor();
  // The film follows. On a phone the map has its place, and the key with it.
  await page
    .locator(".hone-glass__unfollow:not([hidden])")
    .waitFor({ state: "attached" });
  near(await seconds(page), 29.8);
  await map.scrollIntoViewIfNeeded();
  await capture?.(t, staff ? "rally-heat" : "stride-heat");
  await way(page, "Skate line");
  await button(page, "Previous position").click();
  await page.locator(".hone-rink__map polyline").first().waitFor({
    state: "attached",
  });
  near(await seconds(page), 29.6);
  await settings(page);
  await page.getByRole("switch", { name: "Skater trail" }).check();
  await settings(page, false);
  await capture?.(t, staff ? "rally-line" : "stride-line");
  await wear(page, "Purple");
  await page.getByRole("button", { name: /line, 50 positions$/ }).waitFor();
  near(await seconds(page), 30);
  await map.click();
  const landed = await seconds(page);
  assert.ok(landed >= 30 && landed < 40, `Landed at ${landed}`);
  const chart = page.getByRole("region", { name: "Jersey timeline" });
  const paths = button(chart, "Puck paths");
  const trail = page.getByRole("switch", { name: "Puck trail" });
  await settings(page);
  assert.equal(await trail.isChecked(), false);
  await settings(page, false);
  await button(page, "On film").click();
  await paths.press("Home");
  await paths.press("Enter");
  await page
    .locator(".hone-rink__puck circle")
    .first()
    .waitFor({ state: "attached" });
  near(await seconds(page), 30.4);
  // Settings open where the list stands on a wide screen: the list leaves.
  // On a phone the list is a sheet over the keys, closed first.
  if (await page.getByRole("dialog").isVisible()) {
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
  }
  await settings(page);
  await chart.waitFor({ state: "hidden" });
  assert.equal(await trail.isChecked(), true);
  await button(page, "Next path 0:34.2").click();
  await button(page, "Next path 0:30.4").waitFor();
  near(await seconds(page), 34.2);
  await trail.uncheck();
  await settings(page, false);
  assert.equal(await page.locator(".hone-rink__puck").count(), 0);
  await button(page, "On film").click();
  const fit = button(chart, "Fit marks");
  assert.equal(await fit.getAttribute("aria-pressed"), "true");
  await fit.click();
  assert.equal(await fit.getAttribute("aria-pressed"), "false");
  await fit.click();
  assert.equal(await fit.getAttribute("aria-pressed"), "true");
  await button(chart, "Jersey sightings").press("Home");
  await button(chart, "Jersey sightings").press("ArrowRight");
  await button(chart, "Jersey sightings").press("Enter");
  near(await seconds(page), 30.2);
  await capture?.(t, staff ? "rally-chart" : "stride-chart");
  if (await chart.isVisible()) await page.keyboard.press("Escape");
  await chart.waitFor({ state: "hidden" });
  await way(page, "Events");
  await whose(page, "#85 · Purple in view");
  assert.equal(await button(page, "Completed pass").count(), 0);
  assert.equal(await button(page, "Contact to review").count(), 0);
  // Safari gives a pressed button no focus, so there the row is pressed with a
  // key, as in keepsPlace.
  const shot = button(page, "Shot");
  await (page.context().browser()?.browserType().name() === "webkit"
    ? shot.press("Enter")
    : shot.click());
  await button(page, "Watch highlight").waitFor();
  near(await seconds(page), 32);
  // Leaving the question hands the focus back to the row that asked it.
  await way(page, "Film");
  assert.match(
    (await page.evaluate(() => document.activeElement?.textContent)) ?? "",
    /^Shot/,
  );
  await way(page, "Events");
  assert.ok(await radio(page, "#85 · Purple in view").isChecked());
  // A coaching review and a linked drill return must preserve the exact
  // number-and-color scope rather than falling through to later footage.
  await button(page, "Outlet support").first().click();
  // The drill comes with the answer, not before it.
  const drill = page.getByRole("button", { name: /^Low outlet\b/ });
  await page.getByRole("radiogroup", { name: "Your answer" }).waitFor();
  assert.equal(await drill.count(), 0);
  await answer(page);
  await drill.click();
  await page
    .getByRole("heading", { name: "Low outlet", exact: true })
    .waitFor();
  await button(page, "Back").click();
  await page.getByRole("region", { name: "Question" }).waitFor();
  await page.locator(".hone-glass__wait").waitFor({ state: "hidden" });
  await playback(page, "Play").waitFor();
  near(await seconds(page), 37);
  assert.equal(await button(page, "Next question").count(), 0);
  await way(page, "Events");
  assert.ok(await radio(page, "#85 · Purple in view").isChecked());
  assert.equal(await button(page, "Completed pass").count(), 0);
  await whose(page, "Game");
  // A press on the game's line leaves the question, and the list of what is on
  // film is the whole game's again.
  await seek(page, 37);
  await way(page, "Skate line");
  await button(page, "On film").click();
  await chart.waitFor();
  assert.equal(await chart.locator('[data-mark="highlight"]').count(), 3);
  await page.keyboard.press("Escape");
  await chart.waitFor({ state: "hidden" });
  await way(page, "Film");
  await privateScreen(page);
  // A narrow console has no room for the key: the switch is in settings.
  const key = button(page, "Player view");
  // The key is drawn once the game's map is read, and hidden by width.
  await page.locator("[data-playerview]").waitFor({ state: "attached" });
  const inKeys = await key.isVisible();
  if (inKeys) await key.click();
  await settings(page);
  if (!inKeys) await page.getByRole("switch", { name: "Player view" }).check();
  await page.getByRole("switch", { name: "Mark skaters" }).uncheck();
  await settings(page, false);
  await way(page, "Events");
  await button(page, "Outlet support").first().click();
  await frame(page, "blue");
  near(await seconds(page), 33);
  await freeze(page, "The moment", "Before 0:34", 34, "blue");
  await page
    .getByText("Where is the nearest opponent’s stick?", { exact: true })
    .waitFor();
  await freeze(page, "The moment", "After 0:40", 40, "blue");
  await freeze(page, "The moment", "Decision 0:37", 37, "green");
  await page
    .getByText("Is the passing lane clear before the first pass?", {
      exact: true,
    })
    .waitFor();
  const jersey = page.getByRole("group", { name: "Jersey frames" });
  assert.equal(await jersey.count(), 0);
  // Answered before the drill, the question is still answered.
  assert.equal(await drill.count(), 1);
  await page.getByRole("heading", { name: /^Team · / }).waitFor();
  await capture?.(t, staff ? "rally-frames" : "stride-frames");
  await drill.click();
  await page
    .getByRole("heading", { name: "Low outlet", exact: true })
    .waitFor();
  await button(page, "Back").click();
  await frame(page, "green");
  await playback(page, "Play").waitFor();
  near(await seconds(page), 37);
  await button(page, "Next question").click();
  await onQuestion(page);
  await frame(page, "green");
  assert.equal(
    await page.getByRole("group", { name: "The moment" }).count(),
    0,
  );
  await answer(page);
  await onQuestion(page);
  await button(page, "Freeze at 1:32").click();
  await frame(page, "blue");
  await way(page, "Events");
  await gameLong(page);
  near(await seconds(page), 92);
  if (!staff) {
    await button(page, "Wall receptions").click();
    await frame(page, "blue");
    // The default director is opposite each print. Require the decoded
    // shirt view at both timestamps, then the director at the decision.
    await button(jersey, "Show #19 · Blue at 1:54.2").click();
    await frame(page, "green");
    near(await seconds(page), 114.2);
    await button(jersey, "Show #19 · Blue at 1:58.0").click();
    await frame(page, "blue");
    near(await seconds(page), 118);
    await capture?.(t, "stride-print");
    await freeze(page, "The moment", "Decision 1:57", 117, "green");
    await answer(page, "Show the answer");
    await page.getByRole("heading", { name: /^You · / }).waitFor();
    await way(page, "Events");
    assert.equal(await jersey.count(), 0);
  } else {
    assert.equal(await button(page, "Wall receptions").count(), 0);
  }
  await steps(t.page);
  await staysAway(t.page);
  // Scrolled past the film, its small bar stands where the header is.
  await t.page.evaluate(() => scrollTo(0, 0));
  await button(t.page, "Back").click();
  await button(t.page, "Game replays").waitFor();
  if (!staff && t.size[0] === "desktop") {
    await manualOpen(page, "hidden");
    await manualOpen(page, "blocked");
  }
  if (staff)
    await scoutReplay(
      t.page,
      traffic,
      capture && (() => capture(t, "scout-frames")),
    );
  assert.deepEqual(traffic.clips, []);
  assert.deepEqual(traffic.writes, []);
}

/** The game line's own two keys, from the stretch with the puck: moments only,
 * and on past a question that starts before it is listed. @param {Page} page */
async function steps(page) {
  await way(page, "Film");
  await goTo(page, 36);
  const press = async (/** @type {string} */ name) => {
    await button(page, name).click();
    return seconds(page);
  };
  const back = [];
  for (let i = 0; i < 2; i++) back.push(await press("Back to the last moment"));
  const on = [];
  for (let i = 0; i < 4; i++) on.push(await press("On to the next moment"));
  assert.deepEqual(back, [32, 14], "Back, past the puck stretches");
  assert.deepEqual(
    on,
    [32, 33, 88, 116],
    "On, never back to the same question",
  );
}

/** The keys and the settings are film black, so in a light theme too the teal
 * on them is the bright one, under black.
 * @param {Harness} t with the film open */
export async function checkTealOnBlack({ page, errors }) {
  const colors = (/** @type {string} */ selector) =>
    page
      .locator(selector)
      .first()
      .evaluate((e) => {
        const read = getComputedStyle(e);
        return [read.getPropertyValue("--hone"), read.color];
      });
  await page.locator(".hone-keys [data-settings]").first().click();
  for (const part of [".hone-keys", ".hone-knobs"])
    assert.equal((await colors(part))[0], "#12e8ca", `${part} teal`);
  assert.equal((await colors(".hone-keys__play >> nth=0"))[1], "rgb(0, 0, 0)");
  assert.deepEqual(errors, []);
}

/** The signal goes: the browser says so, and nothing of the replay answers.
 * Returns how it comes back. @param {Harness} t */
async function loseSignal(t) {
  const gone = (/** @type {import("playwright").Route} */ route) =>
    route.abort("internetdisconnected");
  await t.page.route("**/replay?**", gone);
  await t.context.setOffline(true);
  return async () => {
    await t.page.unroute("**/replay?**", gone);
    await t.context.setOffline(false);
  };
}

/** Dragging the picture looks around it. It does not start the film.
 * @param {Harness} t with the film open */
export async function checkPictureDrag({ page, errors }) {
  await playback(page, "Pause").click();
  await playback(page, "Play").waitFor();
  const at = await seconds(page);
  const box = await page.locator(".hone-glass__stage").boundingBox();
  assert.ok(box);
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.7, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2, y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  assert.equal(await playback(page, "Play").count(), 1, "A drag played");
  await button(page, "Pan and zoom video").press("Enter");
  await page.waitForTimeout(400);
  assert.equal(await playback(page, "Play").count(), 1, "Enter played");
  assert.equal(await seconds(page), at);
  assert.deepEqual(errors, []);
}

/** Film lost on the way comes back by itself and goes on from where it was.
 * @param {Harness} t with the film open and playing */
export async function checkLostSignal(t) {
  const { page } = t;
  const said = page.getByText("Film needs a signal", { exact: true });
  await advancing(page, await seconds(page));
  const back = await loseSignal(t);
  // On, until the film has to be fetched again.
  for (let i = 0; i < 60 && !(await said.isVisible()); i++) {
    await button(page.locator(".hone-keys"), "Forward 5 seconds").click();
    await page.waitForTimeout(100);
  }
  await said.waitFor();
  const lost = await seconds(page);
  assert.ok(lost > 5, `Lost at ${lost}`);
  await back();
  await said.waitFor({ state: "hidden" });
  await playback(page, "Pause").waitFor();
  await advancing(page, await seconds(page));
  const now = await seconds(page);
  assert.ok(now >= lost - 1 && now < lost + 15, `Lost ${lost}, back ${now}`);
}

/** A replay opened without a signal keeps the page: what is saved of it, and
 * the other games. It opens by itself when the signal is back.
 * @param {Harness} t with the film open, on a server with three games on film */
export async function checkOpenWithoutSignal(t) {
  const { page } = t;
  const back = await loseSignal(t);
  await page.locator(".hone-room__name-press").first().click();
  await page.getByRole("button", { name: /Drop-in/ }).click();
  await page.getByText("Film needs a signal", { exact: true }).waitFor();
  await page
    .getByText(/Drop-in/)
    .first()
    .waitFor();
  const others = page.getByRole("region", { name: "Other games" });
  assert.equal(await others.getByRole("button").count(), 2);
  await back();
  await page
    .getByText("Film needs a signal", { exact: true })
    .waitFor({ state: "hidden" });
  await page.getByRole("slider").first().waitFor();
}
