import { button, capturePages, dialog, openMenu, text } from "./admin.mjs";
import { linkedRink, season, team } from "./admin-mock.mjs";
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
          player("p3", "Moe", "12", 5),
          player("p4", "Bo", "8", 3),
          player("p10", "Lu", "27", 4, { exempt: "", short: null }),
          player("p5", "Rae", "9", 9),
        ],
      },
    ],
  },
};

const tours = (page, progress = {}) =>
  page.route(`${origin}/api/tours**`, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({
          json: { progress, available: ["teams-manage"], csrf: "csrf" },
        })
      : route.fulfill({
          json: { tour: "teams-manage", progress: {} },
        }),
  );

const tour = {
  path: "/teams",
  role: "manager",
  setup: (p) => tours(p),
  ready: (p) => dialog(p, "Take the Teams tour?").waitFor(),
};
const screens = [
  { ...tour, name: "tour-offer", photo: { fit: true } },
  {
    ...tour,
    name: "tour-step",
    act: async (p) => {
      await button(p, "Start").click();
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
    photo: { full: true },
  },
];
export const run = (kinds) =>
  capturePages(
    kinds.filter((kind) => kind === "desktop"),
    screens,
  );
