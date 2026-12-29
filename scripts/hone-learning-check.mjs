// @ts-check
import assert from "node:assert/strict";
import { url } from "./gameday-harness.mjs";
import { gameName } from "./hone-browser-fixture.mjs";
import { mockDesk } from "./hone-desk-fixture.mjs";
import { hubHeading, openDoor, visitHone } from "./hone-menu.mjs";
import { checkAutoplay, frame } from "./hone-replay-check.mjs";
import { dates, gameId, outlet } from "./hone-replay-fixture.mjs";
import { dayName, scrimmagePage } from "./hone-scrimmage-page.mjs";
import { unfold } from "./hone-training-check.mjs";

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
      .locator(".hone-home__from")
      .filter({ hasText: "Completed pass" });
    // A player's home opens on the next step, with the drill folded under it.
    if (!staff)
      await page
        .locator('.hone-home [data-job="drill"] button.ui-strip__press')
        .click();
    await lesson.waitFor();
    const body = (await lesson.textContent()) ?? "";
    assert.match(body, /Jan 12, 2025/);
    assert.doesNotMatch(body, /My focus|Game focus/);
    assert.equal(body.includes("During shift 1"), !staff);
    // What to train stands first, the scrimmages under it, and the film review
    // is behind the drill library.
    const drill = page.locator('.hone-home [data-job="drill"]');
    const scrimmages = page.locator('.hone-home [data-job="scrimmages"]');
    const drillBox = await drill.boundingBox();
    const datesBox = await scrimmages.boundingBox();
    assert.ok(drillBox && datesBox && datesBox.y > drillBox.y);
    await capture(t, staff ? "rally-teaching" : "stride-teaching");
    const review = "Reviews";
    await openDoor(page, review);
    await page.getByRole("heading", { name: review, exact: true }).waitFor();
    // From a tablet up the open menu holds the way back to Hone+.
    const listed = staff && (page.viewportSize()?.width ?? 0) >= 768;
    await (listed
      ? page
          .getByRole("navigation")
          .getByRole("link", { name: "Overview", exact: true })
      : page.getByRole("button", { name: "Back", exact: true })
    ).click();
    await hubHeading(page, "Hone+");
    await scrimmages.locator("button.ui-strip__press").click();
    await scrimmages
      .getByRole("button", { name: `View all ${dates.length}`, exact: true })
      .click();
    const resources = page.getByRole("region", { name: "Team film" });
    const picker = resources.getByRole("combobox", { name: "Team example" });
    const scrim = scrimmagePage(page);
    const back = page.getByRole("button", { name: "Back", exact: true });
    await scrim.shows(dates[0]);
    await resources.waitFor();
    assert.equal(await picker.textContent(), "Lesson 1 of 2");
    await resources
      .getByText("Replay, 1 teaching play, 3 highlights")
      .waitFor();
    await picker.click();
    await page.getByRole("option", { name: `0:34, ${outlet.title}` }).click();
    await resources.getByRole("heading", { name: outlet.title }).waitFor();
    await resources.getByRole("button", { name: "Previous example" }).click();
    await resources.getByRole("heading", { name: "Completed pass" }).waitFor();
    assert.equal(
      (await resources.getByText("During your shift 1").count()) > 0,
      !staff,
    );
    if (!staff) {
      assert.equal(await scrim.jersey(), "0");
      await page
        .getByRole("button", { name: "Ice time by date", exact: true })
        .click();
      await page.getByRole("heading", { name: "Your ice time" }).waitFor();
      const list = page.getByRole("list", { name: "Dates", exact: true });
      await list.waitFor();
      assert.equal(await list.getByRole("listitem").count(), 3);
      await list.getByRole("button", { name: dayName(dates[2]) }).click();
      await scrim.shows(dates[2]);
      assert.equal(await scrim.jersey(), "8");
    }
    await scrim.toDate(dates[1]);
    assert.equal(await scrim.jersey(), "");
    assert.equal(
      await page
        .getByRole("button", { name: "Report a wrong jersey", exact: true })
        .count(),
      0,
    );
    await resources.waitFor({ state: "detached" });
    await scrim.toDate(dates[0]);
    if (!staff) assert.equal(await scrim.jersey(), "0");
    else await scrim.toJersey("0");
    await resources.getByRole("button", { name: "Next example" }).click();
    await resources.getByText(outlet.cue).waitFor();
    const selected = "Lesson 2 of 2";
    assert.equal(await picker.textContent(), selected);
    await capture(t, staff ? "rally-resources" : "stride-resources");
    const onice = resources.getByRole("button", { name: "OnIce, Low outlet" });
    // Safari gives a pressed button no focus, so only a key leaves one to come back to.
    await onice.press("Enter");
    await page
      .getByRole("heading", { name: "Low outlet", exact: true })
      .waitFor();
    await back.click();
    assert.equal(await picker.textContent(), selected);
    assert.equal(await scrim.jersey(), "0");
    assert.ok(await onice.evaluate((e) => e === document.activeElement));
    const away = resources.getByRole("button", { name: /^TrainAway,/ });
    if (staff) assert.equal(await away.count(), 0);
    else {
      const name = (await away.getAttribute("aria-label"))?.split(", ")[1];
      assert.ok(name);
      await away.click();
      await page.getByRole("heading", { name, exact: true }).waitFor();
      await back.click();
      assert.equal(await picker.textContent(), selected);
    }
    // The practice made from it shows the play on film.
    await resources.getByRole("button", { name: "Practice from film" }).click();
    await page
      .getByRole("heading", { name: outlet.title, exact: true })
      .waitFor();
    await back.click();
    await resources.getByRole("button", { name: "Watch 0:34" }).click();
    await checkAutoplay(page, outlet.start);
    await page
      .getByRole("heading", { name: outlet.title, exact: true })
      .waitFor();
    await back.click();
    assert.equal(await picker.textContent(), selected);
    assert.equal(await scrim.jersey(), "0");
    await back.click();
    const opened = traffic.replays.length;
    await drill.locator("button.ui-strip__press").click();
    // A Captain's second button is another drill: the play is behind its row.
    if (staff) {
      await lesson.getByRole("button").click();
      await page.getByRole("button", { name: "Full screen" }).click();
    } else await page.getByRole("button", { name: /^Watch \d+:\d\d$/ }).click();
    await checkAutoplay(page, 10.2);
    await frame(page, "blue");
    const clock = page.getByRole("slider", { name: /^The whole game/ });
    assert.equal(await clock.getAttribute("aria-valuenow"), "10.2");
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
    const played = traffic.replays.slice(opened);
    assert.ok(
      played.length && played.every((x) => x.id === `scrimmage-${dates[0]}`),
    );
    assert.deepEqual(traffic.writes, []);
    if (!staff) {
      for (const screen of ["Reviews", "Coaching"]) {
        await visitHone(page, screen);
        if (screen === "Reviews") {
          const summary = page.getByRole("region", { name: "Overall review" });
          await unfold(page, "Numbers");
          await summary.getByText("10:21", { exact: true }).waitFor();
          // All three reviewed scrimmages: the row's count and the numbers'.
          await page
            .locator(".hone-frame__also summary", { hasText: "Numbers" })
            .getByText("3 games", { exact: true })
            .waitFor();
          assert.match(
            (await summary.textContent()) ?? "",
            /^Scrimmages3Total/,
          );
          await capture(t, "stride-archive-overall");
          const period = page.getByRole("group", { name: "Game", exact: true });
          const chosen = period.getByRole("button", { pressed: true });
          await page
            .getByRole("button", { name: "Choose a game", exact: true })
            .click();
          await page.getByRole("menuitem", { name: /Jan 12/ }).click();
          await chosen.filter({ hasText: "Jan 12" }).waitFor();
          await unfold(page, "Numbers");
          await page
            .getByRole("heading", { name: "Video estimates" })
            .waitFor();
          assert.equal(await summary.count(), 0);
          assert.match(
            (await page.locator(".hr-identity").textContent()) ?? "",
            /Light blue/,
          );
          await page
            .getByRole("button", { name: "Shift chart", exact: true })
            .click();
          await scrim.date.waitFor();
          assert.equal(await scrim.jersey(), "0");
          await page.getByRole("button", { name: "Back", exact: true }).click();
          await page
            .getByRole("heading", { name: "Reviews", exact: true })
            .waitFor();
          await chosen.filter({ hasText: "Jan 12" }).waitFor();
        }
        // A player's own review keeps the team's film behind its own row.
        if (screen === "Reviews") {
          await page
            .getByRole("group", { name: "Game", exact: true })
            .getByRole("button", { name: "All dates", exact: true })
            .click();
          await page
            .getByRole("button", { name: "Team film", exact: true })
            .click();
        }
        await page
          .getByRole("heading", { name: "Team film", exact: true })
          .waitFor();
        await page.getByText("During your shift 1").waitFor();
        assert.doesNotMatch(
          (await page.locator(".hone-root").textContent()) ?? "",
          /No clips yet|No clips from this game yet/,
        );
        await capture(t, `stride-archive-${screen.toLowerCase()}`);
      }
      await visitHone(page, "Overview");
      const shut = scrimmages.locator(
        'button.ui-strip__press[aria-expanded="false"]',
      );
      await drill.waitFor();
      if (await shut.count()) await shut.click();
      await scrimmages.getByText(/^10:21 on ice *$/).waitFor();
      const mine = page.getByRole("list", {
        name: "My scrimmages",
        exact: true,
      });
      assert.equal(await mine.getByRole("listitem").count(), 3);
      assert.match((await mine.textContent()) ?? "", /#8, light blue/);
      // A reviewed date opens Reviews; its shift chart is the scrimmage report.
      await mine.getByRole("button", { name: /Jan 12/ }).click();
      await page
        .getByRole("button", { name: "Shift chart", exact: true })
        .click();
      await scrim.date.waitFor();
      const report = page.getByRole("button", {
        name: "Report a wrong jersey",
      });
      await report.click();
      const confirm = page.getByRole("dialog", { name: "Wrong jersey?" });
      await confirm.getByText(/#0, light blue/).waitFor();
      await confirm.getByRole("button", { name: "Cancel" }).click();
      assert.deepEqual(traffic.writes, []);
      await report.click();
      await confirm.getByRole("button", { name: "Hide plays" }).click();
      await report.waitFor({ state: "detached" });
      assert.equal(await scrim.jersey(), "");
      assert.deepEqual(
        traffic.writes.map((w) => w.action === "dispute" && w.game),
        [`scrimmage-${dates[0]}`],
      );
      await scrim.toDate(dates[2]);
      assert.equal(await scrim.jersey(), "8");
    }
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
    // Under the film, and beside the page where there is room.
    const side = page.locator(".hone-frame__side");
    // One of the actions under the film that leads the home.
    const entry = page
      .locator('.hone-home [data-job="clips"]')
      .getByRole("button", { name: focus, exact: true });
    await entry.waitFor();
    await capture(t, `${name}-hub`);
    await entry.click();
    await heading(focus);
    await screen
      .getByRole("heading", {
        name: staff ? "Outlet support" : "On-time entries",
        exact: true,
      })
      .waitFor();
    await capture(t, `${name}-focus`);
    assert.deepEqual(traffic.clips, []);
    // The small pictures are drawn from the film of the habit, and from no other.
    assert.ok(
      traffic.replays.every(
        (read) => read.kind !== "movie" || read.id === gameId,
      ),
    );
    if (staff) {
      await page
        .getByRole("button", { name: /^Set (game focus|for tonight)$/ })
        .click();
      const confirmation = page.getByRole("dialog", {
        name: "Set game focus?",
      });
      await confirmation.getByText(/Everyone on Ice Owls/).waitFor();
      await capture(t, "focus-confirm");
      await confirmation.getByRole("button", { name: "Cancel" }).click();
      assert.deepEqual(traffic.writes, []);
      await page
        .getByRole("button", { name: /^Set (game focus|for tonight)$/ })
        .click();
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
      await page.locator(".hone-date").first().waitFor();
      await page
        .locator(
          '.hone-clip [data-film="first"], .hone-clip__cut[data-film="first"]',
        )
        .first()
        .waitFor();
      await page.getByRole("slider", { name: "Time of the clip" }).waitFor();
      assert.ok(traffic.clips.every((id) => id === "first"));
      await button("Back").click();
      await heading(focus);
    }
    await side
      .locator(".hone-frame__drill")
      .getByRole("button", { name: /^Start drill/ })
      .first()
      .click();
    // The drill runs at once, and leads back to where it was started.
    await button("Pause").waitFor();
    await button("End session").click();
    await page
      .getByRole("dialog", { name: "End session?" })
      .getByRole("button", { name: /^(End session|Leave without logging)$/ })
      .click();
    await heading(focus);
    for (const kind of staff ? ["Session"] : ["Session", "Workout"]) {
      const link = side.getByRole("button", {
        name: new RegExp(`^${kind},`),
      });
      const full = (await link.getAttribute("aria-label"))?.split(", ")[2];
      assert.ok(full);
      await link.click();
      await heading(full);
      await button(
        staff ? "Start session" : `Start ${kind.toLowerCase()}`,
      ).waitFor();
      await capture(t, `${name}-${kind.toLowerCase()}`);
      await button("Back").click();
      await heading(focus);
    }
    const exercise = side.getByRole("button", { name: /^TrainAway,/ });
    if (staff) {
      assert.equal(await exercise.count(), 0);
      assert.equal(
        await side
          .getByRole("button", { name: /^(Workout|Practice solo)/ })
          .count(),
        0,
      );
    } else {
      const move = (await exercise.getAttribute("aria-label"))?.split(", ")[1];
      assert.ok(move);
      await exercise.click();
      await heading(move);
      await button("Back").click();
      await heading(focus);
    }
    // Beside the page from 1100 px, below that a sheet.
    const finder = page.locator(".hf-finder");
    if (!(await finder.isVisible())) await button("Find a play").click();
    await finder.getByRole("searchbox", { name: "Find a play" }).fill("Pass");
    await capture(t, `${name}-examples`);
    await finder.getByRole("button", { name: /^Pass,/ }).click();
    await screen.getByRole("heading", { name: "Pass", exact: true }).waitFor();
    if (!staff) {
      await page
        .getByRole("button", { name: /^Set (my focus|for tonight)$/ })
        .click();
      await button("Clear focus").waitFor();
      assert.deepEqual(
        traffic.writes.map((w) => w.action === "focus" && w.id),
        ["1".repeat(16)],
      );
    }
    await screen.getByRole("button", { name: /^Watch 0:14/ }).click();
    await heading(gameName);
    await checkAutoplay(page, 10.2);
    await frame(page, "blue");
    assert.equal(
      await page
        .getByRole("slider", { name: /^The whole game/ })
        .getAttribute("aria-valuenow"),
      "10.2",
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
    await heading(gameName);
    await frame(page, "green");
    assert.equal(
      await page
        .getByRole("slider", { name: /^The whole game/ })
        .getAttribute("aria-valuenow"),
      "15.4",
    );
    await button("Back").click();
    await heading(focus);
    await screen.getByRole("heading", { name: "Pass", exact: true }).waitFor();
    await button("Back").click();
    await hubHeading(page, "Hone+");
    if (staff) {
      const desk = await mockDesk(page, new URL(page.url()).origin);
      try {
        await openDoor(page, "Manage film");
        // With no room at its side, the desk keeps these under its history line.
        if (page.viewportSize().width < 1100)
          await page
            .locator(".hv-desk")
            .getByRole("button", { name: /^Analysis history/ })
            .click();
        await heading("Replay colors");
        await page.getByRole("button", { name: /^Set colors for/ }).click();
        // At the side from 1100 px, a sheet below it.
        const dialog = page
          .getByRole("dialog", { name: "Replay colors" })
          .or(page.getByRole("region", { name: "Replay colors" }));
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
      await page
        .locator('.hone-home [data-job="games"] button.ui-strip__press')
        .click();
      await page.getByRole("button", { name: /^Why these lines/ }).click();
      // At the side from 1100 px, a sheet below it.
      const sheet = page
        .getByRole("dialog", { name: "Why these lines" })
        .or(page.getByRole("region", { name: "Why these lines" }));
      await sheet.getByText("Past plays together").waitFor();
      await sheet
        .getByText("Dunlop, Hollander, Shoresy", { exact: true })
        .waitFor();
      await sheet.getByText("Practice together", { exact: true }).waitFor();
      const drillUrl = new URL(
        await sheet
          .getByRole("link", { name: "Low outlet, 3 skaters", exact: true })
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
      await heading("Reviews");
      // The clip plays from its game's own film, and only its stretch of it.
      const time = page.getByRole("slider", { name: "Time of the clip" });
      await time.waitFor();
      assert.deepEqual(
        await time.evaluate((e) => [e.min, e.max].map(Number)),
        [33, 41],
      );
      const { film } = await page
        .locator(".hone-clip__cut")
        .evaluate((e) => ({ film: e.dataset.film }));
      assert.ok(film && traffic.replays.some((r) => r.id === film), film);

      await page.goto(url("/team/players"));
      // A player is a page of its own, opened from the sweaters.
      await page.locator('[data-player="p1"]').click();
      await heading("Hollander");
      const coaching = page.locator(".hone-footer").getByRole("link", {
        name: /Player reviews/,
      });
      await coaching.waitFor();
      const coachingUrl = new URL(await coaching.evaluate((el) => el.href));
      assert.equal(coachingUrl.searchParams.get("team"), "t1");
      assert.equal(coachingUrl.searchParams.get("player"), "p1");
      assert.equal(coachingUrl.searchParams.get("section"), "players");
      assert.equal(coachingUrl.searchParams.get("game"), "g-final");
      await capture(t, "player-coaching-link");
      await coaching.click();
      // One date of one player is a page of its own.
      const date = page.locator(".hone-date");
      await date.locator(".hone-head").first().waitFor();
      await date.getByText("Hollander", { exact: true }).first().waitFor();
      await date.getByRole("heading", { name: "On the ice" }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get("player"), "p1");
      await capture(t, "player-coaching");
      assert.deepEqual(
        traffic.writes.map((w) => w.action),
        ["focus", "study-colors"],
      );
    }
    assert.deepEqual(t.errors, []);
  };
}
