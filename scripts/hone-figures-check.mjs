// @ts-check
import assert from "node:assert/strict";
import { drawn } from "./hone-drawn-fixture.mjs";
import { gameId } from "./hone-replay-fixture.mjs";

/** @typedef {import("../src/team/coaching/record/figures").Shown} Shown */

/** @param {string} id @param {string} name @param {string} unit @param {Shown["value"]} value @param {Partial<Shown>} [more] @returns {Shown} */
const row = (id, name, unit, value, more) => ({
  id,
  name,
  unit,
  value,
  low: null,
  high: null,
  ...more,
});
/** @type {Partial<Shown>} */
const moments = {
  moments: [
    [20, 66],
    [88, 98],
  ],
};
const mates = ["Conway", "Banks", "Reed", "Hanson", "Dunlop"];
const numbers = [96, 99, 44, 18, 7];

/** One skater's numbers, as somebody who may read the teammates' names gets them or not.
 * @param {boolean} named */
export const skater = (named) => ({
  about: "player",
  figures: [
    row("shift", "Shift length", "seconds", 46, {
      low: 42,
      high: 50,
      ...moments,
    }),
    row("shifts", "Shifts", "shifts", 21),
    row("ice", "Ice time", "moments", 9840),
    row("rest", "Rest", "seconds", 128, { low: 110, high: 140 }),
    row("double", "Double shifts", "shifts", 1, moments),
    ...numbers.map((number, i) =>
      row("together", "Time together", "seconds", 610 - i * 90, {
        with: number,
        ...(named && { mate: mates[i] }),
      }),
    ),
    row("crowd", "Away from teammates", "share", 0.64, moments),
    row("still", "Standing still", "share", 0.12, { low: 0.09, high: 0.15 }),
    row("late", "Late in the shift", "ratio", 0.88, { low: 0.84, high: 0.93 }),
    row("distance", "Distance a minute", "feet a minute", 1012),
    row("top", "Top speed", "feet a second", 29.4),
    row("sprints", "Sprints per 10 min", "for 10 minutes", null, {
      why: "few",
    }),
    ...[0.31, 0.38, 0.22, 0.09].map((share) =>
      row("pace", "Time at each speed", "share", share, {
        bounds: [5, 10, 15],
      }),
    ),
  ],
});

const team = {
  about: "team",
  figures: [
    ...[31, 38].map((feet) =>
      row("long_wide", "Length and width", "feet", feet),
    ),
    row("spread", "Spread of the five", "feet", 27),
    row("lines", "Gap between lines", "feet", 19),
    row("change", "Under five skaters", "moments", 214, moments),
    row("ready", "Set at the faceoff", "share", 0.71, moments),
    ...[4, 2, 3, 1, 6, 2, 3, 5, 2].map((n) =>
      row("faceoffs", "Faceoffs by dot", "faceoffs", n),
    ),
  ],
};

/** Who may read what is the server's to decide; this stands in for it. A Captain, on Rally, gets any
 * skater's numbers with the teammates' names. A player gets numbers of their own only.
 * @param {import("playwright").Page} page @param {boolean} staff @param {{counted:boolean}} film */
export async function answerFigures(page, staff, film) {
  await page.route(
    (url) => url.pathname.endsWith("/hone/figures"),
    (route) => {
      const number = new URL(route.request().url()).searchParams.get("number");
      const whose =
        number !== null && (staff || number === "19") ? skater(staff) : team;
      return route.fulfill({
        json: film.counted ? whose : { about: "team", figures: [] },
      });
    },
  );
}

/** @param {import("playwright").Page} page */
export async function openFigures(page) {
  const address = new URL(page.url());
  address.searchParams.set("section", "replays");
  address.searchParams.set("game", gameId);
  await page.goto(address.href);
}

/** A task is a sheet on a phone and the pane beside the page on a wide screen.
 * @param {import("playwright").Page} page @param {string} name */
const task = (page, name) =>
  page
    .getByRole("dialog", { name })
    .or(page.getByRole("region", { name, exact: true }));

