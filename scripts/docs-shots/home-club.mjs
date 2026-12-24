import { game, zone } from "../player-checks/fixture.mjs";
import { people, teams } from "./cast.mjs";
import { guildId, origin } from "./common.mjs";
import {
  at,
  details,
  dropIn,
  gameNight,
  hero,
  home,
  ice,
  stick,
} from "./player-club.mjs";

/** When the home page's pictures of Stride are taken: the afternoon before the game. */
export const early = at("2026-12-17", "17:45");
export const logo = (name) => `/team-logos/${name}.png`;
export const sides = {
  northshore: { name: "Northshore", color: "#0f6a4a" },
  wolves: { name: "Wolves", color: "#2b323a" },
  "fog-hawks": { name: "Fog Hawks", color: "#1f6480" },
  "barn-owls": { name: "Barn Owls", color: "#f3d3a0" },
};
const against = (side) => ({
  opponent: sides[side].name,
  opponentLogo: logo(side),
  opponentTeamLogo: logo(side),
  opponentColor: sides[side].color,
});
const ours = {
  teamId: teams.ice.id,
  teamName: teams.ice.name,
  teamColor: teams.ice.color,
  teamLogo: logo("ice-owls"),
};
const rink = (number) => `Iceplex Rink ${number}`;
const row = (id, day, time, more) =>
  game(id, early, {
    kind: "game",
    startsAt: at(day, time),
    endsAt: at(day, time) + 75 * 60,
    ...ours,
    ...more,
  });

const tonight = { ...gameNight, ...against("northshore"), spot: null };
const invitation = {
  seat: "skater",
  position: "D",
  askId: "sunday",
  until: at("2026-12-20", "12:00"),
  closesAt: at("2026-12-20", "18:45"),
  turnEnded: false,
};
const sunday = row("barn", "2026-12-20", "19:15", {
  ...against("wolves"),
  teamId: teams.barn.id,
  teamName: teams.barn.name,
  teamColor: sides["barn-owls"].color,
  teamLogo: logo("barn-owls"),
  mine: null,
  guest: { state: "asked", ...invitation },
  rink: rink(1),
  place: rink(1),
});
const practice = row("practice", "2026-12-22", "20:15", {
  kind: "practice",
  opponent: "",
  rink: rink(3),
  place: rink(3),
});
const fogHawks = row("fog", "2026-12-23", "21:00", {
  ...against("fog-hawks"),
  mine: null,
  rink: rink(1),
  place: rink(1),
});

/** The season so far, newest first: 8 goals and 10 assists, as the profile adds them up. */
const season = [
  ["2026-10-01", "fog-hawks", 0, 1, 2, 3],
  ["2026-10-08", "northshore", 1, 1, 5, 2],
  ["2026-10-11", "barn-owls", 0, 0, 1, 2],
  ["2026-10-18", "wolves", 1, 0, 3, 1],
  ["2026-10-25", "northshore", 0, 1, 2, 2],
  ["2026-11-01", "fog-hawks", 1, 1, 4, 3],
  ["2026-11-08", "barn-owls", 0, 0, 0, 3],
  ["2026-11-15", "wolves", 1, 1, 5, 4],
  ["2026-11-22", "northshore", 0, 2, 3, 2],
  ["2026-11-29", "fog-hawks", 1, 1, 4, 1],
  ["2026-12-06", "barn-owls", 1, 1, 6, 3],
  ["2026-12-13", "wolves", 2, 1, 4, 2],
]
  .reverse()
  .map(([day, side, goals, assists, goalsFor, goalsAgainst], index) => {
    const word =
      goalsFor > goalsAgainst
        ? "Won"
        : goalsFor < goalsAgainst
          ? "Lost"
          : "Tied";
    return row(`past-${index + 1}`, day, "19:15", {
      ...against(side),
      state: "final",
      result: {
        score: `${word} ${goalsFor}–${goalsAgainst}`,
        goalsFor,
        goalsAgainst,
        unofficial: false,
        mvp: null,
      },
      myLine: {
        goalie: false,
        goals,
        assists,
        points: goals + assists,
        pim: 0,
        saves: 0,
        goalsAgainst: 0,
      },
    });
  });

