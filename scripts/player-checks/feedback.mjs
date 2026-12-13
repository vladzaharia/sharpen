import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import {
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  sharpeningPayload,
} from "./fixture.mjs";

export default async function feedback({ browser, origin }) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    await fixtureMedia(page);
    const state = await mockPlayer(page, origin, {
      events: true,
      sharpening: sharpeningPayload(PINNED_NOW),
    });
    const open = (path) =>
      page.goto(playerUrl(origin, path), { waitUntil: "domcontentloaded" });
    const failure = page.locator(".toast--error:visible .toast-title");
    const reject = async (target) => {
      state.refuse = "fail";
      await target.tap();
      await failure.filter({ hasText: "Couldn’t save that." }).waitFor();
    };
    const settled = async () => {
      await page.clock.fastForward(6000);
      await page
        .locator(".toast--success:visible")
        .waitFor({ state: "hidden" });
      assert.deepEqual(await failure.allTextContents(), []);
    };
    await open("/schedule");
    const event = (hasText) =>
      page.locator(".calendar-row", { hasText }).first();
    const dinner = event("Team dinner");
    const skills = event("Skills night");
    const choose = async (row) => {
      await row.locator(".calendar-action > button").tap();
      return page
        .getByRole("dialog")
        .getByRole("button", { name: "Maybe", exact: true });
    };
    await reject(await choose(dinner));
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).tap();
    await (await choose(skills)).tap();
    await skills.getByText(/3 maybe/).waitFor();
    // Receipts share one visible slot. When the newer success expires,
    // dinner's unresolved failure returns until this event gets a reply.
    await page
      .locator(".toast--success:visible", { hasText: "Skills night" })
      .waitFor();
    await page.clock.fastForward(6000);
    assert.equal(await failure.textContent(), "Couldn’t save that.");
    await (await choose(dinner)).tap();
    await dinner.getByText("1 maybe", { exact: true }).waitFor();
    await settled();

    await open("");
    const ice = page.locator(".player-ice");
    const button = (where, name) =>
      where.getByRole("button", { name, exact: true });
    const dialog = page.getByRole("dialog");
    await button(ice, "Running late").tap();
    const delay = button(dialog, "10 minutes late");
    await reject(delay);
    await delay.tap();
    await button(ice, "10 minutes late").waitFor();
    await settled();

    const out = ice.getByText("Out", { exact: true });
    await reject(out);
    await out.tap();
    await ice.locator("input[value=out]:checked").waitFor();
    const receipt = page.getByText(/^Out for \w+\.$/);
    await ice.getByText(/^Out for \w+\.$/).waitFor();
    assert.equal(await receipt.count(), 1, "one live receipt for the answer");
    await settled();
    await ice.getByText("15 of 15 skaters").waitFor();
    assert.equal(await receipt.count(), 0, "counts return after the receipt");
    assert.ok(
      await ice.getByRole("radio", { name: "Out", exact: true }).isChecked(),
    );

    await open("/sharpening");
    const row = page.locator(".player-row", { hasText: "Blue Team vs Wolves" });
    await button(row, "Reserve").tap();
    const reserve = button(dialog, "Confirm reservation");
    await reject(reserve);
    await reserve.tap();
    await page
      .getByText(/^Reserved /)
      .first()
      .waitFor();
    await settled();
  } finally {
    await context.close();
  }
}
