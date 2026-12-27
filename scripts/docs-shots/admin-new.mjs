import { mockTours } from "../tours/harness.mjs";
import {
  button,
  capturePages,
  dialog,
  item,
  openMenu,
  panel,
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
/** A pane at the side on a wide screen, a sheet on a phone. */
const sheetOf = (p, name) =>
  p.getByRole("region", { name }).or(p.getByRole("dialog", { name })).first();
const sidePane = (_, kind) => ({
  selector: kind === "phone" ? "[role=dialog]" : ".shell-side",
  pad: 0,
});
const screens = [
  {
    name: "complete",
    path: "/sessions",
    role: "sharpener",
    act: async (p) => {
      await text(p, shift.description).click();
      await p.getByRole("link", { name: "Open session" }).click();
      await button(p, "Sharpen, Hollander").click();
      const sheet = sheetOf(p, "Hollander");
      await sheet.getByRole("button", { name: /^Hollow/ }).click();
      await sheet.getByRole("button", { name: "5/8″", exact: true }).click();
      const passes = sheet.getByRole("textbox", { name: "Passes per blade" });
      await passes.fill("13");
      await passes.blur();
      await sheet.getByText("26 cycles").waitFor();
    },
    photo: panel,
  },
  {
    name: "session-import",
    path: "/sessions",
    act: async (p) => {
      await button(p, "Session tools").click();
      await item(p, "Add sessions from a file").click();
      const sheet = sheetOf(p, "Add sessions from a file");
      const list = sheet.getByRole("textbox", { name: /date(,| \|) time/i });
      await list.fill(
        [
          "2026-12-22 | 18:00 | Winter skills | 8",
          "2026-12-28 | 19:30 | Before practice | 6",
        ].join("\n"),
      );
      await list.blur();
      await sheet.getByText("Before practice", { exact: true }).waitFor();
    },
    photo: panel,
  },
  {
    name: "availability",
    path: "/hollows",
    role: "sharpener",
    setup: (p, kind) =>
      kind === "desktop" && p.setViewportSize({ width: 1280, height: 680 }),
    act: async (p) => {
      await button(p, "Hollows on offer").click();
      const pane = p.locator(".shell-side, [role=dialog]").last();
      // One size switched on, so the picture shows Save ready to press.
      await pane.getByText("9/16″", { exact: true }).click();
      await pane.getByText("5 on", { exact: true }).waitFor();
    },
    photo: sidePane,
  },
  {
    name: "change-area",
    path: "/settings/ice-times?part=rinks",
    act: async (p) => {
      await p.getByRole("radio", { name: "Vancouver" }).check({ force: true });
      await button(p, "Save").click();
      await button(p, "Change area").waitFor();
    },
    photo: { selector: "[role=dialog], [role=alertdialog]", pad: 0 },
  },
  {
    name: "message-plan",
    path: `/teams/${team.id}`,
    setup: (p, kind) =>
      p.setViewportSize(
        kind === "desktop"
          ? { width: 1280, height: 1230 }
          : { width: 390, height: 1340 },
      ),
    act: async (p) => {
      await p.getByRole("radio", { name: "Discord" }).check({ force: true });
      await p
        .locator(".shell-side, [role=dialog]")
        .getByRole("button", { name: /^Messages/ })
        .click();
      await p.getByRole("link", { name: "Open in Discord" }).waitFor();
      await p
        .locator(":is(.shell-side, [role=dialog]) input[type=radio]:enabled")
        .first()
        .waitFor();
    },
    photo: sidePane,
  },
  {
    name: "game-edit",
    path: "/games/g-next",
    role: "manager",
    act: async (p) => {
      await button(p, "Edit").click();
      await p.getByLabel("Locker room").waitFor();
      await p.getByLabel("Locker room").blur();
    },
    photo: panel,
  },
  {
    name: "team-ranks",
    path: `/teams/${team.id}?part=members`,
    act: async (p) => {
      await openMenu(p, "Change rank: Germaine", "Alternate");
    },
    photo: panel,
  },
  {
    name: "lineups-off",
    path: `/teams/${team.id}`,
    role: "manager",
    act: async (p) => {
      await p
        .getByRole("radio", { name: "Lineups", exact: true })
        .check({ force: true });
      await p.getByRole("switch", { name: "Team lineups" }).click();
      await button(p, "Keep lineups").waitFor();
    },
    photo: { selector: "[role=dialog]", pad: 0 },
  },
  {
    name: "upload",
    path: `/teams/${team.id}`,
    role: "manager",
    act: async (p) => {
      await button(p, "Add from a file").click();
      await sheetOf(p, "Add from a file")
        .locator('input[type="file"]')
        .setInputFiles({
          name: "Ice Owls schedule.csv",
          mimeType: "text/csv",
          buffer: Buffer.from(
            "Date,Time,Opponent,Rink\n2026-12-17,21:30,Northshore,Kirkland",
          ),
        });
    },
    photo: panel,
  },
  {
    name: "jersey",
    path: "/teams",
    role: "manager",
    setup: (p, kind) =>
      kind === "desktop" && p.setViewportSize({ width: 1280, height: 1150 }),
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
      await p.getByRole("radio", { name: "Next game" }).check({ force: true });
    },
    photo: sidePane,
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
    setup: async (p, kind) => {
      if (kind === "desktop")
        await p.setViewportSize({ width: 1280, height: 620 });
      await p.route(`${origin}/api/team/rink**`, (r) =>
        r.fulfill({ json: linkedRink }),
      );
    },
    act: async (p) => {
      await button(p, "League for Ice Owls").click();
      await text(p, "Rink schedule").waitFor();
      await button(p, "Remove link").waitFor();
    },
    photo: sidePane,
  },
  {
    name: "playoffs",
    path: "/league/seasons/77",
    role: "manager",
    setup: async (p, kind) => {
      // Tall enough that the phone's tab bar stays under the list.
      if (kind === "phone")
        await p.setViewportSize({ width: 390, height: 1240 });
      await p.route(`${origin}/api/team/season**`, (r) =>
        r.fulfill({ json: playoffSeason }),
      );
    },
    ready: (p) =>
      p.getByRole("heading", { name: "Short for playoffs" }).waitFor(),
    photo: (_, kind) => (kind === "phone" ? {} : { full: true }),
  },
  {
    name: "check-again",
    path: "/games/g-last",
    role: "manager",
    ready: (p) => button(p, "Check again").waitFor(),
    photo: sidePane,
  },
];
export const run = (kinds) => capturePages(kinds, screens);
