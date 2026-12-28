// The reads of a team that has not played: one team with Hone+, no game past or ahead, no league,
// no duty and no message. `ahead` puts one game ahead, still none played.
import { serverIcon } from "./browser-media.mjs";
import { game } from "./gameday-fixture.mjs";
import {
  gamesPayload,
  guildId,
  homePayload,
  mePayload,
  mockPlayer,
  PINNED_NOW,
  sharpeningPayload,
} from "./player-checks/fixture.mjs";
import { payload as gamePage } from "./player-checks/game.mjs";

export { PINNED_NOW };

const zone = "America/Los_Angeles";
const team = { id: "t1", name: "Ice Owls", hone: "plus", coaching: true };
export const viewer = { discordId: "200000000000000001", personId: "p1" };
const base = { csrf: "csrf", guildId };

export const honeRead = {
  ...base,
  team: team.id,
  name: team.name,
  now: PINNED_NOW,
  hone: true,
  plus: true,
  next: null,
  last: null,
  practice: {
    revision: 0,
    plan: null,
    roster: [],
    self: "p1",
    favorites: [],
    priorities: [],
    log: [],
    shared: [],
  },
};

/** Stride: the player check's mock with nothing in it. */
export async function emptyStride(page, origin, { ahead = false } = {}) {
  const state = await mockPlayer(page, origin, {
    empty: true,
    homeTeams: [team],
  });
  const answer = (path, json) =>
    page.route(
      (url) => url.origin === origin && url.pathname === path,
      (route) => route.fulfill({ json }),
    );
  await answer("/api/player/me", {
    ...base,
    ...mePayload(),
    teams: [team],
    stats: [],
    lastGames: [],
  });
  await answer("/api/player/sharpening", {
    ...base,
    ...sharpeningPayload(PINNED_NOW, {
      sessions: [],
      requests: [],
      history: [],
      reservations: [],
    }),
  });
  await answer("/api/player/hone", honeRead);
  // Credits list the Ice that can be spent on: a team with nothing has none.
  await answer("/api/player/hone/ice", {
    ...base,
    teamId: team.id,
    events: [],
  });
  await answer("/api/player/players/p1", {
    ...base,
    personId: "p1",
    name: "Hollander",
    numeral: "24",
    kind: "skater",
    positions: ["W"],
    teams: [team],
    stats: [],
    lastGames: [],
    nextTogether: null,
    canMessage: false,
    gameDay: false,
  });

  const next = gamesPayload("upcoming", PINNED_NOW).games[0];
  const game = next && { ...next, duties: [], mine: null };
  if (ahead) {
    const home = homePayload("week", PINNED_NOW);
    await answer("/api/player", {
      ...base,
      ...home,
      stream: [],
      lastGame: null,
      sharpening: [],
      teams: [team],
      timeZone: zone,
      now: PINNED_NOW,
    });
    const page1 = gamePage("upcoming", PINNED_NOW);
    await answer("/api/player/games/u1", {
      ...base,
      ...page1,
      game: { ...page1.game, id: "u1" },
      duties: [],
      sharpening: null,
    });
  }
  await page.route(
    (url) => url.origin === origin && url.pathname === "/api/player/games",
    (route) => {
      const segment =
        new URL(route.request().url()).searchParams.get("segment") ??
        "upcoming";
      return route.fulfill({
        json: {
          ...base,
          segment,
          teams: [team],
          timeZone: zone,
          games: ahead && segment === "upcoming" ? [game] : [],
          skip: [],
          divider: null,
          leaders:
            segment === "leaders"
              ? { teamId: team.id, points: [], goalies: [] }
              : null,
          seasons: [],
          season: null,
        },
      });
    },
  );
  return state;
}

const mark = { id: team.id, name: team.name, hone: "plus", coaching: true };

