// @ts-check
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { closeAccount, openAccount } from "./account-controls.mjs";
import { assertTouchLink } from "./browser-media.mjs";
import { origin } from "./gameday-harness.mjs";
import { teamKits } from "./hone-browser-fixture.mjs";
import { openGoalie, setGoalie, visitHone } from "./hone-menu.mjs";
import {
  angleIs,
  chooseAngle,
  chooseSpeed,
  near,
  seconds,
} from "./hone-replay-check.mjs";
import { task } from "./mobile-browser-fixture.mjs";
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
    // The step the player is on has their sweater, in the stream that is open.
    const skill = page.locator('.hone-river__step[aria-current="step"]');
    /** @param {string} name */
    const stream = (name) =>
      page.locator(".hone-river").getByRole("heading", { name });
    // The skill plan has no menu entry: its address leads to it.
    const skillPlan = async () => {
      await visitHone(page, "Overview");
      const plan = new URL(page.url());
      plan.searchParams.set("section", "development");
      await page.goto(plan.href);
    };
    if (!staff) {
      assert.equal(
        await page.getByRole("group", { name: "Coaching view" }).count(),
        0,
      );
      assert.equal(await add.count(), 0);
      await skillPlan();
      await skill.waitFor();
      const skater = await skill.textContent();
      assert.equal(await add.count(), 0);
      await capture(t, "start-skater");
      const reads = traffic.reads;
      await setGoalie(page, true);
      assert.equal(traffic.reads, reads, "Saving it doesn't fetch film");
      await capture(t, "goalie-setting");
      await page.reload();
      assert.ok(await (await openGoalie(page)).isChecked());
      await closeAccount(page);
      await visitHone(page, "Overview");
      await page.locator(".hone-home").waitFor();
      assert.equal(await add.count(), 0);
      await skillPlan();
      await stream("Stance and recovery").waitFor();
      assert.equal(await add.count(), 0);
      assert.notEqual(await skill.textContent(), skater);
      if (t.size[0] === "desktop") {
        await visitHone(page, "TrainAway Training");
        await heading("TrainAway Training");
        await page.locator(".hone-workouts__said").first().waitFor();
        await skillPlan();
        await stream("Stance and recovery").waitFor();
        assert.equal(await add.count(), 0);
      }
      const choice = "Small shuffles";
      await stream("Crease movement").getByRole("button").click();
      const step = page.locator(".hone-river__step", { hasText: choice });
      await step.click();
      // The side names the step that was pressed, before it is the focus.
      await page
        .locator(".hone-step__cue", { hasText: "Push with the trailing skate" })
        .waitFor();
      assert.equal(await skill.filter({ hasText: choice }).count(), 0);
      await capture(t, "start-goalie");
      const title = (
        await page
          .locator(".hone-step__line > span:first-child")
          .first()
          .textContent()
      )?.trim();
      assert.ok(title);
      await button("Focus on this").click();
      await skill.filter({ hasText: choice }).waitFor();
      assert.equal(await page.locator(".hone-river__me").count(), 1);
      await page.goto(playerUrl(origin));
      await page
        .getByRole("link", { name: "OnIce Training", exact: true })
        .waitFor();
      assert.equal(
        await page.getByRole("link", { name: "Goalie training" }).count(),
        0,
      );
      assert.equal(
        await page.locator(".stride-next__drill .sr-only").textContent(),
        title,
      );
      await assertTouchLink(page.locator(".stride-next__drill"));
      assert.equal(await page.getByText("Latest scrimmage").count(), 0);
      await capture(t, "goalie-home");
      await visitHone(page, "Reviews");
      await page.getByText("No film of you yet", { exact: true }).waitFor();
      await page.getByText("Start drill").waitFor();
      assert.equal(await add.count(), 0);
      await capture(t, "start-findings");
      await setGoalie(page, false);
      await skillPlan();
      await skill.waitFor();
      assert.equal(await stream("Stance and recovery").count(), 0);
      assert.equal(await skill.textContent(), skater);
      if (t.size[0] === "desktop") {
        await visitHone(page, "TrainAway Training");
        await heading("TrainAway Training");
        await page.locator(".hone-workouts__said").waitFor();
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
        .and(page.locator('[aria-checked="true"]:not([aria-busy="true"])'))
        .waitFor();
      assert.equal(page.url(), here);
      await page.keyboard.press("Escape");
      await quick.waitFor({ state: "hidden" });
      assert.ok(await (await openGoalie(page)).isChecked());
      await closeAccount(page);
      await skillPlan();
      await skill.filter({ hasText: choice }).waitFor();
      if (t.size[0] !== "desktop") await skill.click();
      await button("Done").click();
      await page
        .locator('.hone-river__step[data-state="done"]', { hasText: choice })
        .waitFor();
      await capture(t, "step-done");
      assert.deepEqual(
        traffic.writes.map((w) => w.action === "practice" && w.change.op),
        ["position", "goal", "position", "position", "step"],
      );
    }
    assert.equal(await add.count(), 0);
    if (staff) {
      await visitHone(page, "Reviews");
      await button("Manage film")
        .or(page.getByRole("link", { name: "Manage film", exact: true }))
        .click();
      await page.locator(".hv-fixtures .ui-strip").first().waitFor();
    } else {
      await visitHone(page, "Open ice");
      await heading("Stick and Puck");
      assert.equal(await add.count(), 0);
      await page.getByRole("button", { name: /^Drop-in, .*Rink 2/ }).click();
      await heading("Drop-in");
      await add.waitFor();
      await capture(t, "drop-in");
    }
    await add.click();
    const cameraUrl = new URL(page.url());
    if (staff) assert.ok(cameraUrl.searchParams.get("game"));
    else {
      assert.equal(cameraUrl.searchParams.get("detail"), "b".repeat(32));
      assert.equal(cameraUrl.searchParams.has("game"), false);
      await heading("Drop-in");
      await page
        .getByText(/Kraken Community Iceplex(,| ·) Rink 2/)
        .first()
        .waitFor();
      await button("Back").click();
      await heading("Drop-in");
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
      await page.getByRole("button", { name: /^Away.*Change colors$/ }).click();
      const colors = page.getByRole("group", { name: /^Away/ });
      await colors
        .getByRole("textbox", { name: "Primary", exact: true })
        .fill("#ee1010");
      await colors
        .getByRole("textbox", { name: "Secondary", exact: true })
        .fill("#ffffff");
      await button("Save").click();
      await colors.waitFor({ state: "hidden" });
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
    await page.waitForURL(/section=(reviews|team)&/);
    await capture(t, `${id}-game`);
    await page.getByText("Set at release, 1 of 2", { exact: true }).waitFor();
    assert.equal(await page.locator(".hr-overall").count(), 0);
    assert.equal(
      new URL(page.url()).searchParams.get("game"),
      staff
        ? cameraUrl.searchParams.get("game")
        : `ice-goalie-${"b".repeat(32)}`,
    );
    assert.deepEqual(traffic.clips, []);
    const clips = page.getByRole("list", { name: "Clips", exact: true });
    const listed = clips
      .getByRole("listitem")
      .filter({ hasText: "0:37" })
      .filter({ hasText: "Improve" });
    await listed.getByRole("button", { name: "Still moving" }).click();
    // The clip's own frame shows the goalie's camera. The large player has the angles.
    await page
      .locator(".hone-date .hone-clip")
      .getByRole("button", { name: "Full screen" })
      .click();
    const movie = page.getByLabel("Behind the net", { exact: true });
    await movie.waitFor();
    await angleIs(page, "Goalie view");
    await capture(t, `${id}-clip`);
    // The clip's strip is its clock: a second a press, from its start at 33.25.
    const slider = page.getByRole("slider", { name: "Game clock" });
    await slider.press("ArrowRight");
    await slider.press("ArrowRight");
    await page.waitForFunction(() => {
      const v = document.querySelector('video[aria-label="Behind the net"]');
      return (
        v instanceof HTMLVideoElement &&
        !v.seeking &&
        v.paused &&
        Math.abs(v.currentTime - 2) < 0.025
      );
    });
    await chooseAngle(page, "Both angles");
    await capture(t, `${id}-angles`);
    await chooseAngle(page, "Pano");
    await movie.waitFor({ state: "detached" });
    near(await seconds(page), 35.25);
    await chooseAngle(page, "Goalie view");
    await movie.waitFor();
    await page.waitForFunction(() => {
      const v = document.querySelector('video[aria-label="Behind the net"]');
      return (
        v instanceof HTMLVideoElement &&
        !v.seeking &&
        Math.abs(v.currentTime - 2) < 0.025
      );
    });
    near(await seconds(page), 35.25);
    assert.deepEqual(traffic.clips, ["first", "first"]);
    // The goalie view hides the rink film. A press on the clip still plays it.
    await movie.click();
    await page.waitForFunction(() => {
      const v = document.querySelector('video[aria-label="Behind the net"]');
      return v instanceof HTMLVideoElement && !v.paused && v.currentTime > 2.4;
    });
    await movie.click();
    await button("Play the picture").waitFor();
    if (t.size[0] === "desktop") {
      /** @param {number=} at */
      const pausedFrame = (at) =>
        page.waitForFunction((expected) => {
          const stamp = document.querySelector('[aria-label="Film"] p time');
          const now = Number(stamp?.getAttribute("datetime")?.slice(2, -1));
          const v = document.querySelector(
            'video[aria-label="Behind the net"]',
          );
          return (
            (expected === undefined || Math.abs(now - expected) < 0.04) &&
            v instanceof HTMLVideoElement &&
            !v.hidden &&
            !v.seeking &&
            v.paused &&
            Math.abs(v.currentTime + 33.25 - now) < 0.04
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
      // capture on the strip can swallow every native input event.
      const dragged = await seconds(page);
      assert.ok(dragged > 34 && dragged < 34.5, `${dragged}`);
      await pausedFrame(dragged);
      // A lost release leaves the clock stuck on the drag preview.
      await page.mouse.move(box.x + box.width / 4, box.y - 8);
      await page.mouse.up();
      await slider.press("ArrowRight");
      await pausedFrame(dragged + 1);
      assert.equal(await watch.evaluate((stop) => stop()), false);
      await watch.dispose();
      assert.deepEqual(traffic.clips, ["first", "first"]);
      await chooseSpeed(page, "¼×");
      const playback = page.getByRole("group", {
        name: "Playback",
        exact: true,
      });
      await playback.getByRole("button", { name: "Play", exact: true }).click();
      await page.waitForFunction(() => {
        const v = document.querySelector('video[aria-label="Behind the net"]');
        return (
          v instanceof HTMLVideoElement && !v.paused && v.playbackRate === 0.25
        );
      });
      await playback
        .getByRole("button", { name: "Pause", exact: true })
        .click();
      await pausedFrame();
    }
    // The clip opens out to its whole game from its own frame.
    await button("Exit full screen").click();
    await movie.waitFor({ state: "detached" });
    await page
      .locator(".hone-clip")
      .getByRole("button", { name: "More", exact: true })
      .click();
    await page.getByRole("menuitem", { name: "Watch in the game" }).click();
    await movie.waitFor();
    await button("Play the picture").focus();
    await page.keyboard.press("l");
    await movie.waitFor({ state: "detached" });
    await angleIs(page, /Auto|Pano/);
    assert.equal(await page.locator(".hone-keys__tape-net").count(), 1);
    // A revoked private angle can never leave the previous frame in view.
    await page.route(
      "**/hone/clip?**",
      (route) =>
        route.fulfill({ status: 404, json: { error: "Unavailable." } }),
      { times: 1 },
    );
    await button("Play the picture").focus();
    await page.keyboard.press("j");
    await page.getByText("Goalie clip unavailable", { exact: true }).waitFor();
    await movie.waitFor({ state: "detached" });
    await angleIs(page, /Auto|Pano/);
    const revoked = await seconds(page);
    assert.ok(revoked >= 33.25 && revoked < 37, `${revoked}`);
    assert.deepEqual(t.errors, []);
  };
}

/** A goalie's clip held for a yes: the Captain's row and question, and the goalie's own rows.
 * @param {(t:Harness,name:string)=>Promise<void>} capture */
export function checkHeld(capture) {
  /** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
  return async function heldClip(t, _traffic, { staff }) {
    const { page } = t;
    /** @param {string} name */
    const button = (name) => page.getByRole("button", { name, exact: true });
    const ask = {
      id: "held",
      name: "Gaffney",
      number: 31,
      seconds: 221,
      credits: 1,
      left: 3,
      team: "Ice Owls",
      game: "vs Bears",
      startsAt: 1_795_000_000,
    };
    const game = {
      id: "held-game",
      kind: "game",
      startsAt: 1_795_000_000,
      endsAt: 1_795_004_200,
      rink: "Olympic",
      opponent: "Bears",
      side: "home",
    };
    const meters = { downloads: 0, downloadMinutes: 0, footageMinutes: 0 };
    let asks = [
      ask,
      { ...ask, id: "short", name: "Tinordi", left: 0 },
      { ...ask, id: "taken", name: "Shoresy" },
    ];
    /** @type {unknown[]} */
    const answers = [];
    await page.route(/\/api\/gameday\/hone\/video(\?|$)/, (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        answers.push(body);
        asks = asks.filter((a) => a.id !== body.id);
        // Another Captain was first with this one.
        if (body.id === "taken")
          return route.fulfill({
            status: 400,
            json: { error: "This clip was already answered." },
          });
        return route.fulfill({ json: { ok: true } });
      }
      return route.fulfill({
        json: {
          teamId: new URL(route.request().url()).searchParams.get("team"),
          games: [],
          upload: true,
          colors: teamKits,
          month: "2026-12",
          enabled: true,
          livebarn: false,
          teams: [],
          jobs: [],
          used: meters,
          asks,
        },
      });
    });
    await page.route(/\/api\/player\/hone\/goalie\?/, (route) =>
      route.fulfill({
        json: {
          teamId: new URL(route.request().url()).searchParams.get("team"),
          upload: true,
          self: "self",
          colors: teamKits,
          games: [game],
          clips: [],
          held: [
            {
              id: "a",
              gameId: game.id,
              offset: 0,
              seconds: 221,
              state: "waiting",
            },
            { id: "b", gameId: game.id, offset: 600, seconds: 95, state: "no" },
          ],
        },
      }),
    );
    if (staff) {
      await visitHone(page, "Reviews");
      await button("Manage film").click();
      const row = page.getByText("Gaffney, in goal", { exact: true });
      // A wide window has the history open beside the page; a narrow one opens it.
      const history = page.getByRole("button", { name: /Analysis history/ });
      await row.or(history).first().waitFor();
      if (!(await row.isVisible())) await history.click();
      await row.waitFor();
      await capture(t, "held-asks");
      await button("Answer").first().click();
      await task(page, "Was Gaffney in goal?").waitFor();
      await page.getByText(/^Ice Owls vs Bears, /).waitFor();
      await capture(t, "held-question");
      await button("Yes, analyze").click();
      await page.getByText("Clip is being analyzed").waitFor();
      await capture(t, "held-yes");
      await button("Answer").first().click();
      await page.getByRole("link", { name: "Credits", exact: true }).waitFor();
      await page.getByText("1 team credit, none left").waitFor();
      await capture(t, "held-short");
      await button("No").click();
      await page.getByText("Tinordi will see you said no").waitFor();
      await page
        .getByText("Tinordi, in goal", { exact: true })
        .waitFor({ state: "detached" });
      await button("Answer").click();
      await button("Yes, analyze").click();
      await page.getByText("This clip was already answered.").waitFor();
      await task(page, "Was Shoresy in goal?").waitFor({ state: "hidden" });
      assert.equal(await page.getByText("Shoresy, in goal").count(), 0);
      await capture(t, "held-taken");
      assert.deepEqual(
        answers.map((a) => /** @type {{yes:boolean}} */ (a).yes),
        [true, false, true],
      );
    } else {
      const url = new URL(page.url());
      url.searchParams.set("section", "camera");
      url.searchParams.set("game", game.id);
      url.searchParams.delete("detail");
      await page.goto(url.href);
      await page.getByText("Waiting for a Captain").waitFor();
      await page.getByText("Not confirmed").waitFor();
      await capture(t, "held-mine");
    }
  };
}
