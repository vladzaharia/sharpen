import sharp from "sharp";
import { serverIcon } from "../browser-media.mjs";
import { people as players, slots as seats, server, teams } from "./cast.mjs";
import {
  capture,
  contextOptions,
  guildId,
  origin,
  pinned,
  sizes,
  wanted,
  westEntrance,
} from "./common.mjs";

export let shared;
export const playerRow = (page, name) =>
  page
    .getByRole("list", { name: "Players" })
    .getByRole("button", { name, exact: true });
/** The game's page with its Details sheet open. */
export async function details(page, go) {
  await go("/g1", "game");
  await button(page, "Details").click();
  return dialog(page, "Details");
}
export const team = {
  ...teams.ice,
  logo: "/team-logos/ice-owls.png",
  minDressed: 8,
};
export const people = [
  ...players,
  {
    id: "p13",
    name: "Mendoza",
    number: "22",
    suspended: false,
    issues: [],
  },
].map((p, i) => ({
  ...p,
  discordId: `200000000000000${String(i + 1).padStart(3, "0")}`,
  played: [],
}));
const slots = seats.map((seat) =>
  seat.slot === "S1" ? { ...seat, slot: "SP1" } : seat,
);
const start = pinned + 42 * 60;
const end = start + 75 * 60;
const zone = "America/Los_Angeles";
const northshore = await sharp(
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="20" fill="#0f766e"/><text x="48" y="64" font-size="52" font-family="Helvetica" font-weight="700" text-anchor="middle" fill="#fff">N</text></svg>',
  ),
)
  .png()
  .toBuffer();

const seat = (personId) => ({
  personId,
  name: people.find((p) => p.id === personId).name,
});
const duties = [
  { duty: "beer", holder: seat("p1"), version: 2 },
  { duty: "pucks", holder: seat("p2"), version: 1 },
  { duty: "water", holder: null, version: null },
  { duty: "scorekeeper", holder: seat("p6"), version: 1 },
];

export const draft = () => ({
  state: "draft",
  revision: 2,
  slots: structuredClone(slots),
  staged: 0,
  published: null,
});

const announcement = westEntrance("g1");
export const announcementText = announcement.text;
const replies = players.slice(0, 7).map(({ id, name, number }, i) => ({
  personId: id,
  name,
  numeral: number,
  answer: i === 0 ? "out" : i === 1 ? "maybe" : "in",
}));
const drinks = {
  id: "e1",
  teamId: team.id,
  gameId: "g1",
  title: "Post-game drinks",
  place: "Kirkland Taproom",
  game: {
    id: "g1",
    opponent: "Northshore",
    kind: "league",
    status: "scheduled",
    startsAt: start,
    endsAt: end,
    timeZone: zone,
    linkedStartsAt: start,
  },
  startsAt: end + 1800,
  endsAt: end + 5400,
  note: "",
  cancelled: false,
  version: 1,
  counts: { in: 5, maybe: 1, out: 1 },
};
const watch = [
  { name: "Rozanov", games: 9, goals: 8, assists: 5, points: 13 },
  { name: "Hunter", games: 7, goals: 3, assists: 6, points: 9 },
  { name: "Pike", games: 8, goals: 0, assists: 7, points: 7 },
];
function games(h) {
  const answers = players.map(({ id }) => ({
    personId: id,
    status: "in",
    timing: id === "p11" ? "late" : "on_time",
    note: "",
    runningLateAt: id === "p11" ? pinned - 300 : null,
    runningLateMinutes: id === "p11" ? 15 : null,
    by: null,
    at: pinned - 3600,
    version: 0,
  }));
  const next = h.game("g1", {
    team,
    people,
    answers,
    source: "league",
    opponent: "Northshore",
    opponentLogo: "/team-logos/northshore.png",
    startsAt: start,
    endsAt: end,
    date: "2026-12-17",
    time: "21:30",
    rink: "Iceplex, Rink 2",
    lockerRoom: "3",
    jersey: "dark",
    roster: {
      ...draft(),
      state: "published",
      revision: 3,
      published: {
        at: pinned - 1800,
        by: "Hollander",
        slots: slots.map(({ slot, personId }) => ({ slot, personId })),
        open: [],
      },
    },
    method: "smart",
    leagueLinked: true,
    inSeason: true,
    watch,
    nudgeable: ["p13"],
    mvpCandidates: players.map((p) => p.id),
    announcements: [announcement],
    events: [drinks],
    information: {
      seated: players.map((p) => p.id),
      maybe: 0,
      out: 0,
      waitlist: 0,
      noReply: 1,
      duties: duties.length,
    },
  });
  const upcoming = (id, date, days, opponent, rink) =>
    h.game(id, {
      team,
      people,
      source: "league",
      opponent,
      opponentLogo: null,
      startsAt: start + days * 86400,
      endsAt: end + days * 86400,
      date,
      time: "21:30",
      rink,
      roster: null,
      answers: answers.slice(0, 9),
      nudgeable: people.slice(9).map((p) => p.id),
    });
  return [
    next,
    upcoming("g2", "2026-12-23", 6, "Fog Hawks", "Kirkland, Rink 1"),
    upcoming("g3", "2027-01-07", 21, "Wolves", "Renton"),
  ];
}

