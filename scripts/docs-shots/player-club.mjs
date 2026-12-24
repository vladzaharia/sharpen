import { Temporal } from "@js-temporal/polyfill";
import sharp from "sharp";
import { fixtureMedia } from "../browser-media.mjs";
import {
  digest,
  installPhone,
  phoneAgenda,
  userAgent,
} from "../mobile-browser-fixture.mjs";
import {
  game,
  mockPlayer,
  playerUrl,
  registration,
  sharpeningPayload,
  zone,
} from "../player-checks/fixture.mjs";
import { mockTours } from "../tours/harness.mjs";
import { people, server, slots, teams } from "./cast.mjs";
import {
  capture,
  contextOptions,
  guildId,
  origin,
  pinned,
  wanted,
  westEntrance,
} from "./common.mjs";

export const at = (day, time = "21:30") =>
  Temporal.PlainDate.from(day).toZonedDateTime({
    plainTime: time,
    timeZone: zone,
  }).epochMilliseconds / 1000;

const team = { ...teams.ice, logo: "/team-logos/ice-owls.png" };
const members = [team];
const lineup = slots.map(({ slot, personId, position }) => {
  const { name, number } = people.find((p) => p.id === personId);
  return {
    slot,
    personId,
    position,
    name,
    numeral: number,
    mine: personId === "p1",
  };
});
const assigned = (prefix) => lineup.filter((p) => p.slot.startsWith(prefix));
const position = {
  slot: "L1C",
  label: "L1",
  mates: assigned("L1W"),
  goalie: assigned("G1")[0],
};
const published = {
  lines: ["L1", "L2", "D1", "D2"].map((label) => ({
    label,
    slots: assigned(label.replace("D", "P")),
  })),
  goalies: assigned("G"),
};
const whoIsIn = {
  header: { skaters: { in: 11, max: 15 }, goalies: 1 },
  groups: [
    "goalies",
    "C",
    "W",
    "D",
    "waitlist",
    "goalieWaitlist",
    "maybe",
    "none",
    "out",
  ].map((key) => ({
    key,
    rows: lineup
      .filter((p) => p.position === (key === "goalies" ? "G" : key))
      .map((p) => ({
        ...p,
        sub: false,
        late: p.name === "Braden",
        leavesEarly: false,
        lateMinutes: p.name === "Braden" ? 15 : undefined,
        duties: p.mine ? ["beer"] : [],
      })),
  })),
  gap: null,
  duties: [],
  viewerIsSub: false,
};
const rink = "Iceplex, Rink 2";
const lockerRoom = "Locker room 3";
const jersey = "dark";
const fixture = (id, date, opponent, place, more = {}) => {
  const startsAt = at(date);
  return game(id, pinned, {
    kind: "game",
    teamId: team.id,
    teamName: team.name,
    teamColor: team.color,
    teamLogo: team.logo,
    home: true,
    startsAt,
    endsAt: startsAt + 75 * 60,
    opponent,
    place,
    ...more,
  });
};
export const gameNight = fixture(
  "o3",
  "2026-12-17",
  "Northshore",
  `${rink} · ${lockerRoom}`,
  {
    opponentLogo: "/team-logos/northshore.png",
    spot: "You're on Line 1 · Center",
    duties: ["beer"],
    dutyCount: { covered: 1, total: 1 },
  },
);
const practice = fixture("practice", "2026-12-20", "", "Kirkland, Rink 1", {
  kind: "practice",
  home: null,
  startsAt: at("2026-12-20", "18:00"),
  endsAt: at("2026-12-20", "19:00"),
});
const future = [
  gameNight,
  practice,
  fixture("o4", "2026-12-23", "Fog Hawks", "Kirkland, Rink 1", { mine: null }),
  fixture("o5", "2027-01-07", "Wolves", "Renton", {
    previousStartsAt: at("2027-01-07", "20:45"),
    reconfirm: true,
  }),
  fixture("o6", "2027-01-14", "Lakers", "Snoqualmie"),
  fixture("o7", "2027-01-21", "Fog Hawks", rink, {
    state: "cancelled",
    mine: null,
  }),
];
const final = {
  ...gameNight,
  state: "final",
  dutyCount: null,
  result: {
    score: "Won 5–3",
    unofficial: true,
    goalsFor: 5,
    goalsAgainst: 3,
    mvp: null,
  },
};
const drinks = {
  id: "drinks",
  teamId: team.id,
  teamName: team.name,
  gameId: gameNight.id,
  game: {
    id: gameNight.id,
    opponent: gameNight.opponent,
    kind: gameNight.kind,
    status: "scheduled",
    startsAt: gameNight.startsAt,
    endsAt: gameNight.endsAt,
    timeZone: zone,
    linkedStartsAt: gameNight.startsAt,
  },
  title: "Post-game drinks",
  startsAt: at("2026-12-17", "23:15"),
  endsAt: at("2026-12-18", "00:15"),
  timeZone: zone,
  place: "Kirkland Taproom",
  note: "",
  cancelled: false,
  myAnswer: "out",
  myAnswerVersion: 0,
  canAnswer: true,
  counts: { in: 5, maybe: 1, out: 1 },
};
export const notice = westEntrance(gameNight.id);
export const hero = {
  game: gameNight,
  stage: "day",
  counts: {
    skaters: whoIsIn.header.skaters,
    goalies: { in: 1, max: 2 },
    waitlist: { skaters: 0, goalies: 0 },
  },
  lockerRoom,
  jersey,
  until: null,
  lineup: position,
  events: [drinks],
  announcements: [notice],
};
const line = (name, games, goals, assists) => ({
  name,
  games,
  goals,
  assists,
  points: goals + assists,
});
export const details = {
  gameDay: true,
  game: gameNight,
  hero,
  whoIsIn,
  duties: [
    {
      duty: "beer",
      holder: "Hollander",
      personId: "p1",
      mine: true,
      mayPass: true,
    },
  ],
  sharpening: null,
  statsFor: null,
  ask: null,
  runningLate: true,
  lockerRoom,
  jersey,
  rink,
  played: null,
  lineup: published,
  opponent: {
    name: gameNight.opponent,
    skaters: [
      line("Rozanov", 9, 8, 5),
      line("Hunter", 7, 3, 6),
      line("Pike", 8, 0, 7),
      line("Haas", 9, 4, 2),
      line("Marlow", 6, 2, 3),
    ],
  },
};
const after = {
  ...details,
  game: final,
  hero: {
    ...hero,
    game: final,
    stage: "final",
    until: at("2026-12-18", "12:00"),
    lineup: null,
    events: [{ ...drinks, game: { ...drinks.game, status: "final" } }],
  },
  runningLate: false,
  opponent: null,
  duties: [],
  played: { goalies: [], skaters: [], goals: [], goalRows: [] },
  statsFor: final.id,
};
const list = {
  teams: members,
  gameDay: true,
  segment: "upcoming",
  games: future,
  divider: at("2027-01-16", "00:00"),
  leaders: null,
  skip: future
    .filter((g) => g.state === "scheduled")
    .map((g) => ({
      ...g,
      version: g.mine?.version ?? null,
      published: !!g.spot,
      away: false,
    })),
};
const seat = { seat: "goalie", position: null };
const closesAt = gameNight.startsAt - 30 * 60;
const invite = {
  ...seat,
  askId: "remy",
  until: closesAt,
  closesAt,
  turnEnded: false,
};
const guestGame = { ...gameNight, spot: null, duties: [], dutyCount: null };
function subGame(accepted) {
  const row = accepted
    ? { ...guestGame, guest: { state: "accepted", ...seat } }
    : { ...guestGame, mine: null, guest: { state: "asked", ...invite } };
  const goalies = accepted ? 1 : 0;
  return {
    game: row,
    hero: {
      game: row,
      stage: "day",
      counts: { ...hero.counts, goalies: { in: goalies, max: 2 } },
      lockerRoom,
      jersey,
      until: null,
      lineup: null,
    },
    whoIsIn: {
      header: { skaters: whoIsIn.header.skaters, goalies },
      groups: [],
      gap: null,
      duties: [],
      viewerIsSub: true,
    },
    ask: accepted ? null : { ...invite, game: row },
    duties: [],
    sharpening: null,
    statsFor: null,
    runningLate: false,
    lockerRoom,
    jersey,
    rink,
    played: null,
    lineup: null,
    opponent: null,
  };
}

