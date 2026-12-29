// @ts-check

import assert from "node:assert/strict";
import { hubHeading, visitHone } from "./hone-menu.mjs";
import { asSaid } from "./said.mjs";

/** @typedef {import("./hone-browser-fixture.mjs").Harness} Harness */
/** @typedef {import("./hone-browser-fixture.mjs").Traffic} Traffic */
/** @typedef {import("./hone-browser-fixture.mjs").Scenario} Scenario */

// Exercise the solo and goalie setups from src/training/sessions.ts.
const basics = /** @type {const} */ ({
  filter: "Basics",
  count: 8,
  title: "Basics at the boards",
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
  drills: ["Post to angle", "Shuffle and set", "Across and set"],
});

/** What a plan says of itself: a page's title, or a line of its sheet with Hone+.
 * @param {import("playwright").Page} page @param {RegExp} name */
const said = (page, name) =>
  page
    .getByRole("heading", { name })
    .or(page.getByText(name))
    .filter({ visible: true })
    .first()
    .waitFor();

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
  const leave = async () => {
    await button("End session").click();
    await page
      .getByRole("dialog", { name: "End session?" })
      .getByRole("button", {
        name: staff ? "End session" : "Leave without logging",
      })
      .click();
  };
  // With Hone+ the Overview holds the one drill; without it, the home's
  // stack does, with other drills under it.
  const startDrill = async () =>
    tier === "plus"
      ? page.locator(".hone-overview")
      : await block("drill");
  // Start runs the drill at once, and the way out leads back to the home.
  await (await startDrill())
    .getByRole("button", { name: /^Start drill/ })
    .click();
  await heading("Drill 1 of 1");
  await leave();
  await (await startDrill())
    .getByRole("button", { name: /^Start drill/ })
    .waitFor();
  if (tier !== "plus") {
    // A drill under it opens its page, where the group is chosen.
    await rows("More drills").first().click();
    await button("Back").waitFor();
    assert.equal(await radio(paired ? "Pair" : "Solo").isChecked(), true);
    await button("Back").click();
  }
  // Rally without Hone+ is here for that page alone.
  if (staff && tier !== "plus") {
    assert.deepEqual(traffic.writes, []);
    return;
  }

  if (tier === "plus") await visitHone(page, "OnIce Training");
  else await block("sessions");
  const pick = paired ? "Give and go" : basics.title;
  // A row of the list is named by its whole line; one on the home, by its title.
  if (tier === "plus") {
    // The session that leads the library stands over the list, not in it.
    await button("See drills").waitFor();
    const row = button(new RegExp(`^${pick}(?: |$)`));
    await ((await row.count()) ? row : button("See drills")).click();
  } else await button(pick).click();
  await heading(pick);
  await button("Back").click();
  if (tier !== "plus") {
    await block("sessions");
    await button("View all 34").click();
  }
  await heading("OnIce Training");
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
  const { filter, title, drills, count } = staff ? goalie : basics;
  if (staff) {
    await visitHone(page, "OnIce Training");
    await button(filter).click();
  } else await button(filter).click();
  await heading(`${count} sessions`, 2);
  // A filter lists every session; a page of its own leads with the first.
  assert.equal(await rows("Sessions").count(), count - (staff ? 1 : 0));
  const row = button(new RegExp(`^${title}(?: |$)`));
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

  await button("Start session").click();
  await heading("Drill 1 of 3");
  await page.getByText(drills[0], { exact: true }).first().waitFor();
  await button("Next").click();
  await heading("Drill 2 of 3");
  await page.getByText(drills[1], { exact: true }).first().waitFor();
  await leave();
  await heading(title);
  await button("Back").click();
  await heading("OnIce Training");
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

/** The plan from nothing to a session two people see, and what the tab does
 * when the one who shares takes it back. */
