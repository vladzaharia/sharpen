// @ts-check
import assert from "node:assert/strict";
import { url } from "./gameday-harness.mjs";
import { mockDesk } from "./hone-desk-fixture.mjs";
import { frame } from "./hone-replay-check.mjs";
import { dates, gameId } from "./hone-replay-fixture.mjs";

/** @typedef {import("./hone-browser-fixture.mjs").Harness} Harness */
/** @typedef {import("./hone-browser-fixture.mjs").Traffic} Traffic */
/** @typedef {import("./hone-browser-fixture.mjs").Scenario} Scenario */
/** @typedef {(t:Harness,name:string)=>Promise<void>} Shot */

/** @param {Shot} capture */
export function checkTeaching(capture) {
  /** @param {Harness} t @param {Traffic} traffic @param {Scenario} scenario */
  return async function teachingPlay(t, traffic, { staff }) {
    const { page } = t;
    const lesson = page
      .locator(".hone-read")
      .filter({ hasText: "Completed pass" });
    await lesson.waitFor();
    const body = (await lesson.textContent()) ?? "";
    assert.match(body, /Highlight/);
    assert.doesNotMatch(body, /My focus|Game focus/);
    assert.equal(body.includes("During shift 1"), !staff);
    /** @param {string} name */
    const column = (name) =>
      page.getByRole("heading", { name, exact: true }).boundingBox();
    const datesBox = await column("Scrimmages");
    const toolsBox = await column("Practice");
    const reviewBox = await column(staff ? "Team review" : "Film room");
    assert.ok(datesBox && toolsBox && reviewBox);
    if (reviewBox.x > datesBox.x + datesBox.width) {
      assert.ok(
        Math.abs(toolsBox.x - reviewBox.x) < 1,
        "Practice balances the film column",
      );
    } else {
      assert.ok(toolsBox.y > reviewBox.y && reviewBox.y > datesBox.y);
    }
    await capture(t, staff ? "rally-teaching" : "stride-teaching");
    await page.getByRole("button", { name: "Watch play", exact: true }).click();
    await frame(page, "blue");
    const clock = page.getByRole("slider", { name: "Game clock" });
    assert.equal(await clock.inputValue(), "14");
    await page
      .getByRole("button", { name: "Practice from film", exact: true })
      .click();
    await page
      .getByRole("heading", { name: "Completed pass", exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole("button", { name: "Set game focus", exact: true })
        .count(),
      0,
    );
    if (!staff)
      await page
        .getByRole("button", { name: "Set my focus", exact: true })
        .waitFor();
    assert.ok(
      traffic.replays.length &&
        traffic.replays.every((x) => x.id === `scrimmage-${dates[0]}`),
    );
    assert.deepEqual(traffic.writes, []);
    assert.deepEqual(t.errors, []);
  };
}

/** @param {Shot} capture */
export function checkLearning(capture) {
  /** @param {Harness} t @param {Traffic} traffic @param {Scenario} scenario */
  return async function feedback(t, traffic, { staff }) {
    const { page } = t;
    /** @param {string} label */
    const button = (label) =>
      page.getByRole("button", { name: label, exact: true });
    /** @param {string} title */
    const heading = (title) =>
      page.getByRole("heading", { name: title, exact: true }).waitFor();
    const focus = staff ? "Game focus" : "My focus";
    const name = staff ? "outlet" : "entry";
    const screen = page.locator(".hone-film-focus");
    const entry = staff
      ? button(focus)
      : page.locator(".hone-read").filter({ hasText: focus });
    await entry.waitFor();
    await capture(t, `${name}-hub`);
    await entry.click();
    await heading(focus);
    await screen
      .getByText(staff ? "Outlet support" : "On-time entries", { exact: true })
      .waitFor();
    await capture(t, `${name}-focus`);
    assert.deepEqual(traffic.clips, []);
    assert.deepEqual(traffic.replays, []);
    if (staff) {
      await button("Set game focus").click();
      const confirmation = page.getByRole("dialog", {
        name: "Set game focus?",
      });
      await confirmation.getByText(/Everyone on Blue Team/).waitFor();
      await capture(t, "focus-confirm");
      await confirmation.getByRole("button", { name: "Cancel" }).click();
      assert.deepEqual(traffic.writes, []);
      await button("Set game focus").click();
      await confirmation.getByRole("button", { name: "Share focus" }).click();
      await button("Clear focus").waitFor();
      assert.deepEqual(
        traffic.writes.map((w) => w.action === "focus" && w.id),
        ["0".repeat(16)],
      );
    } else {
      await screen
        .getByText(/Follow-up/)
        .first()
        .waitFor();
      await screen.getByRole("button", { name: /^Compare 0:37/ }).click();
      await heading("Film room");
      await page.locator(".hr-games video").waitFor();
      assert.deepEqual(traffic.clips, ["first"]);
      await button("Back").click();
      await heading(focus);
    }
    const drill = screen.getByRole("button", { name: /^OnIce ·/ });
    const title = (await drill.getAttribute("aria-label"))?.split(" · ")[1];
    assert.ok(title);
    await drill.click();
    await heading(title);
    await button(staff ? "Time drill" : "Start drill").waitFor();
    await button("Back").click();
    await heading(focus);
    for (const kind of staff ? ["Session"] : ["Session", "Workout"]) {
      const link = screen.getByRole("button", {
        name: new RegExp(`^${kind} ·`),
      });
      const full = (await link.getAttribute("aria-label"))?.split(" · ")[2];
      assert.ok(full);
      await link.click();
      await heading(full);
      await button(
        staff ? "Run practice" : `Start ${kind.toLowerCase()}`,
      ).waitFor();
      await capture(t, `${name}-${kind.toLowerCase()}`);
      await button("Back").click();
      await heading(focus);
    }
    const exercise = screen.getByRole("button", { name: /^TrainAway ·/ });
    if (staff) {
      assert.equal(await exercise.count(), 0);
      assert.equal(
        await screen
          .getByRole("button", { name: /^(Workout|Practice solo)/ })
          .count(),
        0,
      );
    } else {
      const move = (await exercise.getAttribute("aria-label"))?.split(" · ")[1];
      assert.ok(move);
      await exercise.click();
      await heading(move);
      await button("Back").click();
      await heading(focus);
    }
    await button("Browse examples").click();
    const list = page.getByRole("dialog", { name: "Browse examples" });
    await list.getByLabel("Search examples").fill("Pass");
    await capture(t, `${name}-examples`);
    await list.getByRole("button", { name: /^Pass ·/ }).click();
    await screen.getByRole("heading", { name: "Pass", exact: true }).waitFor();
    if (!staff) {
      await button("Set my focus").click();
      await button("Clear focus").waitFor();
      assert.deepEqual(
        traffic.writes.map((w) => w.action === "focus" && w.id),
        ["1".repeat(16)],
      );
    }
    await screen.getByRole("button", { name: /^Watch 0:14/ }).click();
    await heading("Game replays");
    await frame(page, "blue");
    assert.equal(
      await page.getByRole("slider", { name: "Game clock" }).inputValue(),
      "14",
    );
    assert.ok(
      traffic.replays.length && traffic.replays.every((r) => r.id === gameId),
    );
    await button("After 0:15.4").click();
    await frame(page, "green");
    await button("Practice from film").click();
    await heading(focus);
    await screen.getByRole("heading", { name: "Pass", exact: true }).waitFor();
    await button("Back").click();
    await heading("Game replays");
    await frame(page, "green");
    assert.equal(
      await page.getByRole("slider", { name: "Game clock" }).inputValue(),
      "15.4",
    );
    await button("Back").click();
    await heading(focus);
    await screen.getByRole("heading", { name: "Pass", exact: true }).waitFor();
    await button("Back").click();
    await heading(staff ? "Team coaching" : "My coaching");
    if (staff) {
      const desk = await mockDesk(page, new URL(page.url()).origin);
      try {
        await button("Manage film").click();
        await heading("Replay colors");
        await page.getByRole("button", { name: /^Set colors for/ }).click();
        const dialog = page.getByRole("dialog", { name: "Replay colors" });
        await dialog
          .getByRole("combobox", { name: "Home sweater" })
          .selectOption("4");
        await dialog
          .getByRole("combobox", { name: "Away sweater" })
          .selectOption("14");
        const save = dialog.getByRole("button", { name: "Confirm colors" });
        assert.ok(await save.isDisabled());
        await dialog.getByRole("checkbox").click();
        await capture(t, "replay-colors");
        await save.click();
        await page.getByRole("button", { name: /^Edit colors for/ }).waitFor();
        assert.deepEqual(
          traffic.writes.map((w) => w.action),
          ["focus", "study-colors"],
        );
        await button("Back").click();
      } finally {
        await desk.close();
      }
      await button("Why these lines").click();
      const sheet = page.getByRole("dialog", { name: "Why these lines" });
      await sheet.getByText("Past plays together").waitFor();
      await sheet
        .getByText("Kim Lee, Sam Ortiz, Jo Park", { exact: true })
        .waitFor();
      await sheet.getByText("Practice together", { exact: true }).waitFor();
      const drillUrl = new URL(
        await sheet
          .getByRole("link", { name: "Low outlet · 3 skaters", exact: true })
          .evaluate((e) => e.href),
      );
      assert.equal(drillUrl.searchParams.get("section"), "1");
      assert.equal(drillUrl.searchParams.get("detail"), "3s");
      assert.equal(drillUrl.searchParams.get("game"), null);
      await capture(t, "reviewed-lines");
      const link = sheet.getByRole("link", { name: /^Example 0:37/ });
      assert.equal(
        new URL(await link.evaluate((e) => e.href)).searchParams.get("game"),
        "team-0",
      );
      await link.click();
      await heading("Film room");
      await page.getByRole("slider", { name: "Game clock" }).waitFor();
      assert.ok(traffic.replays.some((r) => r.id === "team-0"));

      await page.goto(url("/team/players"));
      const roster = page.locator(".gd-players .player-row");
      await roster.filter({ hasText: "Kim Lee" }).click();
      const playerSheet = page.getByRole("dialog", { name: "Kim Lee" });
      const coaching = playerSheet.getByRole("link", {
        name: /Player coaching/,
      });
      await coaching.waitFor();
      const coachingUrl = new URL(await coaching.evaluate((el) => el.href));
      assert.equal(coachingUrl.searchParams.get("team"), "t1");
      assert.equal(coachingUrl.searchParams.get("player"), "p1");
      assert.equal(coachingUrl.searchParams.get("section"), "players");
      assert.equal(coachingUrl.searchParams.get("game"), "g-final");
      await capture(t, "player-coaching-link");
      await coaching.click();
      await page
        .locator(".hr-personal .hr-bio")
        .getByText("Kim Lee", { exact: true })
        .waitFor();
      await heading("Video estimates");
      await capture(t, "player-coaching");
      assert.deepEqual(
        traffic.writes.map((w) => w.action),
        ["focus", "study-colors"],
      );
    }
    assert.deepEqual(t.errors, []);
  };
}
