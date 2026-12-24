import { mockTours } from "../tours/harness.mjs";
import {
  button,
  capturePages,
  dialog,
  item,
  openMenu,
  text,
} from "./admin.mjs";
import { linkedRink, season, shift, team } from "./admin-mock.mjs";
import { origin } from "./common.mjs";

const player = (personId, name, number, skaterGames, over = {}) => ({
  personId,
  name,
  number,
  skaterGames,
  goalieGames: 0,
  fromRollCall: 0,
  exempt: null,
  short: skaterGames < 8,
  ...over,
});
/** A running season with a playoff minimum of 8 games: two skaters short and one exempt. */
const playoffSeason = {
  ...season,
  playoff: {
    seasonType: "fw",
    countedSeason: "77",
    minimumGames: 8,
    teams: [
      {
        teamId: team.id,
        name: "Ice Owls",
        minimumGames: 8,
        forfeits: 0,
        forfeitRisk: 3,
        rosterSkaters: 11,
        rosterGoalies: 1,
        skaterLimit: { min: 8, max: 20 },
        goalieLimit: { min: 1, max: 3 },
        players: [
          player("p3", "Shoresy", "69", 5),
          player("p4", "Moreau", "18", 3),
          player("p10", "Conway", "96", 4, { exempt: "", short: null }),
          player("p5", "Germaine", "00", 9),
        ],
      },
    ],
  },
};

const tour = {
  path: "/teams",
  role: "manager",
  setup: (p) => mockTours(p, origin, ["teams-manage"]),
  ready: (p) => dialog(p, "Manage teams").waitFor(),
};
const promotion = {
  path: "/platform/promotion",
  role: "operator",
  setup: async (p) => {
    // Use the local app shell and the guide-only edition. Never load a live
    // operator account, tester link or store listing into a public guide.
    const shell = await (await fetch(`${origin}/hollows`)).text();
    await p.route(`${origin}/platform/promotion`, (r) =>
      r.fulfill({ contentType: "text/html", body: shell }),
    );
    await p.route(`${origin}/api/platform/promotion`, (r) =>
      r.fulfill({ contentType: "application/json", body: "null" }),
    );
    await p.setViewportSize({ width: 1280, height: 1300 });
  },
  // A piece is opened from the shelf before it has anything to set.
  ready: (p) => button(p, "App poster").waitFor(),
  photo: async (p) => {
    const main = await p.locator("main").boundingBox();
    const panel = await p.locator(".promotion-page").boundingBox();
    return { clip: { ...main, height: panel.y + panel.height - main.y + 24 } };
  },
};
async function piece(p, name, teamLabel = "Team name") {
  await button(p, name).click();
  if (teamLabel)
    await p.getByRole("textbox", { name: teamLabel }).fill(team.name);
}
const pick = (p, group, option) =>
  p
    .getByRole("group", { name: group, exact: true })
    .getByRole("radio", { name: option, exact: true })
    .check();
