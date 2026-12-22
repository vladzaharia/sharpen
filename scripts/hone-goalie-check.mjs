// @ts-check
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { openAccount } from "./account-controls.mjs";
import { origin } from "./gameday-harness.mjs";
import { setGoalie, visitHone } from "./hone-menu.mjs";
import { person, playerUrl } from "./player-checks/fixture.mjs";

/** @typedef {import("./hone-browser-fixture.mjs").Harness} Harness */
/** @typedef {import("./hone-browser-fixture.mjs").Traffic} Traffic */
/** @typedef {import("./hone-browser-fixture.mjs").Scenario} Scenario */

/** @param {(t:Harness,name:string)=>Promise<void>} capture */
export function checkGoalie(capture) {
  /** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
  return async function behindNet(t, traffic, { staff }) {
    const { page } = t;
    /** @param {string} name */
    const button = (name) => page.getByRole("button", { name, exact: true });
    /** @param {string} name */
    const heading = (name) =>
      page.getByRole("heading", { name, exact: true }).waitFor();
    const submit = button("Upload and analyze");
    const add = button("Upload goalie clip");
    const id = staff ? "rally" : "stride";
    const skill = page.getByRole("combobox", { name: "Skill to build" });
    if (!staff) {
      assert.equal(
        await page.getByRole("group", { name: "Coaching view" }).count(),
        0,
      );
      await heading("What to watch for");
      const skater = await skill.textContent();
      assert.equal(await add.count(), 0);
      await capture(t, "start-skater");
      const reads = traffic.reads;
      await setGoalie(page, true);
      assert.equal(traffic.reads, reads, "Settings doesn't fetch film");
      await capture(t, "goalie-setting");
      await page.reload();
      await page
        .getByRole("switch", { name: "Hone+ for Goalies", checked: true })
        .waitFor();
      await visitHone(page, "Overview");
      await skill.filter({ hasText: "Finding center" }).waitFor();
      assert.equal(await add.count(), 0);
      assert.equal(await button("My review").count(), 0);
      assert.notEqual(await skill.textContent(), skater);
      if (t.size[0] === "desktop") {
        await visitHone(page, "TrainAway Training");
        await heading("Goalie TrainAway");
        await visitHone(page, "Overview");
        await skill.filter({ hasText: "Finding center" }).waitFor();
        assert.equal(await add.count(), 0);
      }
      await skill.click();
      const second = page.getByRole("option").nth(1);
      const choice = await second.textContent();
      await second.click();
      assert.ok(choice);
      await skill.filter({ hasText: choice }).waitFor();
      await capture(t, "start-goalie");
      const title = await page.locator(".hone-lead h2").textContent();
      assert.ok(title);
      await page.goto(playerUrl(origin));
      await page
        .getByRole("link", { name: "OnIce Training", exact: true })
        .waitFor();
      assert.equal(
        await page.getByRole("link", { name: "Goalie training" }).count(),
        0,
      );
      assert.equal(
        await page.locator(".player-board__drill b").textContent(),
        title,
      );
      assert.equal(await page.getByText("Latest scrimmage").count(), 0);
      await capture(t, "goalie-home");
      await visitHone(page, "Reviews");
      await page.getByText("No goalie footage reviewed.").waitFor();
      await heading("What to watch for");
      assert.equal(await add.count(), 0);
      await capture(t, "start-findings");
      await setGoalie(page, false);
      await visitHone(page, "Overview");
      await skill.filter({ hasText: "Stops and starts" }).waitFor();
      assert.equal(await skill.textContent(), skater);
      if (t.size[0] === "desktop") {
        await visitHone(page, "TrainAway Training");
        await heading("Skater TrainAway");
      }
      const quick = await openAccount(page);
      const goalies = quick.getByRole("switch", {
        name: "Hone+ for Goalies",
        exact: true,
      });
      assert.equal(await goalies.isChecked(), false);
      const here = page.url();
      await capture(t, "goalie-account");
      await goalies.press("Space");
      await goalies
        .and(page.locator('input:checked:not([aria-busy="true"])'))
        .waitFor();
      assert.equal(page.url(), here);
      await page.keyboard.press("Escape");
      await quick.waitFor({ state: "hidden" });
      await page
        .locator(".app-nav")
        .getByRole("link", { name: "Settings" })
        .click();
      await page
        .getByRole("switch", { name: "Hone+ for Goalies", checked: true })
        .waitFor();
      await visitHone(page, "Overview");
      await skill.filter({ hasText: choice }).waitFor();
      assert.deepEqual(
        traffic.writes.map((w) => w.action === "practice" && w.change.op),
        ["position", "goal", "position", "position"],
      );
    }
    assert.equal(await add.count(), 0);
    if (staff) {
      await button("Manage film").click();
      await page.getByRole("combobox", { name: "Game", exact: true }).waitFor();
    } else {
      await visitHone(page, "Open ice");
      await heading("Stick and Puck");
      assert.equal(await add.count(), 0);
      await page.getByRole("button", { name: /^Drop in .*Rink 2/ }).click();
      await heading("Drop in");
      await add.waitFor();
      await capture(t, "drop-in");
    }
    await add.click();
    const cameraUrl = new URL(page.url());
    if (staff) assert.ok(cameraUrl.searchParams.get("game"));
    else {
      assert.equal(cameraUrl.searchParams.get("detail"), "b".repeat(32));
      assert.equal(cameraUrl.searchParams.has("game"), false);
      await heading("Drop in");
      await page
        .getByText(/Kraken Community Iceplex · Rink 2/)
        .first()
        .waitFor();
      await button("Back").click();
      await heading("Drop in");
      await add.click();
    }
    assert.equal(
      await page.getByRole("combobox", { name: "Game or practice" }).count(),
      0,
    );
    await heading("Behind the net");
    await heading("What to watch for");
    assert.equal(await submit.isDisabled(), true);
    await page
      .locator(".hone-cost-sheet__line", { hasText: /1 credit per 5 min/ })
      .waitFor();
    const target = page.getByRole("combobox", { name: "Goalie", exact: true });
    if (staff) {
      await target.click();
      await page
        .getByRole("option", { name: person.name, exact: true })
        .click();
      const colors = page.getByRole("group", { name: /^Away/ });
      await colors
        .getByRole("textbox", { name: "Primary", exact: true })
        .fill("#ee1010");
      await colors
        .getByRole("textbox", { name: "Secondary", exact: true })
        .fill("#ffffff");
      await page.getByRole("checkbox", { name: /Confirm sides/ }).check();
    } else {
      assert.equal(await target.count(), 0);
      await page
        .getByRole("combobox", { name: "Sweater color" })
        .selectOption("4");
    }
    await page.getByRole("textbox", { name: /goalie number/i }).fill("35");
    await page
      .locator('.hone-video [type="file"]')
      .setInputFiles(
        fileURLToPath(new URL("./fixtures/breakout.mp4", import.meta.url)),
      );
    const offset = page.getByRole("spinbutton", {
      name: /Seconds from scheduled start/,
    });
    assert.equal(
      await offset.inputValue(),
      "",
      "No recording clock on this clip",
    );
    await offset.fill("33.25");
    await page.getByRole("checkbox", { name: /Share/ }).check();
    await page
      .locator(".hone-cost-sheet__line", { hasText: /1 credit(?! per)/ })
      .waitFor();
    assert.doesNotMatch(
      (await page.locator(".hone-video").textContent()) ?? "",
      /\$|personal credits|available credits/i,
    );
    await page.evaluate(() => window.scrollTo(0, 0));
    await capture(t, `${id}-camera`);
    await submit.click();
    await page.getByText("Analyzing", { exact: true }).first().waitFor();
    assert.deepEqual(traffic.camera?.slice(0, 4), [
      "start",
      "part",
      "finish",
      "running",
    ]);
    await button("Refresh").click();
    await page.getByText("Reviewed", { exact: true }).waitFor();
    await capture(t, `${id}-reviewed`);
    await button("Open review").click();
    await heading("Goalie review");
    await capture(t, `${id}-game`);
    await heading("Set at release");
    assert.equal(await page.locator(".hr-overall").count(), 0);
    assert.equal(
      new URL(page.url()).searchParams.get("game"),
      staff
        ? cameraUrl.searchParams.get("game")
        : `ice-goalie-${"b".repeat(32)}`,
    );
    assert.deepEqual(traffic.clips, []);
    await button("Watch 0:37").first().click();
    const angle = page.getByRole("combobox", { name: "Camera angle" });
    await angle.waitFor();
    const movie = page.locator("video.rp-net");
    await movie.waitFor();
    assert.equal(await angle.inputValue(), "net");
    const slider = page.getByRole("slider", { name: "Game clock" });
    await slider.fill("35.25");
    await page.waitForFunction(() => {
      const v = document.querySelector("video.rp-net");
      return (
        v instanceof HTMLVideoElement &&
        !v.seeking &&
        v.paused &&
        Math.abs(v.currentTime - 2) < 0.025
      );
    });
    await angle.selectOption("both");
    await capture(t, `${id}-angles`);
    await angle.selectOption("rink");
    await movie.waitFor({ state: "detached" });
    assert.equal(Number(await slider.inputValue()), 35.25);
    await angle.selectOption("net");
    await movie.waitFor();
    await page.waitForFunction(() => {
      const v = document.querySelector("video.rp-net");
      return (
        v instanceof HTMLVideoElement &&
        !v.seeking &&
        Math.abs(v.currentTime - 2) < 0.025
      );
    });
    assert.equal(Number(await slider.inputValue()), 35.25);
    assert.deepEqual(traffic.clips, ["first", "first"]);
    if (t.size[0] === "desktop") {
      /** @param {number=} at */
      const pausedFrame = (at) =>
        page.waitForFunction((expected) => {
          const clock = document.querySelector(".rp-clock input");
          const v = document.querySelector("video.rp-net");
          return (
            clock instanceof HTMLInputElement &&
            (expected === undefined ||
              Math.abs(clock.valueAsNumber - expected) < 0.04) &&
            v instanceof HTMLVideoElement &&
            !v.hidden &&
            !v.seeking &&
            v.paused &&
            Math.abs(v.currentTime + 33.25 - clock.valueAsNumber) < 0.04
          );
        }, at);
      // The loaded goalie angle stays visible while the rink decoder seeks.
      const watch = await movie.evaluateHandle((el) => {
        let interrupted = false;
        const observer = new MutationObserver(() => {
          interrupted = true;
        });
        observer.observe(el, { attributeFilter: ["hidden"] });
        return () => {
          observer.disconnect();
          return interrupted;
        };
      });
      await slider.scrollIntoViewIfNeeded();
      const box = await slider.boundingBox();
      assert.ok(box);
      const y = box.y + box.height / 2;
      await page.mouse.move(box.x + box.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 4, y, { steps: 4 });
      // Check the picture before release. In WebKit explicit pointer
      // capture on the range can swallow every native input event.
      const dragged = Number(await slider.inputValue());
      assert.ok(dragged > 34 && dragged < 34.5);
      await pausedFrame(dragged);
      // A lost release leaves the clock stuck on the drag preview.
      await page.mouse.move(box.x + box.width / 4, box.y - 8);
      await page.mouse.up();
      await slider.press("ArrowRight");
      await pausedFrame(dragged + 1);
      assert.equal(await watch.evaluate((stop) => stop()), false);
      await watch.dispose();
      assert.deepEqual(traffic.clips, ["first", "first"]);
      const settings = button("Replay settings");
      await settings.click();
      await page
        .getByRole("combobox", { name: "Playback speed" })
        .selectOption("0.25");
      await settings.click();
      const playback = page.getByRole("group", {
        name: "Playback",
        exact: true,
      });
      await playback.getByRole("button", { name: "Play", exact: true }).click();
      await page.waitForFunction(() => {
        const v = document.querySelector("video.rp-net");
        return (
          v instanceof HTMLVideoElement && !v.paused && v.playbackRate === 0.25
        );
      });
      await playback
        .getByRole("button", { name: "Pause", exact: true })
        .click();
      await pausedFrame();
    }
    await button("Watch in context").click();
    await slider.fill("38");
    await movie.waitFor({ state: "detached" });
    assert.equal(await angle.inputValue(), "rink");
    assert.equal(await page.locator(".rp-net-marks i").count(), 1);
    // A revoked private angle can never leave the previous frame in view.
    await page.route(
      "**/hone/clip?**",
      (route) =>
        route.fulfill({ status: 404, json: { error: "Unavailable." } }),
      { times: 1 },
    );
    await slider.fill("35.25");
    await page.getByText("Goalie clip unavailable", { exact: true }).waitFor();
    await movie.waitFor({ state: "detached" });
    assert.equal(await angle.inputValue(), "rink");
    assert.equal(Number(await slider.inputValue()), 35.25);
    assert.deepEqual(t.errors, []);
  };
}
