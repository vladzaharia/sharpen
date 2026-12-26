// @ts-check

import assert from "node:assert/strict";
import { filmPlans } from "../src/team/coaching/film-limits.ts";
import { keyOf } from "../src/team/coaching/report-key.ts";
import {
  awayGame,
  games,
  jerseys,
  mockDesk,
  recordingLimit,
  sample,
  stalePreview,
} from "./hone-desk-fixture.mjs";
import { visitHone } from "./hone-menu.mjs";
import { person } from "./player-checks/fixture.mjs";
import { asSaid } from "./said.mjs";

/** @typedef {import("playwright").Page} Page */
/** @typedef {import("playwright").Locator} Locator */
/** @typedef {Awaited<ReturnType<typeof mockDesk>>} Desk */
/** @typedef {{page: Page, origin: string, output: string}} Context */
/** @param {Page|Locator} root @param {string} name */
const button = (root, name) => root.getByRole("button", { name, exact: true });
/** @param {Page} page @param {string} label @param {string|RegExp} choice */
async function select(page, label, choice) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: choice, exact: true }).click();
}

/** The games sheet, opened from the game's title. @param {Page} page */
async function gamesSheet(page) {
  const sheet = page
    .getByRole("dialog", { name: "Game film" })
    .or(
      page
        .locator(".shell-side--task")
        .and(page.getByRole("region", { name: "Game film" })),
    );
  const line = page
    .locator(".hone-video .hv-fixtures .ui-strip__press")
    .filter({ hasNotText: "Analysis history" });
  for (let press = 0; press < 2 && !(await sheet.isVisible()); press++) {
    await line.first().click();
    await sheet.waitFor({ timeout: 3000 }).catch(() => {});
  }
  return sheet;
}

/** @param {Page} page @param {RegExp} name */
async function choose(page, name) {
  const sheet = await gamesSheet(page);
  await sheet
    .getByRole("list", { name: "Games" })
    .getByRole("button", { name })
    .click();
  await sheet.waitFor({ state: "hidden" });
}

/** Opens a step by its line. @param {Page} page @param {"film"|"jerseys"|"numbers"|"send"|"scout"} id */
async function step(page, id) {
  const block = page.locator(`.hone-video [data-job="${id}"]`);
  if ((await block.getAttribute("data-form")) !== "open")
    await block.locator("button.ui-strip__press").click();
}

/** The open step's own button. @param {Page} page @param {string} name */
const go = (page, name = "Check video") =>
  button(page.locator('.hone-video [data-job][data-form="open"] .hv-go'), name);

/** LiveBarn for this game, with its sheet typed. @param {Page} page @param {string} [venue] */
async function liveBarn(page, venue) {
  await step(page, "film");
  await button(
    page.locator('.hone-video [data-job="film"]'),
    "LiveBarn",
  ).click();
  const task = page
    .getByRole("dialog", { name: "LiveBarn" })
    .or(
      page
        .locator(".shell-side--task")
        .and(page.getByRole("region", { name: "LiveBarn" })),
    );
  if (venue !== undefined)
    assert.equal(
      await task.getByLabel("Venue", { exact: true }).inputValue(),
      venue,
    );
  await task.getByLabel("Sheet", { exact: true }).fill("North");
  if (venue !== undefined)
    assert.equal(
      await page.getByRole("radio", { name: /Panoramic|^Auto$/ }).count(),
      0,
    );
  await button(task, "Save").click();
  await task.waitFor({ state: "hidden" });
}

/** The cost, and what the team has before and after it, as a reader hears them.
 * @param {Locator} dialog @param {number} credits */
async function costs(dialog, credits) {
  const row = dialog.locator(".hone-cost-sheet__row");
  await row.getByText(/left/).first().waitFor();
  const heard = await row.evaluate((node) => {
    const copy = /** @type {Element} */ (node.cloneNode(true));
    for (const hidden of copy.querySelectorAll('[aria-hidden="true"]'))
      hidden.remove();
    return (copy.textContent ?? "").replace(/\s+/g, " ");
  });
  assert.match(
    heard,
    new RegExp(`^${credits} credits ?84 ?to ?${84 - credits} left`),
  );
}