export const button = (where, name) =>
  where.getByRole("button", { name, exact: true });
export const dialog = (where, name) =>
  where.getByRole("dialog", { name, exact: true });
export const sheet = { selector: "[role=dialog]", pad: 0 };

function club(s) {
  const person = people.find((p) => p.id === s.viewer.personId);
  const identity = { name: person.name, number: person.number };
  const club = { guildId, name: server.name, icon: serverIcon };
  return {
    apps: [
      { id: "player", servers: [{ ...club, identity }] },
      { id: "gameday", servers: [{ ...club, teams: [team] }] },
    ],
    profile: {
      csrf: s.csrf,
      guildId,
      operator: false,
      settings: false,
      enabledModules: ["team", "sharpening", "stick-puck"],
      server: { ...server, icon: serverIcon },
      profile: {
        discord_id: s.viewer.discordId,
        name: person.name,
        display_name: person.name,
      },
      equipment: { epoch: 0, cyclesPerBlade: 4 },
      events: [],
      teams: [team],
      hollows: [],
    },
  };
}

async function frame(kind, prepare) {
  const { h } = shared;
  const { width, height } = sizes[kind];
  const t = await h.open([kind, width, height], (s) => {
    s.now = pinned;
    s.teams = [team];
    s.games = games(h);
    s.viewer = { discordId: people[0].discordId, personId: "p1" };
    s.leagueLinked = true;
    s.tours = {
      progress: {
        "gameday-captain": {
          status: "done",
          step: 6,
          version: 1,
          updatedAt: 1,
        },
      },
      available: ["gameday-captain"],
      saved: [],
    };
    prepare?.(s, s.games[0], kind);
  });
  const { server: s, context, page } = t;
  await context.clock.setFixedTime(s.now * 1000);
  const { apps, profile } = club(s);
  const api = (path, data) =>
    page.route(`${origin}/api/${path}**`, (route) =>
      route.fulfill({
        json:
          typeof data === "function"
            ? data(new URL(route.request().url()).searchParams)
            : data,
      }),
    );
  const read = (path, data) =>
    api(`gameday/${path}`, {
      guildId,
      viewer: s.viewer,
      csrf: s.csrf,
      timeZone: zone,
      ...data,
    });
  await page.route(`${origin}/team-logos/northshore.png`, (route) =>
    route.fulfill({ body: northshore, contentType: "image/png" }),
  );
  await api("apps", { apps });
  await api("profile", profile);
  await api("profile-servers", { servers: [profile.server] });
  await read("bench/phone", {
    phone: null,
    discordId: null,
    discordName: null,
  });
  await read("discipline", { teamId: team.id, open: [] });
  await read("bench/events", {
    mayManage: true,
    events: (s.games[0].events ?? []).map((e) => ({ ...e, answers: replies })),
  });
  await read("bench/duties", {
    game: "g1",
    duties: duties.map((d) => ({ ...d, mayEdit: s.now < start })),
    eligible: players.map((p) => seat(p.id)),
  });
  const go = (path = "", tab) =>
    page.goto(h.url(path) + (tab ? `&tab=${tab}` : ""));
  const shot = async (name, options = {}) => {
    await page.locator("main").first().waitFor();
    await page.locator(".toast").waitFor({ state: "hidden" });
    await capture(page, `captain-${name}-${kind}`, options);
  };
  return { ...t, go, shot, read, api, kind };
}