const iceDay = "2026-12-19";
export const dropIn = {
  rinkId: "kraken",
  rinkName: "Kraken Community Iceplex",
  key: "drop-in-19",
  kind: "drop-in",
  kindName: "Drop-in",
  title: "Drop-in",
  surface: "Rink 2",
  group: null,
  name: null,
  monday: "2026-12-14",
  startsAt: at(iceDay, "17:00"),
  endsAt: at(iceDay, "18:15"),
  state: "open",
  spots: "4 skater spots left",
  goingCount: 4,
  goingSkaters: 3,
  goingGoalies: 1,
  canGo: true,
  goingAs: ["skater", "goalie"],
  defaultAs: "skater",
  as: null,
  mine: false,
};
export const stick = {
  ...dropIn,
  key: "stick-puck-19",
  kind: "stick-puck",
  kindName: "Stick and Puck",
  title: "Stick and Puck",
  startsAt: at(iceDay, "12:15"),
  endsAt: at(iceDay, "13:15"),
  surface: "Rink 1",
  goingAs: [],
  mine: true,
  goingCount: 3,
  goingGoalies: 0,
  spots: null,
};
export const home = {
  gameDay: true,
  teams: members,
  hero,
  lastGame: null,
  sharpening: [],
  stream: [
    { kind: "unanswered", actBy: future[2].startsAt, game: future[2] },
    { kind: "event", actBy: null, startsAt: drinks.startsAt, event: drinks },
    {
      kind: "ice",
      actBy: null,
      startsAt: stick.startsAt,
      session: {
        ...stick,
        source: {
          url: "https://rink.example/stick-puck",
          timeZone: zone,
          areaName: "Seattle",
        },
      },
    },
    { kind: "game", actBy: null, startsAt: practice.startsAt, game: practice },
  ],
};
const publicTypes = ["stick-puck", "drop-in"];
export const ice = {
  areaName: "Seattle",
  iceTimeZone: zone,
  status: "available",
  types: publicTypes,
  sessions: [stick, dropIn],
  regions: [],
  arenas: [
    {
      rinkId: dropIn.rinkId,
      name: dropIn.rinkName,
      region: null,
      listings: publicTypes.map((kind) => ({
        kind,
        url: `https://rink.example/${kind}`,
        weeks: [{ monday: "2026-12-14", through: "2026-12-20", stale: false }],
      })),
    },
  ],
};
const schedule = {
  gameDay: true,
  teams: members,
  iceTimeZone: null,
  arenas: [],
  regions: [],
  items: [
    {
      type: "game",
      startsAt: gameNight.startsAt,
      game: {
        ...gameNight,
        teamLogo: "/team-logos/ice-owls.png",
        rink: "Iceplex Rink 2",
        place: "Iceplex Rink 2 · Locker room 7",
        jersey,
        room: {
          label: "7",
          source: "team",
          canReport: true,
          reportedBy: "Dolo",
          reportedAt: pinned - 120,
          revision: "first",
        },
      },
    },
    { type: "event", startsAt: drinks.startsAt, event: drinks },
    {
      type: "sharpening",
      startsAt: at("2026-12-18", "18:10"),
      sessionId: "skills",
      description: "Friday skills class",
      slot: 3,
      hollow: '1/2"',
    },
    ...future
      .slice(1)
      .map((game) => ({ type: "game", startsAt: game.startsAt, game })),
  ],
};

