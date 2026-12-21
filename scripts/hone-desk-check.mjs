// @ts-check
import assert from "node:assert/strict";
import {
  awayGame,
  games,
  jerseys,
  mockDesk,
  recordingLimit,
  sample,
} from "./hone-desk-fixture.mjs";
import { person } from "./player-checks/fixture.mjs";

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

/** @param {Page} page */
async function noPrices(page) {
  const screens = page.locator(".hone-video, .hone-review, [role=dialog]");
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
    .locator("html,.app-page,.hone-video,.hv-fixtures,.hv-kit,[role=dialog]")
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

const cranes = { primary: "#de324f", secondary: "#18b9ee" };
const kites = { primary: "#253541", secondary: "#ffd841" };
/** @param {Page} page @param {string} name @param {typeof cranes} [expected] */
async function kit(page, name, expected) {
  const group = page.getByRole("group", { name, exact: true });
  const main = group.getByRole("textbox", { name: "Primary", exact: true });
  const trim = group.getByRole("textbox", { name: "Secondary", exact: true });
  assert.deepEqual(
    [await main.inputValue(), await trim.inputValue()],
    [expected?.primary ?? "", expected?.secondary ?? ""],
    name,
  );
  return {
    trim,
    async fill(colors = cranes) {
      await main.fill(colors.primary);
      await trim.fill(colors.secondary);
    },
  };
}

/** @param {Context} ctx @param {Desk} desk */
async function openDesk(ctx, desk) {
  const { page, origin } = ctx;
  await button(page, "Scouting").click();
  const scouting = page.locator(".hone-review");
  await scouting.getByRole("heading", { name: "Upcoming opponent" }).waitFor();
  await noPrices(page);
  await button(scouting, "Ice Hogs vs Blue Team").click();
  await scouting.getByRole("heading", { name: "Game review" }).waitFor();
  const sample = scouting.getByRole("button", {
    name: /^Inside pressure/,
    expanded: true,
  });
  await sample.getByText("1 of 2", { exact: true }).waitFor();
  await sample
    .getByText(/retrievals with a second forechecker in view/)
    .waitFor();
  await noPrices(page);
  await button(scouting, "Back").click();
  await scouting.getByRole("heading", { name: "Scouting" }).waitFor();
  await button(scouting, "Back").click();
  assert.equal(desk.reads, 0, "Saved reports are read-only");
  await button(page, "Manage film").click();
  const video = page.locator(".hone-video");
  await video.getByText("Video analysis is unavailable.").waitFor();
  assert.equal(await video.locator("form,input[type=file]").count(), 0);
  assert.equal(await video.getByRole("radio", { name: "Scouting" }).count(), 0);
  const href = await video
    .getByRole("link", { name: "Import reports" })
    .getAttribute("href");
  assert.ok(href);
  const target = new URL(href, origin);
  assert.equal(target.origin, origin);
  assert.ok(target.pathname.endsWith("/paper-home"));
  assert.equal(target.searchParams.get("tab"), "game");
  assert.equal(target.searchParams.get("team"), "t1");
  await video.getByText("1:23 sampled · 2 clips · 3 observations").waitFor();
  await video
    .getByText("7 additional clips reviewed · 4 observations")
    .waitFor();
  const screened = video
    .getByRole("listitem")
    .filter({ hasText: "West Coast" });
  await screened.getByText("4,500 frames screened across 75:00").waitFor();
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
  assert.equal(desk.previews.length, 0);
  desk.enabled = true;
  await button(video, "Refresh").click();
  await button(video, "Check video").waitFor();
  assert.ok(await video.getByRole("radio", { name: "Team film" }).isChecked());
  await video.getByText("300 min", { exact: true }).waitFor();
  await video.getByText("600 min", { exact: true }).waitFor();
  // A missing SharpenUI files stylesheet exposes a second native picker.
  const inputs = video.locator('.ui-file-trigger > input[type="file"]');
  assert.deepEqual(
    await inputs.evaluateAll((nodes) =>
      nodes.map((node) => getComputedStyle(node).opacity),
    ),
    ["0", "0"],
    "The rink and goalie inputs must be invisible over their file buttons",
  );
  await capture(ctx, "film");
}

/** @param {Context} ctx @param {Desk} desk */
async function upload(ctx, desk) {
  const { page } = ctx;
  await kit(page, "Home · Blue Team", jerseys.home);
  await (await kit(page, "Away · Kites")).fill(kites);
  await page.getByRole("checkbox", { name: /Confirm sides/ }).check();
  await page
    .locator('.hone-video input[type="file"]')
    .first()
    .setInputFiles(sample);
  const check = button(page, "Upload and check video");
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
  const review = page.getByRole("dialog", { name: "Review analysis" });
  await review.getByText("1 upload", { exact: true }).waitFor();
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
  await button(page, "Check video").click();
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
async function session(ctx, desk) {
  const { page } = ctx;
  const before = desk.previews.length;
  await select(page, "Game", /^Scrimmage/);
  await page.getByRole("switch", { name: "LiveBarn" }).check();
  await page.getByLabel("Sheet", { exact: true }).fill("North");
  await button(page, "Link player").click();
  await select(page, "Player 1", person.name);
  await page.getByRole("textbox", { name: "Number", exact: true }).fill("0");
  const color = page.getByRole("combobox", { name: "Sweater color" });
  assert.equal(await color.inputValue(), "");
  const confirm = page.getByRole("checkbox", { name: /Confirm these skaters/ });
  await confirm.check();
  await button(page, "Check video").click();
  await page.getByText("Required.", { exact: true }).waitFor();
  assert.equal(desk.previews.length, before);
  await color.selectOption("11");
  assert.ok(!(await confirm.isChecked()));
  await confirm.check();
  await color.selectOption("14");
  assert.ok(!(await confirm.isChecked()));
  await confirm.check();
  await button(page, "Link player").click();
  await select(page, "Player 2", "Jo Park");
  await page
    .getByRole("textbox", { name: "Number", exact: true })
    .nth(1)
    .fill("0");
  const second = color.nth(1);
  assert.equal(await second.inputValue(), "");
  await second.selectOption("14");
  await confirm.check();
  await button(page, "Check video").click();
  await page
    .getByText("Use each number once per sweater color.", { exact: true })
    .waitFor();
  assert.equal(desk.previews.length, before);
  await second.selectOption("11");
  assert.ok(!(await confirm.isChecked()));
  await confirm.check();
  await capture(ctx, "sweater");
  await button(page, "Check video").click();
  const dialog = page.getByRole("dialog", { name: "Review analysis" });
  await dialog.waitFor();
  const order = desk.previews[before]?.[0];
  assert.ok(order);
  assert.equal(order.gameId, "paper-scrimmage");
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
  await select(page, "Game", /^Cranes/);
  await kit(page, "Away · Blue Team", jerseys.away);
  const opponent = await kit(page, "Home · Cranes");
  await page.getByRole("switch", { name: "LiveBarn" }).check();
  assert.equal(
    await page.getByLabel("Venue", { exact: true }).inputValue(),
    awayGame.rink,
  );
  await page.getByLabel("Sheet", { exact: true }).fill("North");
  assert.equal(
    await page.getByRole("radio", { name: /Panoramic|^Auto$/ }).count(),
    0,
  );
  await opponent.fill();
  const confirm = page.getByRole("checkbox", { name: /Confirm sides/ });
  await confirm.check();
  await opponent.trim.fill("ff941a");
  assert.ok(
    !(await confirm.isChecked()),
    "Editing a kit invalidates confirmation",
  );
  await button(page, "Check video").click();
  await page.getByText("Required.", { exact: true }).waitFor();
  assert.equal(desk.previews.length, before);
  await confirm.check();
  await button(page, "Link player").click();
  await select(page, "Player 1", person.name);
  await page.getByRole("radio", { name: "Skater" }).check();
  await page.getByRole("checkbox", { name: /Confirm these players/ }).check();
  await capture(ctx, "jerseys");
  const dialog = page.getByRole("dialog", { name: "Review analysis" });
  await button(page, "Check video").click();
  await dialog
    .getByText("Up to 10 clips · 60 min of video", { exact: true })
    .waitFor();
  await dialog
    .getByText("2 LiveBarn blocks (60 min)", { exact: true })
    .waitFor();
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
  await dialog.getByText("15 team credits", { exact: true }).waitFor();
  await capture(ctx, "review");
  await button(dialog, "Cancel").click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(desk.runs.length, 0);
  await button(page, "Check video").click();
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
async function scout(ctx, desk) {
  const { page } = ctx;
  const before = desk.previews.length;
  await page.getByRole("radio", { name: "Scouting" }).check();
  await select(page, "Opponent", "Cranes");
  const all = button(page, "Select all");
  await all.waitFor();
  await select(page, "Recent games", "2");
  await all.click();
  assert.deepEqual(desk.counts, [3, 2]);
  await button(page, "Review 2 games").click();
  assert.ok(await page.getByRole("radio", { name: "Medium" }).isChecked());
  await page.getByRole("radio", { name: "Deep" }).check();
  assert.equal(await button(page, "Link player").count(), 0);
  const expected = [];
  for (const [i, g] of games.entries()) {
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
  const dialog = page.getByRole("dialog", { name: "Review analysis" });
  const check = button(page, "Check video");
  const run = button(dialog, "Update both teams");
  await check.click();
  await dialog.getByText("Deep scouting").waitFor();
  await dialog
    .getByText("Up to 10 clips · 120 min of video", { exact: true })
    .waitFor();
  await dialog
    .getByText("4 LiveBarn blocks (120 min)", { exact: true })
    .waitFor();
  await capture(ctx, "scouting");
  const batch = desk.previews[before];
  assert.ok(batch);
  assert.deepEqual(
    batch.map(({ id, ...order }) => order),
    expected,
  );
  assert.equal(desk.previews.length, before + 1);
  assert.equal(desk.runs.length, 1);

  // The server rechecks the entire set. Each game still fits individually.
  const video = page.locator(".hone-video");
  desk.downloads = 3;
  desk.allowRun = true;
  await run.click();
  await video.getByText(recordingLimit).waitFor();
  await video.getByText("90 min", { exact: true }).waitFor();
  await noPrices(page);
  assert.deepEqual(desk.runs.slice(1), [batch]);
  assert.equal(await video.getByText("Started", { exact: true }).count(), 0);

  // A concurrent request has covered one of the games. Keep both IDs, in order.
  const first = batch[0]?.fixture?.key;
  assert.ok(first);
  desk.requested.add(first);
  desk.downloads = 10;
  await button(video, "Refresh").click();
  await video.getByText("300 min", { exact: true }).waitFor();
  await check.click();
  await dialog.getByText("Already requested", { exact: true }).waitFor();
  await dialog
    .getByText("Up to 6 clips · 60 min of video", { exact: true })
    .waitFor();
  await dialog
    .getByText("2 LiveBarn blocks (60 min)", { exact: true })
    .waitFor();
  await noPrices(page);
  desk.allowRun = true;
  await run.click();
  await video.getByText("Started", { exact: true }).waitFor();
  await video.getByText("Already requested", { exact: true }).waitFor();
  assert.deepEqual(desk.previews.slice(before), [batch, batch]);
  assert.deepEqual(desk.runs.slice(1), [batch, batch]);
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
    await session(ctx, desk);
    await own(ctx, desk);
    await scout(ctx, desk);
    await button(page.locator(".hone-video"), "Back").click();
    await button(page, "Manage film").waitFor();
  } finally {
    await desk.close();
  }
}
