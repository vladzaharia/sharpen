import assert from "node:assert/strict";
import { assertToastClear } from "../browser-media.mjs";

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
    await t.page.getByRole("dialog", { name: "#88 Alex Wu" }).waitFor();
    await noOverflow(t, "lineup sheet");
    await shot(t, "lineup-sheet");
    const moved = t.answered((p) => p.action === "roster-move");
    const swap = await t.written(
      () =>
        t.page
          .getByRole("dialog", { name: "#88 Alex Wu" })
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
      .getByRole("dialog", { name: "#88 Alex Wu" })
      .waitFor({ state: "detached" });
    // Two answers in a row: the second waits for the first's version.
    await row(t, "Riley Fox").click();
    const sheet = t.page.getByRole("dialog", { name: "#31 Riley Fox" });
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
}