/** @param {Page} page */
async function noPrices(page) {
  const screens = page.locator(
    ".hone-video, .hv-side, .hone-review, .hone-prep, .shell-side--task, [role=dialog]",
  );
  // Keep adjacent labels separate, even when their rendered text runs together.
  const copy = await screens.evaluateAll((roots) => {
    const words = [];
    for (const root of roots) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) words.push(walker.currentNode.textContent);
      for (const el of root.querySelectorAll(
        "[aria-label],[title],[aria-valuetext]",
      ))
        words.push(
          el.getAttribute("aria-label"),
          el.getAttribute("title"),
          el.getAttribute("aria-valuetext"),
        );
    }
    return words.join(" ");
  });
  assert.ok(copy.trim());
  assert.doesNotMatch(
    copy,
    /[$€£¢]|\b(?:usd|dollars?|costs?|budgets?|charges?|charged|charging|prices?|pricing|paid|payments?|billing|billed|spend|spending|spent|fees?|openai|anthropic)\b/i,
  );
}

/** @param {Context} ctx @param {string} name */
async function capture({ page, output }, name) {
  await noPrices(page);
  const width = page.viewportSize()?.width;
  await page.evaluate(() => document.fonts.ready);
  const overflow = await page
    .locator(
      "html,.app-page,.hone-video,.hv-fixtures,.hv-kit,.hv-games,[role=dialog]",
    )
    .evaluateAll((nodes) =>
      nodes
        .filter((n) => n.scrollWidth > n.clientWidth + 1)
        .map((n) => n.className || n.tagName),
    );
  assert.deepEqual(overflow, [], `${name} overflow at ${width}`);
  await page.screenshot({
    path: `${output}/hone-desk-${name}-${width}.png`,
    animations: "disabled",
  });
}

/** @param {Context} ctx @param {Desk} desk */
async function depth(ctx, desk) {
  const video = ctx.page.locator(".hone-video");
  let calls = desk.calls;
  const sheet = await gamesSheet(ctx.page);
  await sheet.getByRole("radio", { name: "Scouting", exact: true }).click();
  const levels = video.getByRole("group", { name: "Scouting depth" });
  const quick = levels.getByRole("radio", { name: /^Quick\b/ });
  const medium = levels.getByRole("radio", { name: /^Basic\b/ });
  const deep = levels.getByRole("radio", { name: /^Deep\b/ });
  await levels.waitFor();
  assert.equal(await button(video, "Upload goalie clip").count(), 0);
  assert.deepEqual(
    await levels
      .getByRole("radio")
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("value"))),
    ["quick", "medium", "deep"],
  );
  assert.ok(await quick.isEnabled());
  assert.equal(await medium.isEnabled(), desk.enabled);
  assert.equal(await deep.isEnabled(), desk.enabled);
  const says = [
    [quick, "Free. Reports you already have."],
    [
      medium,
      `3 credits per game. Breakouts, zone entries and forechecks, up to ${filmPlans.medium.clips} clips.`,
    ],
    [
      deep,
      `7 credits per game. Movement away from the puck too, up to ${filmPlans.deep.clips} clips.`,
    ],
  ];
  const chosen = desk.enabled ? medium : quick;
  for (const [radio, line] of desk.enabled ? says : says.slice(0, 1)) {
    await radio.check();
    await levels.getByText(line, { exact: true }).waitFor();
  }
  await chosen.check();
  if (desk.enabled) {
    assert.ok(await medium.isChecked());
    await levels.scrollIntoViewIfNeeded();
    await capture(ctx, "levels");
    // The previous Team film run refreshes usage independently.
    calls = desk.calls;
    await medium.press("ArrowLeft");
  }
  assert.ok(await quick.isChecked());
  const saved = video.getByRole("combobox", { name: "Saved opponent" });
  await saved.getByText("Ice Hogs", { exact: true }).waitFor();
  await video.getByText("2 games · 1 finding", { exact: true }).waitFor();
  assert.equal(
    await video
      .getByRole("combobox", { name: "Opponent", exact: true })
      .count(),
    0,
  );
  assert.equal(await video.locator("form,input[type=file]").count(), 0);
  const open = button(video, "Open scouting report");
  assert.ok(await open.isEnabled());
  if (!desk.enabled) {
    await open.scrollIntoViewIfNeeded();
    await capture(ctx, "quick");
    await open.press("Enter");
    const report = ctx.page.locator(".hone-prep");
    await report
      .getByRole("heading", { name: "Scouting report", exact: true })
      .waitFor();
    await report
      .getByRole("button", { name: "Ice Hogs Opponents", exact: true })
      .waitFor();
    assert.equal(
      new URL(ctx.page.url()).searchParams.get("detail"),
      keyOf("hogs"),
    );
    await noPrices(ctx.page);
    assert.equal(
      desk.calls,
      calls,
      "Opening a saved report must not request film",
    );
    await button(report.page(), "Back").click();
    await video.getByText(asSaid("Video analysis is unavailable.")).waitFor();
    return;
  }
  await noPrices(ctx.page);
  await quick.press("ArrowRight");
  assert.ok(await medium.isChecked());
  assert.equal(desk.calls, calls, "Quick must not make video requests");
  await medium.press("ArrowRight");
  assert.ok(await deep.isChecked());
  assert.equal(await open.count(), 0);
}

