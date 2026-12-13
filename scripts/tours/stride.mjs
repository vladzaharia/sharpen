import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import {
  guildId,
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  setTextScale,
} from "../player-checks/fixture.mjs";
import {
  button,
  checkCue,
  chooseTour,
  coach,
  mockTours,
  offer,
  target,
} from "./harness.mjs";

export async function stride({
  browser,
  origin,
  output,
  width,
  height,
  scale = 100,
}) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: "reduce",
  });
  await context.clock.install({ time: PINNED_NOW * 1000 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  await fixtureMedia(page);
  const player = await mockPlayer(page, origin, {
    meFields: { gameDay: false },
    apps: [
      {
        id: "player",
        route: "/apps/player",
        servers: [{ guildId, name: "Ice Owls", icon: null, context: "" }],
      },
    ],
  });
  const state = await mockTours(page, origin, ["strideMessages"]);
  const shot = (id) =>
    page.screenshot({ path: `${output}/stride-${width}-${scale}-${id}.png` });
  try {
    await page.goto(playerUrl(origin, "/profile"));
    await setTextScale(page, scale);
    await offer(page).waitFor();
    assert.equal(
      await offer(page).locator("h2").textContent(),
      "Set reminders",
    );
    assert.equal(
      await offer(page).evaluate((el) => el.contains(document.activeElement)),
      false,
    );
    assert.deepEqual(state.writes, []);
    await shot("invite");
    await button(offer(page), "Not now").click();
    await offer(page).waitFor({ state: "detached" });
    await page.reload();
    await setTextScale(page, scale);
    await target(page, "player-settings-link").waitFor();
    await page.locator(".app-switcher .app-wordmark").click();
    await button(page, "Tours").waitFor();
    await shot("entry");
    await button(page, "Tours").click();
    const picker = page.getByRole("dialog", { name: "Tours", exact: true });
    await picker.waitFor();
    await shot("picker");
    await page.goBack();
    await picker.waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await page
      .getByRole("dialog", { name: "Switch apps" })
      .waitFor({ state: "detached" });
    await chooseTour(page, "Set reminders");
    const cue = await checkCue(page, "player-settings-link", "1 of 4");
    await shot("profile");
    await button(cue, "Next").click();
    await checkCue(page, "player-messages", "2 of 4");
    await shot("messages");
    await button(cue, "Focus").click();
    assert.equal(
      await target(page, "player-messages").evaluate(
        (el) => el === document.activeElement,
      ),
      true,
    );
    await page.keyboard.press("Enter");
    await checkCue(page, "player-reminders", "3 of 4");
    await shot("reminders");
    await button(cue, "Next").click();
    await checkCue(page, "player-sub-requests", "4 of 4");
    await shot("subs");
    await button(cue, "Back").click();
    await checkCue(page, "player-reminders", "3 of 4");
    await button(cue, "Next").click();
    await checkCue(page, "player-sub-requests", "4 of 4");
    const done = page.waitForRequest(
      (req) => req.method() === "POST" && req.postDataJSON().status === "done",
    );
    await button(cue, "Done").click();
    await done;
    await coach(page).waitFor({ state: "detached" });
    assert.equal(
      await target(page, "player-sub-requests").evaluate((el) =>
        el.closest("label").contains(document.activeElement),
      ),
      true,
    );
    assert.equal(
      await button(page, "Messages").getAttribute("aria-pressed"),
      "true",
    );
    assert.ok(state.reads.every((r) => r.surface === "player"));
    assert.deepEqual(
      state.writes.map((w) => [w.status, w.step]),
      [
        ["dismissed", 0],
        ["started", 0],
        ["started", 1],
        ["started", 2],
        ["started", 3],
        ["started", 2],
        ["started", 3],
        ["done", 3],
      ],
    );
    if (width === 390) {
      // Replay from another page must use the actual Profile destination.
      await page.goto(playerUrl(origin, "/games"));
      await chooseTour(page, "Set reminders");
      await checkCue(page, "player-settings-link", "1 of 4");
      assert.equal(new URL(page.url()).pathname, "/apps/player/profile");
      await page.keyboard.press("Escape");
      await coach(page).waitFor({ state: "detached" });
      await page.waitForFunction(() =>
        document.activeElement?.matches(".app-switcher .app-wordmark"),
      );
      assert.equal(state.progress.strideMessages.status, "done");
      state.refuse = true;
      const refused = page.waitForResponse(
        (response) =>
          response.url().includes("/api/tours") && response.status() === 403,
      );
      await page.reload();
      await refused;
      assert.equal(await coach(page).count(), 0);
      assert.equal(await offer(page).count(), 0);
      const again = page.waitForResponse(
        (response) =>
          response.url().includes("/api/tours") && response.status() === 403,
      );
      await page.locator(".app-switcher .app-wordmark").click();
      await page.getByRole("dialog", { name: "Switch apps" }).waitFor();
      await again;
      assert.equal(await button(page, "Tours").count(), 0);
      await page.keyboard.press("Escape");
      await page
        .getByRole("dialog", { name: "Switch apps" })
        .waitFor({ state: "detached" });
      state.refuse = false;
      await target(page, "player-settings-link").waitFor();
      await chooseTour(page, "Set reminders");
      await checkCue(page, "player-settings-link", "1 of 4");
      await button(cue, "Close tour").click();
      await coach(page).waitFor({ state: "detached" });
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(player.actions, []);
  } catch (error) {
    await shot("error");
    console.error({
      errors,
      url: page.url(),
      last: state.writes.at(-1),
      body: (await page.locator("body").textContent()).slice(-370),
    });
    throw error;
  } finally {
    await context.close();
  }
}