const skate = (base, id, day, time, sheet, spots) => ({
  ...base,
  key: id,
  rinkId: "home-ice",
  rinkName: "Iceplex",
  surface: `Rink ${sheet}`,
  startsAt: at(day, time),
  endsAt: at(day, time) + 75 * 60,
  spots,
  mine: false,
});
const sessions = [
  skate(dropIn, "friday", "2026-12-18", "21:45", 2, "1 goalie spot"),
  skate(stick, "saturday", "2026-12-19", "12:30", 3, "20 spots"),
  skate(dropIn, "saturday-late", "2026-12-19", "21:45", 2, "6 spots"),
  skate(dropIn, "wednesday", "2026-12-23", "22:15", 2, "4 spots"),
];
const wings = {
  ...home.stream.find((item) => item.kind === "event").event,
  title: "Wings",
  place: "Iceplex",
  startsAt: at("2026-12-17", "23:00"),
  endsAt: at("2026-12-18", "00:15"),
  myAnswer: null,
};

const self = people.find(({ name }) => name === "Hollander");
const training = {
  team: teams.ice.id,
  name: teams.ice.name,
  hone: false,
  plus: false,
  last: null,
  next: null,
  practice: {
    revision: 1,
    // Staggered entry, the first drill of the catalogue.
    plan: {
      people: 2,
      goalie: false,
      drills: [0],
      minutes: 8,
      small: false,
      basics: false,
    },
    self,
    roster: people.map(({ id, name, number }) => ({ id, name, number })),
    shared: [],
    priorities: [],
    favorites: [],
    log: [],
  },
};
const asGame = (item) => ({
  type: "game",
  startsAt: item.startsAt,
  game: item,
});

/** What Stride reads for the home page: a full week, two questions and a whole season. */
export async function installStride(page) {
  const lead = { ...hero, game: tonight, events: [], announcements: [] };
  const reads = {
    "/api/player": () => ({
      ...home,
      hero: lead,
      stream: [
        {
          kind: "ask",
          actBy: sunday.startsAt,
          ask: { ...invitation, game: sunday },
        },
        { kind: "unanswered", actBy: fogHawks.startsAt, game: fogHawks },
        {
          kind: "game",
          actBy: null,
          startsAt: practice.startsAt,
          game: practice,
        },
      ],
    }),
    "/api/player/games": (query) =>
      query.get("segment") === "results"
        ? {
            teams: home.teams,
            gameDay: true,
            segment: "results",
            seasons: [{ id: "winter", name: "Winter 2026" }],
            games: season,
            divider: null,
            leaders: null,
            skip: [],
          }
        : {
            teams: home.teams,
            gameDay: true,
            segment: "upcoming",
            games: [tonight, practice, fogHawks],
            divider: null,
            leaders: null,
            skip: [],
          },
    "/api/player/games/o3": () => ({ ...details, game: tonight, hero: lead }),
    "/api/player/schedule": (query) => ({
      gameDay: true,
      teams: home.teams,
      iceTimeZone: null,
      arenas: [],
      regions: [],
      items: [
        asGame({ ...tonight, rink: rink(2), place: rink(2) }),
        { type: "event", startsAt: wings.startsAt, event: wings },
        asGame(sunday),
        asGame(practice),
        asGame(fogHawks),
      ],
      from: query.get("from"),
      to: query.get("to"),
    }),
    "/api/player/ice": (query) => ({
      ...ice,
      sessions,
      arenas: ice.arenas.map((arena) => ({
        ...arena,
        rinkId: "home-ice",
        name: "Iceplex",
      })),
      from: query.get("from"),
      to: query.get("to"),
    }),
    "/api/player/hone": () => training,
  };
  await page.route(`${origin}/api/**`, (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const read = reads[pathname];
    if (route.request().method() !== "GET" || !read) return route.fallback();
    return route.fulfill({
      json: {
        csrf: "csrf",
        guildId,
        now: early,
        timeZone: zone,
        ...read(searchParams),
      },
    });
  });
}
