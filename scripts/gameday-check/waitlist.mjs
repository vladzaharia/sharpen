import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";

/** The waitlist on the Lineup step: moves in, up, down and back, the full seat, a stale move and the empty list. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, lineupGame, benchSeed } = h;
  const waitlist = async (t) => {
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    await t.page.getByRole("button", { name: /^Waitlist/ }).click();
    await t.page.getByRole("heading", { name: /^Skaters/ }).waitFor();
  };
  const names = (t) =>
    t.page.getByRole("list", { name: "Skaters" }).locator(".list-row__name");
  const toast = (t, text) => t.page.getByText(asSaid(text)).first().waitFor();

  // Up and down reorder; Move in at a full seat asks first; the move shows its answer.
  {
    const t = await open(size, (s) => {
      s.games = [lineupGame()];
      s.bench = benchSeed();
    });
    await waitlist(t);
    assert.deepEqual(await names(t).allTextContents(), [
      "Sam Ortiz",
      "Jo Park",
    ]);
    await t.page.getByText("Defense · ").first().waitFor();
    await noOverflow(t, "waitlist");
    await shot(t, "waitlist");
    // The first cannot move up, the last cannot move down.
    assert.ok(
      await t.page
        .getByRole("button", { name: "Move up: Sam Ortiz" })
        .isDisabled(),
    );
    assert.ok(
      await t.page
        .getByRole("button", { name: "Move down: Jo Park" })
        .isDisabled(),
    );
    const up = await t.benched(
      () => t.page.getByRole("button", { name: "Move up: Jo Park" }).click(),
      (p) => p.action === "move-up",
    );
    assert.equal(up.personId, "p3");
    assert.equal(up.team, "t1");
    assert.equal(up.game, "g1");
    assert.equal(up.expectedVersion, 1);
    assert.match(up.requestId, /\S{8,}/);
    await t.page
      .locator(".gd-waitlist .list-row__name")
      .filter({ hasText: /^(Sam Ortiz|Jo Park)$/ })
      .first()
      .filter({ hasText: "Jo Park" })
      .waitFor();
    assert.deepEqual(await names(t).allTextContents(), [
      "Jo Park",
      "Sam Ortiz",
    ]);

    // The seat is full: the server says so, the move asks and says how many it makes.
    const asked = await t.benched(
      () => t.page.getByRole("button", { name: "Move in" }).first().click(),
      (p) => p.action === "move-in",
    );
    assert.equal(asked.anyway, undefined);
    await t.page
      .getByRole("dialog")
      .getByText("That makes 2 skaters for 1 place")
      .waitFor();
    await shot(t, "waitlist-anyway");
    const quiet = t.benchWrites.length;
    await t.page.getByRole("button", { name: "Cancel" }).click();
    assert.equal(t.benchWrites.length, quiet);
    assert.deepEqual(t.server.bench.seated, ["p1"]);
    await t.page.getByRole("button", { name: "Move in" }).first().click();
    const moved = await t.benched(
      () => t.page.getByRole("button", { name: "Move in anyway" }).click(),
      (p) => p.action === "move-in" && p.anyway === true,
    );
    assert.notEqual(moved.requestId, asked.requestId);
    assert.equal(moved.personId, "p3");
    // Over the seat count, the latest In can go back to the waitlist.
    await t.page.getByRole("heading", { name: /^Latest in/ }).waitFor();
    await shot(t, "waitlist-latest");
    const back = await t.benched(
      () => t.page.getByRole("button", { name: "To waitlist" }).first().click(),
      (p) => p.action === "to-waitlist",
    );
    assert.ok(["p1", "p3"].includes(back.personId));
    await t.page
      .locator(".ui-group__head")
      .filter({ hasText: /^Skaters\s*1 of 1 in$/ })
      .waitFor();
    await names(t).nth(1).waitFor();
    assert.equal(await names(t).count(), 2);
    await noOverflow(t, "waitlist-after");
    await t.context.close();
  }

  // A stale move shows the server's list and writes nothing over it.
  {
    const t = await open(size, (s) => {
      s.games = [lineupGame()];
      s.bench = benchSeed();
    });
    await waitlist(t);
    // Someone else moved Jo first.
    t.server.bench.versions.p3 = 2;
    await t.benched(
      () => t.page.getByRole("button", { name: "Move up: Jo Park" }).click(),
      (p) => p.action === "move-up",
    );
    await toast(t, "Sam changed this");
    assert.deepEqual(await names(t).allTextContents(), [
      "Sam Ortiz",
      "Jo Park",
    ]);
    assert.deepEqual(t.server.bench.waiting, ["p2", "p3"]);
    await t.context.close();
  }

  // A second press right after the first sends the version the first one made, never the old one.
  {
    const t = await open(size, (s) => {
      s.games = [lineupGame()];
      s.bench = benchSeed();
    });
    await waitlist(t);
    const first = await t.benched(
      () => t.page.getByRole("button", { name: "Move up: Jo Park" }).click(),
      (p) => p.action === "move-up",
    );
    assert.equal(first.expectedVersion, 1);
    const second = await t.benched(
      () => t.page.getByRole("button", { name: "Move down: Jo Park" }).click(),
      (p) => p.action === "move-down",
    );
    assert.equal(second.expectedVersion, 2);
    await t.page
      .getByText("changed this")
      .waitFor({ timeout: 1200 })
      .then(
        () => assert.fail("the second press was stale"),
        () => {},
      );
    await t.context.close();
  }

  // Nobody waiting.
  {
    const t = await open(size, (s) => {
      s.games = [lineupGame()];
    });
    // The list offers it only while somebody waits; its address still opens.
    await t.page.goto(`${url("/g1")}&tab=lineup&show=waitlist`);
    await t.page.getByText("Nobody waiting").waitFor();
    await noOverflow(t, "waitlist-empty");
    await shot(t, "waitlist-empty");
    await t.context.close();
  }
}
