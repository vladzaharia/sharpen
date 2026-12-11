// Captain shots for entering a result, removing a hand-added player and Sync now.
import { people, roster } from "./cast.mjs";
import {
  capture,
  guildId,
  origin,
  pinned,
  pinnedMs,
  sizes,
} from "./common.mjs";
import { shared } from "./gameday.mjs";

const viewer = { discordId: "d1", personId: "p1" };

export async function run(kinds) {
  const { h, setKind, team, northshore } = shared;
  for (const kind of kinds) {
    if (kind !== "phone") continue;
    setKind(kind);
    const size = [kind, sizes[kind].width, sizes[kind].height];
    const open = async (setup) => {
      const t = await h.open(size, (s) => {
        s.teams = [team];
        s.games = shared.games();
        s.viewer = viewer;
        setup?.(s);
      });
      await t.context.clock.install({ time: pinnedMs });
      await t.page.route(`${origin}/api/profile`, (route) =>
        route.fulfill({
          json: {
            csrf: "csrf",
            guildId,
            operator: false,
            settings: false,
            enabledModules: ["team", "sharpening"],
            server: { id: guildId, name: "Owls Hockey" },
            profile: { discord_id: "d1", name: "Kim", display_name: "Kim" },
            equipment: { epoch: 0, cyclesPerBlade: 4 },
            events: [],
            teams: [],
            hollows: [],
          },
        }),
      );
      return t;
    };
    const shot = (t, name, options) =>
      capture(t.page, `captain-${name}-${kind}`, options);
    const wait = (t) => t.page.waitForTimeout(1200);

    // Enter result: the game has started and the league has not reported a score.
    {
      const t = await open((s) => {
        s.games = [
          northshore({
            status: "final",
            result: null,
            rollCall: { by: "Kim", at: pinned + 1800 },
          }),
        ];
        for (const p of people)
          s.attendance.set(p.id, {
            personId: p.id,
            status: "here",
            source: "app",
            by: "Kim",
            byId: "d1",
            at: pinned - 3 * 3600,
            deviceAt: null,
            sheetPlayed: null,
            disagreement: null,
            version: 1,
          });
      });
      await t.context.clock.setFixedTime(pinnedMs + 3 * 3600_000);
      await t.page.goto(`${h.url("/g1")}&tab=after`);
      await t.page
        .getByRole("button", { name: "Enter result", exact: true })
        .click();
      await t.page.getByRole("dialog", { name: "Enter result" }).waitFor();
      const sheet = t.page.getByRole("dialog", { name: "Enter result" });
      await sheet.getByLabel("Ice Owls").fill("5");
      await sheet.getByLabel("Northshore").fill("3");
      await t.page.getByRole("heading", { name: "Enter result" }).click();
      await wait(t);
      await shot(t, "result", {
        clip: { x: 0, y: 0, width: 390, height: 777 },
      });
      await t.context.close();
    }
    // Remove from team: a hand-added player, Moe.
    {
      const t = await open();
      const list = roster.map(([id, name, number, positions, rank]) => ({
        personId: id,
        name,
        number,
        rank,
        positions: [positions[0]],
        hasContact: id !== "p10",
        suspended: false,
        removable: id === "p3",
      }));
      const kinds2 = { C: "skater", W: "skater", D: "skater", G: "goalie" };
      await t.page.route(`${origin}/api/gameday/players**`, (route) =>
        route.fulfill({
          json: {
            team: {
              id: "t1",
              name: "Ice Owls",
              logo: "/team-logos/ice-owls.png",
            },
            teams: [],
            count: list.length,
            groups: ["C", "W", "D", "G"].map((position) => ({
              kind: kinds2[position],
              position,
              players: list.filter((x) => x.positions[0] === position),
            })),
            viewer,
            csrf: "csrf",
            timeZone: "America/Los_Angeles",
          },
        }),
      );
      await t.page.goto(h.url("/team/players"));
      await t.page
        .getByRole("heading", { name: /Ice Owls/, level: 2 })
        .waitFor();
      await t.page.getByRole("button", { name: /Moe/ }).click();
      await t.page
        .getByRole("button", { name: "Remove from team", exact: true })
        .click();
      await t.page
        .getByRole("alertdialog", { name: "Remove Moe from the team?" })
        .or(t.page.getByRole("dialog", { name: "Remove Moe from the team?" }))
        .waitFor();
      await wait(t);
      await shot(t, "remove-player", {
        clip: { x: 0, y: 0, width: 390, height: 777 },
      });
      await t.context.close();
    }
    // Sync now: the Games panel on Home.
    {
      const t = await open((s) => {
        s.games = shared.games().slice(1);
        s.leagueLinked = true;
      });
      await t.page.goto(h.url());
      const panel = t.page.locator(".gd-games-panel");
      const menu = panel.getByRole("button", { name: "More games actions" });
      await menu.waitFor();
      await wait(t);
      await panel.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await t.page.evaluate(() => window.scrollBy(0, -140));
      await menu.click();
      await t.page.getByRole("menuitem", { name: "Sync now" }).waitFor();
      await t.page.getByRole("menuitem", { name: "Add event" }).waitFor();
      await shot(t, "sync-now");
      await t.context.close();
    }
    // Tour: the first step on a first visit.
    {
      const t = await open((s) => {
        s.tours = { progress: {}, available: ["gameday-captain"], saved: [] };
      });
      await shared.serveDuties(t);
      await t.page.goto(h.url());
      const coach = t.page.locator(".coach");
      await coach.getByText("1 of 7", { exact: true }).waitFor();
      await coach.getByRole("button", { name: "Next", exact: true }).waitFor();
      await wait(t);
      await shot(t, "tour");
      await t.context.close();
    }
  }
}
