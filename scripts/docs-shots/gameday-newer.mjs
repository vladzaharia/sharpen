// Calendar, game details, team announcements, linked gatherings, score and tour.
import { calendarIcePayload } from "../player-checks/fixture.mjs";
import { chooseTour, mockTours } from "../tours/harness.mjs";
import { guildId, origin, pinned, wanted } from "./common.mjs";
import {
  announcementText,
  button,
  details,
  dialog,
  finished,
  people,
  scene,
  sheet,
} from "./gameday.mjs";

async function calendar({ api, server, go, page }) {
  await api("player/ice", (query) => ({
    guildId,
    viewer: server.viewer,
    csrf: server.csrf,
    ...calendarIcePayload({
      now: pinned,
      from: query.get("from"),
      to: query.get("to"),
      picks: { "drop-in-2026-12-18": "skater" },
    }),
  }));
  await go("/team/calendar");
  await page.getByText("Drop-in").first().waitFor();
}

export async function run(kinds) {
  const phone = kinds.filter((kind) => kind === "phone");
  await scene(
    kinds,
    ["calendar", "add-game", "game-map"],
    (s, g) => {
      g.home = true;
      g.rink = "Iceplex Rink 2";
      g.lockerRoom = "11";
      g.room = {
        label: "11",
        source: "official",
        canReport: false,
        reportedBy: null,
        reportedAt: null,
        revision: "",
      };
      const startsAt = g.startsAt + 3 * 86400 - 2 * 3600;
      s.games.push({
        ...s.games[1],
        id: "practice",
        date: "2026-12-20",
        time: "19:30",
        opponent: "",
        kind: "practice",
        source: "manual",
        startsAt,
        endsAt: startsAt + 75 * 60,
      });
    },
    async ({ page, go, api, shot, kind, server }) => {
      await calendar({ api, server, go, page });
      await shot("calendar");
      if (kind === "phone" && wanted("captain-game-map-phone")) {
        await page
          .getByText("Northshore")
          .filter({ visible: true })
          .first()
          .click();
        await page.waitForTimeout(1500);
        await shot("game-map");
        await calendar({ api, server, go, page });
      }
      await button(page, "Add").click();
      await dialog(page, "Add to calendar")
        .or(page.getByRole("heading", { name: "Add to calendar" }))
        .first()
        .waitFor();
      if (kind === "desktop") {
        await page
          .getByText("Practice", { exact: true })
          .filter({ visible: true })
          .last()
          .dispatchEvent("click");
        await page
          .getByRole("textbox", { name: "Date", exact: true })
          .fill("2026-12-20");
        await page.getByLabel("Time", { exact: true }).fill("19:30");
        await page
          .getByRole("textbox", { name: "Rink", exact: true })
          .fill("Kirkland, Rink 1");
      } else {
        await page
          .getByRole("textbox", { name: "Opponent", exact: true })
          .fill("Lakers");
        await page
          .getByRole("textbox", { name: "Date", exact: true })
          .fill("2027-01-14");
        await page.getByLabel("Time", { exact: true }).fill("21:30");
        await page
          .getByRole("textbox", { name: "Rink", exact: true })
          .fill("Snoqualmie");
      }
      await shot("add-game");
    },
  );
  // Sync now stands with the team's games, beside Next on a day with no game.
  await scene(
    phone,
    ["sync-now"],
    (s, g) => {
      s.leagueLinked = true;
      s.games = [
        {
          ...g,
          date: "2026-12-19",
          startsAt: g.startsAt + 2 * 86400,
          endsAt: g.endsAt + 2 * 86400,
        },
      ];
    },
    async ({ page, go, shot }) => {
      await go();
      await button(page, "Details").click();
      await button(page, "More games actions").click();
      await page.getByRole("menuitem", { name: "Sync now" }).waitFor();
      await shot("sync-now");
    },
  );
  await scene(
    kinds,
    ["details", "event-replies"],
    (_, g) => {
      g.note = "Check in at the desk.";
    },
    async ({ page, go, shot, kind }) => {
      await go("/g1", "game");
      await page
        .getByText("Goalie in goal")
        .or(page.getByText("in goal"))
        .first()
        .waitFor();
      await shot("details");
      if (kind === "phone" && wanted("captain-event-replies-phone")) {
        await button(page, "Details").click();
        await dialog(page, "Details")
          .getByRole("link", { name: "Post-game drinks", exact: true })
          .click();
        await page.getByText("Shoresy", { exact: true }).waitFor();
        await shot("event-replies");
      }
    },
    { timezoneId: "America/New_York" },
  );
  await scene(
    phone,
    ["announcement"],
    (s, g) => {
      g.announcements = [];
      const nik = people.find((p) => p.name === "Dolo");
      s.viewer = { personId: nik.id, discordId: nik.discordId };
    },
    async ({ page, go, shot }) => {
      await button(await details(page, go), "Announce").click();
      const add = dialog(page, "Announce");
      await add.getByLabel("Message").fill(announcementText);
      await add.getByText("Visible to Ice Owls members").waitFor();
      await shot("announcement", sheet);
    },
  );
  await scene(
    kinds,
    ["add-event"],
    (_, g) => {
      g.events = [];
    },
    async ({ api, server, page, go, shot, kind }) => {
      if (kind === "desktop") {
        await calendar({ api, server, go, page });
        await button(page, "Add").click();
        await page
          .getByText("Event", { exact: true })
          .filter({ visible: true })
          .last()
          .dispatchEvent("click");
        await page.getByLabel("Name", { exact: true }).fill("Team breakfast");
        await page.getByLabel("Date", { exact: true }).fill("2026-12-19");
        await page.getByLabel("Time", { exact: true }).fill("09:00");
        await page.getByLabel("Ends", { exact: true }).fill("10:30");
        await page.getByLabel("Place", { exact: true }).fill("Kirkland Café");
        await page.getByRole("heading", { name: "Add to calendar" }).click();
        await shot("add-event");
        return;
      }
      await button(await details(page, go), "Add event").click();
      await button(dialog(page, "Add to game"), "New event").click();
      const form = dialog(page, "Add event");
      await form.getByLabel("Title", { exact: true }).fill("Post-game drinks");
      await form.getByLabel("Place").fill("Kirkland Taproom");
      await form.getByLabel(/^Start/).fill("23:15");
      await form.getByLabel("End date").fill("2026-12-18");
      await form.getByLabel(/^End( ·.*)?$/).fill("00:15");
      await form
        .getByLabel("Game", { exact: true })
        .locator('option[value="g1"]')
        .waitFor({ state: "attached" });
      await form.getByRole("heading").click();
      await shot("add-event", sheet);
    },
  );
  await scene(
    phone,
    ["result"],
    (s, g) => {
      finished(s, g);
      g.status = "scheduled";
      g.result = null;
    },
    async ({ page, go, shot }) => {
      await go("/g1", "after");
      await page.getByText("Final score").waitFor();
      const _plus = page.getByRole("button", { name: /Ice Owls|Northshore/ });
      const adds = page.locator("button:has(svg.lucide-plus)");
      for (let i = 0; i < 5; i++) await adds.first().click();
      for (let i = 0; i < 3; i++) await adds.nth(1).click();
      // A taller phone keeps the controls below Save score whole.
      await page.setViewportSize({ width: 390, height: 880 });
      await shot("result");
    },
  );
  await scene(
    phone,
    ["tour"],
    (s, g) => {
      s.tours.progress = {};
      g.events = [];
      g.announcements = [];
    },
    async ({ page, go, shot }) => {
      await mockTours(page, origin, ["gameday-captain"]);
      await go();
      await chooseTour(page, "Run a game").catch(() => {});
      await page.getByText("1 of 7", { exact: true }).waitFor();
      await shot("tour");
    },
  );
}