/** Each example starts in a fresh profile. A filtered run only visits the requested screens. */
export async function scene(kinds, names, prepare, show, options = {}) {
  for (const kind of kinds) {
    if (!names.some((name) => wanted(`captain-${name}-${kind}`))) continue;
    shared.options = { ...contextOptions(kind), ...options };
    const t = await frame(kind, prepare);
    try {
      await show(t);
    } finally {
      await t.context.close();
    }
  }
}

export function mark(s, ids) {
  for (const personId of ids)
    s.attendance.set(personId, {
      personId,
      status: personId === "p11" ? "late" : "here",
      source: "roll-call",
      by: "Hollander",
      byId: people[0].discordId,
      at: personId === "p11" ? start + 900 : pinned - 120,
      deviceAt: null,
      sheetPlayed: null,
      disagreement: null,
      version: 1,
    });
}
export const arrived = (s) => mark(s, ["p1", "p2", "p3", "p4", "p5", "p7"]);

export function finished(s, g) {
  s.now = end + 600;
  mark(
    s,
    players.map((p) => p.id),
  );
  g.rollCall = { by: "Hollander", at: start + 960 };
  g.status = "final";
  g.result = {
    goalsFor: 5,
    goalsAgainst: 3,
    decidedIn: "REG",
    result: "W",
    source: "ca",
    words: "Won 5–3",
    unofficial: true,
  };
  g.penalties = {
    league: false,
    held: null,
    rows: [
      {
        id: "ca:g1:a",
        personId: "p4",
        number: "18",
        name: "Moreau",
        period: "2",
        clock: "5:18",
        infraction: "Tripping",
        minutes: 2,
        class: "minor",
        source: "ca",
        removable: true,
      },
      {
        id: "ca:g1:b",
        personId: "p9",
        number: "44",
        name: "Reed",
        period: "3",
        clock: "4:08",
        infraction: "Holding",
        minutes: 2,
        class: "minor",
        source: "ca",
        removable: true,
      },
    ],
  };
  g.watch = [];
  g.events = [{ ...drinks, game: { ...drinks.game, status: g.status } }];
}

export async function run(kinds) {
  const h = await import("../gameday-harness.mjs");
  shared = { h };
  const make = h.browser.newContext.bind(h.browser);
  h.browser.newContext = (options) => make({ ...options, ...shared.options });
  if (process.env.DOCS_MORE_ONLY) return;
  await scene(
    kinds,
    ["home", "duties", "watch"],
    arrived,
    async ({ page, go, shot, kind }) => {
      await go();
      await page.getByText("Nudge Mendoza").waitFor();
      await shot("home");
      if (kind === "desktop" || kind === "phone") {
        if (wanted(`captain-duties-${kind}`)) {
          await page.getByText("Who has water?").click();
          await page.waitForTimeout(800);
          await shot("duties");
          await go();
        }
        if (wanted(`captain-watch-${kind}`)) {
          await page.getByText("Watch Rozanov").click();
          await page.waitForTimeout(800);
          await shot("watch");
        }
      }
    },
  );
  await scene(kinds, ["roll-call"], arrived, async ({ page, go, shot }) => {
    await go("/g1", "roll");
    await page.getByText("of 12 here").waitFor();
    // A shorter phone keeps the controls above the tab bar whole.
    if (page.viewportSize().width < 500)
      await page.setViewportSize({ width: 375, height: 812 });
    await shot("roll-call");
  });
  await scene(kinds, ["wrap-up"], finished, async ({ page, go, shot }) => {
    await go("/g1", "after");
    await button(page, "Save MVP").waitFor();
    await shot("wrap-up");
  });
}
