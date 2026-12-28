import assert from "node:assert/strict";
import { backControl, pickTeam } from "../account-controls.mjs";
import { days } from "../calendar-lines.mjs";
import { asSaid } from "../said.mjs";

/** Shared links and team changes must never silently change the recipient of the next action. */
export async function run(h, size) {
  const { guildId, origin, url, open, noOverflow, shot, game } = h;
  const teams = [
    { id: "t1", name: "Ice Owls", logo: null },
    { id: "t2", name: "Barn Owls", logo: null },
  ];
  const multi = (s) => {
    s.teams = teams;
    s.games = [game("g1"), game("g2", { team: teams[1], teamId: "t2" })];
  };
  const home = (team) => `${url()}&team=${team}`;
  const switchTo = async (page, name) => {
    await pickTeam(page, name);
  };

  {
    // A manager sees every team in today, but its games list is only for C/A seats.
    const t = await open(size, multi);
    const { page, server } = t;
    const who = {
      viewer: server.viewer,
      guildId,
      csrf: server.csrf,
      timeZone: "America/Los_Angeles",
    };
    const reads = [];
    await page.route(`${origin}/api/gameday/today**`, (route) =>
      route.fulfill({ json: { ...who, teams, games: [], calledOff: [] } }),
    );
    await page.route(`${origin}/api/gameday/home**`, (route) => {
      reads.push(new URL(route.request().url()).searchParams.get("team"));
      return route.fallback();
    });
    await page.route(`${origin}/api/gameday/players**`, (route) => {
      const team = new URL(route.request().url()).searchParams.get("team");
      return route.fulfill({
        json: {
          ...who,
          count: 1,
          groups: [
            {
              kind: "skater",
              position: "C",
              players: [
                {
                  personId: "p1",
                  name: team === "t2" ? "Red player" : "Blue player",
                  number: "00",
                  positions: ["C"],
                  rank: "player",
                  known: { discord: null, league: null, missing: null },
                },
              ],
            },
          ],
        },
      });
    });
    await page.goto(home("t2"));
    const red = page.getByRole("banner").getByText("Barn Owls");
    await page.getByText("vs Fog Hawks").first().waitFor();
    await red.waitFor();
    assert.deepEqual(
      [...new Set(reads)],
      ["t2"],
      "never read an unselected team's Home",
    );
    assert.equal(await page.getByText("No games", { exact: true }).count(), 0);
    await noOverflow(t, "manager team choice");
    await shot(t, "scope-manager");
    // The side keeps each group shut until it is asked for.
    if (size[0] === "tablet" || size[0] === "desktop")
      await page.getByRole("button", { name: "Team", exact: true }).click();
    await h.toPlace(page, /^Players/);
    await page.getByText("Red player").waitFor();
    assert.equal(await page.getByRole("link", { name: /^Back/ }).count(), 0);
    await h.toPlace(
      page,
      /^(\s*, \d+ left)?\s*Next(\s*, \d+ left|\s+\d+ to do)?\s*$/,
    );
    await page.waitForURL(home("t2"));
    await page.getByText("vs Fog Hawks").first().waitFor();
    await switchTo(page, "Ice Owls");
    await page.getByText("vs Wolves").first().waitFor();
    await page.goto(url("/g2"));
    // The bar names the team, the page names the other side.
    await page.getByRole("heading", { name: /vs Fog Hawks/ }).waitFor();
    await page
      .getByText("Barn Owls", { exact: true })
      .filter({ visible: true })
      .first()
      .waitFor();
    // Beside the standing menu there is no Back: its way home is "Next".
    await (size[0] === "phone"
      ? backControl(page)
      : page
          .getByRole("navigation", { name: "Places" })
          .getByRole("link", { name: "Next", exact: true })
    ).click();
    await page.waitForURL(home("t2"));
    await page.getByText("vs Fog Hawks").first().waitFor();
    await page.reload();
    await page.getByText("vs Fog Hawks").first().waitFor();

    // An explicit unavailable team is not permission to act on the remembered team.
    await page.unroute(`${origin}/api/gameday/today**`);
    server.teams = [teams[0]];
    reads.length = 0;
    await page.goto(home("missing"));
    await page.getByRole("heading", { name: "Team not found" }).waitFor();
    assert.deepEqual(reads, []);
    await page.getByRole("link", { name: "My team" }).click();
    await page.getByText("vs Wolves").first().waitFor();
    await t.context.close();
  }

  {
    const t = await open(size, multi);
    const { page } = t;
    const seats = [];
    await page.route(`${origin}/api/gameday/bench/subs**`, (route) => {
      const params = new URL(route.request().url()).searchParams;
      seats.push([params.get("team"), params.get("game")]);
      return route.fulfill({
        json: {
          list: [],
          version: 0,
          addable: [],
          asks: [],
          candidates: { skater: [], goalie: [] },
          csrf: "csrf",
          timeZone: "America/Los_Angeles",
        },
      });
    });
    const find = (id) =>
      `${url("/team/find-sub")}&team=t1&game=${id}&kind=skater&position=C`;
    await page.goto(find("g1"));
    await page.getByRole("link", { name: "Add sub", exact: true }).waitFor();
    // Below the side's width the asking covers the header: it is closed before the team changes.
    if (page.viewportSize().width < 1100) {
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await page.getByRole("dialog").waitFor({ state: "detached" });
    }
    await switchTo(page, "Barn Owls");
    await page.waitForURL(home("t2"));
    await page.getByText("vs Fog Hawks").first().waitFor();
    assert.ok(seats.every(([team, id]) => team === "t1" && id === "g1"));
    await shot(t, "scope-find-switch");

    // Home is a bounded sample. A linked game must belong to the selected team.
    t.server.shown.set("far", game("far"));
    await page.goto(find("far"));
    await page.getByRole("link", { name: "Add sub", exact: true }).waitFor();
    assert.deepEqual(seats.at(-1), ["t1", "far"]);
    await page.goto(find("g2"));
    await page.getByText(asSaid("Game not found.")).waitFor();
    assert.ok(!seats.some(([, id]) => id === "g2"));
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.waitForURL(home("t1"));
    await t.context.close();
  }

  {
    const t = await open(size, (s) => {
      s.teams = [];
    });
    const { page, server } = t;
    await page.goto(url());
    await page.getByRole("heading", { name: "No teams" }).waitFor();
    await shot(t, "scope-empty");
    server.teams = teams;
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByText("vs Wolves").first().waitFor();

    let failure = "games";
    const fail = (route) =>
      route.fulfill({ status: 503, json: { error: "Unavailable." } });
    await page.route(`${origin}/api/gameday/calendar**`, (route) =>
      failure === "games" ? fail(route) : route.fallback(),
    );
    await page.route(`${origin}/api/gameday/bench/events**`, (route) =>
      failure === "events" ? fail(route) : route.fallback(),
    );
    await page.goto(`${url("/team/games")}&team=t1`);
    const failurePanel = page.locator(".failure");
    // Without games there is no calendar: the page is what failed.
    const lost = page.getByRole("heading", { name: "Couldn’t load games" });
    await lost.waitFor();
    await noOverflow(t, "games unavailable");
    await shot(t, "scope-games-unavailable");
    failure = "";
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await days(page)
      .getByRole("heading", { level: 2, name: /Wolves/ })
      .waitFor();
    failure = "events";
    await page.reload();
    await days(page)
      .getByRole("heading", { level: 2, name: /Wolves/ })
      .waitFor();
    await failurePanel.getByText("Couldn’t load events").waitFor();
    await noOverflow(t, "events unavailable");
    await shot(t, "scope-events-unavailable");
    failure = "";
    await failurePanel.getByRole("button", { name: "Try again" }).click();
    await failurePanel.waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Add", exact: true }).click();
    // One sheet adds every kind of entry; an event is one of its choices.
    await page
      .getByRole("radio", { name: "Event", exact: true })
      .check({ force: true });
    await page.getByRole("button", { name: "Add event" }).waitFor();
    // Nothing is typed yet, so the kind alone asks no question.
    await page.keyboard.press("Escape");
    await page
      .getByRole("dialog", { name: "Add to calendar" })
      .waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("link", { name: /^Back/ }).count(), 0);
    await h.toPlace(
      page,
      /^(\s*, \d+ left)?\s*Next(\s*, \d+ left|\s+\d+ to do)?\s*$/,
    );
    await page.waitForURL(home("t1"));
    await t.context.close();
  }

  {
    const t = await open(size, multi);
    const { page } = t;
    let dependent = 0;
    await page.route(`${origin}/api/gameday/today**`, (route) =>
      route.fulfill({
        status: 403,
        json: { error: "Teams is off.", code: "teams-off" },
      }),
    );
    await page.route(`${origin}/api/gameday/calendar**`, (route) => {
      dependent++;
      return route.fallback();
    });
    await page.goto(`${url("/team/games")}&team=t2`);
    await page.getByText("Teams is off.").waitFor();
    assert.equal(dependent, 0);
    assert.equal(
      await page.getByRole("button", { name: "Add", exact: true }).count(),
      0,
    );
    await t.context.close();
  }
}