async function choose(p, label, option) {
  await p.getByRole("combobox", { name: label, exact: true }).click();
  await p.getByRole("option", { name: option, exact: true }).click();
}
const screens = [
  {
    name: "complete",
    path: "/sessions",
    role: "sharpener",
    act: async (p) => {
      await text(p, shift.description).click();
      await button(p, "Complete").first().click();
      const sheet = dialog(p, "Complete sharpening");
      await sheet.getByText("Hollander", { exact: true }).waitFor();
      await choose(p, "Actual hollow", '5/8"');
      const passes = sheet.getByRole("spinbutton", {
        name: "Passes per blade",
      });
      await passes.fill("13");
      await passes.blur();
      await sheet.getByText("26 cycles").waitFor();
    },
    photo: { selector: "[role=dialog]", pad: 0 },
  },
  {
    name: "session-import",
    path: "/sessions",
    act: async (p) => {
      await button(p, "Import").click();
      const list = p.locator("textarea[name=schedule]");
      await list.fill(
        [
          "2026-12-22 | 18:00 | Winter skills | 8",
          "2026-12-28 | 19:30 | Before practice | 6",
        ].join("\n"),
      );
      await list.blur();
      await dialog(p, "Import schedule").getByText("2 sessions").waitFor();
    },
    photo: { selector: "[role=dialog]", pad: 0 },
  },
  {
    name: "availability",
    path: "/hollows",
    role: "sharpener",
    act: async (p) => {
      await button(p, "Hollows on offer").click();
      await text(p, "Common hollows").waitFor();
    },
    photo: { selector: "[role=dialog]", pad: 0 },
  },
  {
    name: "change-area",
    path: "/settings/ice-times?part=rinks",
    act: async (p) => {
      await choose(p, "Area", "Vancouver");
      await button(p, "Save").click();
      await button(p, "Change area").waitFor();
    },
    photo: { selector: ".modal--confirm", pad: 0 },
  },
  {
    name: "message-plan",
    path: `/teams/${team.id}`,
    setup: (p) => p.setViewportSize({ width: 1280, height: 1450 }),
    act: async (p) => {
      await button(p, "Messages").click();
      await button(p, "Use defaults").waitFor();
      await p.getByRole("link", { name: "Open in Discord" }).waitFor();
    },
    photo: { selector: ".team-messages", pad: 0 },
  },
  {
    name: "game-edit",
    path: "/games/g-next",
    role: "manager",
    act: async (p) => {
      await button(p, "Edit").click();
      await p.getByLabel("Locker room").waitFor();
    },
    photo: { selector: "[role=dialog]", pad: 0 },
  },
  {
    name: "team-ranks",
    path: `/teams/${team.id}`,
    act: (p) => openMenu(p, "Change rank: Germaine", "Alternate"),
    photo: async (p) => {
      const row = (name) =>
        p
          .locator(".team-line")
          .filter({ has: text(p, name) })
          .boundingBox();
      const first = await row("Germaine");
      const last = await row("Dolo");
      return { clip: { ...first, height: last.y + last.height - first.y } };
    },
  },
  {
    name: "lineups-off",
    path: `/teams/${team.id}`,
    role: "manager",
    act: async (p) => {
      await p.getByRole("switch", { name: "Team lineups" }).click();
      await button(p, "Keep lineups").waitFor();
    },
    photo: { selector: ".modal--confirm", pad: 0 },
  },
  {
    name: "upload",
    path: `/teams/${team.id}`,
    role: "manager",
    act: async (p) => {
      await openMenu(p, "Team actions", "Upload");
      await item(p, "Upload").click();
      await button(p, "Schedule").click();
      await p.locator('#league-upload input[type="file"]').setInputFiles({
        name: "Ice Owls schedule.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          "Date,Time,Opponent,Rink\n2026-12-17,21:30,Northshore,Kirkland",
        ),
      });
    },
    photo: { selector: "[role=dialog]", pad: 0 },
  },
  {
    ...promotion,
    name: "promotion",
    act: async (p) => {
      await piece(p, "Handout cards");
      await pick(p, "For", "Captains");
      await p
        .getByRole("img", {
          name: /Ice Owls.*Rally.*Captains and alternates.*guide/i,
        })
        .waitFor();
    },
  },
  {
    ...promotion,
    name: "widget-video",
    file: "admin-widget-video",
    act: async (p) => {
      await p.setViewportSize({ width: 1440, height: 960 });
      await piece(p, "Widget video", "Team in the caption");
      await pick(p, "Phone", "Android");
      const film = p.getByLabel("Next game widgets · Android", { exact: true });
      await film.waitFor();
      await p.waitForFunction(() => {
        const video = document.querySelector(".promotion-page__video");
        return video?.src.startsWith("blob:") && video.readyState >= 1;
      });
      await film.evaluate((video) => {
        video.pause();
        video.currentTime = 10;
      });
      await p.waitForFunction(() => {
        const video = document.querySelector(".promotion-page__video");
        return !video.seeking && video.readyState === video.HAVE_ENOUGH_DATA;
      });
    },
    photo: async (p) => {
      const film = await p.locator(".promotion-page__video").boundingBox();
      return {
        clip: {
          x: 0,
          y: 0,
          width: 1440,
          height: Math.ceil(film.y + film.height + 6),
        },
      };
    },
  },
  {
    ...promotion,
    name: "promotion-post",
    act: async (p) => {
      await piece(p, "Discord posts", null);
      await button(p, "Copy post").waitFor();
    },
  },
  {
    name: "jersey",
    path: "/teams",
    role: "manager",
    setup: (p) => p.setViewportSize({ width: 1280, height: 1500 }),
    act: async (p) => {
      await openMenu(p, "Actions for Ice Owls", "Edit team");
      await item(p, "Edit team").click();
      await button(p, "Add jersey colors").click();
      for (const [name, value] of [
        ["Home primary", "#123e64"],
        ["Home secondary", "#f8b340"],
        ["Away primary", "#f6fbfe"],
        ["Away secondary", "#123e64"],
      ])
        await p.getByRole("textbox", { name, exact: true }).fill(value);
      await p.getByRole("radio", { name: "Next game" }).check();
      await text(
        p,
        "Anyone with a server sign-in link can see these colors.",
      ).waitFor();
    },
    photo: { selector: ".jersey-editor" },
  },
  { ...tour, name: "tour-offer", photo: { fit: true } },
  {
    ...tour,
    name: "tour-step",
    act: async (p) => {
      await button(p, "Start tour").click();
      await button(p, "Next").waitFor();
    },
    photo: { fit: true },
  },
  {
    name: "rink-schedule",
    path: "/settings/teams",
    role: "manager",
    setup: (p) =>
      p.route(`${origin}/api/team/rink**`, (r) =>
        r.fulfill({ json: linkedRink }),
      ),
    act: async (p) => {
      await button(p, "League for Ice Owls").click();
      await text(p, "Rink schedule").waitFor();
    },
    photo: { selector: "[role=dialog]", pad: 0 },
  },
  {
    name: "playoffs",
    path: "/league/seasons/77",
    role: "manager",
    setup: (p) =>
      p.route(`${origin}/api/team/season**`, (r) =>
        r.fulfill({ json: playoffSeason }),
      ),
    ready: (p) => p.getByRole("list", { name: "Playoff minimum" }).waitFor(),
    photo: { full: true },
  },
  {
    name: "check-again",
    path: "/games/g-last",
    role: "manager",
    act: async (p) => {
      await button(p, "Edit result").waitFor();
      await openMenu(p, "Game actions", "Check again");
    },
    photo: async (p) => {
      const hero = await p.locator(".game-hero").boundingBox();
      const menu = await p.getByRole("menu").boundingBox();
      return { clip: { ...hero, height: menu.y + menu.height - hero.y + 12 } };
    },
  },
];
export const run = (kinds) =>
  capturePages(
    kinds.filter((kind) => kind === "desktop"),
    screens,
  );
