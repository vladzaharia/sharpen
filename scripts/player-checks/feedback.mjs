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
    const heard = (words) =>
      page.getByRole("status").getByText(words).waitFor({ state: "attached" });
    const failure = page.locator(".toast--error:visible .toast-title");
    const reject = async (target) => {
      state.refuse = "fail";
      await target.tap();
      await failure.filter({ hasText: "Couldn’t save that" }).waitFor();
    };
    const settled = async () => {
      await page.clock.fastForward(6000);
      await page
        .locator(".toast--success:visible")
        .waitFor({ state: "hidden" });
      // The press shows before the server's reply, which takes the failure away.
      await failure.first().waitFor({ state: "hidden" });
    };
    await open("/schedule");
    // A day is one stripe. Opening it shows the answers where they stand.
    // The week board has a button for the same thing: take the line in the days.
    const strip = (title) =>
      page
        .locator(".calendar-schedule__days")
        .getByRole("button", { name: new RegExp(`^${title}`) });
    const choose = async (title) => {
      const press = strip(title);
      await press.waitFor();
      // The notice finds its new place in the frame after a scroll: a press on
      // its way to the line would land on the notice.
      await press.evaluate(async (line) => {
        line.scrollIntoView({ block: "center" });
        for (let frame = 0; frame < 3; frame++)
          await new Promise(requestAnimationFrame);
      });
      if ((await press.getAttribute("aria-expanded")) !== "true")
        await press.tap();
      return page
        .getByRole("group", { name: `Your answer for ${title}` })
        .getByRole("button", { name: "Maybe", exact: true });
    };
    // The saved answer stays in the open day.
    const answered = (title) =>
      page
        .getByRole("group", { name: `Your answer for ${title}` })
        .getByRole("button", { name: "Maybe", exact: true, pressed: true })
        .waitFor();
    await reject(await choose("Team dinner"));
    await (await choose("Skills night")).tap();
    await answered("Skills night");
    // The pressed control shows it: only a screen reader hears the words, and
    // dinner's unresolved failure stays until this event gets a reply.
    await heard(/^Maybe for/);
    assert.equal(await page.locator(".toast--success:visible").count(), 0);
    await page.clock.fastForward(6000);
    assert.equal(await failure.textContent(), "Couldn’t save that");
    await (await choose("Team dinner")).tap();
    await answered("Team dinner");
    await settled();

    await open("");
    const ice = page.getByRole("region", { name: /vs Northshore/ });
    const button = (where, name) =>
      where.getByRole("button", { name, exact: true });
    const dialog = page.getByRole("dialog");
    await button(ice, "Running late").tap();
    const delay = page.getByText("10 min", { exact: true });
    await reject(delay);
    // A press closes the minutes, also when it is refused.
    await button(ice, "Running late").tap();
    await delay.tap();
    await button(ice, /10 min/).waitFor();
    // The button changes on press. The receipt replaces the refusal only
    // once the retry has a reply, before we advance the receipt clock.
    await page
      .locator(".toast--success:visible .toast-title")
      .filter({ hasText: "10 minutes late" })
      .waitFor();
    await settled();

    const out = ice.getByRole("button", { name: "Out", exact: true });
    // Leaving the lineup is asked about first: nothing is sent until "I’m out".
    const leave = dialog.getByRole("button", { name: /^I.m out$/ });
    await out.tap();
    await reject(leave);
    await ice.getByRole("button", { name: "In", pressed: true }).waitFor();
    await out.tap();
    await leave.tap();
    await ice.getByRole("button", { name: "Out", pressed: true }).waitFor();
    // The press shows at once; the words are the server's reply.
    await heard(/^Out for/);
    await settled();

    await open("/sharpening");
    await page.getByRole("button", { name: /^Reserve, .*Wolves/ }).tap();
    const reserve = page.getByRole("button", { name: /^Reserve( \d.*)?$/ });
    // A refused slot says so beside the choice, not in a toast.
    state.refuse = "fail";
    await reserve.tap();
    await page
      .getByRole("alert")
      .filter({ hasText: "Couldn’t save that" })
      .waitFor();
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
