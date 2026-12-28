import assert from "node:assert/strict";
import {
  accountTrigger,
  openAccount,
  openClubs,
  teamChoice,
} from "../account-controls.mjs";
import { userAgent } from "../mobile-browser-fixture.mjs";
import { setTextScale } from "../player-checks/fixture.mjs";

/** The team id is only meaningful inside its server. Previewing another
 * server must never change the current team or warm it from a stale read. */
export async function run(h, size) {
  const { guildId, origin, logo } = h;
  const home = { guildId, name: "Pacific Hockey", icon: null };
  const away = {
    guildId: "100000000000000003",
    name:
      size[0] === "phone"
        ? "Cedar Club Northwest Regional Hockey Association"
        : "Cedar Club",
    icon: null,
  };
  const other = {
    guildId: "100000000000000004",
    name: "Player only",
    icon: null,
  };
  const teams = [
    { id: "t1", name: "Cedar Rapids", logo: logo("#128879") },
    { id: "t2", name: "Timber Wolves", logo: logo("#207ad4") },
  ];
  const captain = size[0] !== "desktop";
  const t = await h.open(
    size,
    (s) => {
      s.teams.push({ id: "t2", name: "Barn Owls", logo: logo("#ef3844") });
    },
    size[0] === "phone" ? { userAgent: userAgent("Rally", "iOS") } : {},
  );
  const { page, server } = t;
  const button = (name) => page.getByRole("button", { name });
  const dialog = page.getByRole("dialog");
  const team = (name) =>
    dialog
      .getByRole("group", { name: "Team", exact: true })
      .getByRole("button", { name });
  const trigger = accountTrigger(page);
  const awayButton = button(/Cedar Club/);
  const saved = () =>
    page.evaluate(() => localStorage.getItem("sharpen-server"));
  const destinations = [];
  let failure;
  const club = (item) => ({ id: item.guildId, name: item.name, icon: null });
  const who = {
    guildId: away.guildId,
    timeZone: "America/Los_Angeles",
    date: h.clubDate(server.now),
    now: server.now,
    viewer: { ...server.viewer, personId: "other-profile" },
    csrf: server.csrf,
    teams,
    calledOff: [],
  };
  await page.route(`${origin}/api/**`, (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const answer = (json) => route.fulfill({ json });
    if (pathname === "/api/apps")
      return answer({
        apps: [
          { id: "player", servers: [home, away, other] },
          { id: "gameday", servers: captain ? [home, away] : [home] },
          {
            id: "dashboard",
            servers: [
              { ...away, teams },
              { ...other, teams },
            ],
          },
        ],
      });
    if (pathname === "/api/servers" || pathname === "/api/profile-servers")
      return answer({
        servers: [
          club(home),
          { ...club(away), manager: !captain },
          { ...club(other), operator: true },
        ],
      });
    if (searchParams.get("guild") !== away.guildId) return route.fallback();
    if (pathname === "/api/gameday/today") {
      if (failure)
        return route.fulfill({
          status: failure,
          json: { error: "Unavailable." },
        });
      return answer({ ...who, games: [] });
    }
    if (pathname === "/api/profile")
      return answer({
        ...who,
        server: club(away),
        enabledModules: ["team"],
        manager: !captain,
        profile: { discord_id: server.viewer.discordId, name: "Hollander" },
      });
    if (pathname === "/api/gameday/home") {
      destinations.push(searchParams.get("team"));
      return answer({
        ...who,
        team: teams[0],
        today: null,
        upcoming: [],
        played: [],
        attention: [],
        players: 10,
        subs: 0,
      });
    }
    return route.fallback();
  });
  try {
    const start = `${h.url("/team/calendar")}&team=t1&day=2026-12-09&view=month&mode=mine`;
    await page.goto(start);
    await page.locator(".calendar-schedule [data-day]").first().waitFor();
    const previous = await saved();
    const center = await openAccount(page);
    await teamChoice(page, /Ice Owls/)
      .and(center.locator('[aria-pressed="true"]'))
      .waitFor();
    await h.shot(t, "rally-account-servers");
    await center
      .getByRole("button", { name: "Switch server, Pacific Hockey" })
      .click();
    await dialog.getByRole("heading", { name: "Switch server" }).waitFor();
    assert.equal(await dialog.getByText("Player only").count(), 0);
    assert.equal(await dialog.getByRole("radio").count(), 0);
    await h.shot(t, "rally-servers");
    await dialog
      .getByRole("button", { name: "Pacific Hockey", exact: true })
      .click();
    assert.equal(await team(/Ice Owls/).getAttribute("aria-pressed"), "true");
    await team(/Barn Owls/).click();
    await page.waitForURL((url) => url.searchParams.get("team") === "t2");
    assert.equal(new URL(page.url()).searchParams.get("view"), "month");

    await page.getByRole("banner").getByText("Barn Owls").waitFor();
    await openClubs(page, "Pacific Hockey");
    await awayButton.click();
    await team("Cedar Rapids").and(page.locator(":focus")).waitFor();
    assert.equal(
      await team("Timber Wolves").getAttribute("aria-pressed"),
      "false",
    );
    assert.equal(await team(/Barn Owls/).count(), 0);
    assert.equal(await saved(), previous);
    await h.shot(t, "rally-teams");
    if (size[0] === "phone") {
      const viewport = page.viewportSize();
      await page.setViewportSize({ width: 320, height: 480 });
      await setTextScale(page, 200);
      await team("Timber Wolves").scrollIntoViewIfNeeded();
      await h.noOverflow(t, "Large team picker");
      const back = await button("Back to Switch server").boundingBox();
      const panel = await dialog.boundingBox();
      assert.ok(back.y >= panel.y, "Keep Back in reach when the list scrolls");
      await setTextScale(page, null);
      await page.setViewportSize(viewport);
    }
    await button("Back to Switch server").click();
    await awayButton.and(page.locator(":focus")).waitFor();
    // Escape steps out a level, then closes the account.
    await page.keyboard.press("Escape");
    await button(/Switch server, Pacific Hockey/)
      .and(page.locator(":focus"))
      .waitFor();
    await page.keyboard.press("Escape");
    await trigger.and(page.locator(":focus")).waitFor();
    assert.equal(await saved(), previous);

    // The same server was just viewed. Reconfirm before showing any names.
    await openClubs(page, "Pacific Hockey");
    failure = 403;
    await awayButton.click();
    await dialog.getByText("No teams").waitFor();
    assert.equal(await team("Cedar Rapids").count(), 0);
    await button("Back to Switch server").click();
    failure = 503;
    await awayButton.click();
    await button("Try again").waitFor();
    failure = undefined;
    await button("Try again").click();
    await team("Cedar Rapids").click();
    await page.getByRole("heading", { name: "No upcoming games" }).waitFor();
    const url = new URL(page.url());
    assert.equal(url.pathname, "/apps/gameday");
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      guild: away.guildId,
      team: "t1",
    });
    assert.equal(await saved(), away.guildId);
    assert.deepEqual([...new Set(destinations)], ["t1"]);
    await page.getByRole("banner").getByText("Cedar Rapids").waitFor();
    await openAccount(page);
    await button(/Switch server, Cedar Club/).waitFor();
    await teamChoice(page, /Cedar Rapids/)
      .and(dialog.locator('[aria-pressed="true"]'))
      .waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await h.noOverflow(t, "Rally server change");
    assert.deepEqual(t.errors, []);
    assert.deepEqual(t.writes, []);
  } finally {
    await t.context.close();
  }
}
