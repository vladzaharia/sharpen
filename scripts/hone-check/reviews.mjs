// @ts-check
// The review scenes of scripts/hone-browser-check.mjs.

import assert from "node:assert/strict";
import { origin, output } from "../gameday-harness.mjs";
import { gameName } from "../hone-browser-fixture.mjs";
import { checkDesk } from "../hone-desk-check.mjs";
import { hubHeading, openDoor, visitHone } from "../hone-menu.mjs";
import {
  checkAutoplay,
  checkGameReplay,
  frame as replayFrame,
} from "../hone-replay-check.mjs";
import { dates, gameId } from "../hone-replay-fixture.mjs";
import { scrimmagePage } from "../hone-scrimmage-page.mjs";
import { unfold } from "../hone-training-check.mjs";
import { asSaid } from "../said.mjs";
import {
  button,
  capture,
  gameOnNext,
  heading,
  openJob,
  radio,
  until,
} from "./frame.mjs";

/** @param {Harness} t @param {Traffic} traffic */
export async function clips(t, traffic) {
  const { page } = t;
  await heading(page, "Recent games");
  assert.deepEqual(traffic.clips, [], "A page must not fetch private video");
  const clip = page.locator(".hone-clip");
  const line = clip.getByRole("slider", { name: "Time of the clip" });
  const time = async () => Number(await line.getAttribute("aria-valuenow"));
  const tiles = page.locator(".hone-finding__cuts button");
  // A clip that was tapped far down opens at the top, in the frame.
  await tiles.filter({ hasText: "0:37" }).first().click();
  await clip.locator('.hone-clip__cut[data-film="first"]').waitFor();
  const top = await clip.evaluate((node) => {
    const { top, bottom } = node.getBoundingClientRect();
    return top >= 0 && bottom <= innerHeight + 1;
  });
  assert.ok(top, "The clip stands in view after the tap");
  const height = async () => (await clip.boundingBox())?.height;
  const before = await height();
  const shown = clip.getByRole("button", { name: "Play", exact: true });
  await shown.press("Enter");
  await clip.getByRole("button", { name: "Pause", exact: true }).waitFor();
  const start = await time();
  await page.waitForFunction(
    (from) =>
      Number(
        document
          .querySelector('.hone-clip input[type="range"]')
          ?.getAttribute("aria-valuenow"),
      ) !== from,
    start,
  );
  assert.equal(await height(), before, "The film moved the page");
  const stamps = page.getByRole("group", { name: "Jersey frames" });
  const secondView = button(stamps, "Show #24 at 0:37.4");
  await secondView.click();
  await stamps.locator('[aria-current="step"]').waitFor();
  assert.equal(await secondView.getAttribute("aria-current"), "step");
  await shown.waitFor();
  await button(clip, "More").click();
  await page.getByRole("menuitem", { name: "Half speed" }).click();
  await button(clip, "More").click();
  await page.getByRole("menuitem", { name: "Normal speed" }).waitFor();
  await page.keyboard.press("Escape");
  const back = button(clip, "Previous clip");
  assert.ok(
    await clip.getByText(/Clip \d of 2/).isVisible(),
    "The clip stands among its neighbors",
  );
  const other = (await back.getAttribute("aria-disabled"))
    ? button(clip, "Next clip")
    : back;
  await other.click();
  await clip.locator('.hone-clip__cut[data-film="second"]').waitFor();
  assert.equal(await stamps.count(), 0);
  assert.equal(await other.getAttribute("aria-disabled"), "true");
  await until(() => traffic.clips.length === 2);
  assert.deepEqual(traffic.clips, ["first", "second"]);
}