const cranes = { primary: "#de324f", secondary: "#18b9ee" };
const kites = { primary: "#253541", secondary: "#ffd841" };
/** A team's colors, opened from its side of the pair and closed again.
 * @param {Page} page @param {string} name @param {typeof cranes} [expected] */
async function kit(page, name, expected) {
  const group = page.getByRole("group", { name, exact: true });
  const main = group.getByRole("textbox", { name: "Primary", exact: true });
  const trim = group.getByRole("textbox", { name: "Secondary", exact: true });
  const task = page
    .locator('[role="dialog"], .shell-side--task')
    .filter({ has: group });
  const press = button(
    page.getByRole("region", { name: "Game jerseys" }),
    `${name.replace(" · ", ", ")}. Change colors`,
  );
  await press.click();
  assert.deepEqual(
    [await main.inputValue(), await trim.inputValue()],
    [expected?.primary ?? "", expected?.secondary ?? ""],
    name,
  );
  await button(task, "Close").click();
  await group.waitFor({ state: "hidden" });
  return {
    async fill(colors = cranes) {
      await press.click();
      await main.fill(colors.primary);
      await trim.fill(colors.secondary);
      await button(task, "Save").click();
      await group.waitFor({ state: "hidden" });
    },
  };
}

/** @param {Context} ctx @param {Desk} desk */
async function openDesk(ctx, desk) {
  const { page, origin } = ctx;
  await button(page, "Scouting").click();
  const scouting = page.locator(".hone-prep");
  await scouting
    .getByRole("heading", { name: "Scouting", exact: true })
    .waitFor();
  await noPrices(page);
  await button(scouting, "Ice Hogs Opponents").click();
  await button(page, "Ice Hogs vs Blue Team").click();
  await scouting.getByRole("heading", { name: "Game review" }).waitFor();
  const sample = scouting.getByRole("button", {
    name: /^Inside pressure/,
    pressed: true,
  });
  await sample.first().waitFor();
  await scouting.getByText("1 of 2", { exact: true }).first().waitFor();
  await noPrices(page);
  await button(scouting.page(), "Back").click();
  await scouting
    .getByRole("heading", { name: "Scouting", exact: true })
    .waitFor();
  // Beside the open menu no arrow leads to the overview.
  if ((page.viewportSize()?.width ?? 0) < 768)
    await button(page, "Back").click();
  else await visitHone(page, "Overview");
  assert.equal(desk.reads, 0, "Saved reports are read-only");
  await button(page, "Manage film").click();
  const video = page.locator(".hone-video, .hv-side");
  await video.getByText(asSaid("Video analysis is unavailable.")).waitFor();
  assert.equal(await video.locator("form,input[type=file]").count(), 0);
  const href = await video
    .getByRole("link", { name: "Import reports" })
    .getAttribute("href");
  assert.ok(href);
  const target = new URL(href, origin);
  assert.equal(target.origin, origin);
  assert.ok(target.pathname.endsWith("/paper-home"));
  assert.equal(target.searchParams.get("tab"), "game");
  assert.equal(target.searchParams.get("team"), "t1");
  const past = video.getByRole("button", { name: /^Analysis history/ });
  if (await past.isVisible()) await past.click();
  await video.getByText("1:23 sampled · 2 clips · 3 observations").waitFor();
  await video
    .getByText("7 additional clips reviewed · 4 observations")
    .waitFor();
  const screened = video
    .getByRole("listitem")
    .filter({ hasText: "West Coast" });
  await screened.getByText("75 min screened").waitFor();
  await screened
    .getByText("60 clips reviewed (7:19) · 17 observations")
    .waitFor();
  await screened.scrollIntoViewIfNeeded();
  const withdraw = await button(screened, "Withdraw").boundingBox();
  const legacy = await button(
    video.getByRole("listitem").filter({ hasText: "Last meeting" }),
    "Withdraw",
  ).boundingBox();
  assert.ok(withdraw && legacy && Math.abs(withdraw.x - legacy.x) < 1);
  await capture(ctx, "coverage");
  const cancelled = video
    .getByRole("listitem")
    .filter({ hasText: "Earlier request" });
  await cancelled.getByText("Cancelled", { exact: true }).waitFor();
  assert.doesNotMatch(
    (await cancelled.textContent()) ?? "",
    /sampled|clips|observations/,
  );
  await video.getByText("Needs review", { exact: true }).waitFor();
  await noPrices(page);
  await depth(ctx, desk);
  assert.equal(desk.previews.length, 0);
  desk.enabled = true;
  if (await past.isVisible()) await past.click();
  await button(video, "Refresh").click();
  await video.getByRole("button", { name: /^Check video/ }).waitFor();
  const picker = await gamesSheet(page);
  assert.ok(await picker.getByRole("radio", { name: "Team film" }).isChecked());
  await picker.getByRole("button", { name: "Close" }).click();
  assert.ok(await button(video, "Upload goalie clip").isVisible());
  assert.doesNotMatch(
    (await video.allTextContents()).join(" "),
    /\b(?:left|remaining|allowance|quota)\b/i,
  );
  // A missing SharpenUI files stylesheet exposes a second native picker.
  const inputs = video.locator('.ui-file-trigger > input[type="file"]');
  assert.deepEqual(
    await inputs.evaluateAll((nodes) =>
      nodes.map((node) => getComputedStyle(node).opacity),
    ),
    ["0"],
    "The rink and goalie inputs must be invisible over their file buttons",
  );
  await capture(ctx, "film");
}