const hollows = registration.hollows.map(({ id, label }) => ({
  id,
  label: label.replace("″", '"'),
}));
const half = hollows[0];
export const kim = {
  gameDay: true,
  personId: "p1",
  name: "Hollander",
  numeral: "24",
  positions: ["C", "W"],
  phone: null,
  phoneSource: null,
  prefs: { subRequests: "any", subPositions: ["C", "W"], reminders: "gameday" },
  teams: [{ ...team, role: "captain", numeral: "24" }],
  registration: {
    ...registration,
    name: "Hollander",
    memberships: [{ ...team, numeral: "24" }],
    teams: [],
    hollows,
  },
  stats: [
    {
      teamId: team.id,
      teamName: team.name,
      line: {
        games: 12,
        goals: 8,
        assists: 10,
        points: 18,
        goalieGames: 0,
        saves: 0,
        shotsAgainst: 0,
        goalsAgainst: 0,
        savePct: null,
        shutouts: 0,
        pim: 6,
      },
      reliability: { answered: 12, of: 12, noShows: 0, played: 12 },
    },
  ],
  lastGames: [],
  nextGame: gameNight,
  skates: { preferred: half.label, current: half.label },
};
const remy = {
  ...kim,
  name: "Gaffney",
  personId: "p30",
  numeral: "6",
  gameDay: undefined,
  teams: [],
  stats: [],
  kind: "goalie",
  positions: [],
  nextGame: null,
  prefs: { ...kim.prefs, subPositions: ["G"] },
  registration: {
    ...registration,
    name: "Gaffney",
    number: "6",
    teamId: null,
    teams: [teams.barn, team],
    hollows,
  },
};
const media = sharp(
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="20" fill="#0f766e"/><path fill="#fff" d="M23 73V23H36L60 54V23H73V73H60L36 42V73Z"/></svg>',
  ),
)
  .png()
  .toBuffer();
