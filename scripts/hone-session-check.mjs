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
  /** @param {string | RegExp} name */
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
  /** A block of the home's stack, opened if it is shut. @param {string} job */
  const block = async (job) => {
    const found = page.locator(`.ui-stack__block[data-job="${job}"]`);
    const shut = found.locator('button.ui-strip__press[aria-expanded="false"]');
    await found.waitFor();
    if (await shut.count()) await shut.click();
    return found;
  };
  const drill = await block("drill");
  const hero = await drill.locator(".ui-strip__name").textContent();
  assert.ok(hero);
  await drill.getByRole("button", { name: "Start drill", exact: true }).click();
  await heading(hero);
  assert.equal(await radio(paired ? "Pair" : "Solo").isChecked(), true);
  await button("Back").click();

  if (tier === "plus")
    await visitHone(page, staff ? "OnIce practice" : "OnIce Training");
  else await block("sessions");
  const pick = paired ? "Give and go" : basics.title;
  // A row of the list is named by its whole line; one on the home, by its title.
  if (tier === "plus") await button(new RegExp(`^${pick} `)).click();
  else await button(pick).click();
  await heading(pick);
  await button("Back").click();
  if (tier !== "plus") {
    await block("sessions");
    await button("View all 34").click();
  }
  await heading(staff ? "OnIce practice" : "OnIce Training");
  await heading("34 sessions", 2);
  // The first session stands over the list, with its own way in.
  await button("See drills").waitFor();
  assert.equal(await rows("Sessions").count(), 33);
  await button("Filters").click();
  const filters = page.getByRole("dialog", { name: "Filters" });
  const groups = filters.getByRole("group", { name: "Group", exact: true });
  await groups.waitFor();
  assert.deepEqual(await groups.getByRole("button").allTextContents(), [
    "Any",
    "Solo",
    "Pair",
    "Trio",
  ]);
  await groups.getByRole("button", { name: "Any", exact: true }).click();
  await button("Show 34 sessions").click();
  const { filter, title, group, drills, count } = staff ? goalie : basics;
  if (staff) await visitHone(page, "Goalie practice");
  else await button(filter).click();
  await heading(`${count} sessions`, 2);
  // A filter lists every session; a page of its own leads with the first.
  assert.equal(await rows("Sessions").count(), count - (staff ? 1 : 0));
  const row = button(new RegExp(`^${title} `));
  if (await row.count()) await row.click();
  else await button("See drills").click();
  await heading(title);
  await button("Edit plan").waitFor();
  assert.deepEqual(
    await rows("Drills").evaluateAll((all) =>
      all.map((drill) =>
        drill.getAttribute("aria-label")?.replace(/, \d+ min$/, ""),
      ),
    ),
    drills,
  );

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
  else await block("sessions");
  assert.deepEqual(
    traffic.writes,
    [],
    "Leaving a preset must not save, share or log it",
  );
}
