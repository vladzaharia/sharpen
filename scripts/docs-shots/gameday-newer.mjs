// Calendar, game details, team announcements, linked gatherings, score and tour.
import { calendarIcePayload } from "../player-checks/fixture.mjs";
import { chooseTour, mockTours } from "../tours/harness.mjs";
import { agendaShot, guildId, origin, pinned, wanted } from "./common.mjs";
import {
  announcementText,
  button,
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
  await page.locator('.calendar-events[aria-busy="false"]').waitFor();
  await page.locator('[data-calendar-key="ice-drop-in-2026-12-18"]').waitFor();
}

export async function run(kinds) {
  const phone = kinds.filter((kind) => kind === "phone");
  await scene(
    kinds,
    ["calendar", "add-game", "sync-now", "game-map"],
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
      await agendaShot(page, kind, shot);
      if (kind === "phone" && wanted("captain-game-map-phone")) {
        await page
          .locator('[data-calendar-key="game-g1"] .calendar-overview')
          .click();
        await page.locator('[data-place="l11"][aria-pressed=true]').waitFor();
        await shot("game-map", sheet);
        await page.keyboard.press("Escape");
        await page.getByRole("dialog").waitFor({ state: "hidden" });
      }
      await button(page, "Add").click();
      const add = dialog(page, "Add");
      await button(add, "Sync now").waitFor();
      if (kind === "phone") await shot("sync-now");
      await button(add, "Add game").click();
      const form = dialog(page, "Add game");
      if (kind === "desktop") {
        await button(form, "Practice").click();
        await form.getByLabel("Date").fill("2026-12-20");
        await form.getByLabel("Time").fill("19:30");
        await form.getByLabel("Rink").fill("Kirkland, Rink 1");
      } else {
        await form.getByLabel("Team name").fill("Lakers");
        await form.getByLabel("Date").fill("2027-01-14");
        await form.getByLabel("Time").fill("21:30");
        await form.getByLabel("Rink").fill("Snoqualmie");
      }
      await form.getByRole("heading").click();
      await shot("add-game", sheet);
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
      await page.locator(".gd-information").waitFor();
      await page.locator(".gd-linked-events .calendar-visitor").waitFor();
      await shot("details");
      if (kind === "phone" && wanted("captain-event-replies-phone")) {
        await page.getByRole("button", { name: /5 players in/ }).click();
        await dialog(page, "Event replies")
          .getByText("5 in · 1 maybe · 1 out")
          .waitFor();
        await shot("event-replies", sheet);
      }
    },
    { timezoneId: "America/New_York" },
  );
  await scene(
    phone,
    ["announcement"],
    (s, g) => {
      g.announcements = [];
      const nik = people.find((p) => p.name === "Nik");
      s.viewer = { personId: nik.id, discordId: nik.discordId };
    },
    async ({ page, go, shot }) => {
      await go();
      await button(page, "Add announcement").click();
      const add = dialog(page, "Add announcement");
      await add
        .getByLabel("Visible to Ice Owls members")
        .fill(announcementText);
      await button(add, "Post").waitFor();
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
        await button(dialog(page, "Add"), "Add event").click();
        const event = dialog(page, "Add event");
        await event.getByLabel("Title", { exact: true }).fill("Team breakfast");
        await event.getByLabel("Place").fill("Kirkland Café");
        await event.getByLabel("Date", { exact: true }).fill("2026-12-19");
        await event.getByLabel("Start · PT").fill("09:00");
        await event.getByLabel("End date").fill("2026-12-19");
        await event.getByLabel("End · PT").fill("10:30");
        await event.getByRole("heading").click();
        await shot("add-event", sheet);
        return;
      }
      await go("/g1", "game");
      await button(page.locator(".gd-linked-events"), "Add event").click();
      await button(dialog(page, "Add to game"), "New event").click();
      const form = dialog(page, "Add event");
      await form
        .getByLabel("Title · Ice Owls members")
        .fill("Post-game drinks");
      await form.getByLabel("Place").fill("Kirkland Taproom");
      await form.getByLabel("Start · PT").fill("23:15");
      await form.getByLabel("End date").fill("2026-12-18");
      await form.getByLabel("End · PT").fill("00:15");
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
      await button(page, "Enter result").click();
      const form = dialog(page, "Enter result");
      await form.getByLabel("Ice Owls").fill("5");
      await form.getByLabel("Northshore").fill("3");
      await form.getByRole("heading", { name: "Enter result" }).click();
      await shot("result", sheet);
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
      await chooseTour(page, "Run a game");
      const coach = page.locator(".coach");
      await coach.getByText("1 of 7", { exact: true }).waitFor();
      await button(coach, "Next").waitFor();
      await shot("tour");
    },
  );
}