/** @param {Context} ctx @param {Desk} desk */
async function upload(ctx, desk) {
  const { page } = ctx;
  await step(page, "jerseys");
  await kit(page, "Home · Blue Team", jerseys.home);
  await (await kit(page, "Away · Kites")).fill(kites);
  await page.getByRole("checkbox", { name: /Confirm sides/ }).check();
  await step(page, "film");
  await page
    .locator('.hone-video input[type="file"]')
    .first()
    .setInputFiles(sample);
  await step(page, "send");
  const check = go(page, "Upload and check video");
  const transfer = page.getByRole("dialog", { name: "Upload video?" });
  await check.click();
  await transfer.getByText(sample.name, { exact: true }).waitFor();
  await noPrices(page);
  await button(transfer, "Cancel").click();
  await transfer.waitFor({ state: "hidden" });
  assert.equal(desk.upload, "idle");
  assert.equal(desk.previews.length, 0);
  await check.click();
  await transfer.waitFor();
  desk.allowUpload = true;
  await button(transfer, "Upload").click();
  const review = page.getByRole("dialog", { name: "Start analysis?" });
  await costs(review, 15);
  await noPrices(page);
  assert.equal(desk.upload, "complete");
  const order = desk.previews[0]?.[0];
  assert.ok(order);
  assert.equal(order.gameId, "paper-home");
  assert.deepEqual(order.feeds, [
    { id: desk.uploadId, angle: "rink", offset: 0, seconds: 4 },
  ]);
  await button(review, "Cancel").click();
  await review.waitFor({ state: "hidden" });

  // Another captain started this game. Checking again reuses the upload.
  desk.requested.add(order.gameId);
  await go(page).click();
  const existing = page.getByRole("dialog", { name: "Already requested" });
  await existing.waitFor();
  assert.equal(await button(existing, "Start analysis").count(), 0);
  await noPrices(page);
  await button(existing.locator("footer"), "Close").click();
  await existing.waitFor({ state: "hidden" });
  assert.deepEqual(desk.previews, [[order], [order]]);
  assert.equal(desk.runs.length, 0);
}

