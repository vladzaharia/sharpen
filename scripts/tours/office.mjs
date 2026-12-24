import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fixtureMedia, serverIcon } from "../browser-media.mjs";
import { postExamples } from "../office-fixture.mjs";
import { setTextScale } from "../player-checks/fixture.mjs";
import { administrator, staffProfile } from "../staff-fixture.mjs";
import {
  button,
  checkCue,
  chooseTour,
  coach,
  mockTours,
  offer,
  target,
} from "./harness.mjs";

const fixture = async (name) =>
  JSON.parse(
    await readFile(
      new URL(`../../test/fixtures/${name}.json`, import.meta.url),
      "utf8",
    ),
  );
const dashboard = await fixture("dashboard");
const settings = await fixture("settings");
const guildId = "100000000000000009";
const timeZone = "America/Los_Angeles";
const team = {
  id: "5c4533ae-612f-4a56-9e89-249a55dac16c",
  name: "Ice Owls",
  label_color: "#82dce3",
  role_ids: ["100000000000000500"],
  logo_emoji_id: null,
  logo_emoji_name: null,
};
const manager = {
  administrator: false,
  manager: true,
  operator: false,
  scheduler: false,
};
const operator = { ...manager, manager: false, operator: true };
const scheduler = { ...manager, manager: false, scheduler: true };
const admin = { ...manager, administrator: true };
const both = { ...operator, scheduler: true };
const offices = [
  "officeTeam",
  "officeGames",
  "officeSessions",
  "officeRing",
  "officeAccess",
  "officeIce",
  "teams-manage",
  "sharpening-manage",
];