const start = at("2026-12-17", "23:58");
function sharpening() {
  const base = sharpeningPayload(pinned);
  const session = (id, description, startsAt, free, capacity = 6) => ({
    ...base.sessions[1],
    id,
    description,
    startsAt,
    endsAt: startsAt + capacity * 300,
    capacity,
    free,
  });
  return {
    ...base,
    current: half,
    saved: half,
    hollows: hollows.map((h) => ({ ...h, available: h.id !== "radius-3_4" })),
    sessions: [
      session("night", "Thursday night", start, 1, 2),
      session("skills", "Friday skills class", at("2026-12-18", "18:00"), 3),
      session("practice", "Sunday practice", at("2026-12-20", "17:30"), 4),
    ],
    requests: [],
    reservations: [],
    history: [
      {
        ...base.history[1],
        description: "Sunday practice",
        at: at("2026-12-13", "17:40"),
        passes: 4,
      },
    ],
  };
}
function reserve(data, body) {
  const session = data.sessions[0];
  const hollow = data.hollows.find((h) => h.id === body.hollow);
  if (!session.mine) session.free--;
  session.full = session.free === 0;
  session.mine = true;
  const change = body.changeConfirmed;
  const slot = session.capacity;
  const at = change ? start : start + 300;
  data.reservations = [
    {
      sessionId: session.id,
      description: session.description,
      startsAt: start,
      at,
      slot,
      hollowId: hollow.id,
      hollow: hollow.label,
      change,
      canCancel: true,
      canChange: true,
    },
  ];
  return { reserved: { sessionId: session.id, slot, at, hollow: hollow.id } };
}

export const button = (root, name) =>
  root.getByRole("button", { name, exact: true });
