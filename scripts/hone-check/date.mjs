// @ts-check
// The scrimmage and date page scenes of scripts/hone-browser-check.mjs.

import assert from "node:assert/strict";
import { origin, sizes, url } from "../gameday-harness.mjs";
import { leagueNight } from "../hone-date-fixture.mjs";
import { checkScrimmageReplay, privateScreen } from "../hone-replay-check.mjs";
import { dates } from "../hone-replay-fixture.mjs";
import { dayName, scrimmagePage } from "../hone-scrimmage-page.mjs";
import { playerUrl } from "../player-checks/fixture.mjs";
import { button, capture, filmDates, until } from "./frame.mjs";

/** @param {Page} page */
export async function scrimmageRink(page) {
  const place = page.getByRole("region", { name: "Rink", exact: true });
  const map = place.getByRole("figure", {
    name: "Kraken Community Iceplex map",
  });
  await map.getByRole("button", { name: "Rink 3", pressed: true }).waitFor();
  await place
    .getByText("Kraken Community Iceplex, Rink 3, VMFH", { exact: true })
    .waitFor();
  const edit = { name: /Share room|Update room/ };
  assert.equal(await place.getByRole("button", edit).count(), 0);
  const report = new URL(page.url());
  await place.getByRole("button", { name: "Rink guide" }).click();
  // Beside the report from 1100 px, over it on a phone and a tablet.
  const guide = page.locator(".shell-side--task, .shell-side--sheet").last();
  await guide
    .getByRole("heading", { name: "Kraken Community Iceplex" })
    .first()
    .waitFor();
  const lit = guide.locator("button[data-pin][data-lit]");
  await lit.waitFor();
  assert.equal(
    await lit.getAttribute("aria-label"),
    "Rink 3, Virginia Mason Franciscan Health",
  );
  // Where the guide lies over the page, the page under it is out of reach.
  const covered = () =>
    place.evaluate(
      (node) =>
        node.closest('[inert], [aria-hidden="true"], [data-base-ui-inert]') !==
        null,
    );
  if ((page.viewportSize()?.width ?? 0) < 1100) assert.ok(await covered());
  const opened = new URL(page.url());
  assert.equal(opened.pathname, report.pathname);
  assert.equal(opened.searchParams.get("side"), "rink/iceplex/3");
  await guide.getByRole("button", { name: "Close", exact: true }).click();
  await guide.waitFor({ state: "hidden" });
  assert.equal(page.url(), report.href);
  assert.equal(await covered(), false);
}

/** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
export async function scrimmages(t, traffic, { staff }) {
  const { page } = t;
  const screen = staff ? "rally" : "stride";
  const scrim = scrimmagePage(page);
  const film = await filmDates(page);
  const archive = button(page, `All ${dates.length} dates`);
  await archive.waitFor();
  await capture(t, `${screen}-archive-home`);
  if (!staff) {
    await film
      .filter({ hasText: dayName("2025-01-05") })
      .getByRole("button")
      .click();
    await scrim.shows("2025-01-05");
    await button(page, "Back").click();
  }
  await archive.click();
  await until(async () => (await film.count()) === dates.length);
  await film.first().getByRole("button").click();
  await scrim.shows("2025-01-12", "");
  await scrimmageRink(page);
  // The dates stand in a task of their own; the open one is marked.
  await scrim.date.click();
  await scrim.rows.first().waitFor();
  assert.equal(await scrim.rows.count(), dates.length);
  assert.equal(
    await scrim.rows.locator("[aria-current]").count(),
    1,
    "One date is open",
  );
  await capture(t, `${screen}-archive-dates`);
  await page.keyboard.press("Escape");
  await scrim.rows.first().waitFor({ state: "hidden" });
  await scrim.toDate("2025-01-05");
  await scrim.toDate("2025-01-12");
  // A shift lies on the strip where it was skated.
  await scrim.toJersey("0");
  const lane = page.locator(".hone-date__lane");
  const [scale, second] = await Promise.all([
    lane.evaluate((el) => ({ width: el.offsetWidth })),
    lane
      .locator("i")
      .nth(1)
      .evaluate((el) => ({ x: el.offsetLeft })),
  ]);
  assert.ok(Math.abs(second.x - (210 / 430) * scale.width) < 1.5);
  await scrim.toJersey("");
  const row = page
    .getByRole("list", { name: "Goals", exact: true })
    .getByRole("listitem")
    .first();
  await row.getByText("0:30", { exact: true }).waitFor();
  await row.getByText("Ours, on the ice #0, #8, #25, #38, #89").waitFor();
  assert.ok(((await row.boundingBox())?.height ?? 0) >= 44);
  await privateScreen(page, staff ? undefined : playerUrl(origin, "/profile"));
  /** Only the films of the dates that were opened. @param {string[]} seen */
  const onlyFilmOf = (...seen) =>
    assert.ok(
      traffic.replays.every((read) =>
        seen.some((date) => read.id === `scrimmage-${date}`),
      ),
      "Only the film of an open date may load",
    );
  onlyFilmOf("2025-01-12", "2025-01-05");
  await capture(t, `${screen}-archive`);
  await checkScrimmageReplay(t, traffic, "", 0, async () =>
    capture(t, `${screen}-replay`),
  );
  // Each app opens all six recordings across the three viewport sizes.
  const pair = sizes.indexOf(t.size) * 2;
  const goalDate = dates[pair];
  const shiftDate = dates[pair + 1];
  assert.ok(goalDate && shiftDate);
  if (goalDate !== "2025-01-12") await scrim.toDate(goalDate);
  await checkScrimmageReplay(t, traffic, "Goal 1", 24);
  await scrim.toJersey("0");
  await scrim.shifts.waitFor();
  const compared = new URL(page.url());
  assert.equal(compared.searchParams.get("game"), `scrimmage-${goalDate}`);
  assert.equal(compared.searchParams.get("player"), "0");
  assert.equal(page.url(), compared.href);
  const before = traffic.replays.length;
  await button(page, "Ice time by date").click();
  const nights = page.getByRole("list", { name: "Dates", exact: true });
  await nights.locator("[aria-current]").waitFor();
  await capture(t, `${screen}-archive-compare`);
  assert.equal(
    traffic.replays.length,
    before,
    "Comparing dates must not load video",
  );
  await nights
    .getByRole("button")
    .filter({ hasText: dayName(shiftDate) })
    .click();
  await nights.waitFor({ state: "hidden" });
  await page.waitForURL(
    (url) => url.searchParams.get("game") === `scrimmage-${shiftDate}`,
  );
  await scrim.shows(shiftDate, "0");
  await privateScreen(page, staff ? undefined : playerUrl(origin, "/profile"));
  await capture(t, `${screen}-jersey`);
  await checkScrimmageReplay(t, traffic, "Shift 2", 210);
  const trigger = button(page, "Link player to #0");
  if (staff) {
    await trigger.click();
    // A sheet on a phone, a pane beside the page on a desktop.
    const dialog = page.locator(".shell-side--task, .shell-side--sheet").last();
    await dialog.getByText("Jersey #0", { exact: true }).waitFor();
    const save = button(page, "Link jersey");
    assert.ok(await save.isDisabled());
    await dialog
      .getByRole("combobox", { name: "Player" })
      .selectOption("skater");
    await capture(t, "rally-archive-link");
    await dialog.getByRole("checkbox", { name: /^Add #0/ }).check();
    await save.click();
    await button(page, "Unlink Test skater from #0").waitFor();
    const request = traffic.writes[0];
    assert.ok(request?.action === "scrimmage-link");
    assert.deepEqual(request.dates, [shiftDate]);
    assert.equal(request.version, "a".repeat(24));
    assert.equal(request.person, "skater");
  } else {
    assert.equal(await trigger.count(), 0);
  }
  assert.equal(traffic.writes.length, staff ? 1 : 0);
  assert.deepEqual(traffic.clips, []);
  await button(page, "Back").click();
  await archive.waitFor();
  const deep = new URL(page.url());
  deep.searchParams.set("section", "scrimmages");
  deep.searchParams.set("game", "2025-01-05");
  deep.searchParams.set("detail", "8");
  await page.goto(deep.href);
  await scrim.shows("2025-01-05", "8");
  await scrim.shifts.waitFor();
  assert.equal(await button(page, "Rink guide").count(), 0);
  await privateScreen(page, staff ? undefined : playerUrl(origin, "/profile"));
  const profile = page.getByRole("link", { name: "Review my roster match" });
  if (staff) assert.equal(await profile.count(), 0);
  else {
    await profile.click();
    await page.getByRole("button", { name: /^That’s me/ }).waitFor();
    for (const name of ["team", "section", "game", "player"])
      assert.equal(new URL(page.url()).searchParams.has(name), false);
    assert.deepEqual(traffic.writes, []);
    assert.deepEqual(traffic.clips, []);
  }
  assert.deepEqual(t.errors, []);
}

/** @param {boolean | undefined} staff @param {string} game */
function dateUrl(staff, game) {
  const at = new URL(staff ? url("/team/hone") : playerUrl(origin, "/hone"));
  at.searchParams.set("section", "reviews");
  at.searchParams.set("game", game);
  return at.href;
}

/** One league game: its film, drill, goals, shifts, thumbs and sending.
 * @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
export async function oneDate(t, traffic, { staff }) {
  const { page } = t;
  await leagueNight(t, origin);
  await page.addInitScript(() => {
    const read = window.fetch;
    window.fetch = async (input, init) => {
      const answer = await read(input, init);
      const from = input instanceof Request ? input.url : String(input);
      const { pathname } = new URL(from, location.href);
      if (!answer.ok || !/^\/api\/[^/]+\/hone$/.test(pathname)) return answer;
      const hone = await answer.json();
      // The goals of a film are read for a game's film only.
      for (const film of hone.replays ?? []) film.kind ??= "game";
      for (const review of hone.reviews ?? [])
        review.shiftSeconds ??= [44, 51, 62, 38];
      return Response.json(hone);
    };
  });
  await page.goto(dateUrl(staff, "g-final"));
  const date = page.locator(".hone-date");
  const reel = date.locator(".hone-date__reel");
  const start = date
    .getByRole("button", { name: /^(Start drill|Practice from film)/ })
    .first();
  await reel.waitFor();
  await start.waitFor();
  const goals = date.getByRole("list", { name: "Goals" });
  await goals.waitFor();
  assert.equal(await goals.getByRole("listitem").count(), 8);
  await page.waitForTimeout(500);
  const places = async () => [
    await reel.boundingBox(),
    await start.boundingBox(),
  ];
  const before = await places();
  await date.getByText("What to do", { exact: true }).click();
  await page.waitForURL(/half=/);
  assert.deepEqual(await places(), before, "The drill moved the page");
  await date.getByText("What happened", { exact: true }).click();
  await page.waitForURL((at) => !at.searchParams.has("half"));
  assert.deepEqual(await places(), before, "The film moved the page");
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    ),
    false,
  );
  await capture(t, `${staff ? "rally" : "stride"}-one-date`);
  // A choice from the list of clips is shown at the top of the page.
  const top = await reel.boundingBox();
  const last = date
    .getByRole("list", { name: "Clips", exact: true })
    .getByRole("button")
    .last();
  await last.scrollIntoViewIfNeeded();
  await page.mouse.move(t.size[1] / 2, t.size[2] / 2);
  await page.mouse.wheel(0, 4000);
  await until(async () => (await reel.boundingBox())?.y !== top?.y);
  await last.click();
  await until(async () => (await reel.boundingBox())?.y === top?.y);
  // A goal found on the film opens the replay at its second.
  await goals
    .getByRole("listitem")
    .filter({ has: page.getByRole("img", { name: "Watch" }) })
    .first()
    .getByRole("button")
    .click();
  await page.waitForURL(/section=replays/);
  assert.equal(new URL(page.url()).searchParams.get("replay"), "12");
  // The film's clock runs on from there.
  await page.waitForFunction(() => {
    const clock = document.querySelector(".hone-keys__clock time");
    const at = Number(
      clock?.getAttribute("datetime")?.match(/[\d.]+(?=S)/)?.[0],
    );
    return at >= 12 && at < 40;
  });
  await page.goto(dateUrl(staff, "g-final"));
  await reel.waitFor();
  // The other dates of the habit on top stand on the all-dates page.
  await date.getByRole("button", { name: /Compare dates/ }).click();
  await page.waitForURL((at) => at.searchParams.has("view"));
  await page.goto(dateUrl(staff, "g-final"));
  await reel.waitFor();
  if (!staff) {
    await date.getByText("What to do", { exact: true }).click();
    await date.getByRole("heading", { name: "Film report" }).waitFor();
    await date.getByText("What happened", { exact: true }).click();
    await page.waitForURL((at) => !at.searchParams.has("half"));
  }
  if (staff) {
    await date.getByRole("button", { name: /^Show your blade/ }).click();
    await date.getByRole("button", { name: "Send clip", exact: true }).click();
    await page.waitForURL(/section=replays/);
    return;
  }
  const shifts = date.getByRole("group", { name: "Shifts" });
  await shifts.getByRole("button").first().click();
  await date.getByText(/^Shift 1, \d+:\d\d$/).waitFor();
  await page.keyboard.press("ArrowRight");
  await date.getByText(/^Shift 2, \d+:\d\d$/).waitFor();
  await date.getByRole("button", { name: "Not helpful", exact: true }).click();
  const bar = page.getByRole("dialog", { name: "What was off?" });
  await bar.waitFor();
  const rated = traffic.rated.length;
  await bar.getByText("Didn’t happen", { exact: true }).click();
  await until(() => traffic.rated.length === rated + 1);
}

/** A game with nothing yet: the rink once, one fact, and the ways on.
 * @param {Harness} t */
export async function bareDate(t) {
  const { page } = t;
  await page.goto(dateUrl(false, "nowhere"));
  const date = page.locator(".hone-date");
  await date.getByText("Nothing from this game yet", { exact: true }).waitFor();
  await date.getByText("No clips yet", { exact: true }).waitFor();
  assert.equal(await date.locator("video").count(), 0);
  await date.getByRole("button", { name: "Choose clips" }).waitFor();
  await capture(t, "stride-bare-date");
}

/** A scrimmage with clips: the still on top, each clip once in the list, and
 * one count of the shifts on the whole page. */
export async function clippedDate(t) {
  const { page } = t;
  await page.goto(dateUrl(false, `scrimmage-${dates[0]}`));
  await page.locator(".hone-date li img").first().waitFor();
  const date = page.locator(".hone-date");
  for (const cue of ["Early", "Lane covered", "Take it in stride"]) {
    const row = date.locator("li").filter({ hasText: cue });
    // A still is read when its row comes near the screen.
    await row.scrollIntoViewIfNeeded();
    await row.locator("img").waitFor();
    assert.equal(await row.count(), 1, cue);
  }
  const count = await date
    .getByRole("button", { name: /^Shifts,? \d+$/ })
    .textContent();
  const above = await date
    .locator("dl > div")
    .filter({ has: page.getByText("Shifts", { exact: true }) })
    .locator("dd")
    .textContent();
  assert.equal(count?.replace(/\D/g, ""), above);
  await capture(t, "date-clipped");
  assert.deepEqual(t.errors, []);
}
