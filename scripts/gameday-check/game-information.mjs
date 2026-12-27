import assert from "node:assert/strict";
import { backControl } from "../account-controls.mjs";
import { days, openBeside, openLine } from "../calendar-lines.mjs";

const information = {
  seated: ["p1", "p2", "p3", "p4", "p5"],
  maybe: 1,
  out: 1,
  waitlist: 2,
  noReply: 3,
  duties: 0,
};

const params = (page) => Object.fromEntries(new URL(page.url()).searchParams);
const page = (p) => p.locator(".rally-game");
/** A block of the game's page, by the start of its heading, whether it is open or shut. */
const heading = (p, name) => page(p).getByRole("button", { name }).first();
const openBlock = async (p, name) => {
  await heading(p, name).click();
  const block = page(p).getByRole("region", { name }).last();
  await block.waitFor();
  return block;
};
/** The numbers of a definition list, as "term value". */
const counts = (scope) =>
  scope
    .locator("dl")
    .first()
    .evaluate((list) =>
      [...list.querySelectorAll("dt")].map(
        (term) =>
          `${term.textContent} ${term.parentElement.querySelector("dd").textContent}`,
      ),
    );
const facts = async (scope) =>
  (await scope.getByRole("listitem").allTextContents()).map((line) =>
    line.replace(/\s+/g, " "),
  );

