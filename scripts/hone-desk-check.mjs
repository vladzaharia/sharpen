// @ts-check
import assert from "node:assert/strict";
import { awayGame, games, jerseys, mockDesk } from "./hone-desk-fixture.mjs";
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

/** @param {Context} ctx @param {string} name */
async function capture({ page, output }, name) {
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
  await button(scouting, "Ice Hogs vs Blue Team").click();
  await scouting.getByRole("heading", { name: "Game review" }).waitFor();
  await scouting.getByText(/^1 of 2 /).waitFor();
  await button(scouting, "Back").click();
  await scouting.getByRole("heading", { name: "Scouting" }).waitFor();
  await button(scouting, "Back").click();
  assert.equal(desk.reads, 0, "Saved reports are read-only");
  await button(page, "Game film").click();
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
  const cancelled = video
    .getByRole("listitem")
    .filter({ hasText: "Earlier request" });
  await cancelled.getByText("Cancelled", { exact: true }).waitFor();
  assert.doesNotMatch(
    (await cancelled.textContent()) ?? "",
    /sampled|clips|observations/,
  );
  assert.equal(desk.quotes.length, 0);
  desk.enabled = true;
  await button(video, "Refresh").click();
  await button(video, "Check cost").waitFor();
  assert.ok(await video.getByRole("radio", { name: "Team film" }).isChecked());
  await video.getByText("$70.00", { exact: true }).waitFor();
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
async function own(ctx, desk) {
  const { page } = ctx;
  await kit(page, "Home · Blue Team", jerseys.home);
  await kit(page, "Away · Kites");
  await select(page, "Game", /^Cranes/);
  await kit(page, "Away · Blue Team", jerseys.away);
  const opponent = await kit(page, "Home · Cranes");
  await page.getByRole("switch", { name: "LiveBarn" }).check();
  assert.equal(
    await page.getByLabel("Venue", { exact: true }).inputValue(),
    awayGame.rink,
  );
  await page.getByLabel("Sheet", { exact: true }).fill("North");
  await page.getByRole("radio", { name: "Panoramic" }).check();
  await opponent.fill();
  const confirm = page.getByRole("checkbox", { name: /Confirm sides/ });
  await confirm.check();
  await opponent.trim.fill("ff941a");
  assert.ok(
    !(await confirm.isChecked()),
    "Editing a kit invalidates confirmation",
  );
  await button(page, "Check cost").click();
  await page.getByText("Required.", { exact: true }).waitFor();
  assert.equal(desk.quotes.length, 0);
  await confirm.check();
  await button(page, "Link player").click();
  await select(page, "Player 1", person.name);
  await page.getByRole("radio", { name: "Skater" }).check();
  await page.getByRole("checkbox", { name: /Confirm these players/ }).check();
  await capture(ctx, "jerseys");
  const dialog = page.getByRole("dialog", { name: "Review cost" });
  await button(page, "Check cost").click();
  await dialog.getByText("$1.220153 USD", { exact: true }).waitFor();
  await dialog
    .getByText("10 clips · 60 min of video · 2 LiveBarn blocks (60 min)")
    .waitFor();
  assert.equal(desk.quotes.length, 1);
  const [quote] = desk.quotes;
  assert.ok(quote);
  assert.deepEqual(quote, {
    id: quote.id,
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
  await capture(ctx, "quote");
  await button(dialog, "Cancel").click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(desk.runs.length, 0);
  await button(page, "Check cost").click();
  await button(dialog, "Start analysis").click();
  await page
    .locator(".hv-fixtures")
    .getByText("Started", { exact: true })
    .waitFor();
  assert.deepEqual(desk.quotes, [quote, quote]);
  assert.deepEqual(desk.runs, [quote]);
}

/** @param {Context} ctx @param {Desk} desk */
async function scout(ctx, desk) {
  const { page } = ctx;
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
      recording: { venue, surface, view: "auto" },
      assignment: { expectedSide: "home", colors, numbers: [] },
    });
  }
  const dialog = page.getByRole("dialog", { name: "Review cost" });
  const check = button(page, "Check cost");
  const run = button(dialog, "Update both teams");
  await check.click();
  await dialog.getByText("Deep scouting").waitFor();
  await dialog
    .getByText("10 clips · 120 min of video · 4 LiveBarn blocks (120 min)")
    .waitFor();
  await dialog.getByText("Maximum new spend").waitFor();
  await dialog.getByText("$1.330306 USD", { exact: true }).waitFor();
  await capture(ctx, "scouting");
  const quoted = desk.quotes.slice(2);
  assert.deepEqual(
    quoted.map(({ id, ...order }) => order),
    expected,
  );
  assert.equal(desk.runs.length, 1);
  // Each game still fits individually. A fresh batch check must prevent both runs.
  desk.downloads = 3;
  await run.click();
  await page.getByText(/These games exceed the remaining budget/).waitFor();
  assert.equal(desk.runs.length, 1);
  const video = page.locator(".hone-video");
  await video.getByText("Costs and allowances").click();
  await video.getByText("90 min", { exact: true }).waitFor();
  desk.downloads = 10;
  await button(video, "Refresh").click();
  await video.getByText("300 min", { exact: true }).waitFor();
  await check.click();
  await run.click();
  await video.getByText("Started", { exact: true }).nth(1).waitFor();
  assert.deepEqual(desk.quotes.slice(4), quoted);
  assert.deepEqual(desk.runs.slice(1), quoted);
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
    await own(ctx, desk);
    await scout(ctx, desk);
    await button(page.locator(".hone-video"), "Back").click();
    await button(page, "Game film").waitFor();
  } finally {
    await desk.close();
  }
}