export const dialog = (page) => page.getByRole("dialog");
export const focus = async (page, selector) => {
  await page
    .locator(selector)
    .first()
    .evaluate((node) => node.scrollIntoView({ block: "center" }));
};
export async function scene(browser, kind, names, path, scenario = {}, visit) {
  const label = (name) => `${scenario.prefix ?? "player"}-${name}-${kind}`;
  if (!names.some((name) => wanted(label(name)))) return;
  const {
    travel = false,
    sub = false,
    finished = false,
    unread = false,
    me = {},
    rules,
  } = scenario;
  const now = scenario.now
    ? scenario.now
    : finished
      ? at("2026-12-17", "22:55")
      : sub
        ? at("2026-12-17", "20:52")
        : pinned;
  const context = await browser.newContext({
    ...contextOptions(kind),
    ...(scenario.trips && { userAgent: userAgent("Stride", "iOS") }),
    ...(travel ? { timezoneId: "America/New_York" } : {}),
  });
  try {
    await context.clock.setFixedTime(now * 1000);
    const page = await context.newPage();
    await fixtureMedia(page);
    const crest = await media;
    await page.route(`${origin}/team-logos/northshore.png`, (route) =>
      route.fulfill({ body: crest, contentType: "image/png" }),
    );
    const identity = { ...(sub ? remy : kim), ...me };
    const club = {
      guildId,
      name: server.name,
      icon: null,
      context: "",
      today: false,
    };
    const apps = [
      {
        id: "player",
        name: "Stride",
        route: "/apps/player",
        embedded: "browser",
        fallback: true,
        servers: [
          {
            ...club,
            identity: { name: identity.name, number: identity.numeral },
          },
        ],
      },
      ...(!identity.gameDay
        ? []
        : [
            {
              id: "gameday",
              name: "Rally",
              route: "/apps/gameday",
              embedded: "frame",
              servers: [{ ...club, teams: members }],
            },
          ]),
    ];
    const data = sharpening();
    const state = await mockPlayer(page, origin, {
      now,
      apps,
      meFields: identity,
      sharpening: data,
    });
    const reminder = scenario.trips === "reminder";
    const tonight = reminder
      ? {
          ...gameNight,
          previousStartsAt: at("2026-12-17", "20:45"),
          reconfirm: true,
        }
      : gameNight;
    let replyLink;
    if (scenario.trips) {
      const agenda = phoneAgenda("player", guildId, now, members, [
        {
          role: "skater",
          teamId: team.id,
          gameId: practice.id,
          plan: {
            id: `game-${practice.id}`,
            kind: "practice",
            title: "Sunday practice",
            team: team.name,
            place: practice.place,
            start: practice.startsAt * 1000,
            end: practice.endsAt * 1000,
            zone,
            confirmed: true,
            cancelled: false,
          },
        },
      ]);
      if (scenario.trips === "game" || reminder)
        agenda.entries.unshift({
          role: "skater",
          teamId: team.id,
          gameId: gameNight.id,
          plan: {
            id: `game-${gameNight.id}`,
            kind: "game",
            title: `${team.name} vs ${gameNight.opponent}`,
            team: team.name,
            place: rink,
            start: gameNight.startsAt * 1000,
            end: gameNight.endsAt * 1000,
            zone,
            confirmed: true,
            cancelled: false,
            jersey,
            room: "3",
            spot: "Line 1, center",
            duties: ["Beer"],
            dutyIds: [digest(agenda.scope, gameNight.id, "beer")],
          },
        });
      if (reminder) {
        const fixture = digest(
          tonight.id,
          tonight.teamId,
          tonight.opponent,
          tonight.startsAt,
          tonight.endsAt,
          tonight.place,
        );
        const reply = digest(
          agenda.scope,
          fixture,
          tonight.mine.version,
          tonight.reconfirm,
          null,
        );
        Object.assign(agenda.entries[0].plan, { confirmed: false, reply });
        replyLink = `${playerUrl(origin, "/games/o3")}&answer=in&check=${reply}`;
      }
      await installPhone(page, origin, "iOS", agenda);
    }
    const base = { csrf: "csrf", guildId, now, timeZone: zone };
    const currentGame = unread
      ? { ...hero, announcements: [{ ...notice, dismissed: false }] }
      : {
          ...hero,
          game: tonight,
          ...(scenario.quiet && { announcements: [] }),
        };
    await page.route(`${origin}/api/**`, async (route) => {
      const request = route.request();
      const { pathname, searchParams: query } = new URL(request.url());
      const send = (json) => route.fulfill({ json: { ...base, ...json } });
      const range = { from: query.get("from"), to: query.get("to") };
      switch (pathname) {
        case "/api/profile-servers":
          return send({ servers: [server] });
        case "/api/profile":
          return send({
            operator: false,
            settings: false,
            enabledModules: ["team", "sharpening", "stick-puck"],
            server,
            teams: [],
            events: [],
            hollows: data.hollows,
            equipment: { epoch: 0, cyclesPerBlade: 6 },
            profile: {
              discord_id: "200000000000000001",
              name: identity.name,
              display_name: identity.name,
              avatar: null,
              person: identity.personId
                ? {
                    id: identity.personId,
                    name: identity.name,
                    number: identity.numeral,
                    team_override: null,
                  }
                : null,
              team: null,
              registered_at:
                identity.registered === false ? null : pinned - 86400,
              current_hollow: identity.registration.hollow,
              preferred_hollow: identity.registration.hollow,
              reservations: [],
              history: [],
              used_hollows: [],
            },
          });
        case "/api/player":
          return send({
            ...home,
            hero: currentGame,
            // Nothing waits on the reader, so the bell is clear.
            ...(scenario.quiet && {
              stream: home.stream.filter((item) => item.kind !== "unanswered"),
            }),
          });
        case "/api/player/games":
          return send(list);
        case "/api/player/games/o3":
          if (sub)
            return send(
              subGame(state.actions.some((a) => a.reply === "accept")),
            );
          return send(
            finished
              ? after
              : {
                  ...details,
                  game: tonight,
                  hero: currentGame,
                  ...(scenario.room && {
                    room: schedule.items[0].game.room,
                  }),
                },
          );
        case "/api/player/ice":
          return send({ ...ice, ...range });
        case "/api/player/schedule":
          return send({ ...schedule, ...range });
        case "/api/player/rules":
          if (rules) return send(rules);
          break;
        case "/api/player/action": {
          const body = request.postDataJSON();
          if (body.action === "reserve") return send(reserve(data, body));
          break;
        }
      }
      return route.fallback();
    });
    if (scenario.tours) await mockTours(page, origin, scenario.tours);
    await scenario.beforeOpen?.(page);
    await page.goto(playerUrl(origin, path) + (scenario.search ?? ""), {
      waitUntil: "domcontentloaded",
    });
    await visit(
      page,
      (name, options) => capture(page, label(name), options),
      replyLink,
    );
  } finally {
    await context.close();
  }
}