// Use independent grants, including servers without any teams. Even if a
// cached picker still names all the jobs, a revoked grant must win.
async function staff(page, origin, club, writes) {
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  await fixtureMedia(page);
  await page.route(`${origin}/api/**`, (route) => {
    const req = route.request();
    const { pathname, searchParams } = new URL(req.url());
    if (req.method() !== "GET") {
      writes.push(pathname);
      return route.fulfill({ status: 403, json: { error: "Read only" } });
    }
    const { enabledModules, grants, empty } = club;
    const teams = empty === "teams" ? [] : [team];
    const ok = (json) => route.fulfill({ json });
    const server = { name: "Harbor Hockey", icon: serverIcon };
    const account = { guildId, csrf: "fixture-csrf", enabledModules };
    const now = Math.floor(Date.now() / 1000);
    switch (pathname) {
      case "/api/servers":
        return ok({ servers: [{ ...server, id: guildId, ...grants }] });
      case "/api/profile":
        return staffProfile(route, enabledModules, grants);
      case "/api/apps":
        return ok({
          apps: [
            {
              id: "dashboard",
              route: "/dashboard",
              embedded: "browser",
              servers: [{ ...server, guildId, context: "" }],
            },
          ],
        });
      case "/api/dashboard":
        return ok({
          ...dashboard,
          ...account,
          settings: { ...dashboard.settings, timeZone },
          schedulingOnly: !grants.operator,
          channels:
            empty === "channels"
              ? []
              : [{ id: "100000000000000003", name: "sharpening" }],
          sessions: grants.operator ? dashboard.sessions : [],
          hollows:
            empty === "rings"
              ? dashboard.hollows.map((h) => ({ ...h, enabled: false }))
              : dashboard.hollows,
        });
      case "/api/settings":
        if (searchParams.has("sync")) return ok([]);
        if (searchParams.has("example"))
          return ok(postExamples[searchParams.get("example")]);
        return ok({
          ...settings,
          ...account,
          settings: { ...settings.settings, timeZone },
          access: {
            ...settings.access,
            administrator: grants.administrator,
            manager: grants.manager,
            organizer: grants.scheduler,
            sharpener: grants.operator,
          },
          actor: { ...settings.actor, canSwitchModules: grants.administrator },
          own: {
            "ice-times": {
              ...settings.own["ice-times"],
              area: empty === "area" ? null : "seattle",
              follow: empty === "area" || empty === "rinks" ? [] : ["rink:1"],
              followChoices:
                empty === "area"
                  ? []
                  : [
                      { value: "rink:1", label: "Olympicview Arena" },
                      { value: "rink:2", label: "Lynnwood Ice Center" },
                    ],
              postTimeLabel: "Post time (Pacific Time)",
            },
          },
        });
      case "/api/team/overview":
        return ok({
          teams: [],
          manager: true,
          players: true,
          league: true,
          games: true,
          likelySuspensions: 0,
        });
      case "/api/teams":
        return ok({
          ...account,
          manager: true,
          teamModule: true,
          teams,
          channels: [],
          emojis: [],
          logos: {},
          leagueLogos: {},
          roles: [{ id: team.role_ids[0], name: team.name, color: null }],
          guildRoleIds: team.role_ids,
          rankRoleIds: [],
          suggestions: [],
          links: teams.map(({ id }) => ({
            id,
            channelId: null,
            roles: [{ id: team.role_ids[0] }],
            posts: 0,
            thread: null,
            unadded: [],
          })),
        });
      case "/api/team/games":
      case "/api/team/game": {
        const row = {
          id: "next",
          team_id: team.id,
          season_ref: "s1",
          opponent: "Fog Hawks",
          starts_at: now + 86400,
          ends_at: now + 90900,
          time_zone: timeZone,
          rink: "Harbor Ice Center",
          locker_room: "LR5",
          home: 1,
          kind: "game",
          status: "scheduled",
          source: "league",
          edited: [],
          goals_for: null,
          goals_against: null,
          result: null,
          result_source: null,
          previous_starts_at: null,
        };
        const base = { ...account, manager: true, timeZone, now };
        if (pathname === "/api/team/games")
          return ok({
            ...base,
            teams,
            season: "s1",
            seasons: [{ ref: "s1", name: "Fall" }],
            games: empty === "games" || !teams.length ? [] : [row],
          });
        assert.equal(searchParams.get("id"), row.id);
        return ok({
          ...base,
          ...row,
          status: empty === "cancelled" ? "cancelled" : row.status,
          team,
          season: "Fall",
          posts: [],
          changes: [],
          roster: [
            {
              personId: "p1",
              name: "Kim Lee",
              number: "19",
              position: "C",
              kind: "member",
              answer: "none",
              place: null,
              answeredAt: null,
              suspended: false,
              mark: null,
            },
          ],
          counts: {
            in: 0,
            noReply: 1,
            hasGoalie: false,
            skaters: { in: 0, max: 12 },
            goalies: { in: 0, max: 2 },
            waitlist: { skaters: 0, goalies: 0 },
            minDressed: 8,
          },
          resultInfo: { score: null, mvp: null, goals: [] },
        });
      }
      default:
        return route.fulfill({ status: 404, json: { error: "No fixture" } });
    }
  });
}

async function checkLateRing(page, origin, open) {
  // A cross-page job is available while the current inventory is loading.
  const dashboard = `${origin}/api/dashboard**`;
  const release = Promise.withResolvers();
  await page.route(
    dashboard,
    async (route) => {
      await release.promise;
      await route.fallback();
    },
    { times: 1 },
  );
  try {
    const loading = page.waitForRequest(dashboard);
    await open("/hollows", operator, ["sharpening"], "rings");
    await loading;
    const list = await chooseTour(page);
    const jobs = list.locator(".tour-list button");
    const manage = button(list, "Manage sharpening");
    await manage.focus();
    await page.evaluate(() => document.fonts.ready);
    assert.deepEqual(await jobs.allTextContents(), ["Manage sharpening"]);
    const before = await manage.boundingBox();
    assert.ok(before);
    release.resolve();
    await button(list, "Check ring life").waitFor();
    assert.deepEqual((await jobs.allTextContents()).sort(), [
      "Check ring life",
      "Manage sharpening",
    ]);
    assert.deepEqual(
      await manage.boundingBox(),
      before,
      "The focused tour moved",
    );
    assert.deepEqual(
      await manage.evaluate(
        (el, { x, y, width, height }) => ({
          focused: document.activeElement === el,
          hit: el.contains(
            document.elementFromPoint(x + width / 2, y + height / 2),
          ),
        }),
        before,
      ),
      { focused: true, hit: true },
    );
  } finally {
    release.resolve();
  }
}