/** @param {(t: Harness, name: string) => Promise<void>} capture */
export function checkSharing(capture) {
  /** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
  return async function sharing(t, traffic, { staff }) {
    const { page } = t;
    /** @param {string} name */
    const button = (name) => page.getByRole("button", { name, exact: true });
    /** @param {string} name */
    const dialog = (name) => page.getByRole("dialog", { name, exact: true });
    /** A pane beside the plan where there is room. @param {string} name */
    const task = (name) =>
      dialog(name).or(page.getByRole("region", { name, exact: true }));
    /** @param {string | RegExp} name */
    const title = (name) =>
      page.getByRole("heading", { name, level: 1 }).waitFor();
    const run = "Start session";
    const plan = new URL(page.url());
    plan.searchParams.set("section", "plan");
    await page.goto(plan.href);
    await said(page, /^No drills ?yet$/);
    // Beside the plan where there is a pane, a sheet over it where not.
    await page.waitForFunction(() =>
      [...document.querySelectorAll("button")].some((b) =>
        /^Build a plan$/.test(b.textContent ?? ""),
      ),
    );
    if (!(await page.getByRole("spinbutton", { name: "Minutes" }).count()))
      await button("Build a plan").click();
    await page.getByRole("spinbutton", { name: "Minutes" }).fill("30");
    await page.getByRole("radio", { name: "Pair", exact: true }).click();
    const slots = ["Skater 1", "Skater 2"].map((name) =>
      page.getByRole("combobox", { name, exact: true }),
    );
    // Names go in order: the second hook waits for the first.
    assert.equal(await slots[1].isDisabled(), true);
    await slots[0].selectOption({ index: 1 });
    await button("Build a plan").click();
    await said(page, /^\d+( of ?30)? min$/);

    const drills = page
      .getByRole("list", { name: "Session plan", exact: true })
      .getByRole("button", { name: /, \d+ min$/ });
    const names = () =>
      drills.evaluateAll((all) =>
        all.map((b) => b.getAttribute("aria-label")?.replace(/, \d+ min$/, "")),
      );
    const before = await names();
    assert.ok(before.length > 1);
    await button(`Actions for ${before.at(-1)}`).click();
    await page.getByRole("menuitem", { name: "Move up" }).click();
    const after = [...before];
    after.splice(-2, 2, before.at(-1), before.at(-2));
    // The task closes first, then the plan takes the order.
    await drills
      .last()
      .and(page.getByRole("button", { name: `${before.at(-2)}, ` }))
      .waitFor();
    assert.deepEqual(await names(), after);

    await button("Share plan").click();
    const share = task("Share plan");
    const send = share.getByRole("button", { name: "Share plan" });
    // Nothing is said before the press, then the empty hook has the focus.
    assert.equal(await share.getByRole("alert").count(), 0);
    await send.click();
    await share.getByText(asSaid("Name every player to share.")).waitFor();
    await share
      .getByRole("combobox", { name: "Skater 2" })
      .selectOption({ index: 1 });
    // What is shared is what is saved, with one press.
    await send.click();
    await share.getByRole("button", { name: "Stop sharing" }).waitFor();
    await capture(t, `${staff ? "rally" : "stride"}-shared`);
    await share.getByRole("button", { name: "Close", exact: true }).click();

    await button("Shared plans").click();
    await said(page, /^Shared ?plans$/);
    await button("Copy to plan").click();
    const replace = dialog("Replace your plan?");
    const copied = page.waitForRequest(
      (r) => r.method() === "POST" && r.postDataJSON().change?.op === "copy",
    );
    await replace.getByRole("button", { name: "Copy to plan" }).click();
    await said(page, /^\d+( of ?30)? min$/);

    await button("Shared plans").click();
    // The plan beside the shared one has a start of its own.
    await (staff ? page.getByRole("article") : task("Shared plans"))
      .getByRole("button", { name: run, exact: true })
      .click();
    await title(/^Drill 1 of/);
    // Another tab takes the session back while this one runs it.
    const last = (await copied).postDataJSON();
    const status = await page.evaluate(
      async ({ url, csrf, body }) => {
        const answer = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json", "x-csrf-token": csrf },
          body: JSON.stringify(body),
        });
        return answer.status;
      },
      {
        url: (await copied).url(),
        csrf: (await copied).headers()["x-csrf-token"] ?? "",
        body: {
          ...last,
          requestId: crypto.randomUUID(),
          revision: last.revision + 1,
          change: { op: "unshare", id: "mine" },
        },
      },
    );
    assert.equal(status, 200);
    // The session under way is still there to be finished.
    await page.reload();
    await title(/^Drill 1 of/);
    await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
    await capture(t, `${staff ? "rally" : "stride"}-session-stays`);
    // A read that does not come leaves the session on the screen.
    const reads = /\/api\/(gameday|player)\/hone\?/;
    await page.route(reads, (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ status: 503, json: { error: "Try again later." } })
        : route.fallback(),
    );
    const failed = page.waitForResponse((r) => r.status() === 503);
    await page.evaluate(() =>
      window.dispatchEvent(new Event("visibilitychange")),
    );
    await (await failed).finished();
    await page.evaluate(
      () =>
        new Promise((done) => requestAnimationFrame(() => setTimeout(done))),
    );
    await title(/^Drill 1 of/);
    await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
    await page.unroute(reads);
    assert.deepEqual(
      traffic.writes.map((w) => w.action === "practice" && w.change.op),
      ["build", "edit", "edit", "share", "copy", "unshare"],
    );
    assert.deepEqual(t.errors, []);
  };
}