/** The same address survives a threshold, a reload and a trip back to the calendar. */
export async function run(h, size) {
  const { open, lineupGame, now, url, guildId, shot, noOverflow, openPlace } =
    h;
  const desktop = size[0] === "desktop";
  /** The game's menu and side: beside the page, or behind Details below the desktop width. */
  const pane = async (p) => {
    if (!desktop) await p.getByRole("button", { name: "Details" }).click();
    const side = p.locator(".rally-day__pane");
    await side.waitFor();
    return side;
  };
  const shut = async (p) => {
    if (desktop) return;
    await p.keyboard.press("Escape");
    await p.getByRole("dialog", { name: "Details" }).waitFor({
      state: "detached",
    });
    await p.locator("button:focus", { hasText: "Details" }).waitFor();
  };
  {
    const g = lineupGame({
      note: "Meet at the east entrance",
      rink: "Kraken Community Iceplex",
      lockerRoom: "4",
      room: {
        label: "4",
        source: "team",
        canReport: true,
        revision: "first",
        reportedBy: "Kim Lee",
        reportedAt: now,
      },
      jersey: "dark",
      endsAt: now + 110 * 60,
      cardUrl: "https://discord.com/channels/1/2/3",
      rollCall: { by: "Sam", at: now },
      watch: [
        { name: "Cal Brandt", games: 12, goals: 7, assists: 4, points: 11 },
      ],
      information,
    });
    // A private move has swapped the wings. The page still shows what was published.
    g.roster.slots = g.roster.slots.map((row) =>
      row.slot === "L1W1"
        ? { ...row, personId: "p3" }
        : row.slot === "L1W2"
          ? { ...row, personId: "p2" }
          : row,
    );
    // The zone is said only to a reader who is elsewhere.
    const t = await open(
      size,
      (s) => {
        s.games = [g];
      },
      { timezoneId: "UTC" },
    );
    const p = t.page;
    await p.clock.install({ time: now * 1000 });
    await p.goto(`${url("/g1")}&team=t1&tab=game`);
    await page(p)
      // "Tonight" from five in the afternoon, "Tomorrow" just before midnight.
      .getByRole("heading", {
        level: 2,
        name: /^To(day|night|morrow) in \d+ min/,
      })
      .waitFor();
    await page(p).getByText("Wolves", { exact: true }).first().waitFor();
    await page(p)
      .locator("time", { hasText: /^\d{1,2}:\d\d$/ })
      .first()
      .waitFor();
    assert.deepEqual(await counts(page(p)), [
      "In 5",
      "Maybe 1",
      "Out 1",
      "Waitlist 2",
      "No reply 3",
    ]);
    const said = await facts(page(p));
    for (const fact of [
      /Kraken Community Iceplex/,
      // A game that ends after midnight says the day too.
      /^Until ([A-Z][a-z]{2} )?\d{1,2}:\d\d [AP]M PT$/,
      /^Room 4$/,
      /^Away$/,
      /^Dark jersey$/,
      /^Roll call by Sam$/,
    ])
      assert.ok(
        said.some((line) => fact.test(line)),
        `${fact} in ${said.join(" | ")}`,
      );
    await page(p)
      .getByRole("link", { name: /Kraken Community Iceplex/ })
      .waitFor();
    await page(p).getByText("Meet at the east entrance").waitFor();
    for (const name of ["Edit lineup", "Roll call", "Wrap-up"])
      await page(p).getByRole("link", { name, exact: true }).waitFor();
    // Squeezed to its narrowest, a way still keeps its word whole.
    assert.equal(
      await page(p)
        .getByRole("link", { name: "Wrap-up", exact: true })
        .evaluate((link) => {
          link.style.cssText = "inline-size: 1px; flex: none";
          const range = document.createRange();
          range.selectNodeContents(link.querySelector("span"));
          const tops = [...range.getClientRects()].map((r) =>
            Math.round(r.top),
          );
          link.style.cssText = "";
          return new Set(tops).size;
        }),
      1,
      "Wrap-up is broken in two",
    );
    assert.match(
      await page(p)
        .getByRole("link", { name: "Directions" })
        .getAttribute("href"),
      /10601%205th%20Ave/,
    );
    // The room: who said it, the way to say otherwise, and back to where it was pressed.
    const room = page(p).getByRole("button", {
      name: "Room 4",
      exact: true,
    });
    await room.click();
    // A dialog below the desktop width, a part of the side pane at it.
    const task = p.getByRole(desktop ? "region" : "dialog", {
      name: "Locker room",
    });
    await task.getByText("Shared by Kim Lee").waitFor();
    await task.getByRole("link", { name: "Rink guide" }).waitFor();
    await task.getByRole("button", { name: "Update room" }).waitFor();
    await task.getByRole("button", { name: "Close" }).click();
    await task.waitFor({ state: "detached" });
    await p.locator(".rally-game__fact:focus").waitFor();
    const side = await pane(p);
    await side.getByRole("heading", { name: "Announcements" }).waitFor();
    await side.getByRole("heading", { name: "Team events" }).waitFor();
    assert.equal(
      await side
        .getByRole("link", { name: "Open in Discord" })
        .getAttribute("href"),
      g.cardUrl,
    );
    await side.getByRole("button", { name: "Edit game" }).waitFor();
    await shut(p);
    await noOverflow(t, "Game page");
    await shot(t, "game-details");
    const lineup = await openBlock(p, /^Published lineup/);
    await heading(p, /unpublished change/).waitFor();
    await lineup.getByRole("img", { name: /^Left wing, Sam Ortiz/ }).waitFor();
    await lineup.getByRole("img", { name: "Goalie, open" }).waitFor();
    const watch = await openBlock(p, /^Players to look out for/);
    await watch.getByRole("heading", { name: "Cal Brandt" }).waitFor();
    assert.deepEqual(await counts(watch), ["GP 12", "G 7", "A 4", "P 11"]);
    // Puck drop: the page says so on its own, and the scouting closes.
    await t.advance(39 * 60000);
    await page(p)
      .getByRole("button", { name: /On now/ })
      .first()
      .waitFor();
    await heading(p, /^Players to look out for/).waitFor({ state: "detached" });
    assert.equal(params(p).tab, "game");
    // Past the end with no score.
    await t.advance(72 * 60000);
    await page(p).getByText("Played", { exact: true }).waitFor();
    await p.reload();
    await page(p).getByText("No score reported").first().waitFor();
    const marks = await openBlock(p, /^Roll call/);
    assert.ok((await counts(marks)).includes("Unmarked 6"));
    assert.equal(
      await page(p).getByRole("list", { name: "Our goals" }).count(),
      0,
    );
    assert.equal(params(p).tab, "game");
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
      rollCall: { by: "Sam", at: recap },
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
    const t = await open(
      size,
      (s) => {
        s.games = [g];
        s.now = recap;
        s.played = [{ ...g, wrapUp: true }];
      },
      { timezoneId: "UTC" },
    );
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
    const row = days(p).getByRole("heading", { level: 2, name: /Wolves/ });
    const focused = p.locator("[data-job] .ui-strip__press:focus");
    const openGame = async () => {
      await openLine(p, /Wolves/);
      // The way to the game stands with what the line touches.
      const beside = await openBeside(p);
      await beside.getByRole("link", { name: "Game details" }).click();
      await page(p).waitFor();
    };
    await row.filter({ hasText: /2–1/ }).waitFor();
    await openGame();
    assert.deepEqual(params(p), {
      ...opened,
      origin: "schedule",
      tab: "game",
    });
    await heading(p, /Unofficial, OT/).waitFor();
    await page(p).getByText(/2–1/).first().waitFor();
    // Once played, the page still says when it was.
    assert.ok(
      (await facts(page(p))).some((line) =>
        /^9:15.{1,3}10:30 PM( PT)?$/.test(line),
      ),
    );
    const marks = await openBlock(p, /^Roll call/);
    await heading(p, /^Roll call 1 of 6, Sam/).waitFor();
    assert.deepEqual(await counts(marks), [
      "Here 0",
      "Late 1",
      "No-show 0",
      "Unmarked 5",
    ]);
    await marks
      .getByRole("listitem")
      .filter({ hasText: /Jo Park.*Late/ })
      .waitFor();
    const night = await openBlock(p, /^Our goals/);
    await night.getByText("Kim Lee").first().waitFor();
    await night.getByText("MVP", { exact: true }).waitFor();
    const goals = night.getByRole("list", { name: "Our goals" });
    assert.equal(await goals.getByRole("listitem").count(), 2);
    const late = goals.getByRole("listitem").filter({ hasText: /Jo Park/ });
    assert.match(await late.textContent(), /OT\s*1:43/);
    assert.doesNotMatch(await late.textContent(), /01:43/);
    await night.getByRole("heading", { name: "Your game" }).waitFor();
    assert.deepEqual(await night.locator("dd").allTextContents(), [
      "1",
      "1",
      "2",
      "0",
    ]);
    await night.getByRole("heading", { name: "Penalties" }).waitFor();
    await night.getByText("None", { exact: true }).waitFor();
    await noOverflow(t, "Wrap-up");
    await shot(t, "game-recap");
    await p.reload();
    await page(p).waitFor();
    // Back is in a phone's header; wider, the other team's name is the way to the same line.
    const back = async () => {
      if (size[0] === "phone") return backControl(p).click();
      await page(p)
        .getByRole("link", { name: /^Change game, / })
        .click();
    };
    await back();
    await row.waitFor();
    await focused.waitFor();
    assert.deepEqual(params(p), opened);
    await openGame();
    await openBlock(p, /lineup/i);
    await page(p)
      .getByRole("link", { name: "Open lineup", exact: true })
      .click();
    await openPlace(t, "lineup").waitFor();
    assert.deepEqual(params(p), {
      ...selection,
      origin: "schedule",
      tab: "lineup",
    });
    await p.goBack();
    await page(p).getByRole("link", { name: "Wrap-up", exact: true }).click();
    await p.waitForURL((next) => next.searchParams.get("tab") === "after");
    await p.goBack();
    await page(p).waitFor();
    await p.goForward();
    await p.waitForURL((next) => next.searchParams.get("tab") === "after");
    await p.goBack();
    await page(p).waitFor();
    await page(p)
      .getByRole("link", { name: /^Change game, / })
      .click();
    await row.waitFor();
    await focused.waitFor();
    assert.deepEqual(params(p), opened);
    assert.deepEqual(t.writes, []);
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
  {
    // Called off, with nobody seated: the page says both, and keeps every way on.
    const t = await open(size, (s) => {
      s.games = [
        lineupGame({ status: "cancelled", roster: null, information }),
      ];
    });
    const p = t.page;
    await p.goto(`${url("/g1")}&team=t1&tab=game`);
    await page(p)
      .getByRole("heading", { name: /Cancelled/ })
      .waitFor();
    assert.ok((await facts(page(p))).includes("No lineup"));
    await page(p).getByRole("link", { name: "Calendar" }).waitFor();
    const side = await pane(p);
    for (const name of ["Lineup", "Roll call", "Wrap-up"])
      await side.getByRole("link", { name, exact: true }).waitFor();
    await shut(p);
    await page(p).getByRole("button", { name: "Restore game" }).waitFor();
    assert.deepEqual(t.writes, []);
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
  {
    // Called off and past its start: there is no roll to call from the lineup.
    const t = await open(size, (s) => {
      s.games = [
        lineupGame({
          status: "cancelled",
          startsAt: now - 600,
          information,
        }),
      ];
    });
    const p = t.page;
    await p.goto(`${url("/g1")}&team=t1&tab=game`);
    const side = await pane(p);
    await side
      .getByRole("link", { name: "Rulebook" })
      .waitFor({ timeout: 5000 });
    await shut(p);
    await openBlock(p, /lineup/i);
    assert.equal(
      await page(p).getByRole("link", { name: "Roll call" }).count(),
      0,
    );
    await t.context.close();
  }
  if (desktop) return;
  // This game is the bar's Lineup: opened from outside, a phone's header has no Back on it, and
  // the other team's name leads to the same return address.
  const leave = (p) =>
    page(p)
      .getByRole("link", { name: /^Change game, / })
      .click();
  {
    const t = await open(size, (s) => {
      s.games = [lineupGame({ roster: null, information })];
    });
    const p = t.page;
    await p.goto(
      `${url("/g1")}&tab=game&team=t2&day=2030-02-29&view=["month"]&origin=schedule&return=https://example.invalid`,
    );
    await heading(p, /^No lineup yet|^Who.s in/).waitFor();
    await leave(p);
    await days(p)
      .getByRole("heading", { level: 2, name: /Wolves/ })
      .waitFor();
    await p.waitForURL((next) => next.searchParams.has("mode"));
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
    await page(p).waitFor();
    await leave(p);
    await p.waitForURL((next) => !next.pathname.endsWith("/g1"));
    assert.deepEqual(params(p), { guild: guildId, team: "t1" });
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
}
