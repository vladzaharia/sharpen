// @ts-check

import assert from "node:assert/strict";
import { keyOf } from "../src/team/coaching/report-key.ts";
import topics from "../src/team/coaching/topics.json" with { type: "json" };
import { openDoor } from "./hone-menu.mjs";
import { asSaid } from "./said.mjs";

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
  const heading = (name) =>
    page.getByRole("heading", { name, exact: true }).first().waitFor();
  const games = page.getByRole("group", { name: "Game", exact: true });
  const habits = page.getByRole("list", { name: "Habits", exact: true });
  /** @param {string} name */
  const habit = (name) =>
    habits.getByRole("button", { name: new RegExp(`^${name}`) });
  /** @param {string} name @param {string} seen */
  const lit = async (name, seen) => {
    await habits
      .getByRole("listitem")
      .filter({ has: page.locator('[aria-current="true"]') })
      .filter({ hasText: name })
      .filter({ hasText: seen })
      .waitFor();
    assert.equal(await habits.locator('[aria-current="true"]').count(), 1);
  };
  const watch = button(/^Watch /);
  /** @param {string} name */
  const tab = (name) =>
    page
      .getByRole("radiogroup", { name: "Scouting", exact: true })
      .getByRole("radio", { name, exact: true });
  const picked = () => new URL(page.url()).searchParams.get("game");
  const deep = new URL(page.url());

  await openDoor(page, "Scouting");
  await heading("Scouting");
  assert.equal(await tab("Brief").isChecked(), true);
  await tab("Habits").check({ force: true });
  assert.equal(
    await games
      .getByRole("button", { name: /^All dates/ })
      .getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(await habits.getByRole("button").count(), 6);
  await lit("Inside pressure", "3 of 5");
  assert.doesNotMatch(await habits.textContent(), /unclear|excluded/);
  await watch.waitFor();

  // The game rows follow the habit on the ice, a real zero included.
  await habit("Wide entries").click();
  await lit("Wide entries", "3 of 6");
  assert.equal(await watch.count(), 0);
  await page
    .getByRole("list", { name: "By game" })
    .locator("li", { hasText: "Against us" })
    .getByRole("button")
    .click();
  await lit("Wide entries", "0 of 3");
  assert.equal(picked(), "scouting-game");
  await page.getByText(asSaid("No matching plays in this game.")).waitFor();
  assert.equal(await page.getByText(topics.scout1.observed).count(), 0);
  assert.equal(await page.getByText(topics.scout1.action).count(), 0);
  assert.equal(await button(/^Practice from film/).count(), 0);
  await button("Examples, Wide entries").waitFor();

  await habit("Inside pressure").click();
  await lit("Inside pressure", "1 of 2");
  await watch.waitFor();
  const report = new URL(page.url());
  assert.equal(report.searchParams.get("section"), "scouting");
  assert.equal(report.searchParams.get("game"), "scouting-game");
  assert.ok(report.searchParams.get("detail")?.startsWith(keyOf("hogs")));
  await button("Examples, Inside pressure").click();
  await heading("Teaching example");
  const film = new URL(page.url());
  assert.equal(film.searchParams.get("section"), "film");
  assert.equal(film.searchParams.get("game"), "scouting-game");
  assert.ok(film.searchParams.get("subject")?.startsWith("scout-"));
  assert.doesNotMatch(film.href, /hogs|clip|watch/i);
  await page.reload();
  await heading("Teaching example");
  assert.equal(
    await page
      .getByRole("radio", { name: "What to do", exact: true })
      .isChecked(),
    true,
  );
  assert.equal(
    (await page.locator(".hone-finding__fact .hr-count").textContent())?.trim(),
    "1 of 2",
  );
  await button("Back").click();
  await watch.waitFor();
  assert.equal(page.url(), report.href);

  // One play has its own answer and its own drill for skaters and the goalie.
  await habit("Near-post looks").click();
  await lit("Near-post looks", "1 of 3");
  await page.getByRole("term").filter({ hasText: "Goalie" }).waitFor();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    `Scouting is wider than the screen at ${t.size[1]}px`,
  );
  await button("Goalie drill, Post to angle").click();
  await heading("Post to angle");
  assert.equal(
    await page.getByRole("radio", { name: "Trio", exact: true }).isChecked(),
    true,
  );
  await button("Back").click();
  await lit("Near-post looks", "1 of 3");
  assert.equal(picked(), "scouting-game");

  await games.getByRole("button").last().click();
  await habit("Wide entries").click();
  await lit("Wide entries", "3 of 3");
  await page.getByText(topics.scout1.observed).waitFor();
  assert.equal(picked(), "old");
  await habit("Inside pressure").click();
  await lit("Inside pressure", "2 of 3");
  assert.equal(await watch.count(), 0);

  // The last option in a Discord menu should be immediately visible, with
  // no request for the first play or the other opponent on that recording.
  deep.searchParams.set("section", "scouting");
  deep.searchParams.set("detail", `${keyOf("hogs")}.scout3`);
  deep.searchParams.set("game", "scouting-game");
  await page.goto(deep.href);
  await heading("Scouting");
  await lit("Near-post looks", "1 of 3");
  assert.match(
    (await habits.getByRole("button").first().textContent()) ?? "",
    /^Near-post looks/,
  );
  assert.equal(picked(), "scouting-game");
  await habit("Inside pressure").focus();
  await page.keyboard.press("Enter");
  await lit("Inside pressure", "1 of 2");
  await watch.waitFor();
  await tab("Lines").check({ force: true });
  await page.getByRole("heading", { name: "Lines", exact: true }).waitFor();
  assert.equal(picked(), "scouting-game");
  await tab("Habits").check({ force: true });
  await watch.waitFor();
  assert.equal(picked(), "scouting-game");
  await lit("Inside pressure", "1 of 2");
  deep.searchParams.set("detail", `${keyOf("unknown")}.scout3`);
  await page.goto(deep.href);
  await page
    .getByText("Scouting report unavailable", { exact: true })
    .waitFor();
  assert.equal(await habits.count(), 0);
  assert.deepEqual(traffic.clips, []);
  assert.deepEqual(
    traffic.replays.filter((read) => read.kind === "movie"),
    [],
  );
  assert.deepEqual(traffic.writes, []);
  assert.deepEqual(t.errors, []);
}

/** The team's figures, which the message's link lands on.
 * @param {Harness} t */
export async function checkTheirSkating(t) {
  const { page } = t;
  const link = new URL(page.url());
  link.searchParams.set("section", "scouting");
  link.searchParams.set("detail", `${keyOf("hogs")}.habits`);
  await page.goto(link.href);
  const section = page.locator(".hone-prep__how");
  await section.getByRole("columnheader").first().waitFor();
  assert.equal(await section.getByRole("columnheader").count(), 2);
  await page.waitForFunction(() => {
    const top = document
      .querySelector(".hone-prep__how")
      ?.getBoundingClientRect().top;
    return top !== undefined && top >= 0 && top < innerHeight / 2;
  });
  assert.equal(await page.locator(".hone-strength li").count(), 3);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    `How they play is wider than the screen at ${t.size[1]}px`,
  );
  assert.deepEqual(t.errors, []);
}
