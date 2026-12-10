import assert from "node:assert/strict";
import { assertToastClear } from "../browser-media.mjs";

/** Words a lineup panel never shows: a level, tier, rating, band, seat reason or score. Read from the lineup's own panels, never the page body. */
const hidden = /\b(levels?|tiers?|ratings?|bands?|reasons?|scores?)\b/i;
const lineupPanels = ".lineup-method, .player-panel";

/** Lineup and Wrap-up. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, now, lineupGame, alert, step, row } = h;
  // Lineup and After tabs.
  {
    const t = await open(size, (s) => {
      s.games = [
        lineupGame({
          alerts: [
            alert("a1", "late-out", {
              slot: "L1W1",
              personId: "p2",
              suggest: { slot: "L1W1", personId: "p7", revision: 3 },
            }),
            alert("a2", "late-in", { personId: "p3" }),
            alert("a3", "goalie-out", {
              personId: "p6",
              claimedBy: "Sam",
              claimedById: "dp2",
              claimedAt: now,
            }),
            alert("a4", "below-min"),
            alert("a5", "sheet-differs"),
          ],
        }),
      ];
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    await t.page.getByText("Late out · Sam Ortiz (Line 1)").waitFor();
    assert.deepEqual(
      await t.page.locator("[data-step] strong").allTextContents(),
      ["Lineup", "Roll call", "Wrap-up"],
    );
    await step(t, "lineup")
      .and(t.page.locator("[aria-current=step]"))
      .waitFor();
    await t.page.getByText("Late out · Sam Ortiz (Line 1)").waitFor();
    await t.page.getByText("Late in · Jo Park").waitFor();
    await t.page.getByText("Goalie out · Dana Cruz").waitFor();
    await t.page.getByText("Sam is on it").waitFor();
    await t.page.getByText("In 1 · need 8").waitFor();
    await t.page.getByText("Game sheet differs").waitFor();
    await noOverflow(t, "lineup");
    await shot(t, "lineup-alerts");
    // Someone else's claim never stops this Captain: the goalie alert keeps Dismiss.
    const goalie = t.page.locator(".alert-banner", { hasText: "Goalie out" });
    assert.equal(await goalie.getByRole("button").count(), 1);
    // The offer claims, then applies on the revision it was made for.
    const applied = t.answered((p) => p.action === "alert-apply");
    const apply = await t.written(
      () => t.page.getByRole("button", { name: /^Max Hill →/ }).click(),
      (p) => p.action === "alert-apply",
    );
    await applied;
    const claim = t.writes.find((p) => p.action === "alert-claim");
    assert.equal(claim?.alertId, "a1");
    assert.ok(
      t.writes.indexOf(claim) <
        t.writes.findIndex((p) => p.action === "alert-apply"),
    );
    assert.deepEqual(
      [apply.slot, apply.personId, apply.revision],
      ["L1W1", "p7", 3],
    );
    // Dealt with, it stays where it was until dismissed.
    await t.page
      .locator(".alert-banner")
      .first()
      .getByText("Dealt with")
      .waitFor();
    // Dismiss hides it here only; the list keeps its place.
    await t.page
      .locator(".alert-banner", { hasText: "Game sheet differs" })
      .getByRole("button", { name: "Dismiss" })
      .click();
    await t.page.getByText("Game sheet differs").waitFor({ state: "detached" });
    await shot(t, "lineup");
    // A move from the player sheet goes out on the revision the apply saved.
    await row(t, "Alex Wu").click();
    await t.page.getByRole("dialog", { name: "Alex Wu" }).waitFor();
    await noOverflow(t, "lineup sheet");
    await shot(t, "lineup-sheet");
    const moved = t.answered((p) => p.action === "roster-move");
    const swap = await t.written(
      () =>
        t.page
          .getByRole("dialog", { name: "Alex Wu" })
          .getByLabel("Slot")
          .selectOption("P1R"),
      (p) => p.action === "roster-move",
    );
    assert.deepEqual(
      [swap.from, swap.to, swap.expectedRevision],
      ["P1L", "P1R", 4],
    );
    await moved;
    await t.page
      .getByRole("dialog", { name: "Alex Wu" })
      .waitFor({ state: "detached" });
    // Two answers in a row: the second waits for the first's version.
    await row(t, "Riley Fox").click();
    const sheet = t.page.getByRole("dialog", { name: "Riley Fox" });
    await sheet.waitFor();
    const out = await t.written(
      () => sheet.getByRole("button", { name: "Out", exact: true }).click(),
      (p) => p.action === "availability-for",
    );
    assert.deepEqual([out.status, out.expectedVersion], ["out", null]);
    const back = await t.written(
      () => sheet.getByRole("button", { name: "In", exact: true }).click(),
      (p) => p.action === "availability-for" && p.status === "in",
    );
    assert.equal(back.expectedVersion, 0);
    await t.page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    assert.equal(
      t.server.games[0].answers.find((a) => a.personId === "p5")?.status,
      "in",
    );
    // Update goes out after everything before it, on the revision the two answers left (each moves it).
    await t.page.getByText("Saving…").waitFor({ state: "detached" });
    const update = await t.written(
      () => t.page.getByRole("button", { name: "Update lineup" }).click(),
      (p) => p.action === "roster-update",
    );
    assert.equal(update.expectedRevision, 7);
    await t.page.getByText("Lineup updated").waitFor();
    await assertToastClear(t.page, `lineup ${size[0]}`);
    // After: correct a mark, then choose the MVP.
    await step(t, "after").click();
    assert.match(t.page.url(), /tab=after/);
    // A receipt from the Lineup tab does not follow to After.
    await t.page.locator(".toast").waitFor({ state: "detached" });
    // The summary cells are apart and each holds its own text.
    const cells = await t.page.evaluate(() =>
      [...document.querySelectorAll(".filter-chips .segmented > .button")].map(
        (b) => {
          const r = b.getBoundingClientRect();
          return {
            left: r.left,
            right: r.right,
            fits: b.scrollWidth <= b.clientWidth,
          };
        },
      ),
    );
    assert.equal(cells.length, 4);
    cells.forEach((c, i) => {
      assert.ok(c.fits, `after ${size[0]}: summary cell ${i} overflows`);
      if (i)
        assert.ok(
          c.left - cells[i - 1].right >= 4,
          `after ${size[0]}: summary cells ${i - 1} and ${i} touch`,
        );
    });
    await t.page.getByRole("button", { name: "Choose MVP" }).first().waitFor();
    await noOverflow(t, "after");
    await shot(t, "after");
    await row(t, "Kim Lee").click();
    const here = await t.written(
      () =>
        t.page
          .getByRole("dialog", { name: "Kim Lee" })
          .getByRole("button", { name: "Here", exact: true })
          .click(),
      (p) => p.action === "attendance-mark",
    );
    assert.equal(here.status, "here");
    await t.page.keyboard.press("Escape");
    await t.page.getByRole("button", { name: "Choose MVP" }).first().click();
    const picker = t.page.getByRole("dialog", { name: "MVP" });
    // The candidates are the server's list, never a list the app builds.
    assert.deepEqual(
      await picker.locator(".work-option strong").allTextContents(),
      ["Kim Lee", "Sam Ortiz", "Jo Park", "Alex Wu", "Dana Cruz"],
    );
    await picker.getByText("Kim Lee").click();
    await shot(t, "after-mvp");
    const mvp = await t.written(
      () => picker.getByRole("button", { name: "Save MVP" }).click(),
      (p) => p.action === "mvp-set",
    );
    assert.deepEqual([mvp.personId, mvp.expectedVersion], ["p1", null]);
    await t.page.getByText("MVP Kim Lee").waitFor();
    await t.context.close();
  }
  // Lineup method: the control is the Captain's, switching redraws the draft, locks stay, the control never moves.
  {
    const base = lineupGame();
    const t = await open(size, (s) => {
      s.games = [
        lineupGame({
          roster: {
            ...base.roster,
            slots: base.roster.slots.map((x) =>
              x.slot === "L1W1" ? { ...x, locked: true } : x,
            ),
          },
        }),
      ];
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    const control = t.page.getByRole("group", { name: "Lineup method" });
    await control.waitFor();
    const smart = control.getByRole("button", { name: "SmartMatch" });
    const traditional = control.getByRole("button", { name: "Traditional" });
    assert.equal(await smart.getAttribute("aria-pressed"), "true");
    const info = t.page.getByRole("button", { name: "About lineup methods" });
    const place = async () => ({
      control: await control.boundingBox(),
      info: await info.boundingBox(),
    });
    const before = await place();
    const places = () =>
      t.page.evaluate(() =>
        [...document.querySelectorAll(".player-row")].map((r) => [
          r.closest(".player-section")?.querySelector("h3")?.textContent,
          r.querySelector("strong")?.textContent,
        ]),
      );
    const drafted = await places();
    // The popover holds exactly the two lines, and closes on Escape.
    await info.click();
    const popover = t.page.locator(".popover-popup");
    await popover.waitFor();
    assert.deepEqual(await popover.locator("p").allTextContents(), [
      "SmartMatch: spreads stronger and newer players across every line.",
      "Traditional: puts the strongest line first.",
    ]);
    await noOverflow(t, "lineup method info");
    await shot(t, "lineup-method-info");
    await t.page.keyboard.press("Escape");
    await popover.waitFor({ state: "detached" });
    // Keyboard: Tab to Traditional and press Enter.
    await traditional.focus();
    const sent = await t.written(
      () => t.page.keyboard.press("Enter"),
      (p) => p.action === "lineup-method",
    );
    assert.deepEqual(
      [sent.method, sent.gameId, sent.teamId],
      ["traditional", "g1", "t1"],
    );
    await t.page.waitForFunction(
      () => !document.querySelector(".lineup-method[data-queued]"),
    );
    await traditional.and(t.page.locator("[aria-pressed=true]")).waitFor();
    const after = await places();
    assert.notDeepEqual(
      after,
      drafted,
      `method ${size[0]}: draft did not redraw`,
    );
    // A published lineup keeps what was published: the rebuild waits as staged changes, and the control stays usable.
    await t.page.getByText(/Published .* · \d+ changes?/).waitFor();
    assert.ok(
      await t.page.getByRole("button", { name: "Update lineup" }).isEnabled(),
      "Update lineup is not offered for the staged rebuild",
    );
    assert.ok(
      await smart.isEnabled(),
      "method control disabled after a switch",
    );
    assert.ok(
      await traditional.isEnabled(),
      "method control disabled after a switch",
    );
    const lock = (list) => list.find(([, name]) => name === "Sam Ortiz");
    assert.deepEqual(lock(after), lock(drafted), "locked player moved");
    assert.deepEqual(await place(), before, `method ${size[0]}: control moved`);
    await noOverflow(t, "lineup method");
    await shot(t, "lineup-method");
    assert.doesNotMatch(
      (await t.page.locator(lineupPanels).allInnerTexts()).join(" "),
      hidden,
    );
    const bar = await control.locator(".segmented").boundingBox();
    assert.equal(
      Math.round(before.info.height),
      Math.round(bar.height),
      "info button and control differ in height",
    );
    // Offline: the choice shows at once as waiting, the control holds still, and goes out on reconnect.
    await t.context.setOffline(true);
    await smart.click();
    await t.page.locator(".lineup-method[data-queued]").waitFor();
    assert.equal(await smart.getAttribute("aria-pressed"), "true");
    assert.ok(
      await traditional.isDisabled(),
      "method buttons stay live while queued",
    );
    assert.deepEqual(await place(), before, "control moved while queued");
    await shot(t, "lineup-method-queued");
    const resent = await t.written(
      () => t.context.setOffline(false),
      (p) => p.action === "lineup-method",
    );
    assert.equal(resent.method, "smart");
    await t.page.waitForFunction(
      () => !document.querySelector(".lineup-method[data-queued]"),
    );
    // A refused change returns to the saved value and says so.
    t.server.methodRefused = true;
    await traditional.click();
    await t.page
      .locator(".toast-title", { hasText: "Couldn't change the lineup method" })
      .waitFor();
    await t.page.waitForFunction(
      () => !document.querySelector(".lineup-method[data-queued]"),
    );
    assert.equal(await smart.getAttribute("aria-pressed"), "true");
    assert.deepEqual(await place(), before, "control moved after a failure");
    await shot(t, "lineup-method-failed");
    await t.context.close();
  }
  // A player's read carries no method: no control, no method name, no hidden value.
  {
    const t = await open(size, (s) => {
      s.games = [lineupGame({ method: undefined })];
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    await t.page.locator(".player-panel").waitFor();
    assert.equal(
      await t.page.getByRole("group", { name: "Lineup method" }).count(),
      0,
    );
    assert.equal(
      await t.page
        .getByRole("button", { name: "About lineup methods" })
        .count(),
      0,
    );
    const text = (await t.page.locator("body").allInnerTexts()).join(" ");
    assert.doesNotMatch(text, /SmartMatch|Traditional/);
    assert.doesNotMatch(
      (await t.page.locator(lineupPanels).allInnerTexts()).join(" "),
      hidden,
    );
    await noOverflow(t, "lineup without method");
    await t.context.close();
  }
}