/** The plan from nothing to a logged session with the keyboard alone, with motion reduced. */
/** @param {(t: Harness, name: string) => Promise<void>} capture */
export function checkKeyboard(capture) {
  /** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
  return async function keyboard(t, traffic, { staff }) {
    const { page } = t;
    /** @param {string | RegExp} name */
    const button = (name) => page.getByRole("button", { name, exact: true });
    /** @param {string | RegExp} name */
    const title = (name) =>
      page.getByRole("heading", { name, level: 1 }).waitFor();
    /** Tabs until `target` holds the focus, as a person would. */
    const reach = async (
      /** @type {import("playwright").Locator} */ target,
    ) => {
      await target.waitFor();
      for (let presses = 0; presses < 120; presses++) {
        if (await target.evaluate((el) => el === document.activeElement))
          return;
        await page.keyboard.press("Tab");
      }
      assert.fail(`Tab never reaches ${target}`);
    };
    const press = async (
      /** @type {import("playwright").Locator} */ target,
      key = "Enter",
    ) => {
      await reach(target);
      await page.keyboard.press(key);
    };
    const plan = new URL(page.url());
    plan.searchParams.set("section", "plan");
    await page.goto(plan.href);
    await said(page, /^No drills ?yet$/);
    await page.waitForFunction(() =>
      [...document.querySelectorAll("button")].some((b) =>
        /^Build a plan$/.test(b.textContent ?? ""),
      ),
    );
    if (!(await page.getByRole("spinbutton", { name: "Minutes" }).count()))
      await press(button("Build a plan"));
    const minutes = page.getByRole("spinbutton", { name: "Minutes" });
    await reach(minutes);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("30");
    // The arrows choose within the group.
    const solo = page.getByRole("radio", { name: "Solo", exact: true });
    const pair = page.getByRole("radio", { name: "Pair", exact: true });
    const group = page.getByRole("radio", { checked: true }).first();
    await reach(group);
    for (let i = 0; i < 4 && !(await pair.isChecked()); i++)
      await page.keyboard.press("ArrowRight");
    assert.equal(await pair.isChecked(), true);
    assert.equal(await solo.isChecked(), false);
    const first = page.getByRole("combobox", { name: "Skater 1", exact: true });
    await reach(first);
    // Typing a name picks it without opening the list.
    const name = await first.locator("option").nth(1).textContent();
    await page.keyboard.type((name ?? "").slice(0, 3));
    assert.notEqual(await first.inputValue(), "");
    await press(button("Build a plan"));
    await said(page, /^\d+( of ?30)? min$/);

    const drills = page
      .getByRole("list", { name: "Session plan", exact: true })
      .getByRole("button", { name: /, \d+ min$/ });
    const names = () =>
      drills.evaluateAll((all) =>
        all.map((b) => b.getAttribute("aria-label")?.replace(/, \d+ min$/, "")),
      );
    const before = await names();
    assert.ok(before.length > 1);
    await press(button(`Actions for ${before.at(-1)}`));
    // In a menu the arrows choose and Tab leaves, so the focus must be in it first.
    const up = page.getByRole("menuitem", { name: "Move up" });
    await page.locator("[role=menu] :focus, [role=menu]:focus").waitFor();
    const chosen = up.and(page.locator(":focus"));
    for (let i = 0; i < 12 && !(await chosen.count()); i++)
      await page.keyboard.press("ArrowDown");
    await chosen.waitFor();
    await page.keyboard.press("Enter");
    const after = [...before];
    after.splice(-2, 2, before.at(-1), before.at(-2));
    // The list takes the new order when the save answers.
    await page.waitForFunction(
      (first) =>
        document
          .querySelector(
            '[aria-label="Session plan"] li:last-child button[aria-label$=" min"]',
          )
          ?.getAttribute("aria-label")
          ?.startsWith(first ?? "-"),
      after.at(-1),
    );
    assert.deepEqual(await names(), after);
    await capture(t, `${staff ? "rally" : "stride"}-keyboard-plan`);

    await press(button("Start session"));
    await title(/^Drill 1 of/);
    // Only a drill that was skated for half its time is one to log.
    await t.context.clock.fastForward("05:00");
    await press(button("Next"));
    await title(/^Drill 2 of/);
    assert.deepEqual(
      await page.evaluate(() =>
        document
          .getAnimations()
          .filter(
            (a) =>
              a.playState === "running" &&
              Number(a.effect?.getComputedTiming().duration) > 100,
          )
          .map((a) => String(/** @type {any} */ (a).animationName ?? a.id)),
      ),
      [],
      "Nothing runs on by itself with motion reduced",
    );
    await capture(t, `${staff ? "rally" : "stride"}-keyboard-running`);
    await press(button("End session"));
    const asked = page.getByRole("dialog", {
      name: "End session?",
    });
    // The question opens on the answer that loses nothing, and Escape is that answer.
    const opened = async () => {
      await asked.getByRole("button", { name: "Keep going" }).waitFor();
      await page.waitForFunction(
        () => document.activeElement?.textContent === "Keep going",
      );
    };
    await opened();
    await page.keyboard.press("Escape");
    await asked.waitFor({ state: "hidden" });
    await press(button("End session"));
    // A Tab before the focus has moved in would be taken back, and Enter would answer "Keep going".
    await opened();
    await press(
      asked.getByRole("button", {
        name: staff ? "End session" : "Log what you did",
      }),
    );
    if (!staff) {
      await press(button("Log"));
      await page.getByText("1 time", { exact: true }).waitFor();
      await page
        .getByText("Staggered entry", { exact: true })
        .first()
        .waitFor();
      await capture(t, "stride-keyboard-log");
    } else await said(page, /^\d+( of ?30)? min$/);
    assert.deepEqual(
      traffic.writes.map((w) => w.action === "practice" && w.change.op),
      staff ? ["build", "edit"] : ["build", "edit", "complete"],
    );
    assert.deepEqual(t.errors, []);
  };
}
