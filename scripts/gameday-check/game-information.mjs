import assert from "node:assert/strict";
import { backControl } from "../account-controls.mjs";
import { days, openLine } from "../calendar-lines.mjs";

const information = {
  seated: ["p1", "p2", "p3", "p4", "p5"],
  maybe: 1,
  out: 1,
  waitlist: 2,
  noReply: 3,
  duties: 0,
};

const params = (page) => Object.fromEntries(new URL(page.url()).searchParams);
const details = (p) => p.getByRole("link", { name: "Game details" });
const shown = (p) => p.locator(".gd-information");
const nav = (p) => p.getByRole("navigation", { name: "Game", exact: true });
const wrapUp = (p) =>
  p.getByRole("heading", { name: "Wrap up", exact: true }).first();

/** The same address survives a threshold, a reload, an edit and a trip back to the calendar. */
export async function run(h, size) {
  const {
    open,
    lineupGame,
    now,
    url,
    guildId,
    shot,
    noOverflow,
    goPlace,
    openPlace,
  } = h;
  /** The pane of today: beside the page, or behind Details below the desktop width. */
  const today = async (p) => {
    if (size[0] !== "desktop")
      await p.getByRole("button", { name: "Details" }).first().click();
    const pane = p.locator(".rally-day__pane");
    await pane.waitFor();
    return pane;
  };
  {
    const g = lineupGame({
      note: "Meet at the east entrance",
      lockerRoom: "4",
      jersey: "dark",
      endsAt: now + 110 * 60,
      rollCall: { by: null, at: null },
      watch: [
        { name: "Cal Brandt", games: 12, goals: 7, assists: 4, points: 11 },
      ],
      information,
    });
    // A private move has swapped the wings. The detail still shows what was published.
    g.roster.slots = g.roster.slots.map((row) =>
      row.slot === "L1W1"
        ? { ...row, personId: "p3" }
        : row.slot === "L1W2"
          ? { ...row, personId: "p2" }
          : row,
    );
    const t = await open(size, (s) => {
      s.games = [g];
    });
    const p = t.page;
    await p.clock.install({ time: now * 1000 });
    await p.goto(url());
    const pane = await today(p);
    await details(p).waitFor();
    assert.equal(
      await pane.locator("[data-place=LW] .ui-iced__words").textContent(),
      "Jo Park",
    );
    await pane.getByRole("link", { name: /^Roll call/ }).click();
    const attendance = p.locator(".rally-roll__count");
    await attendance.waitFor();
    assert.equal(params(p).tab, "roll");
    const rink = p.getByRole("region", { name: "Lineup" });
    if (size[0] === "desktop") {
      const [a, b] = await Promise.all([
        attendance.boundingBox(),
        rink.boundingBox(),
      ]);
      assert.ok(b && a && a.x < b.x, "The lineup is beside attendance");
    } else {
      assert.ok(
        !(await rink.isVisible()),
        "Dedicated Roll call opens directly on attendance",
      );
      await p.getByRole("button", { name: "Details" }).first().click();
      await rink.getByRole("link", { name: "Full lineup" }).waitFor();
    }
    await details(p).click();
    await shown(p).waitFor();
    assert.equal(params(p).tab, "game");
    await p.getByText(/^Ends /).waitFor();
    await p.getByText("Locker room 4", { exact: true }).waitFor();
    await p.getByText("Meet at the east entrance").waitFor();
    await p
      .getByRole("table", { name: "Wolves leaders" })
      .getByText("Cal Brandt")
      .waitFor();
    const formation = p.locator(".gd-formation");
    await formation.getByText("Open goal", { exact: true }).waitFor();
    await formation.getByText(/unpublished change/).waitFor();
    assert.equal(
      await formation.locator("[data-position=LW] b").textContent(),
      "Sam Ortiz",
    );
    assert.deepEqual(
      await p.locator(".gd-info-attendance dd").allTextContents(),
      ["5", "1", "1", "2"],
    );
    await p.getByRole("button", { name: "Options" }).click();
    await p.getByRole("button", { name: "Edit game" }).waitFor();
    await p.keyboard.press("Escape");
    await noOverflow(t, "Game details");
    await shot(t, "game-details");
    await t.advance(39 * 60000);
    await p.getByText("In progress", { exact: true }).waitFor();
    assert.equal(
      await p.getByRole("table").count(),
      0,
      "Scouting closes at puck drop",
    );
    assert.equal(params(p).tab, "game");
    await t.advance(72 * 60000);
    await p.getByText("Awaiting result", { exact: true }).waitFor();
    await p.getByText("Unmarked", { exact: true }).waitFor();
    assert.equal(await p.locator(".goal-timeline").count(), 0);
    assert.equal(params(p).tab, "game");
    await p.reload();
    await shown(p).waitFor();
    await nav(p).getByRole("link", { name: "Wrap-up" }).click();
    await wrapUp(p).waitFor();
    assert.equal(params(p).tab, "after");
    assert.deepEqual(t.writes, []);
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
  {
    const recap = Date.parse("2028-02-29T23:15:00-08:00") / 1000;
    const g = lineupGame({
      status: "final",
      home: false,
      startsAt: recap - 120 * 60,
      endsAt: recap - 45 * 60,
      information,
      result: {
        goalsFor: 2,
        goalsAgainst: 1,
        decidedIn: "OT",
        result: "W",
        unofficial: true,
      },
      mvp: { personId: "p1", by: "Sam", at: now, version: 0 },
      myLine: { goals: 1, assists: 1, points: 2, pim: 0, goalie: false },
      goalRows: [
        { period: null, time: null, scorer: "Sam Ortiz", assists: [] },
        {
          period: null,
          overtime: true,
          time: "01:43",
          scorer: "Kim Lee",
          numeral: "19",
          assists: ["Jo Park"],
        },
      ],
      attendance: [{ personId: "p3", status: "late", version: 0 }],
    });
    const t = await open(size, (s) => {
      s.games = [g];
      s.now = recap;
      s.played = [{ ...g, wrapUp: true }];
    });
    const p = t.page;
    const selection = {
      guild: guildId,
      team: "t1",
      day: "2028-02-29",
      view: "month",
      mode: "mine",
    };
    // The opened line is kept in the address, for the way back.
    const opened = { ...selection, replyGame: "g1" };
    await p.goto(
      `${url("/team/games")}&team=t1&day=2028-02-29&view=month&return=https://example.invalid`,
    );
    // The game is one line of the month: it names the score shut, and leads to the game opened.
    const row = days(p).getByRole("heading", { level: 2, name: /Wolves/ });
    const focused = p.locator("[data-job] .ui-strip__press:focus");
    const openGame = async () => {
      const line = await openLine(p, /Wolves/);
      await line.getByRole("link", { name: "Game details" }).click();
    };
    await row.filter({ hasText: /Won in overtime\s+2–1/ }).waitFor();
    await openGame();
    await shown(p).waitFor();
    assert.deepEqual(params(p), {
      ...opened,
      origin: "schedule",
      tab: "game",
    });
    await p.getByText("Won in overtime", { exact: true }).waitFor();
    await p.getByText("Unofficial", { exact: true }).waitFor();
    await p.locator(".gd-mvp").getByText("Kim Lee").waitFor();
    assert.deepEqual(
      await shown(p)
        .locator("section")
        .filter({ has: p.getByRole("heading", { name: "Your game" }) })
        .locator("dd")
        .allTextContents(),
      ["1", "1", "2", "0"],
    );
    const timeline = p.getByRole("region", { name: "Goals by period" });
    await timeline.getByText("1:43").waitFor();
    assert.deepEqual(
      await timeline.locator(".goal-timeline__period").allTextContents(),
      ["", "OT"],
    );
    await timeline.getByText(/Jo Park/).waitFor();
    assert.ok(
      await timeline.evaluate((el) =>
        Boolean(
          el.compareDocumentPosition(
            document.querySelector(".gd-info-attendance"),
          ) & Node.DOCUMENT_POSITION_FOLLOWING,
        ),
      ),
      "Goals precede attendance",
    );
    assert.deepEqual(
      await p.locator(".gd-info-attendance dd").allTextContents(),
      ["0", "1", "0", "5"],
    );
    await noOverflow(t, "Game recap");
    await shot(t, "game-recap");
    await p.reload();
    await shown(p).waitFor();
    await backControl(p).click();
    await row.waitFor();
    await focused.waitFor();
    assert.deepEqual(params(p), opened);
    await openGame();
    await nav(p).getByRole("link", { name: "Full lineup" }).click();
    await openPlace(t, "lineup").waitFor();
    await goPlace(t, "after");
    await wrapUp(p).waitFor();
    assert.deepEqual(params(p), {
      ...selection,
      origin: "schedule",
      tab: "after",
    });
    await p.goBack();
    await openPlace(t, "lineup").waitFor();
    assert.deepEqual(params(p), {
      ...selection,
      origin: "schedule",
      tab: "lineup",
    });
    await p.goForward();
    await wrapUp(p).waitFor();
    assert.deepEqual(params(p), {
      ...selection,
      origin: "schedule",
      tab: "after",
    });
    // A finished game has the whole page: its menu is behind Details at every width.
    await p.getByRole("button", { name: "Details" }).first().click();
    await p
      .locator(".rally-day__menu")
      .getByRole("link", { name: "Change game" })
      .click();
    await row.waitFor();
    await focused.waitFor();
    assert.deepEqual(params(p), selection);
    assert.deepEqual(t.writes, []);
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
  if (size[0] === "desktop") return;
  // This game is the bar's Lineup: opened from outside, a phone's header has no Back on it, and
  // "Change game" leads to the same return address.
  const leave = async (p) => {
    if (size[0] !== "phone") return backControl(p).click();
    await p.getByRole("button", { name: "Options" }).click();
    await p.getByRole("link", { name: "Change game" }).click();
  };
  {
    const t = await open(size, (s) => {
      s.games = [lineupGame({ roster: null, information })];
    });
    const p = t.page;
    await p.goto(url());
    await today(p);
    await details(p).click();
    await shown(p).waitFor();
    await p.getByText("No lineup yet").waitFor();
    await p.goto(
      `${url("/g1")}&tab=game&team=t2&day=2030-02-29&view=["month"]&origin=schedule&return=https://example.invalid`,
    );
    await shown(p).waitFor();
    await leave(p);
    await days(p)
      .getByRole("heading", { level: 2, name: /Wolves/ })
      .waitFor();
    await p.waitForURL((url) => url.searchParams.has("mode"));
    assert.deepEqual(params(p), {
      guild: guildId,
      team: "t1",
      day: h.clubDate(now),
      view: "agenda",
      mode: "mine",
    });
    await p.goto(
      `${url("/g1")}&tab=game&team=t2&origin=https://example.invalid&day=2030-01-01&view=month`,
    );
    await shown(p).waitFor();
    if (size[0] === "phone") await leave(p);
    else await p.getByRole("link", { name: "Back", exact: true }).click();
    await today(p);
    await details(p).waitFor();
    assert.deepEqual(params(p), { guild: guildId, team: "t1" });
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
}