/** @param {Context} ctx @param {Desk} desk */
async function practice(ctx, desk) {
  const { page } = ctx;
  await choose(page, /^Practice/);
  await step(page, "film");
  const kind = page.getByRole("group", { name: "Practice review" });
  const session = kind.getByRole("radio", { name: "Team practice" });
  const reps = kind.getByRole("radio", { name: "Skill reps" });
  assert.ok(await session.isChecked());
  await liveBarn(page);
  const dialog = page.getByRole("dialog", { name: "Start analysis?" });
  for (const skills of [false, true]) {
    await step(page, "film");
    if (skills) await session.press("ArrowRight");
    assert.equal(await reps.isChecked(), skills);
    const before = desk.previews.length;
    await step(page, "send");
    await go(page).click();
    await costs(dialog, skills ? 3 : 6);
    await noPrices(page);
    const order = desk.previews[before]?.[0];
    assert.ok(order);
    assert.deepEqual(desk.previews.slice(before), [
      [
        {
          id: order.id,
          level: "own",
          gameId: "paper-practice",
          ...(skills && { skills: true }),
          feeds: [],
          recording: { venue: awayGame.rink, surface: "North", view: "pano" },
          assignment: { expectedSide: "home", numbers: [] },
        },
      ],
    ]);
    await button(dialog, "Cancel").click();
    await dialog.waitFor({ state: "hidden" });
  }
  assert.equal(desk.runs.length, 0);
}

/** @param {Context} ctx @param {Desk} desk */
async function session(ctx, desk) {
  const { page } = ctx;
  const before = desk.previews.length;
  await choose(page, /^Scrimmage/);
  assert.equal(
    await page.getByRole("radio", { name: "Skill reps" }).count(),
    0,
  );
  await liveBarn(page);
  await step(page, "numbers");
  await button(page, "Link player").click();
  await select(page, "Player 1", person.name);
  await page.getByRole("textbox", { name: "Number", exact: true }).fill("0");
  const color = page.getByRole("combobox", { name: "Sweater color" });
  assert.equal(await color.inputValue(), "");
  const save = async () => {
    await button(page, "Save").click();
    await color.waitFor({ state: "hidden" });
  };
  await button(page, "Save").click();
  await page.getByText(asSaid("Required.", true)).waitFor();
  assert.equal(desk.previews.length, before);
  await color.selectOption("11");
  await save();
  /** @param {number} place @param {string} value */
  const recolor = async (place, value) => {
    await page
      .getByRole("button", { name: new RegExp(`^Edit player ${place}: `) })
      .click();
    await color.selectOption(value);
    await save();
  };
  const confirm = page.getByRole("checkbox", { name: /Confirm these skaters/ });
  await confirm.check();
  await recolor(1, "14");
  assert.ok(!(await confirm.isChecked()));
  await confirm.check();
  await button(page, "Link player").click();
  await select(page, "Player 2", "Jo Park");
  await page.getByRole("textbox", { name: "Number", exact: true }).fill("0");
  assert.equal(await color.inputValue(), "");
  await color.selectOption("14");
  await save();
  await confirm.check();
  await go(page).click();
  await page
    .getByText(asSaid("Use each number once per sweater color.", true))
    .waitFor();
  assert.equal(desk.previews.length, before);
  await step(page, "numbers");
  await recolor(2, "11");
  assert.ok(!(await confirm.isChecked()));
  await confirm.check();
  await capture(ctx, "sweater");
  await go(page).click();
  const dialog = page.getByRole("dialog", { name: "Start analysis?" });
  await dialog.waitFor();
  const order = desk.previews[before]?.[0];
  assert.ok(order);
  assert.equal(order.gameId, "paper-scrimmage");
  await costs(dialog, 4);
  assert.ok(!("skills" in order));
  assert.equal(order.assignment.numbers[0]?.number, 0);
  assert.equal(order.assignment.numbers[0]?.color, 14);
  assert.equal(order.assignment.numbers[1]?.number, 0);
  assert.equal(order.assignment.numbers[1]?.color, 11);
  assert.equal(order.assignment.colors, undefined);
  await button(dialog, "Cancel").click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(desk.runs.length, 0);
}