/** @param {Harness} t @param {Traffic} traffic */
export async function player(t, traffic) {
  const { page } = t;
  await capture(t, "stride");
  await checkGameReplay(t, traffic, {}, capture);
  // The findings and their examples stand on the game's preparation.
  await openJob(page, "prep");
  await button(page, "Game prep").click();
  await heading(page, "Game prep");
  await button(page, "Examples").click();
  await heading(page, "Reviews");
  await heading(page, "Teaching example");
  await heading(page, "Recent games");
  assert.deepEqual(traffic.clips, []);
  await button(page, "Back").click();
  await heading(page, "Game prep");
  // Beside the list of pages, the list is the way back.
  if (t.size[0] === "phone") await button(page, "Back").click();
  else await page.getByRole("link", { name: "Overview", exact: true }).click();
  await hubHeading(page, "Hone+");
  await gameOnNext(t);
  const prep = page.getByRole("link", { name: /Game prep/ });
  await prep.waitFor();
  const cue = await prep.textContent();
  assert.match(cue ?? "", /On-time entries, 3 of 5/);
  assert.doesNotMatch(cue ?? "", /Inside pressure|forechecker/);
  await prep.click();
  await heading(page, "Game prep");
  await heading(page, "My unit");
  await button(page, "Examples").click();
  await heading(page, "Reviews");
  await clips(t, traffic);
  await page.getByText("Staggered entry", { exact: true }).first().waitFor();
  await page.getByRole("button", { name: /^Start drill/ }).click();
  await button(page, "Pause").waitFor();
  // With the run forgotten, the address opens the drill's page.
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.goto(page.url());
  await heading(page, "Staggered entry");
  await button(page, "Add to plan").waitFor();
  if (t.size[0] === "tablet") await capture(t, "drill");
  await heading(page, "Steps");
  await button(page, "Compare the full play").click();
  await page.locator(".hone-drill-page__whole .hone-rink").waitFor();
}

/** @param {Harness} t @param {Traffic} traffic */
export async function staffReview(t, traffic) {
  const { page } = t;
  await hubHeading(page, "Hone+");
  await capture(t, "rally");
  const home = page.url();
  await checkGameReplay(t, traffic, { staff: true }, capture);
  await page.goto(home);
  await openJob(page, "prep");
  await button(page, "Opponent brief").click();
  // Under the drawing the film takes no focus.
  const toDo = page.getByText("What to do", { exact: true }).first();
  if (await toDo.isVisible()) {
    await toDo.click();
    await page
      .locator(".hone-clip__film[inert]")
      .waitFor({ state: "attached" });
    await page.getByText("What happened", { exact: true }).first().click();
  }
  // The bench shows one call at a time, and closing it keeps the call.
  await button(page, "Bench cues").click();
  const bench = page.getByRole("region", { name: "Bench cues", exact: true });
  const cues = bench.getByRole("radiogroup", { name: "Cues", exact: true });
  // The call is announced only when its live region outlasts the cue.
  const live = bench.locator("[aria-live]");
  await live.evaluate((node) => node.setAttribute("data-kept", ""));
  await cues.getByRole("radio", { name: /^2, / }).check({ force: true });
  await bench.getByText("Their inside pressure").waitFor({ state: "hidden" });
  assert.equal(await bench.locator("[aria-live][data-kept]").count(), 1);
  await cues.getByRole("radio", { name: /^1, / }).check({ force: true });
  await bench.getByText("Their inside pressure").waitFor();
  const visits = await page.evaluate(() => history.length);
  await button(page, "Close").click();
  // Closing is no new visit, so Back does not enter the bench again.
  assert.ok((await page.evaluate(() => history.length)) <= visits);
  await page.getByRole("button", { name: "Examples, Inside pressure" }).click();
  await page.getByText("How to counter", { exact: true }).waitFor();
  const choice = radio(page, "What to do");
  assert.equal(await choice.isChecked(), true);
  // The film and the drawn play stand in one place, one of them at a time.
  const film = page.locator('.hone-finding[data-side="film"]');
  await radio(page, "What happened").click();
  await film.waitFor();
  await choice.click();
  await film.waitFor({ state: "detached" });
  assert.equal(await choice.isChecked(), true);
  const last = page.locator(".hone-finding__strip button").last();
  await last.click();
  await page
    .locator('.hone-finding__strip button:last-child[aria-current="step"]')
    .waitFor();
  if (t.size[0] === "desktop") await capture(t, "counter");
  await page.getByRole("button", { name: /^Start drill/ }).click();
  await heading(page, "Catch in stride");
  assert.deepEqual(traffic.clips, []);
  await page.goto(home);
  await hubHeading(page, "Hone+");
  await checkDesk({ page, origin, output });
}