/** Rally's reads for the same team, seen by its Captain. */
export async function emptyRally(page, origin, { ahead = false, only } = {}) {
  const now = PINNED_NOW;
  const startsAt = now + 3 * 86400;
  const list = { timeZone: zone, ...base, viewer };
  const fixture = game("g1", {
    team: { id: team.id, name: team.name, logo: null },
    opponentLogo: null,
    startsAt,
    now,
    date: "2026-12-13",
    time: "12:00",
    nudgeable: ["p1"],
    mvpCandidates: ["p1"],
    people: [
      {
        id: "p1",
        name: "Hollander",
        number: "24",
        discordId: viewer.discordId,
        suspended: false,
        played: [],
        issues: [],
      },
    ],
    roster: { state: "draft", revision: 0, slots: [] },
    answers: [],
  });
  const standing = {
    in: 0,
    skaters: 0,
    skatersOf: 1,
    goalie: null,
    noReply: 1,
    lineup: null,
    lineupEnabled: true,
    duties: 0,
    hasGoalie: false,
    nudge: {
      count: 1,
      people: [{ id: "p1", name: "Hollander", number: "24" }],
    },
  };
  const games = ahead ? [fixture] : [];
  const unused = {
    month: "2026-12",
    months: ["2026-12"],
    summary: { used: 0, reserved: 0, granted: 0 },
    balance: {
      plan: "regular",
      month: "2026-12",
      included: 300,
      used: 0,
      reserved: 0,
      available: 300,
      grantBalance: 0,
    },
    entries: [],
  };
  const reads = {
    "/api/apps": {
      apps: [
        {
          id: "gameday",
          servers: [
            { guildId, name: "Owls Hockey", icon: serverIcon, context: "" },
          ],
        },
      ],
    },
    "/api/servers": { servers: [] },
    "/api/profile-servers": {
      servers: [{ id: guildId, name: "Owls Hockey", icon: serverIcon }],
    },
    "/api/profile": {
      ...base,
      operator: false,
      settings: false,
      enabledModules: ["team", "sharpening", "stick-puck"],
      timeZone: zone,
      server: { id: guildId, name: "Owls Hockey", icon: serverIcon },
      profile: {
        discord_id: viewer.discordId,
        name: "Hollander",
        display_name: "Hollander",
      },
      equipment: { epoch: 0, cyclesPerBlade: 6 },
      events: [],
      teams: [],
      hollows: [],
    },
    "/api/gameday/today": {
      ...list,
      date: "2026-12-10",
      now,
      games,
      calledOff: [],
      canPlanTrips: false,
      rules: false,
      teams: [mark],
    },
    "/api/gameday/home": {
      ...list,
      date: "2026-12-10",
      now,
      team: { ...mark, minDressed: 6 },
      teams: [mark],
      today: null,
      upcoming: games.map((item) => ({ ...item, standing })),
      calledOff: [],
      played: [],
      players: 1,
      subs: 0,
      attention: [],
      leagueLinked: false,
      weekGames: games.length,
      record: null,
    },
    "/api/gameday/calendar": {
      ...list,
      team: mark,
      games: games.map((item) => ({
        ...item,
        endsAt: startsAt + 4500,
        timeZone: zone,
        standing: { ...standing, nudgeCount: 0 },
      })),
      from: "2026-12-01",
      to: "2026-12-31",
      now,
      leagueLinked: false,
    },
    "/api/gameday/game": { ...list, ...fixture },
    "/api/gameday/players": {
      ...list,
      team: mark,
      teams: [mark],
      count: 0,
      groups: [],
    },
    // No rulebook is on until an administrator enables one.
    "/api/gameday/rules": {
      ...list,
      sets: [],
      league: null,
      usah: null,
      groups: [],
      topics: [],
      entries: [],
      values: [],
      canEdit: false,
      canBind: false,
    },
    "/api/gameday/bench/duties": {
      ...list,
      game: "g1",
      duties: [],
      eligible: [],
    },
    "/api/gameday/bench/events": { ...list, events: [], mayManage: true },
    "/api/gameday/credits": unused,
    "/api/account/methods": {
      csrf: base.csrf,
      canChange: true,
      methods: [
        {
          id: "discord",
          label: "Discord",
          identity: "Hollander",
          action: null,
        },
      ],
    },
    "/api/gameday/discipline": { ...list, now, teamId: team.id, open: [] },
    "/api/gameday/bench/joins": { csrf: base.csrf, requests: [] },
    "/api/gameday/bench/subs": {
      ...list,
      now,
      list: [],
      version: 0,
      game: null,
      addable: [],
      candidates: { skater: [], goalie: [] },
      asks: [],
    },
    "/api/gameday/hone": { ...honeRead, viewer },
    "/api/gameday/hone/ice": { ...base, teamId: team.id, events: [] },
    // A Captain reads their own credits beside the team's.
    "/api/player/credits": unused,
    "/api/tours": { progress: {}, available: [], csrf: base.csrf },
    "/api/gameday/bench/waitlist": { ...list, whoIsIn: { groups: [] } },
    "/api/player/ice": {
      ...list,
      status: "off",
      now,
      sessions: [],
    },
  };
  // The Game Day page is a framed request, which the server serves without a session.
  // `only` answers those reads and leaves the rest, and the document, to what already answers.
  if (only)
    return page.route(
      (url) => url.origin === origin && only.includes(url.pathname),
      (route) =>
        route.fulfill({ json: reads[new URL(route.request().url()).pathname] }),
    );
  await page.route(`${origin}/apps/gameday**`, (route) =>
    route.request().resourceType() === "document"
      ? route.continue({
          headers: {
            ...route.request().headers(),
            "sec-fetch-dest": "iframe",
          },
        })
      : route.fallback(),
  );
  await page.route(`${origin}/api/**`, (route) => {
    const json = reads[new URL(route.request().url()).pathname];
    return json
      ? route.fulfill({ json })
      : route.fulfill({ status: 404, json: { error: "Not found." } });
  });
}