/** @param {Context} ctx @param {Desk} desk */
async function own(ctx, desk) {
  const { page } = ctx;
  const before = desk.previews.length;
  await choose(page, /^Cranes/);
  await step(page, "jerseys");
  await kit(page, "Away · Blue Team", jerseys.away);
  const opponent = await kit(page, "Home · Cranes");
  await liveBarn(page, awayGame.rink);
  await step(page, "jerseys");
  await opponent.fill();
  const confirm = page.getByRole("checkbox", { name: /Confirm sides/ });
  await confirm.check();
  await opponent.fill({ ...cranes, secondary: "ff941a" });
  assert.ok(
    !(await confirm.isChecked()),
    "Editing a kit invalidates confirmation",
  );
  await go(page).click();
  await page.getByText(asSaid("Required.", true)).waitFor();
  assert.equal(desk.previews.length, before);
  await confirm.check();
  await step(page, "numbers");
  await button(page, "Link player").click();
  await select(page, "Player 1", person.name);
  await page.getByRole("radio", { name: "Skater" }).check();
  await button(page, "Save").click();
  await page.getByRole("checkbox", { name: /Confirm these players/ }).check();
  await capture(ctx, "jerseys");
  const dialog = page.getByRole("dialog", { name: "Start analysis?" });
  await go(page).click();
  await dialog.waitFor();
  assert.equal(desk.previews.length, before + 1);
  const order = desk.previews[before]?.[0];
  assert.ok(order);
  assert.deepEqual(order, {
    id: order.id,
    gameId: awayGame.id,
    level: "own",
    feeds: [],
    recording: { venue: awayGame.rink, surface: "North", view: "pano" },
    assignment: {
      expectedSide: "away",
      colors: { home: { ...cranes, secondary: "#ff941a" }, away: jerseys.away },
      numbers: [
        {
          personId: person.personId,
          number: Number(person.numeral),
          goalie: false,
        },
      ],
    },
  });
  await costs(dialog, 15);
  await capture(ctx, "review");
  await button(dialog, "Cancel").click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(desk.runs.length, 0);
  await go(page).click();
  await dialog.waitFor();
  desk.allowRun = true;
  await button(dialog, "Start analysis").click();
  await page
    .locator(".hv-fixtures")
    .getByText("Started", { exact: true })
    .waitFor();
  assert.deepEqual(desk.previews.slice(before), [[order], [order]]);
  assert.deepEqual(desk.runs, [[order]]);
  await noPrices(page);
}