/** @param {import("playwright").Page} page */
export async function pickJersey(page, /** @type {boolean} */ own) {
  await page
    .getByRole("navigation", { name: "Ways to watch" })
    .getByRole("button", { name: "Skate line", exact: true })
    .click();
  await page.getByRole("button", { name: /^Pick a jersey/ }).click();
  const follow = task(page, "Pick a jersey");
  // Named "You" to a player; a Captain reads the number.
  const mine = follow.getByRole("button").filter({ hasText: /^19/ });
  await mine.waitFor();
  if (own) await mine.click();
  else {
    // The viewer's club wears one color in this film; a teammate is found under another.
    await follow.getByRole("radio", { name: "Purple" }).check();
    await follow.getByRole("button").filter({ hasText: /^\d/ }).first().click();
  }
  await follow.waitFor({ state: "hidden" });
}

/** Nothing reaches past the screen, and no words of the numbers are cut.
 * @param {import("playwright").Page} page @param {string} within */
async function fits(page, within) {
  const faults = await page.locator(within).evaluate((root) => {
    const found = [];
    const wide = document.documentElement.scrollWidth - window.innerWidth;
    if (wide > 0) found.push(`page ${wide}px wider than the screen`);
    for (const node of [root, ...root.querySelectorAll("*")]) {
      if (node.closest("svg, .sr-only") || !(node instanceof HTMLElement))
        continue;
      const box = node.getBoundingClientRect();
      if (!box.width) continue;
      const words = [...node.childNodes].some(
        (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
      );
      if (box.left < -1 || box.right > window.innerWidth + 1)
        found.push(`${node.className || node.tagName} off the screen`);
      // A pixel of rounding is no cut.
      if (words && node.clientWidth && node.scrollWidth > node.clientWidth + 1)
        found.push(`"${node.textContent}" is cut`);
    }
    // A number is drawn a character at a time, and could break inside a word.
    for (const cells of root.querySelectorAll(".ui-roll__cells")) {
      const lines = [...cells.children].map(
        (cell) => cell.getBoundingClientRect().top,
      );
      if (Math.max(...lines) - Math.min(...lines) > 8)
        found.push(`"${cells.textContent}" is broken over two lines`);
    }
    return found;
  });
  assert.deepEqual(faults, []);
}

/** @param {import("playwright").Page} page @param {string} name */
const exactly = (page, name) => page.getByRole("button", { name, exact: true });
/** @param {import("playwright").Locator} at */
const focused = async (at) => {
  const handle = await at.elementHandle();
  await at
    .page()
    .waitForFunction((node) => node === document.activeElement, handle)
    .catch(async (error) => {
      const now = await at
        .page()
        .evaluate(() => document.activeElement?.outerHTML.slice(0, 200));
      throw new Error(`Focus is on ${now}`, { cause: error });
    });
};

/** The numbers stand out from their own tiles, in the light and in the dark.
 * @param {import("playwright").Page} page */
async function readable(page) {
  for (const colorScheme of /** @type {const} */ (["light", "dark"])) {
    await page.emulateMedia({ colorScheme });
    const least = await page.locator(".hone-figures__six").evaluate((six) => {
      const paint = document.createElement("canvas").getContext("2d", {
        willReadFrequently: true,
      });
      if (!paint) throw new Error("No canvas");
      const light = (/** @type {string} */ color) => {
        paint.fillStyle = color;
        paint.fillRect(0, 0, 1, 1);
        const [r = 0, g = 0, b = 0] = [...paint.getImageData(0, 0, 1, 1).data]
          .map((v) => v / 255)
          .map((v) =>
            v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
          );
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      return Math.min(
        ...[...six.querySelectorAll("li")].flatMap((tile) => {
          const ground = light(getComputedStyle(tile).backgroundColor);
          return [...tile.querySelectorAll("strong, span, small")].map(
            (one) => {
              const ink = light(getComputedStyle(one).color);
              return (
                (Math.max(ink, ground) + 0.05) / (Math.min(ink, ground) + 0.05)
              );
            },
          );
        }),
      );
    });
    assert.ok(least >= 4.5, `Figures at ${least.toFixed(1)} in ${colorScheme}`);
  }
}

/** "All figures" lists them, and closing it gives the focus back. Ends with it closed.
 * @param {import("playwright").Page} page @param {(list: import("playwright").Locator) => Promise<void>} look */
async function allFigures(page, look) {
  const all = exactly(page, "All figures");
  const list = task(page, "All figures");
  await all.click();
  await list.getByRole("listitem").first().waitFor();
  await look(list);
  await fits(page, ".parts-figures__list");
  await page.keyboard.press("Escape");
  await list.waitFor({ state: "hidden" });
  await focused(all);
  await all.click();
  await list.getByRole("button", { name: /close/i }).click();
  await list.waitFor({ state: "hidden" });
  await focused(all);
}

/** The numbers under a film.
 * @param {Awaited<ReturnType<typeof import("./gameday-harness.mjs").open>>} t
 * @param {unknown} _traffic @param {{staff?: boolean}} options */
export async function checkFigures(t, _traffic, { staff = false }) {
  const { page } = t;
  // The harness's wide window is narrower than the one the page was drawn for.
  if ((page.viewportSize()?.width ?? 0) > 800)
    await page.setViewportSize({ width: 1440, height: 900 });
  const panel = page.locator(".hone-figures");
  const film = { counted: false };
  await answerFigures(page, staff, film);

  // A film without counts: no numbers, and no frame where they would stand.
  const answered = page.waitForResponse((r) =>
    r.url().includes("/hone/figures"),
  );
  await openFigures(page);
  await answered;
  await page.getByRole("slider").first().waitFor();
  assert.equal(await panel.count(), 0);
  assert.equal(await exactly(page, "All figures").count(), 0);
  const section = page.getByRole("region", { name: "Figures", exact: true });
  for (const frame of await section.all())
    assert.notEqual((await frame.innerText()).trim(), "", "An empty frame");

  // With counts, and nobody picked: the team's.
  film.counted = true;
  await page.reload();
  await panel.getByRole("heading", { name: "Team" }).waitFor();
  await panel.getByText("71%").first().waitFor();
  // A film that plays on reaches a question, which takes the numbers' place: it stands still here.
  await exactly(page, "Pause").first().click();
  await exactly(page, "Play").first().waitFor();
  await fits(page, ".hone-figures");
  await readable(page);
  await allFigures(page, async (list) => {
    await list.getByText("Faceoffs by dot").first().waitFor();
  });
  const ready = panel.getByRole("button", { name: /Set at the faceoff/ });
  await ready.click();
  const clips = page.getByRole("region", { name: "Set at the faceoff" });
  await clips.getByRole("heading", { name: /Set at the faceoff/ }).waitFor();
  await clips.getByRole("button", { name: "All clips" }).click();
  await focused(ready);

  // The viewer's own sweater.
  await pickJersey(page, true);
  await panel.getByText("46 s", { exact: true }).first().waitFor();
  await panel.getByText("Not enough seen").first().waitFor();
  await fits(page, ".hone-figures");

  // A teammate's: the Captain reads it with names, a player gets the team's. Their
  // positions come late, and the open list stays while the rink is drawn under it.
  const { promise: late, resolve: come } = Promise.withResolvers();
  await page.route(
    (url) => url.searchParams.has("motion"),
    async (route) => {
      await late;
      await route.fallback();
    },
  );
  await pickJersey(page, false);
  if (!staff) {
    await panel.getByRole("heading", { name: "Team" }).waitFor();
    assert.equal(await panel.getByText("Shift length").count(), 0);
  } else await panel.getByText("46 s", { exact: true }).first().waitFor();
  await page.locator(".hone-figures:not([aria-busy])").waitFor();
  assert.equal(await page.locator(".hone-rink__map").count(), 0);
  await exactly(page, "All figures").click();
  const open = task(page, "All figures");
  await open.getByRole("listitem").first().waitFor();
  come(undefined);
  await page.locator(".hone-rink__map").waitFor({ state: "attached" });
  assert.equal(await open.count(), 1);
  await page.keyboard.press("Escape");
  await open.waitFor({ state: "hidden" });
  await focused(exactly(page, "All figures"));
  await allFigures(page, async (list) => {
    if (!staff) {
      assert.equal(await list.getByText("Time together").count(), 0);
      for (const name of mates)
        assert.equal(await list.getByText(name).count(), 0);
      return;
    }
    for (const name of mates) await list.getByText(name).waitFor();
    await list.getByText("Time at each speed").first().waitFor();
  });
  assert.deepEqual(t.errors, []);
}

/** Stands in for the server: keeps the changes and draws the film's number 7 as it was put right.
 * @param {import("playwright").Page} page @param {boolean} staff */
async function answerNumbers(page, staff) {
  const kept = {
    /** @type {{at:number, path:number, was:number, number:number|null}[]} */
    list: [],
    /** @type {Record<string, unknown>[]} */
    sent: [],
    twice: false,
  };
  const now = () => (kept.list.length ? kept.list[0].number : 7);
  await page.route(
    (url) => url.pathname.endsWith("/hone/number"),
    (route) => {
      assert.ok(staff, "A player's page asked for the numbers");
      const request = route.request();
      if (request.method() === "GET") return route.fulfill({ json: kept.list });
      const change = request.postDataJSON();
      kept.sent.push(change);
      const { undo, ...made } = change;
      kept.list = undo ? [] : [made];
      return route.fulfill({
        json: { ok: true, ...(kept.twice && !undo && { twice: true }) },
      });
    },
  );
  await page.route(
    (url) => url.searchParams.has("map"),
    (route) => {
      const part = Number(
        new URL(route.request().url()).searchParams.get("part"),
      );
      return route.fulfill({
        json: drawn
          .ticks(part)
          .map((tick) =>
            tick.map((field, i) =>
              i === 4 && field
                ? field.map((/** @type {any[]} */ spot) =>
                    spot[14] === 7 && spot[8] === 2
                      ? spot.with(14, now())
                      : spot,
                  )
                : field,
            ),
          ),
      });
    },
  );
  await page.route(
    (url) => url.searchParams.has("sightings"),
    (route) =>
      route.fulfill({
        json: [
          [100, 7, 2],
          [200, 17, 2],
        ],
      }),
  );
  return kept;
}

/** A wrong number put right: a Captain corrects it, undoes it and opens the list.
 * @param {Awaited<ReturnType<typeof import("./gameday-harness.mjs").open>>} t
 * @param {unknown} _traffic @param {{staff?: boolean}} options */
export async function checkNumbers(t, _traffic, { staff = false }) {
  const { page } = t;
  const width = page.viewportSize()?.width ?? 0;
  const wide = width > 1000 ? 1440 : width > 600 ? 820 : 390;
  await page.setViewportSize({
    width: wide,
    height: wide === 1440 ? 900 : wide === 820 ? 1180 : 844,
  });
  const picture = async (/** @type {string} */ name) => {
    if (!process.env.SHARPEN_SCREENSHOTS) return;
    for (const scheme of wide === 1440 ? ["dark", "light"] : ["dark"]) {
      await page.emulateMedia({
        colorScheme: /** @type {"dark"|"light"} */ (scheme),
      });
      // Toasts and sheets come in over a moment.
      await page.waitForTimeout(600);
      await page.screenshot({
        path: `${process.env.SHARPEN_SCREENSHOTS}/${name}-${wide}-${scheme}.png`,
      });
    }
  };
  const kept = await answerNumbers(page, staff);
  await answerFigures(page, staff, { counted: true });
  await openFigures(page);
  await page.getByRole("slider").first().waitFor();
  await exactly(page, "Pause").first().click();
  await exactly(page, "Play").first().waitFor();
  await page.keyboard.press("l");
  await page.keyboard.press(".");

  const gear = page.locator(".hone-keys button[aria-label^=Settings]");
  const knobs = page.getByRole("region", { name: "Settings", exact: true });
  const wrong = exactly(page, "Wrong number");
  /** Picks a skater out of the whole picture, where each has a button. */
  const follow = async (/** @type {number} */ number) => {
    await page.getByRole("button", { name: /^Angle, / }).click();
    await page
      .getByRole("group", { name: "Angle", exact: true })
      .getByRole("button", { name: /^Pano/ })
      .click();
    await gear.click();
    await page.getByRole("switch", { name: "Mark skaters" }).check();
    await gear.click();
    await knobs.waitFor({ state: "detached" });
    await page
      .getByRole("button", { name: new RegExp(`^Follow #${number}\\b`) })
      .click();
    await exactly(page, "Stop following").waitFor();
  };
  // Number 30 plays for the other side.
  await follow(30);
  assert.equal(await wrong.count(), 0);
  await exactly(page, "Stop following").click();
  await follow(7);

  if (!staff) {
    assert.equal(await wrong.count(), 0);
    assert.equal(await exactly(page, "Changed numbers").count(), 0);
    await page
      .locator(".hone-room__panel")
      .last()
      .evaluate((panel) =>
        panel.lastElementChild?.scrollIntoView({ block: "end" }),
      );
    await picture("player");
    return;
  }
  await wrong.waitFor();
  assert.equal(await exactly(page, "Changed numbers").count(), 0);
  // The row is under the film, never over it.
  assert.equal(
    await page.locator(".hone-glass__stage").getByText("Wrong number").count(),
    0,
  );
  await wrong.scrollIntoViewIfNeeded();
  await picture("followed");

  await wrong.click();
  const side = task(page, "Wrong number");
  await side.getByText("Everyone on the team sees this number.").waitFor();
  const save = side.getByRole("button", { name: "Save", exact: true });
  assert.ok(await save.isDisabled());
  await side.getByRole("textbox", { name: "Number" }).fill("07");
  assert.ok(await save.isDisabled());
  await side.getByRole("textbox", { name: "Number" }).fill("17");
  await picture("side");
  await save.click();
  await side.waitFor({ state: "detached" });
  await page.getByText("Now 17", { exact: true }).waitFor();
  assert.equal(kept.sent[0].was, 7);
  assert.equal(kept.sent[0].number, 17);
  // The second of the film looked at, a little past 0:05.
  assert.ok(kept.sent[0].at >= 5 && kept.sent[0].at < 7);
  // The same path is followed with its new number, and the focus is where it was.
  await exactly(page, "Changed numbers").waitFor();
  // One list, the changes directly above.
  assert.deepEqual(
    await page
      .locator(".hone-wrong-number__rows .list-row__name")
      .allTextContents(),
    ["Changed numbers", "Wrong number"],
  );
  await exactly(page, "Stop following").waitFor();
  await wrong.waitFor();
  await focused(wrong);
  await wrong.scrollIntoViewIfNeeded();
  await picture("saved");

  await exactly(page, "Changed numbers").click();
  const list = task(page, "Changed numbers");
  await list.getByText("7 to 17").waitFor();
  // No notice lies on the list.
  await page
    .getByText("Now 17", { exact: true })
    .waitFor({ state: "detached" });
  await picture("list");
  await list.getByRole("button", { name: "Change back" }).click();
  await list.waitFor({ state: "detached" });
  // Its row is gone, so the focus goes to the one that stays.
  await focused(wrong);
  assert.equal(kept.sent[1].undo, true);
  assert.equal(kept.sent[1].path, kept.sent[0].path);

  kept.twice = true;
  await wrong.click();
  await side.getByRole("textbox", { name: "Number" }).fill("17");
  await save.click();
  await page.getByText("17 is on two skaters here. Neither counts").waitFor();
  // The list closed when it emptied, and stays closed.
  assert.equal(await list.count(), 0);
  await picture("twice");
  await page.getByRole("button", { name: "Undo" }).last().click();
  await exactly(page, "Changed numbers").waitFor({ state: "detached" });
  assert.equal(kept.sent[3].undo, true);
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
    0,
  );
  assert.deepEqual(t.errors, []);
}