/** @param {Harness} t @param {Traffic} traffic */
export async function finalReview(t, traffic) {
  const { page } = t;
  // A new roster position must not hide the game they played as a skater.
  traffic.usual = "goalie";
  await gameOnNext(t);
  const review = page.getByRole("link", { name: /^Your game/ });
  await review.waitFor();
  assert.match((await review.textContent()) ?? "", /12:00 on ice/);
  assert.match((await review.textContent()) ?? "", /On-time entries, 1 of 2/);
  const replay = page.getByRole("link", { name: /^Watch replay/ });
  const href = await replay.getAttribute("href");
  assert.ok(href);
  const replayUrl = new URL(href, origin);
  assert.equal(replayUrl.searchParams.get("game"), gameId);
  assert.equal(replayUrl.searchParams.get("section"), "replays");
  assert.equal(replayUrl.searchParams.get("role"), "skater");
  assert.deepEqual(
    traffic.replays.filter((read) => read.kind === "movie"),
    [],
  );
  await replay.click();
  await heading(page, gameName);
  await checkAutoplay(page, 0);
  await replayFrame(page, "blue");
  assert.equal(traffic.replays[0]?.id, gameId);
  await gameOnNext(t);
  await review.click();
  await heading(page, "Reviews");
  assert.equal(new URL(page.url()).searchParams.get("role"), "skater");
  await unfold(page, "Numbers");
  await heading(page, "Video estimates");
  await heading(page, "Official stats");
  const overview = page
    .locator(".hone-frame__also details")
    .filter({ has: page.locator("summary span", { hasText: "Numbers" }) });
  const figures = overview.getByRole("heading", { level: 3 });
  assert.deepEqual(await figures.allTextContents(), [
    "Video estimates",
    "Official stats",
  ]);
  await capture(t, "review");
  await button(page, "Watch replay").click();
  await heading(page, gameName);
  await checkAutoplay(page, 0);
  await replayFrame(page, "blue");
  const ways = page.getByRole("navigation", { name: "Ways to watch" });
  assert.equal(
    await ways
      .getByRole("button", { name: "Skate line", exact: true })
      .getAttribute("aria-pressed"),
    "true",
  );
  const onIce = page.getByRole("region", { name: "Rink", exact: true });
  await onIce.waitFor();
  // The map is the region; its choices stand in the side pane, or under it.
  const through = page.getByRole("radiogroup", { name: "Step through" });
  const seen = through.getByRole("radio", { name: "Seen 50", exact: true });
  await seen.waitFor();
  const jersey = page.getByRole("button", {
    name: "Pick a jersey, now #24, blue",
    exact: true,
  });
  await jersey.waitFor();
  const line = ways.getByRole("button", { name: "Skate line", exact: true });
  await through.getByRole("radio", { name: /^On puck/ }).click();
  await button(page, "Next touch").click();
  const clock = page.getByRole("slider", { name: /^The whole game/ });
  assert.equal(await clock.getAttribute("aria-valuenow"), "116.4");
  await through.getByRole("radio", { name: /^Coaching/ }).click();
  await button(page, "Next coaching").click();
  await replayFrame(page, "green");
  assert.equal(await clock.getAttribute("aria-valuenow"), "117");
  // The play is asked first; its drill stands under the answer.
  await button(page, "Show the answer").click();
  await page.getByRole("button", { name: /^Catch in stride/ }).click();
  await heading(page, "Catch in stride");
  await button(page, "Back").click();
  await replayFrame(page, "green");
  await line.waitFor();
  assert.equal(await clock.getAttribute("aria-valuenow"), "117");
  await line.click();
  assert.equal(await line.getAttribute("aria-pressed"), "true");
  await jersey.waitFor();
  await page.locator(".hone-rink__step").scrollIntoViewIfNeeded();
  await capture(t, "stride-control");
  await button(page, "Back").click();
  await heading(page, "Reviews");
  assert.equal(traffic.writes.length, 0);
  await unfold(page, "Numbers");
  await button(page, "Report a wrong jersey").click();
  await page.getByRole("dialog", { name: "Wrong jersey?" }).waitFor();
  assert.equal(traffic.writes.length, 0);
  await button(page, "Hide plays").click();
  await page.getByText(/Nothing from\s*this game yet/).waitFor();
  assert.equal(
    await page.getByRole("heading", { name: "Video estimates" }).count(),
    0,
  );
  await unfold(page, "Numbers");
  await heading(page, "Official stats");
  const report = traffic.writes[0];
  assert.ok(report?.action === "dispute");
  assert.equal(report.game, "g-final");
  assert.equal(report.version, "a".repeat(24));
  assert.equal(await button(page, "Examples").count(), 0);
}

