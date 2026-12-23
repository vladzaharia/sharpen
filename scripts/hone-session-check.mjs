// @ts-check

import assert from "node:assert/strict";
import { hubHeading, visitHone } from "./hone-menu.mjs";

/** @typedef {import("./hone-browser-fixture.mjs").Harness} Harness */
/** @typedef {import("./hone-browser-fixture.mjs").Traffic} Traffic */
/** @typedef {import("./hone-browser-fixture.mjs").Scenario} Scenario */

// Exercise the solo and goalie setups from src/training/sessions.ts.
const basics = /** @type {const} */ ({
  filter: "Basics",
  count: 8,
  title: "Basics at the boards",
  group: "1 skater",
  drills: [
    "Three-point handles",
    "Flat pass through a gate",
    "Wall pass and cushion",
  ],
});
const goalie = /** @type {const} */ ({
  filter: "Goalie",
  count: 21,
  title: "Goalie and two skaters",
  group: "1 goalie + 2 skaters",
  drills: ["Post to angle", "Shuffle and set", "Across and set"],
});

/** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
export async function checkSessions({ page }, traffic, { staff, tier }) {
  /** @param {string} name */
  const button = (name) => page.getByRole("button", { name, exact: true });
  /** @param {string} name */
  const radio = (name) => page.getByRole("radio", { name, exact: true });
  /** @param {string} name @param {number} [level] */
  const heading = (name, level = 1) =>
    page.getByRole("heading", { name, level, exact: true }).waitFor();
  /** @param {string} name */
  const rows = (name) =>
    page.getByRole("list", { name, exact: true }).getByRole("button");

  const paired = staff || tier === "plus";
  const hero = await page
    .locator(".hone-feature h2, .hone-today h2")
    .textContent();
  assert.ok(hero);
  await button("Open drill").click();
  await heading(hero);
  assert.equal(await radio(paired ? "Pair" : "Solo").isChecked(), true);
  await button("Back").click();

  if (tier === "plus")
    await visitHone(page, staff ? "OnIce practice" : "OnIce Training");
  else await heading("Sessions", 2);
  const pick = paired ? "Give and go" : basics.title;
  await button(pick).click();
  await heading(pick);
  await button("Back").click();
  if (tier !== "plus") await button("View all 34").click();
  await heading(staff ? "OnIce practice" : "OnIce Training");
  await heading("34 sessions", 2);
  assert.equal(await rows("Sessions").count(), 34);
  const more = button("Filters");
  if (await more.isVisible()) await more.click();
  const show = page.getByRole("combobox", { name: "Group", exact: true });
  await show.click();
  const choices = page.getByRole("region", { name: "Group choices" });
  await choices.getByRole("option", { name: "Trio" }).waitFor();
  assert.deepEqual(await choices.getByRole("option").allTextContents(), [
    "Any size",
    "Solo",
    "Pair",
    "Trio",
  ]);
  await choices.getByRole("option", { name: "Any size", exact: true }).click();
  const { filter, title, group, drills, count } = staff ? goalie : basics;
  if (staff) await visitHone(page, "Goalie practice");
  else await button(filter).click();
  await heading(`${count} sessions`, 2);
  assert.equal(await rows("Sessions").count(), count);
  await button(title).click();
  await heading(title);
  await button("Edit plan").waitFor();
  assert.deepEqual(await rows("Drills").allTextContents(), drills);

  await button(staff ? "Run practice" : "Start session").click();
  await heading(drills[0]);
  await page
    .getByRole("progressbar", { name: `Drill 1 of 3 · ${group}`, exact: true })
    .waitFor();
  await page.getByText(`Next · ${drills[1]}`, { exact: true }).waitFor();
  await button(staff ? "Next drill" : "Complete drill").click();
  await heading(drills[1]);
  await page
    .getByRole("progressbar", { name: `Drill 2 of 3 · ${group}`, exact: true })
    .waitFor();
  await button("Back").click();
  await page
    .getByRole("dialog", { name: staff ? "End practice?" : "End session?" })
    .getByRole("button", {
      name: staff ? "End practice" : "Leave without logging",
    })
    .click();
  await heading(title);
  await button("Back").click();
  await heading(staff ? "Goalie practice" : "OnIce Training");
  if (!staff)
    assert.equal(await button(filter).getAttribute("aria-pressed"), "true");
  await button("Back").click();
  if (tier === "plus") await hubHeading(page, "Hone+");
  else await heading("Sessions", 2);
  assert.deepEqual(
    traffic.writes,
    [],
    "Leaving a preset must not save, share or log it",
  );
}