/** @param {Context} ctx @param {Desk} desk */
async function chooseGames(ctx, desk) {
  const { page } = ctx;
  const before = desk.previews.length;
  await depth(ctx, desk);
  const video = page.locator(".hone-video");
  assert.deepEqual(desk.counts, []);
  await select(page, "Opponent", "Cranes");
  const list = video.getByRole("group", { name: "Games", exact: true });
  const boxes = list.getByRole("checkbox");
  const selected = () =>
    boxes.evaluateAll((nodes) =>
      nodes
        .filter((n) => n.matches(":checked"))
        .map((n) => n.getAttribute("value")),
    );
  await list.waitFor();
  assert.deepEqual(desk.counts, [10]);
  assert.equal(await boxes.count(), 3);
  assert.deepEqual(await selected(), []);
  assert.ok(await button(video, "Review games").isDisabled());
  await video.getByText("No games selected", { exact: true }).waitFor();
  await button(video, "Select all").press("Enter");
  await button(video, "Clear games").waitFor();
  assert.deepEqual(
    await selected(),
    games.map((g) => g.key),
  );
  await video.getByText("3 games · 210 min", { exact: true }).waitFor();
  const middle = list.getByRole("checkbox", {
    name: /Cranes vs Kites, Sat Dec 5, .* PT, Paper Lake Arena · North, 90 min/,
  });
  await middle.press("Space");
  const chosen = games.filter((_, i) => i !== 1);
  assert.deepEqual(
    await selected(),
    chosen.map((g) => g.key),
  );
  await video.getByText("2 games · 120 min", { exact: true }).waitFor();
  const review = button(video, "Review 2 games");
  await video.getByRole("radio", { name: /^Quick\b/ }).check();
  await button(video, "Open scouting report").waitFor();
  assert.equal(await boxes.count(), 0);
  await video.getByRole("radio", { name: /^Deep\b/ }).check();
  assert.deepEqual(
    await selected(),
    chosen.map((g) => g.key),
  );
  await list.evaluate((el) =>
    el.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  await capture(ctx, "games");
  await review.press("Enter");
  // The page now holds the chosen games, so the keyboard starts at its top.
  await page.waitForFunction(() =>
    document.activeElement?.matches(".hone-video > h1"),
  );
  const change = button(video, "Change games");
  await step(page, "scout");
  await change.waitFor();
  await change.press("Enter");
  await review.waitFor();
  assert.ok(await review.evaluate((b) => b === document.activeElement));
  await review.press("Enter");
  await step(page, "scout");
  await change.waitFor();
  assert.ok(await video.getByRole("radio", { name: /^Deep\b/ }).isChecked());
  assert.equal(desk.previews.length, before);
  assert.equal(await button(page, "Link player").count(), 0);
  return chosen;
}

/** @param {Context} ctx @param {Desk} desk */
async function scout(ctx, desk) {
  const { page } = ctx;
  const video = page.locator(".hone-video, .hv-side");
  const before = desk.previews.length;
  const chosen = await chooseGames(ctx, desk);
  const expected = [];
  await step(page, "jerseys");
  for (const [i, g] of chosen.entries()) {
    const {
      home,
      away,
      minutes,
      key,
      startsAt,
      homeName,
      awayName,
      venue,
      surface,
    } = g;
    const colors = i
      ? { home: kites, away: cranes }
      : { home: cranes, away: kites };
    await (await kit(page, `Home · ${homeName}`)).fill(colors.home);
    await (await kit(page, `Away · ${awayName}`)).fill(colors.away);
    await page
      .getByRole("checkbox", { name: /Confirm sides/ })
      .nth(i)
      .check();
    expected.push({
      fixture: { key, home, away, minutes, startsAt },
      level: "deep",
      feeds: [],
      recording: { venue, surface, view: "pano" },
      assignment: { expectedSide: "home", colors, numbers: [] },
    });
  }
  const dialog = page.getByRole("dialog", { name: "Start scouting?" });
  const check = {
    async click() {
      await step(page, "send");
      await go(page).click();
    },
  };
  const run = button(dialog, "Start scouting");
  await step(page, "scout");
  await video.getByRole("radio", { name: /^Basic\b/ }).check();
  await video.getByRole("radio", { name: /^Deep\b/ }).check();
  await step(page, "jerseys");
  assert.equal(
    await video
      .getByRole("checkbox", { name: /Confirm sides/, checked: true })
      .count(),
    2,
  );
  assert.equal(desk.previews.length, before);
  const rows = dialog.getByRole("list", { name: "Games" });
  const facts = () => rows.locator(".list-row__fact").allTextContents();
  const titles = async () => {
    await dialog.getByText("Deep scouting", { exact: true }).waitFor();
    assert.deepEqual(
      (await rows.locator(".list-row__name").allTextContents()).map((s) =>
        s.replaceAll("\u00a0", " "),
      ),
      [
        "Cranes vs Kites · Sun Dec 6, 12:00 PM PT",
        "Kites vs Cranes · Fri Dec 4, 12:00 PM PT",
      ],
    );
  };
  await check.click();
  await titles();
  assert.deepEqual(await facts(), ["7", "7"]);
  await costs(dialog, 14);
  await capture(ctx, "scouting");
  const batch = desk.previews[before];
  assert.ok(batch);
  assert.deepEqual(
    batch.map(({ id, ...order }) => order),
    expected,
  );
  assert.equal(desk.previews.length, before + 1);
  assert.equal(desk.runs.length, 1);

  // An expired preview cannot start either game or retry without confirmation.
  desk.expirePreview();
  desk.allowRun = true;
  await run.press("Enter");
  await video.getByText(stalePreview).waitFor();
  await noPrices(page);
  assert.deepEqual(desk.runs.slice(1), [batch]);
  assert.equal(await video.getByText("Started", { exact: true }).count(), 0);
  await check.click();
  await titles();
  await noPrices(page);

  // The server rechecks the entire set. Each game still fits individually.
  desk.downloads = 3;
  desk.allowRun = true;
  await run.click();
  await video.getByText(recordingLimit).waitFor();
  assert.equal(await video.getByText("90 min", { exact: true }).count(), 0);
  await noPrices(page);
  assert.deepEqual(desk.runs.slice(1), [batch, batch]);
  assert.equal(await video.getByText("Started", { exact: true }).count(), 0);

  // A concurrent request has covered one of the games. Keep both IDs, in order.
  const first = batch[0]?.fixture?.key;
  assert.ok(first);
  desk.requested.add(first);
  desk.downloads = 10;
  const past = video.getByRole("button", { name: /^Analysis history/ });
  if (await past.isVisible()) await past.click();
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "GET" &&
        new URL(r.url()).pathname === "/api/gameday/hone/video",
    ),
    button(video, "Refresh").click(),
  ]);
  await button(video, "Refresh").waitFor();
  await check.click();
  await titles();
  assert.deepEqual(await facts(), ["Already requested", "7"]);
  await costs(dialog, 7);
  await noPrices(page);
  desk.allowRun = true;
  await run.click();
  await video.getByText("Started", { exact: true }).waitFor();
  await video.getByText("Already requested", { exact: true }).waitFor();
  assert.deepEqual(desk.previews.slice(before), [batch, batch, batch]);
  assert.deepEqual(desk.runs.slice(1), [batch, batch, batch]);
  assert.deepEqual(desk.counts, [10]);
  await noPrices(page);
}

/** Start and return on the staff Hone+ hub after mockHone installs its API and network guard.
 * @param {Context} ctx
 */
export async function checkDesk(ctx) {
  const { page, origin } = ctx;
  assert.ok(
    ["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname),
  );
  assert.equal(new URL(page.url()).origin, origin);
  const desk = await mockDesk(page, origin);
  try {
    await openDesk(ctx, desk);
    await upload(ctx, desk);
    await practice(ctx, desk);
    await session(ctx, desk);
    await own(ctx, desk);
    await scout(ctx, desk);
    await button(page, "Back").click();
    await button(page, "Manage film").waitFor();
  } finally {
    await desk.close();
  }
}