/** @param {Harness} t @param {Traffic} traffic */
export async function skatingReview(t, traffic) {
  const { page } = t;
  /** @type {string[]} */
  const duplicateKeys = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && msg.text().includes("same key"))
      duplicateKeys.push(msg.text());
  });
  const back = button(page, "Back");
  const scrimmages = page.locator('.hone-home [data-job="scrimmages"]');
  await scrimmages.locator("button.ui-strip__press").click();
  // Total ice, the shifts and their length.
  await scrimmages
    .getByText(/^\d+:\d\d on ice *$/)
    .first()
    .waitFor();
  await scrimmages.getByText(/^\d+ shifts?$/).waitFor();
  await scrimmages.getByText(/^\d+:\d\d a shift$/).waitFor();
  assert.equal(await page.locator(".hone-skate-film").count(), 0);
  await capture(t, "skating-home");
  await openDoor(page, "Reviews");
  await unfold(page, "Skating");
  await page
    .getByText(/toward the middle on 3 shifts across 3 scrimmages/)
    .waitFor();
  await page.getByRole("img", { name: /#85, Cut inside/ }).waitFor();
  await heading(page, "Compare shifts");
  const positioning = page.getByRole("region", { name: "Your positioning" });
  const chooseExample = positioning.getByRole("combobox");
  await positioning.getByText("6 examples").waitFor();
  await positioning.getByText(/on 3 shifts across 3 scrimmages/).waitFor();
  const overview = page.url();
  await capture(t, "skating-overall");
  const reads = button(page, "Choose a skating read");
  await reads.click();
  await page
    .getByRole("menuitem", { name: "Creating width, 3 shifts" })
    .click();
  await page.getByRole("img", { name: /#85, Moved wide/ }).waitFor();
  const wide = page.url();
  assert.equal(new URL(wide).searchParams.get("move"), "wide");
  await page.goBack();
  await page.getByRole("img", { name: /#85, Cut inside/ }).waitFor();
  assert.equal(page.url(), overview);
  await page.goForward();
  await page.getByRole("img", { name: /#85, Moved wide/ }).waitFor();
  assert.equal(page.url(), wide);
  await button(page, "Watch 0:05").waitFor();
  await page.getByText(/out toward the boards on 3 shifts across/).waitFor();
  const game = page
    .getByRole("group", { name: "Game", exact: true })
    .getByRole("button", { name: /Jan 12/ });
  await game.click();
  await unfold(page, "Skating");
  await heading(page, "Shifts");
  const teamNotes = page.getByRole("region", { name: "Team positioning" });
  await positioning.getByText("2 examples").waitFor();
  // The team's notes are read behind "Reviews", not on a player's own.
  assert.equal(await teamNotes.count(), 0);
  await chooseExample.click();
  await page.getByRole("option", { name: /0:15, Inside support/ }).click();
  await positioning.getByText(/lined up diagonally/).waitFor();
  await capture(t, "skating-date");
  await reads.click();
  await page
    .getByRole("menuitem", { name: "Creating width, 1 shift", exact: true })
    .click();
  await page.getByRole("img", { name: /#85, Moved wide/ }).waitFor();
  const selected = new URL(page.url());
  assert.equal(selected.searchParams.get("game"), `scrimmage-${dates[0]}`);
  assert.equal(selected.searchParams.get("move"), "wide");
  assert.match(selected.searchParams.get("spacing") ?? "", /^[a-f0-9]{16}$/);
  await page.reload();
  await unfold(page, "Skating");
  await heading(page, "Shifts");
  await page.getByRole("img", { name: /#85, Moved wide/ }).waitFor();
  assert.equal(page.url(), selected.href);
  assert.deepEqual(traffic.replays, []);
  await button(page, "Watch 0:05").click();
  await checkAutoplay(page, 5.2);
  assert.ok(traffic.replays.every((e) => e.id === `scrimmage-${dates[0]}`));
  await back.click();
  await heading(page, "Shifts");
  await page.getByRole("img", { name: /#85, Moved wide/ }).waitFor();
  const watch = positioning.getByRole("button", {
    name: /Watch 0:15, Inside support/,
  });
  await watch.click();
  await checkAutoplay(page, 15.2);
  await back.click();
  await watch.waitFor();
  await button(page, "Low outlet").click();
  await heading(page, "Low outlet");
  await back.click();
  await watch.waitFor();
  await button(page, "Reviews").click();
  await heading(page, "Reviews");
  await page.getByText(asSaid("The defender closes on the wall.")).waitFor();
  await unfold(page, "Team positioning");
  await teamNotes.getByText("3 examples").waitFor();
  await teamNotes.getByRole("combobox").click();
  await page
    .getByRole("option", { name: /2:30, Pressure at the boards/ })
    .click();
  await teamNotes.getByText(/beside the bench/).waitFor();
  assert.equal(await positioning.count(), 0);
  await capture(t, "skating-team");
  await button(page, "Skaters and goals").click();
  const scrim = scrimmagePage(page);
  await scrim.date.waitFor();
  assert.equal(await scrim.jersey(), "");
  await back.click();
  await heading(page, "Reviews");
  await back.click();
  await unfold(page, "Skating");
  await heading(page, "Shifts");
  // A date is a tab of the one page, not a visit: "All dates" leads back to all.
  await page
    .getByRole("group", { name: "Game", exact: true })
    .getByRole("button", { name: "All dates", exact: true })
    .click();
  await unfold(page, "Skating");
  await heading(page, "Compare shifts");
  await positioning.getByText("6 examples").waitFor();
  await back.click();
  await visitHone(page, "Coaching");
  await positioning.getByText("6 examples").waitFor();
  await positioning.getByRole("img", { name: /#85 and teammate/ }).waitFor();
  await chooseExample.click();
  await page.getByRole("option", { name: /Jan 12.*Inside support/ }).click();
  await page.getByText("OnIce, Low outlet").waitFor();
  await page
    .getByText(/^TrainAway, /)
    .first()
    .waitFor();
  await capture(t, "coaching-positioning");
  await watch.click();
  await checkAutoplay(page, 15.2);
  await back.click();
  await watch.waitFor();
  // Where there is only film, the recordings go by the team's name.
  await page
    .getByRole("group", { name: "Review", exact: true })
    .getByRole("button", { name: "Ice Owls", exact: true })
    .click();
  const footage = page.getByRole("combobox", { name: "Footage", exact: true });
  await footage.selectOption(`scrimmage-${dates[2]}`);
  await teamNotes.getByText("3 examples").waitFor();
  assert.equal(await positioning.count(), 0);
  await visitHone(page, "Reviews");
  await game.click();
  await heading(page, "Reviews");
  await unfold(page, "Skating");
  await button(page, "Report a wrong jersey").click();
  await button(page, "Hide plays").click();
  await page.locator(".hone-skate-line").waitFor({ state: "detached" });
  assert.equal(await positioning.count(), 0);
  assert.equal(traffic.writes[0]?.action, "dispute");
  assert.deepEqual(duplicateKeys, []);
  assert.deepEqual(t.errors, []);
}
