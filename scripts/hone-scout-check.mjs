// @ts-check

import assert from "node:assert/strict";
import { keyOf } from "../src/team/coaching/report-key.ts";
import topics from "../src/team/coaching/topics.json" with { type: "json" };
import { openDoor } from "./hone-menu.mjs";

/** @typedef {import("./hone-browser-fixture.mjs").Harness} Harness */
/** @typedef {import("./hone-browser-fixture.mjs").Traffic} Traffic */
/** @typedef {import("./hone-browser-fixture.mjs").Scenario} Scenario */

/** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
export async function checkScouting(t, traffic, { staff, tier, scouting }) {
  assert.ok(staff && tier === "plus" && scouting);
  const { page } = t;
  /** @param {string | RegExp} name */
  const button = (name) => page.getByRole("button", { name, exact: true });
  /** @param {string} name */
  const radio = (name) => page.getByRole("radio", { name, exact: true });
  /** @param {string} name */
  const heading = (name) =>
    page.getByRole("heading", { name, exact: true }).waitFor();
  const game = page.getByRole("combobox", { name: "Game", exact: true });
  const figures = page.locator(".game-figures dd");
  const direct = button("Head to head · Ice Owls");
  const watch = button("Watch 2:44 · Inside pressure · Northshore");
  const deep = new URL(page.url());

  await openDoor(page, "Scouting");
  await button("Scouting report").click();
  await heading("Scouting report");
  await heading("How to counter");
  await heading("By game");
  assert.equal(await game.locator("option:checked").textContent(), "All games");
  assert.deepEqual(await figures.allTextContents(), ["2", "6", "1"]);
  await button(/^Inside pressure.*3 of 5.*2 games.*1 unclear/).waitFor();
  assert.equal(await watch.textContent(), "Watch 2:44");

  // The date row follows the expanded decision, including a real zero.
  await button(/^Wide entries.*3 of 6/).click();
  await page
    .getByRole("list", { name: "By game" })
    .getByRole("button", { name: /vs Ice Owls.*0 of 3/ })
    .click();
  assert.equal(await game.inputValue(), "scouting-game");
  assert.deepEqual(await figures.allTextContents(), ["1", "5", "1"]);
  await direct.waitFor();
  const zero = page.getByRole("region", {
    name: /^Wide entries.*0 of 3.*2 unclear/,
  });
  await zero.getByText("No matching plays in this game.").waitFor();
  assert.equal(await zero.getByText(topics.scout1.observed).count(), 0);
  assert.equal(await zero.getByText(topics.scout1.action).count(), 0);
  assert.deepEqual(await zero.getByRole("button").allTextContents(), [
    "History and examples",
  ]);

  await button(/^Inside pressure.*1 of 2/).click();
  await watch.waitFor();
  const report = new URL(page.url());
  assert.equal(report.searchParams.get("section"), "scouting");
  assert.equal(report.searchParams.get("game"), "scouting-game");
  assert.ok(report.searchParams.get("detail")?.startsWith(keyOf("hogs")));
  await button("History and examples · Inside pressure · Northshore").click();
  await heading("Teaching example");
  const film = new URL(page.url());
  assert.equal(film.searchParams.get("section"), "film");
  assert.equal(film.searchParams.get("game"), "scouting-game");
  assert.ok(film.searchParams.get("subject")?.startsWith("scout-"));
  assert.doesNotMatch(film.href, /hogs|clip|watch/i);
  await page.reload();
  await heading("Teaching example");
  assert.equal(await button("Counter").getAttribute("aria-pressed"), "true");
  assert.equal(
    await page.locator(".hr-finding .hr-count").textContent(),
    "1 of 2",
  );
  await button("Back").click();
  await watch.waitFor();
  assert.equal(page.url(), report.href);

  // A late row has separate skater and goalie setups for the same play.
  const post = button(/^Near-post looks.*1 of 3/);
  await post.click();
  await heading("Goalie");
  assert.ok(
    await page
      .locator(".hone-review")
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    `Expanded goalie counter overflows at ${t.size[1]}px`,
  );
  await button(/^Post to angle/).click();
  await heading("Post to angle");
  assert.equal(await radio("Trio").isChecked(), true);
  await button("Back").click();
  await heading("Scouting report");
  assert.equal(await game.inputValue(), "scouting-game");
  assert.equal(await post.getAttribute("aria-expanded"), "true");

  await game.selectOption("old");
  await button(/^Wide entries.*3 of 3/).click();
  await page.getByText(topics.scout1.observed).waitFor();
  assert.deepEqual(await figures.allTextContents(), ["1", "6", "0"]);
  assert.equal(await direct.count(), 0);
  await button(/^Inside pressure.*2 of 3/).click();
  assert.equal(await watch.count(), 0);

  // The last option in a Discord menu should be immediately visible, with
  // no request for the first play or the other opponent on that recording.
  deep.searchParams.set("section", "scouting");
  deep.searchParams.set("detail", `${keyOf("hogs")}.scout3`);
  deep.searchParams.set("game", "scouting-game");
  await page.goto(deep.href);
  await heading("Scouting report");
  await post.waitFor();
  assert.equal(await post.getAttribute("aria-expanded"), "true");
  assert.equal(
    await post.evaluate((el) => el.closest("li")?.matches(":first-child")),
    true,
  );
  assert.equal(await game.inputValue(), "scouting-game");
  await post.press("ArrowDown");
  const first = button(/^Inside pressure.*1 of 2/);
  assert.ok(await first.evaluate((el) => el === document.activeElement));
  await first.press("Enter");
  await watch.waitFor();
  await direct.click();
  await heading("Head to head");
  await page.getByText("No team observations for this matchup.").waitFor();
  assert.equal(await game.inputValue(), "scouting-game");
  await button("Back").click();
  await watch.waitFor();
  deep.searchParams.set("detail", `${keyOf("unknown")}.scout3`);
  await page.goto(deep.href);
  await page
    .getByText("Scouting report unavailable", { exact: true })
    .waitFor();
  assert.equal(await first.count(), 0);
  assert.deepEqual(traffic.clips, []);
  assert.deepEqual(
    traffic.replays.filter((read) => read.kind === "movie"),
    [],
  );
  assert.deepEqual(traffic.writes, []);
  assert.deepEqual(t.errors, []);
}