export async function office({
  browser,
  origin,
  output,
  width,
  height,
  scale = 100,
  filtersOnly,
}) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    const club = {},
      writes = [],
      errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await staff(page, origin, club, writes);
    const state = await mockTours(page, origin, offices);
    const open = async (path, grants, enabledModules, empty) => {
      Object.assign(club, { grants, enabledModules, empty });
      const url = new URL(path, origin);
      url.searchParams.set("guild", guildId);
      await page.goto(url.href);
      await setTextScale(page, scale);
    };
    const shot = (id) =>
      page.screenshot({ path: `${output}/office-${width}-${scale}-${id}.png` });
    const cue = async (name, progress) => {
      await checkCue(page, name, progress);
      await shot(name);
    };
    const next = () => button(coach(page), "Next").click();
    const activate = async (name) => {
      await button(coach(page), "Focus").click();
      assert.ok(
        await target(page, name).evaluate((el) =>
          el.contains(document.activeElement),
        ),
        name,
      );
      await page.keyboard.press("Enter");
    };
    const done = async () => {
      const saved = page.waitForResponse((response) => {
        const request = response.request();
        return (
          new URL(request.url()).pathname === "/api/tours" &&
          request.method() === "POST" &&
          request.postDataJSON().status === "done"
        );
      });
      await button(coach(page), "Done").click();
      await saved;
      await coach(page).waitFor({ state: "detached" });
    };
    const start = async (name) => {
      await offer(page).waitFor();
      assert.equal(await offer(page).locator("h2").textContent(), name);
      assert.equal(
        await offer(page).evaluate((el) => el.contains(document.activeElement)),
        false,
      );
      assert.equal(await coach(page).count(), 0);
      await button(offer(page), "Start tour").click();
    };

    const schedule = async () => {
      await open(`/games?team=${team.id}&q=Fog`, manager, ["team"]);
      const dates = target(page, "office-game-dates");
      for (const view of ["Coming up", "Played"])
        await dates.getByText(view, { exact: true }).waitFor();
    };
    const lines = page.locator(
      `.office-game__lines[aria-label="Who's in"] .office-game__line`,
    );
    const roster = async () => {
      await lines.first().waitFor();
      assert.deepEqual(
        await lines.locator(".office-game__what > b").allTextContents(),
        ["Skaters", "Goalie", "Lineup"],
      );
      assert.deepEqual(
        await lines.locator(".office-game__end").allTextContents(),
        ["0 of 12", "None", "None yet"],
      );
    };
    if (filtersOnly) {
      state.available = [];
      await schedule();
      await shot("dates");
      await open("/games/next", manager, ["team"]);
      await roster();
      await lines.first().scrollIntoViewIfNeeded();
      await shot("roster");
      assert.deepEqual(errors, []);
      assert.deepEqual(writes, []);
      return;
    }

    await open("/settings", admin, []);
    await offer(page).waitFor();
    assert.deepEqual(state.writes, []);
    await shot("invite");
    await start("Check server access");
    await cue("settings-modules", "1 of 3");
    const enlarged = width === 320 && scale === 200;
    // Short enough that the card cannot hold its text whole.
    if (enlarged) await page.setViewportSize({ width, height: 360 });
    await next();
    await cue("office-server-roles", "2 of 3");
    if (enlarged) {
      const copy = coach(page).locator(".coach-copy[tabindex='0']");
      await copy.waitFor();
      const footer = coach(page).locator("footer");
      const before = await footer.boundingBox();
      await page.keyboard.press("End");
      await page.waitForFunction(() => {
        const content = document.querySelector(".coach-copy");
        return (
          content.scrollTop > 0 &&
          content.scrollHeight - content.clientHeight - content.scrollTop < 2
        );
      });
      await shot("reading");
      assert.deepEqual(await footer.boundingBox(), before);
      await page.setViewportSize({ width, height });
    }
    await next();
    await cue("office-server-channels", "3 of 3");
    await done();
    const picker = async (anchor, labels) => {
      // Cross-page tours can appear before this page has its own first step.
      // Wait for the actual control before checking the complete grant list.
      await target(page, anchor).waitFor();
      const list = await chooseTour(page);
      assert.deepEqual(
        (await list.locator(".tour-list button").allTextContents()).sort(),
        labels.sort(),
      );
      return list;
    };
    const closePicker = async (list) => {
      await page.goBack();
      await list.waitFor({ state: "detached" });
      await page.keyboard.press("Escape");
      await page
        .getByRole("dialog", { name: "Switch apps" })
        .waitFor({ state: "detached" });
    };
    const fresh = await picker("office-server-roles", ["Check server access"]);
    await shot("server-only");
    await closePicker(fresh);
    await open("/settings", admin, ["stick-puck"]);
    await chooseTour(page, "Post ice times");
    await cue("office-ice-posts", "1 of 3");
    await activate("office-ice-posts");
    await cue("office-ice-schedule", "2 of 3");
    await next();
    await cue("office-ice-destinations", "3 of 3");
    await done();

    await open("/teams", manager, ["team"]);
    await start("Set up a team");
    await cue("office-team-roles", "1 of 2");
    await next();
    await cue("office-team-ranks", "2 of 2");
    await done();

    await schedule();
    await start("Check the schedule");
    await cue("office-game-dates", "1 of 3");
    await next();
    await cue("office-next-game", "2 of 3");
    await activate("office-next-game");
    await cue("office-game-facts", "3 of 3");
    await roster();
    await button(coach(page), "Back").click();
    await checkCue(page, "office-next-game", "2 of 3");
    const filters = new URL(page.url()).searchParams;
    assert.equal(filters.get("team"), team.id);
    assert.equal(filters.get("q"), "Fog");
    await activate("office-next-game");
    await checkCue(page, "office-game-facts", "3 of 3");
    await done();

    await open("/sessions", both, ["sharpening"]);
    await start("Schedule sharpening");
    await cue("sessions-schedule", "1 of 5");
    await activate("sessions-schedule");
    for (const [i, key] of ["date", "slots", "post", "channel"].entries()) {
      if (i) await next();
      await cue(`office-schedule-${key}`, `${i + 2} of 5`);
    }
    await done();
    // Above 1100 px a task stands in the side pane, below it in a sheet.
    const editor = page.getByRole(
      page.viewportSize().width >= 1100 ? "region" : "dialog",
      { name: "Schedule session" },
    );
    await editor.waitFor();
    await page.keyboard.press("Escape");
    await editor.waitFor({ state: "detached" });

    await open("/sessions", scheduler, ["sharpening"]);
    await chooseTour(page, "Schedule sharpening");
    for (const [i, key] of ["date", "slots", "post", "channel"].entries()) {
      if (i) await next();
      await cue(`office-inline-${key}`, `${i + 1} of 4`);
    }
    await done();

    await open("/hollows", operator, ["sharpening"]);
    await start("Check ring life");
    await cue("office-ring-cycles", "1 of 3");
    await next();
    await cue("hollows-availability", "2 of 3");
    await activate("hollows-availability");
    await cue("office-common-hollows", "3 of 3");
    await done();

    await page.keyboard.press("Escape");
    await page
      .getByRole("dialog", { name: "Hollows on offer" })
      .waitFor({ state: "detached" });

    // The empty team branch opens a real, unsaved draft. One Escape must
    // leave the entered name in place without saving it.
    await open("/teams", manager, ["team"], "teams");
    await chooseTour(page, "Set up a team");
    await cue("teams-add", "1 of 3");
    await activate("teams-add");
    await cue("office-team-name", "2 of 3");
    const name = page.locator('#team-form input[name="name"]');
    await name.fill("Orcas");
    await next();
    await cue("office-team-color", "3 of 3");
    await page.keyboard.press("Escape");
    await coach(page).waitFor({ state: "detached" });
    assert.equal(await name.inputValue(), "Orcas");
    await page.keyboard.press("Escape");
    await button(
      page.getByRole("dialog", { name: "Discard changes?" }),
      "Discard",
    ).click();
    await name.waitFor({ state: "detached" });

    await open("/settings/ice-times?part=posts", admin, ["stick-puck"], "area");
    await chooseTour(page, "Post ice times");
    await cue("office-choose-area", "1 of 2");
    await activate("office-choose-area");
    await cue("office-ice-area", "2 of 2");
    await done();
    assert.equal(new URL(page.url()).searchParams.get("part"), "rinks");

    // No team, no games, no rinks, no channels, inactive stock. These
    // shorter jobs use the destination’s real controls and step count.
    if (width === 390) {
      await open("/teams", manager, ["team"], "teams");
      const teamJobs = await picker("teams-add", [
        "Manage teams",
        "Set up a team",
        "Check the schedule",
      ]);
      await button(teamJobs, "Check the schedule").click();
      await cue("office-no-team");
      await done();
      await open("/games", manager, ["team"], "games");
      await chooseTour(page, "Check the schedule");
      await cue("games-add");
      await done();
      await open("/games?range=past", manager, ["team"]);
      await chooseTour(page, "Check the schedule");
      await checkCue(page, "office-game-dates");
      await done();
      assert.equal(new URL(page.url()).searchParams.get("range"), "past");

      // A late cancellation removes the live game step. Do not substitute
      // a different record or point to stale details.
      await open("/games", manager, ["team"], "cancelled");
      await chooseTour(page, "Check the schedule");
      await checkCue(page, "office-game-dates", "1 of 3");
      await next();
      await checkCue(page, "office-next-game", "2 of 3");
      await activate("office-next-game");
      await target(page, "office-game-facts").waitFor();
      await coach(page).waitFor({ state: "detached" });
      assert.equal(new URL(page.url()).pathname, "/games/next");

      await open("/settings", admin, ["stick-puck"], "rinks");
      await chooseTour(page, "Post ice times");
      await cue("office-ice-rinks", "1 of 3");
      await activate("office-ice-rinks");
      await checkCue(page, "office-ice-area", "2 of 3");
      await next();
      await cue("office-ice-follow", "3 of 3");
      await done();
      await open("/settings/ice-times?part=rinks", admin, ["stick-puck"]);
      await chooseTour(page, "Post ice times");
      await checkCue(page, "office-ice-area", "1 of 5");
      await next();
      await checkCue(page, "office-ice-follow", "2 of 5");
      await next();
      await cue("office-week-link", "3 of 5");
      await activate("office-week-link");
      await checkCue(page, "office-ice-schedule", "4 of 5");
      await next();
      await checkCue(page, "office-ice-destinations", "5 of 5");
      await done();

      await open("/settings", administrator, settings.enabledModules);
      const all = await picker("office-server-roles", [
        "Set up a team",
        "Check the schedule",
        "Check ring life",
        "Schedule sharpening",
        "Check server access",
        "Post ice times",
        "Manage teams",
        "Manage sharpening",
      ]);
      await shot("all-jobs");
      await closePicker(all);

      await open("/sessions", scheduler, ["sharpening"], "channels");
      const schedule = await picker("office-inline-date", [
        "Schedule sharpening",
      ]);
      await button(schedule, "Schedule sharpening").click();
      await checkCue(page, "office-inline-date", "1 of 3");
      await next();
      await checkCue(page, "office-inline-slots", "2 of 3");
      await next();
      await checkCue(page, "office-inline-post", "3 of 3");
      await done();
      assert.equal(
        await page
          .locator('[data-tour="sessions-schedule"][type=submit]')
          .count(),
        1,
      );

      await open("/hollows", operator, ["sharpening"], "rings");
      const rings = await picker("hollows-availability", [
        "Manage sharpening",
        "Check ring life",
      ]);
      await button(rings, "Check ring life").click();
      await checkCue(page, "hollows-availability", "1 of 2");
      await activate("hollows-availability");
      await checkCue(page, "office-common-hollows", "2 of 2");
      await done();
    }
    await checkLateRing(page, origin, open);
    for (const id of offices.filter((id) => id.startsWith("office")))
      assert.ok(
        state.writes.some(
          (write) => write.tour === id && write.status === "done",
        ),
        id,
      );
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, []);
  } finally {
    await context.close();
  }
}
