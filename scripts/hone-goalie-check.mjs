// @ts-check
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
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
      await add.waitFor();
      assert.equal(await button("My review").count(), 0);
      assert.notEqual(await skill.textContent(), skater);
      if (t.size[0] === "desktop") {
        await visitHone(page, "TrainAway Training");
        await heading("Goalie TrainAway");
        await visitHone(page, "Overview");
        await add.waitFor();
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
      await capture(t, "start-findings");
      await setGoalie(page, false);
      await visitHone(page, "Overview");
      await add.waitFor({ state: "hidden" });
      assert.equal(await skill.textContent(), skater);
      if (t.size[0] === "desktop") {
        await visitHone(page, "TrainAway Training");
        await heading("Skater TrainAway");
      }
      await setGoalie(page, true);
      await visitHone(page, "Overview");
      await skill.filter({ hasText: choice }).waitFor();
      assert.deepEqual(
        traffic.writes.map((w) => w.action === "practice" && w.change.op),
        ["position", "goal", "position", "position"],
      );
    }
    await add.click();
    await heading("Behind the net");
    await heading("What to watch for");
    assert.equal(await submit.isDisabled(), true);
    await page.getByText("1 team credit per 5 min", { exact: true }).waitFor();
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
        fileURLToPath(
          new URL("../public/sharpen-ui-media/breakout.mp4", import.meta.url),
        ),
      );
    await page
      .getByRole("spinbutton", { name: /Seconds from scheduled start/ })
      .fill("33");
    await page.getByRole("checkbox", { name: /Share/ }).check();
    await page.getByText("1 team credit", { exact: true }).waitFor();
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
    assert.ok(new URL(page.url()).searchParams.get("game"));
    assert.deepEqual(t.errors, []);
  };
}
