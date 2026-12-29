// The data of a manager's Front Office, for the browser checks, and the answers to its reads.
import fs from "node:fs/promises";
import { Temporal } from "@js-temporal/polyfill";
import { keyOf } from "../src/team/coaching/report-key.ts";
import { teamImage } from "./browser-media.mjs";
import { game } from "./gameday-fixture.mjs";
import { officeRead } from "./office-home-fixture.mjs";
import { administrator, staffProfile } from "./staff-fixture.mjs";

const read = async (path) =>
  JSON.parse(await fs.readFile(new URL(path, import.meta.url), "utf8"));
const fixture = await read("../test/fixtures/dashboard.json");
fixture.panels ??= [];
const settingsFixture = await read("../test/fixtures/settings.json");
/** The posts as the server builds them: `npm run generate:post-examples` writes them anew. */
export const postExamples = Object.fromEntries(
  await Promise.all(
    ["week", "card", "session", "lineup", "reminder", "nudge"].map(
      async (kind) => [
        kind,
        await read(`./fixtures/post-examples/${kind}.json`),
      ],
    ),
  ),
);
for (const [id, name] of [
  ["100000000000000501", "ice-owls"],
  ["100000000000000511", "ice-times"],
  ["100000000000000512", "sharpening"],
])
  settingsFixture.channels.push({ id, name });
export const guildId = "100000000000000002";
export const playersFixture = JSON.parse(
  await fs.readFile(
    new URL("../test/fixtures/players.json", import.meta.url),
    "utf8",
  ),
);
export const reviewMatches = playersFixture.players
  .filter((row) => row.status === "review")
  .map((row) => {
    const target = row.suggestions[0];
    return {
      personId: row.personId,
      name: row.name,
      number: row.number,
      account: row.discord?.id ?? null,
      targetRef: target.ref,
      targetName: target.name,
      targetNumber: target.number,
      teamId: target.teamId,
      teamName: playersFixture.teams.find((team) => team.id === target.teamId)
        .name,
      leagueTeam: target.leagueTeam,
      evidence: target.evidence,
      claim: target.claim,
    };
  });
const PEOPLE_STATE = {
  review: "review",
  conflict: "conflict",
  "not-on-league": "not-on-league",
  "league-only": "unlinked",
};
/** The People list's rows for those player records. */
export const peopleOf = (players) =>
  players.map((row) => {
    const linked = row.links.length > 0;
    return {
      ref: row.personId ?? `league-${keyOf(row.key)}`,
      personId: row.personId,
      name: row.name,
      number: row.number,
      discord: row.discord,
      teams: [...new Set([...row.teams, ...row.leagueTeams])],
      team: "",
      // A claim waits for an answer, and a suspension shows where nothing else does.
      state:
        row.status === "review" && row.suggestions.some((one) => one.claim)
          ? "waiting"
          : (PEOPLE_STATE[row.status] ?? (row.suspended ? "suspended" : null)),
      registeredAt: row.discord ? Date.UTC(2030, 0, 1, 2) : null,
      known: {
        discord: row.discord
          ? row.name.toLowerCase().replaceAll(" ", ".")
          : null,
        league: linked
          ? { name: "Kraken Hockey League", number: row.number }
          : null,
        missing: !row.discord ? "discord" : linked ? null : "league",
      },
      letters: {},
      positions: row.positions,
      stats: { games: 12, goals: 3, assists: 4 },
      next: null,
    };
  });
export const peopleRows = [
  ...peopleOf(playersFixture.players),
  ...Array.from({ length: 101 }, (_, i) => ({
    ref: `f${i}`,
    personId: `f${i}`,
    name: i
      ? `Taylor ${String(i).padStart(3, "0")}`
      : "Maximiliana Featherstonehaugh-Vanderbilt",
    number: String(i % 100),
    discord: {
      id: String(100000000000000600n + BigInt(i)),
      name: `taylor${i}`,
      avatar: null,
    },
    teams: [],
    team: "",
    state: null,
    registeredAt: Date.UTC(2030, 0, 1, 2),
    known: { discord: `taylor${i}`, league: null, missing: null },
    letters: {},
    positions: "",
  })),
];

const setupChannels = [
  { id: "100000000000000011", name: "announcements", postable: true },
  { id: "100000000000000012", name: "sharpening", postable: true },
];
const setupRoles = [
  { id: "100000000000000021", name: "Manager", color: "#5b8def" },
];
const setupSteps = [
  ["core", "modules", []],
  ["core", "basics", ["timeZone", "managerRoleIds", "announcementsChannelId"]],
  ["team", "roles", ["captainRoleId", "alternateRoleId"]],
  ["team", "teams", []],
  ["team", "channels", ["captainsChannelId"]],
  ["team", "league", ["fetchScope"]],
  ["sharpening", "roles", ["sharpenerRoleId"]],
  ["sharpening", "channels", ["panelChannelId"]],
  ["sharpening", "rings", ["cyclesPerBlade", "lowRingPercent"]],
  ["sharpening", "pool", []],
  ["stick-puck", "channels", []],
  ["stick-puck", "schedule", ["groups", "postDay", "postHour"]],
];
/** A server whose setup is under way: every step, with what is filled so far. */
export const setupRead = (csrf, guildId) => {
  const values = {
    timeZone: "America/Los_Angeles",
    managerRoleIds: [setupRoles[0].id],
    announcementsChannelId: setupChannels[0].id,
    panelChannelId: setupChannels[1].id,
    fetchScope: "schedule",
    cyclesPerBlade: 10,
    lowRingPercent: 20,
    groups: [],
    postDay: 7,
    postHour: 18,
  };
  return {
    csrf,
    paused: false,
    panelChannelId: setupChannels[1].id,
    equipment: { id: guildId, members: [], exclusive: false, shared: false },
    // The other pages do not send anybody here.
    offered: false,
    finishedAt: null,
    modules: ["team", "sharpening", "stick-puck"].map((id) => ({
      id,
      on: true,
      offered: false,
      finishedAt: null,
    })),
    steps: setupSteps.map(([module, id, fields]) => ({
      module,
      id,
      status: "todo",
      values: Object.fromEntries(
        fields.map((field) => [field, values[field] ?? null]),
      ),
      ...(id === "teams" ? { progress: { done: 1, total: 2 } } : {}),
    })),
    init: [],
    channels: setupChannels,
    roles: setupRoles,
    places: [],
  };
};

/** `GET /api/people` for those rows: searched, narrowed and cut into pages of 100. */
export function peopleList(query, rows = peopleRows) {
  const asked = (key) => query.get(key) ?? "";
  const teamName = (id) =>
    playersFixture.teams.find((one) => one.id === id)?.name ?? "";
  const shows = {
    players: (row) => row.teams.length > 0,
    decide: (row) => ["review", "waiting", "conflict"].includes(row.state),
    unlinked: (row) => !!row.known.missing,
    registered: (row) => !!row.registeredAt,
    suspended: (row) => row.state === "suspended",
    conflict: (row) => row.state === "conflict",
    "not-on-league": (row) => row.state === "not-on-league",
  };
  const q = asked("q").toLowerCase();
  const found = rows.filter(
    (row) =>
      // "#17" asks for a number, as the server reads it.
      (row.number === q.replace(/^#/, "") ||
        [row.name, row.number, row.known.discord, ...row.teams.map(teamName)]
          .join(" ")
          .toLowerCase()
          .includes(q)) &&
      (!asked("show") || !!shows[asked("show")]?.(row)) &&
      (!asked("team") ||
        (asked("team") === "none"
          ? !row.teams.length
          : row.teams.includes(asked("team")))),
  );
  const offset = Number(asked("offset") || 0);
  return {
    people: found.slice(offset, offset + 100),
    total: found.length,
    all: rows.length,
    everybody: rows.length,
    noTeam: rows.filter((row) => !row.teams.length).length,
    offset,
    counts: Object.fromEntries(
      Object.entries(shows).map(([key, is]) => [key, rows.filter(is).length]),
    ),
    teams: playersFixture.teams.map(({ id, name }) => ({
      id,
      name,
      count: rows.filter((row) => row.teams.includes(id)).length,
    })),
    matches: reviewMatches.length,
    halves: { discord: true, league: true },
    sync: null,
    timeZone: "America/Los_Angeles",
    csrf: "fixture-csrf",
    guildId,
  };
}
export const logo = `data:image/png;base64,${(await fs.readFile(teamImage)).toString("base64")}`;
export const team = {
  id: "5c4533ae-612f-4a56-9e89-249a55dac16c",
  name: "Ice Owls",
  role_ids: ["100000000000000500"],
  logo_emoji_id: "100000000000000007",
  logo_emoji_name: "team_ice_owls",
  label_color: "#E6D3C3",
};
export const lineupChoices = { lineupEnabled: true, matchPositions: true };
export const nowSeconds = Math.floor(Date.now() / 1000);
export const leagueBase = {
  now: nowSeconds,
  decided: [
    {
      id: "decided-score",
      kind: "conflict",
      field: "score",
      team: "Rink Rats",
      opponent: "Reef",
      player: null,
      rink: false,
      decision: "keep",
      value: "4–2",
      startsAt: nowSeconds - 86400 * 3,
      by: "Miigwan",
      at: nowSeconds - 3600,
    },
    {
      id: "decided-player",
      kind: "roster_removed",
      field: "player",
      team: "Rink Rats",
      opponent: null,
      player: "Marden",
      rink: false,
      decision: "apply",
      value: null,
      startsAt: null,
      by: "Sharpen",
      at: nowSeconds - 86400,
    },
  ],
  seasons: [
    {
      id: "78",
      key: "khl:9941:78",
      source: "Kraken Hockey League",
      name: "Spring 2030",
      status: "not-started",
      first: 1898204400,
      last: 1902358800,
    },
    {
      id: "77",
      key: "khl:9941:77",
      source: "Kraken Hockey League",
      name: "Winter 2030",
      status: "running",
      first: 1893618000,
      last: 1895187600,
    },
  ],
  newSeason: null,
  connection: {
    host: "krakenhockeyleague.com",
    scope: "full",
    global: "full",
    effective: "full",
    admin: true,
  },
  requests: {
    server: { sent: 41, budget: 150 },
    all: { sent: 612, budget: 2000 },
  },
  notices: [],
  features: {
    page: true,
    sync: true,
    roster: true,
    logos: true,
    sources: [{ id: "khl", name: "Kraken Hockey League" }],
  },
  paused: false,
  uploadTeams: [
    { id: team.id, name: team.name },
    { id: "t-blue", name: "Barn Owls" },
    { id: "t-new", name: "New Team" },
  ],
  teams: [
    {
      id: team.id,
      name: team.name,
      leagueTeam: "Ice Owls",
      season: "Fall 2026",
      lastSync: nowSeconds - 3600,
      syncOpensAt: null,
      canSync: true,
      problem: null,
    },
    {
      id: "t-blue",
      name: "Barn Owls",
      leagueTeam: "Blue Line",
      season: "Fall 2026",
      lastSync: nowSeconds - 7200,
      syncOpensAt: null,
      canSync: true,
      problem: null,
    },
  ],
  held: [],
  runs: [
    {
      at: nowSeconds - 3600,
      team: "Ice Owls",
      trigger: "Automatic",
      outcome: "applied",
      changes: 2,
      held: 0,
    },
    {
      at: nowSeconds - 7200,
      team: "Barn Owls",
      trigger: "Sync now",
      outcome: "applied",
      changes: 0,
      held: 1,
    },
  ],
  timeZone: "America/Los_Angeles",
  csrf: "fixture-csrf",
  guildId,
};
export const heldRow = (id, kind, extra) => ({
  id,
  kind,
  candidates: [],
  team: "Ice Owls",
  field: "",
  opponent: "Wolves",
  startsAt: nowSeconds + 86400,
  player: null,
  league: null,
  yours: null,
  ...extra,
});
export const leagueStates = {
  healthy: leagueBase,
  // A source is chosen and no team is linked to it yet.
  unlinked: {
    ...leagueBase,
    teams: [],
    seasons: [],
    features: { ...leagueBase.features, sync: false },
  },
  failed: {
    ...leagueBase,
    teams: [
      { ...leagueBase.teams[0], problem: { kind: "failed" } },
      {
        ...leagueBase.teams[1],
        problem: { kind: "retrying", at: nowSeconds + 1200 },
      },
    ],
    runs: [
      { ...leagueBase.runs[0], outcome: "failed", changes: 0 },
      { ...leagueBase.runs[1], outcome: "retry", changes: 0, held: 0 },
    ],
  },
  stopped: {
    ...leagueBase,
    notices: [
      {
        tone: "error",
        text: "Couldn’t read the league site. Upload the schedule instead.",
      },
      {
        tone: "warning",
        text: "The league site doesn’t allow reading game pages. Upload the schedule instead.",
      },
    ],
  },
  review: {
    ...leagueBase,
    held: [
      heldRow("r1", "edited", {
        field: "time",
        league: "2026-12-12 20:30",
        yours: "2026-12-12 21:00",
        leagueAt: Date.parse("2026-12-13T01:30:00Z") / 1000,
        startsAt: Date.parse("2026-12-13T02:00:00Z") / 1000,
        tells: { players: 3, channel: true },
      }),
      heldRow("r1-legacy", "edited", {
        field: "time",
        league: "2026-12-12 20:30",
        yours: "2026-12-12 21:00",
        sourceZone: "America/Los_Angeles",
        startsAt: Date.parse("2026-12-13T05:00:00Z") / 1000,
      }),
      heldRow("r1b", "edited", {
        field: "status",
        league: "postponed",
        yours: "scheduled",
        // Nobody has answered and no channel is set.
        tells: { players: 0, channel: false },
      }),
      heldRow("r2", "result", {
        league: { for: 3, against: 2, decidedIn: null, result: "W" },
        yours: { for: 2, against: 3, decidedIn: null, result: "L" },
      }),
      heldRow("r3", "missing", {}),
      heldRow("r4", "adopt", {
        candidates: [
          { id: "g1", startsAt: nowSeconds + 90000, opponent: "Wolves" },
          { id: "g2", startsAt: nowSeconds + 180000, opponent: "Wolves" },
        ],
      }),
      heldRow("r5", "roster_removed", {
        opponent: null,
        startsAt: null,
        player: "Somerfeld",
      }),
    ],
  },
  paused: {
    ...leagueBase,
    paused: true,
    notices: [
      {
        tone: "warning",
        text: "League updates are paused until tomorrow. Upload the schedule to add games now.",
      },
    ],
    requests: {
      server: { sent: 150, budget: 150 },
      all: { sent: 612, budget: 2000 },
    },
  },
  cooling: {
    ...leagueBase,
    now: nowSeconds - 3600,
    teams: [
      { ...leagueBase.teams[0], syncOpensAt: nowSeconds - 2700 },
      leagueBase.teams[1],
    ],
  },
};
export const seasonBase = {
  id: "78",
  key: "khl:9941:78",
  source: "Kraken Hockey League",
  version: 0,
  name: "Spring 2030",
  status: "not-started",
  startedAt: null,
  startedAutomatically: false,
  firstGameAt: 1898204400,
  lastGameAt: 1902358800,
  previous: { id: "77", name: "Winter 2030" },
  autoRollover: false,
  teams: [
    {
      id: "t-blue",
      name: "Ice Owls",
      previous: "Harbor Blue",
      current: null,
      suggestion: "Harbor Blue",
      missing: false,
    },
    {
      id: "t-purple",
      name: "Purple Team",
      previous: "Harbor Purple",
      current: null,
      suggestion: null,
      missing: true,
    },
    {
      id: "t-red",
      name: "Barn Owls",
      previous: "Harbor Red",
      current: "Harbor Red",
      suggestion: null,
      missing: false,
    },
  ],
  schedule: [
    {
      teamId: "t-blue",
      name: "Ice Owls",
      games: 13,
      first: 1898204400,
      last: 1902272400,
      overlaps: 2,
    },
    {
      teamId: "t-red",
      name: "Barn Owls",
      games: 13,
      first: 1898290800,
      last: 1902358800,
      overlaps: 0,
    },
  ],
  clashes: [1898204400, 1898809200].map((starts_at, index) => {
    const game = (id, kind, opponent) => ({
      id,
      team_id: "t-blue",
      kind,
      opponent,
      starts_at,
      ends_at: starts_at + 4500,
    });
    return {
      teamId: "t-blue",
      own: game(`hand-${index}`, "practice", ""),
      league: [game(`league-${index}`, "game", "Narwhals")],
    };
  }),
  start: {
    games: 26,
    teams: 2,
    posts: 26,
    channels: 2,
    previousLeft: { name: "Winter 2030", games: 7 },
  },
  rules: {
    options: [{ id: "rs1", name: "League rules 2030" }],
    value: null,
    server: null,
  },
  timeZone: "America/Los_Angeles",
  csrf: "fixture-csrf",
};
export const seasonStates = {
  open: seasonBase,
  running: {
    ...seasonBase,
    status: "running",
    startedAt: 1897000000,
    autoRollover: false,
    teams: seasonBase.teams.map((t) => ({
      ...t,
      current: t.previous,
      suggestion: null,
      missing: false,
    })),
  },
  archived: {
    ...seasonBase,
    id: "77",
    key: "khl:9941:77",
    name: "Winter 2030",
    status: "archived",
    startedAt: leagueBase.seasons[1].first,
    firstGameAt: leagueBase.seasons[1].first,
    lastGameAt: leagueBase.seasons[1].last,
    previous: null,
    autoRollover: null,
    teams: [seasonBase.teams[2]],
    schedule: [
      {
        ...seasonBase.schedule[1],
        first: leagueBase.seasons[1].first,
        last: leagueBase.seasons[1].last,
      },
    ],
  },
};
export const playoffPlayer = (personId, name, number, skaterGames, short) => ({
  personId,
  name,
  number,
  skaterGames,
  goalieGames: 0,
  fromRollCall: 0,
  exempt: null,
  short,
});
export const playoffSeason = (players) => ({
  ...seasonStates.running,
  playoff: {
    seasonType: "fw",
    countedSeason: "78",
    minimumGames: 8,
    teams: [
      {
        teamId: "t-blue",
        name: "Ice Owls",
        minimumGames: 8,
        forfeits: 0,
        forfeitRisk: 3,
        rosterSkaters: 12,
        rosterGoalies: 2,
        skaterLimit: { min: 8, max: 20 },
        goalieLimit: { min: 1, max: 3 },
        players,
      },
    ],
  },
});
export const member = (id, name, number, rank, extra = {}) => ({
  personId: id,
  name,
  number,
  discordId: `10000000000000008${id.slice(1)}`,
  avatar: null,
  rank,
  fromRoles: rank,
  override: null,
  inactive: false,
  eligible: true,
  reason: null,
  known: {
    discord:
      extra.discordId === null ? null : name.toLowerCase().replace(" ", "."),
    league: null,
    missing: null,
  },
  ...extra,
});
export const teamMembers = [
  member("p1", "Reed", "44", "captain", {
    discordId: "100000000000000099",
  }),
  member("p2", "Nat", "4", "alternate"),
  member("p3", "Benes", "9", "alternate", {
    override: "alternate",
    fromRoles: "player",
  }),
  member("p4", "Ziigwan", "31", "player"),
  member("p8", "Tess Wu", "12", null),
  member("p5", "Phillips", "7", null, { eligible: false, reason: "role" }),
  member("p6", "Sol Park", "16", null, {
    discordId: null,
    eligible: false,
    reason: "account",
  }),
  member("p7", "Ivan Petrov", "44", null, {
    rank: null,
    override: "alternate",
    inactive: true,
    eligible: false,
    reason: "role",
  }),
];
export const appealDeadline = "2026-12-14";
export const appealDay = Temporal.PlainDate.from(
  appealDeadline,
).toZonedDateTime("America/Los_Angeles");
export const disciplineFixture = {
  teamId: team.id,
  manager: true,
  csrf: "fixture-csrf",
  suspensions: [
    {
      id: "s1",
      personId: "p4",
      name: "Ziigwan",
      teamId: team.id,
      leagueTeam: null,
      source: "league",
      state: "active",
      onDate: "2026-12-01",
      games: 3,
      openEnded: false,
      edited: [],
      note: "",
      appealSentOn: null,
      appealDeadline,
      appealable: true,
      liftReason: null,
      version: 2,
      served: [{ gameId: "g1", state: "served", source: "system", version: 1 }],
    },
  ],
  reviews: [
    {
      id: "r1",
      field: "games",
      personId: "p4",
      suspensionId: "s1",
      league: 2,
      yours: 3,
      teams: null,
      version: "2026-12-10 08:00:00",
      options: null,
    },
  ],
  standing: {
    p4: {
      owed: 3,
      served: 1,
      remaining: 2,
      openEnded: false,
      covered: ["g2"],
      warnings: [],
    },
    p2: {
      owed: 0,
      served: 0,
      remaining: 0,
      openEnded: false,
      covered: [],
      warnings: [],
    },
  },
  record: [
    {
      personId: "p4",
      name: "Ziigwan",
      threePenalty: 2,
      majors: 1,
      likely: false,
    },
    {
      personId: "p2",
      name: "Nat",
      threePenalty: 1,
      majors: 0,
      likely: true,
    },
  ],
  warnings: [
    {
      id: "e1",
      personId: "p2",
      name: "Nat",
      kind: "three-penalty",
      gameId: "g1",
      teamId: team.id,
      opponent: "Fog Hawks",
      startsAt: 1900000000,
      localDate: "2026-12-05",
      ordinal: 1,
      minimum: 1,
      openEnded: false,
      leagueDecides: false,
      games: 1,
      wouldMiss: ["g2"],
      penalties: [
        {
          period: "2",
          clock: "10:12",
          infraction: "Tripping",
          class: "minor",
          seconds: 120,
          source: "league",
          sheetDiffers: true,
        },
      ],
    },
  ],
  dismissed: [],
  games: {
    g1: {
      opponent: "Fog Hawks",
      startsAt: 1900000000,
      localDate: "2026-12-05",
      teamId: team.id,
    },
    g2: {
      opponent: "Ice Owls",
      startsAt: 1900600000,
      localDate: "2026-12-12",
      teamId: team.id,
    },
  },
};
export const ownDisciplineFixture = {
  suspensions: [
    {
      id: "s1",
      version: 2,
      teamName: "Fog Hawks",
      left: 2,
      appealDeadline,
      appealSentOn: null,
      appealable: true,
    },
  ],
  next: {
    gameId: "g2",
    teamName: "Fog Hawks",
    opponent: "Ice Owls",
    startsAt: 1900600000,
  },
  threePenalty: 2,
  majors: 1,
};
export const teamHistory = [
  {
    id: 2,
    at: 1900000100000,
    who: "Operator",
    what: "Benes set to Alternate",
  },
  { id: 1, at: 1900000000000, who: "Operator", what: "Roles changed" },
];
export const team2 = {
  id: "6d5644bf-723a-4b67-8f9a-35ab66ebd27d",
  name: "Fog Hawks",
  role_ids: [],
  logo_emoji_id: null,
  logo_emoji_name: null,
  label_color: "#C3D3E6",
};
export const gameDay = (offsetDays, time = "18:00") => {
  const zone = fixture.settings.timeZone ?? "America/Los_Angeles";
  const day = Temporal.Now.zonedDateTimeISO(zone)
    .toPlainDate()
    .add({ days: offsetDays });
  const start = day.toZonedDateTime({ timeZone: zone, plainTime: time });
  return {
    starts: start.epochMilliseconds / 1000,
    date: day.toString(),
    time,
  };
};
export const gameRow = (id, offsetDays, extra = {}) => {
  const when = gameDay(offsetDays, extra.time ?? "19:15");
  return {
    id,
    team_id: team.id,
    season_ref: "s1",
    starts_at: when.starts,
    ends_at: when.starts + 4500,
    time_zone: "America/Los_Angeles",
    local_date: when.date,
    local_time: when.time,
    rink: "Kraken Iceplex, Rink 2",
    locker_room: "",
    opponent: "Fog Hawks",
    opponent_team_id: team2.id,
    home: 1,
    kind: "game",
    status: "scheduled",
    goals_for: null,
    goals_against: null,
    result: null,
    result_source: null,
    source: "league",
    edited: [],
    problem: null,
    previous_starts_at: null,
    moved_at: null,
    ...extra,
  };
};
export const gamesFixture = [
  gameRow("g-old", -40, {
    status: "final",
    goals_for: 4,
    goals_against: 2,
    result: "W",
    result_source: "league",
    home: 0,
  }),
  gameRow("g-last", -9, {
    status: "final",
    goals_for: 1,
    goals_against: 3,
    result: "L",
    result_source: "ca",
    opponent: "Wolves",
    opponent_team_id: null,
    source: "manual",
    kind: "scrimmage",
  }),
  gameRow("g-next", 3, { problem: "failed", locker_room: "LR5" }),
  gameRow("g-held", 10, {
    opponent: "Orcas",
    opponent_team_id: null,
    problem: "held",
    home: 0,
  }),
  gameRow("g-channel", 12, {
    opponent: "",
    kind: "practice",
    source: "manual",
    problem: "channel",
    rink: "",
  }),
  gameRow("g-postponed", 20, {
    status: "postponed",
    source: "manual",
    opponent: "Wolves",
    opponent_team_id: null,
  }),
  gameRow("g-moved", 25, {
    source: "manual",
    opponent: "Sharks",
    opponent_team_id: null,
    previous_starts_at: gameDay(24, "19:00").starts,
    moved_at: gameDay(-1).starts,
  }),
  gameRow("g-cancelled", 40, {
    status: "cancelled",
    source: "manual",
    opponent: "Wolves",
    opponent_team_id: null,
  }),
];
// A game later today, outside the games list.
export const todayGame = gameRow("g-today", 0, { time: "23:30" });
export const people = [
  ["p1", "Averman", "4", "W", "in"],
  ["p2", "Hollander", "24", "C", "in"],
  ["p3", "Goody", "27", "W", "in"],
  ["p4", "Moe Diaz", "88", "W", "in"],
  ["p5", "Lane", "3", "C", "in"],
  ["p6", "Nik Voss", "4", "D", "in"],
  ["p7", "Ola Berg", "2", "D", "in"],
  ["p8", "Vic Hart", "17", "G", "in"],
  ["p9", "Whitey", "12", "W", "maybe"],
  ["p10", "Tom Fry", "23", "D", "out"],
  ["p11", "Moreau", "18", "W", "waiting"],
  ["p12", "Braden", "100", "C", "none"],
  ["p13", "Pip Moss", "6", "D", "none"],
  ["p14", "Cal Ward", "31", "G", "waiting"],
  ["p15", "Tyler", "55", null, "in"],
].map(([personId, name, number, position, answer], index) => ({
  personId,
  name,
  number,
  kind: personId === "p15" ? "sub" : "member",
  position,
  mark: index === 1 ? "captain" : null,
  answer,
  place: answer === "waiting" ? 1 : null,
  answeredAt: answer === "none" ? null : 1900000000,
  suspended: personId === "p10",
}));
export const countsOf = (roster, extra = {}) => ({
  in: roster.filter((row) => row.answer === "in").length,
  noReply: roster.filter((row) => row.answer === "none").length,
  hasGoalie: roster.some((row) => row.answer === "in" && row.position === "G"),
  lineup: null,
  skaters: {
    in: roster.filter((row) => row.answer === "in" && row.position !== "G")
      .length,
    max: 12,
  },
  goalies: {
    in: roster.filter((row) => row.answer === "in" && row.position === "G")
      .length,
    max: 2,
  },
  waitlist: {
    skaters: roster.filter(
      (row) => row.answer === "waiting" && row.position !== "G",
    ).length,
    goalies: roster.filter(
      (row) => row.answer === "waiting" && row.position === "G",
    ).length,
  },
  minDressed: 8,
  maxDressed: null,
  ...extra,
});
export const seat = (slot, label, personId) => ({ slot, label, personId });
export const lineupFixture = {
  at: 1900000000,
  lines: [
    {
      kind: "line",
      number: 1,
      slots: [
        seat("L1W1", "Line 1 wing", "p1"),
        seat("L1C", "Line 1 center", "p2"),
        seat("L1W2", "Line 1 wing", "p3"),
      ],
    },
    {
      kind: "line",
      number: 2,
      slots: [
        seat("L2W1", "Line 2 wing", "p4"),
        seat("L2C", "Line 2 center", "p5"),
      ],
    },
    {
      kind: "pair",
      number: 1,
      slots: [seat("P1L", "D pair 1", "p6"), seat("P1R", "D pair 1", "p7")],
    },
    { kind: "goal", number: 1, slots: [seat("G1", "Goalie", "p8")] },
  ],
};
export const rosterFor = (id) => {
  if (id === "g-held" || id === "g-moved" || id === "g-postponed")
    return people.map((row) => ({
      ...row,
      answer: "none",
      place: null,
      answeredAt: null,
      suspended: false,
    }));
  if (id === "g-channel") return [];
  return people;
};
export const captainTeam = {
  id: team.id,
  name: team.name,
  logo,
  minDressed: 6,
};
export const captainGame = game("g-next", {
  teamId: captainTeam.id,
  team: captainTeam,
  opponent: "Fog Hawks",
  opponentLogo: null,
  startsAt: gamesFixture.find((row) => row.id === "g-next").starts_at,
});
export const gameDetail = (id) => {
  const row = [...gamesFixture, todayGame].find((item) => item.id === id);
  const at = row.starts_at;
  const roster = rosterFor(id);
  const published = id === "g-next" || id === "g-today";
  return {
    ...row,
    now: Math.floor(Date.now() / 1000),
    roster,
    told: {
      players: roster.filter((p) => p.answer === "in" || p.answer === "maybe")
        .length,
      channel: id !== "g-channel",
    },
    counts: countsOf(roster, { lineup: published ? "published" : null }),
    lineup: published ? lineupFixture : null,
    colours: { team: "#C3E8DE", opponent: null },
    settings: {},
    team: { id: team.id, name: team.name, logo_emoji_id: team.logo_emoji_id },
    opponentTeam: row.opponent_team_id
      ? { id: team2.id, name: team2.name, logo_emoji_id: null }
      : null,
    season: "Fall 2026",
    // A league opponent's stored logo; a game without one shows none.
    opponentLogo:
      id === "g-last"
        ? "/league-logos/kraken/0000000000000000000000000000000000000000000000000000000000000000.png"
        : null,
    deletable: row.source === "manual",
    // A finished league game, for a manager: the server decides who sees Check again.
    checkable: id === "g-last",
    checkedToday: false,
    // The server's own words for the score; a Captain or Alternate may enter a started game the league has not reported.
    mayEnterResult:
      row.result_source !== "league" &&
      row.starts_at * 1000 <= Date.now() &&
      row.kind !== "practice",
    resultInfo: {
      // What scoreWords gives: the words, and unofficial only for a Captain's or Alternate's score ("ca").
      score:
        row.goals_for === null
          ? null
          : {
              text: id === "g-old" ? "Won 4–2 in overtime" : "Lost 1–3",
              outcome: id === "g-old" ? "Won" : "Lost",
              unofficial: row.result_source === "ca",
            },
      // A called-off game keeps a stale sheet in the fixture: the page must not show it.
      ...(id === "g-old" || id === "g-cancelled"
        ? {
            mvp: "Banks",
            goals: ["1st period 5:12 Banks (Lane)", "Overtime 2:01 Lane"],
            goalRows: [
              {
                period: 1,
                time: "05:12",
                scorer: "Banks",
                numeral: "9",
                assists: ["Lane"],
              },
              {
                period: null,
                overtime: true,
                time: "02:01",
                scorer: "Lane",
                numeral: "31",
                assists: [],
              },
            ],
          }
        : { mvp: null, goals: [], goalRows: [] }),
    },
    changes: [],
    posts: [
      {
        key: "whos-in",
        label: "Who’s in",
        at: at - 5 * 86400,
        state: "posted",
        channelId: "100000000000000600",
        messageId: "100000000000000700",
        error: null,
      },
      {
        key: "game-day",
        label: "Game day",
        at: at - 7 * 3600,
        state: row.problem === "failed" ? "failed" : "planned",
        retryable: row.problem === "failed",
        channelId: null,
        messageId: null,
        error: row.problem === "failed" ? "The channel is missing." : null,
      },
    ],
  };
};
export const defaultMessages = {
  open_days: 7,
  ping_role: true,
  nudge: false,
  nudge_minutes: 60,
  gameday: "noon",
  roster_publish_minutes: null,
  max_lines: 3,
  max_pairs: 3,
  goalies: 1,
  min_dressed: 8,
  max_dressed: null,
  game_minutes: 75,
};
export const nextTimes = gameDay(3, "19:15").starts;
export const messagesFixture = {
  settings: { ...defaultMessages, open_days: 5 },
  defaults: defaultMessages,
  overrides: ["open_days"],
  next: {
    id: "g-next",
    opponent: "Fog Hawks",
    starts_at: nextTimes,
    times: [
      { key: "whos-in", label: "Who’s in", at: nextTimes - 5 * 86400 },
      { key: "game-day", label: "Game day", at: nextTimes - 7 * 3600 },
    ],
  },
};

/** The next game with its headcount, as the week's games are read. */
export const nextGames = (skaters = 11, goalies = 1) => {
  const at = new Date(nextTimes * 1000);
  const clock = (options) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Los_Angeles",
      ...options,
    }).format(at);
  return {
    today: new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Los_Angeles",
    }).format(new Date()),
    likely: [],
    teams: [
      {
        id: team.id,
        name: team.name,
        logo: team.logo_emoji_id,
        color: team.label_color,
      },
    ],
    games: [
      {
        id: "g-next",
        teamId: team.id,
        startsAt: nextTimes,
        endsAt: nextTimes + 4500,
        home: true,
        date: clock({}),
        time: clock({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
        opponent: "Fog Hawks",
        opponentColor: null,
        opponentLogo: null,
        rink: "Harbor Ice",
        lockerRoom: "",
        jersey: null,
        kind: "league",
        counts: { in: skaters + goalies, maybe: 0, out: 0, noReply: 2 },
        lineup: null,
        seats: {
          skaters,
          maximum: 12,
          goalies: Array.from({ length: goalies }, (_, index) => ({
            name: `Goalie ${index + 1}`,
          })),
        },
        postFailed: false,
      },
    ],
  };
};

const ruleSet = {
  id: "set1",
  authority: "league",
  title: "League guidelines",
  state: "published",
  revision_label: "2026",
  source_url: "https://example.test/league.pdf",
  version: 0,
};
const rules = {
  guildId,
  sets: [ruleSet],
  league: ruleSet,
  usah: null,
  groups: [
    { id: "set1", title: "League guidelines", federation: "USA Hockey" },
  ],
  topics: ["captains"],
  entries: [],
  values: [],
  canEdit: true,
  canBind: true,
  fileChanged: false,
  csrf: "fixture-csrf",
};

/** Answers every read of a signed-in manager's Front Office. */
export async function officeReads(page) {
  const servers = [{ id: guildId, name: "North Shore", ...administrator }];
  const common = { csrf: "fixture-csrf", guildId };
  const times = { ...common, timeZone: "America/Los_Angeles" };
  const teams = [team, team2];
  const answers = {
    "/api/servers": () => ({ servers }),
    "/api/profile-servers": () => ({ servers }),
    "/api/apps": () => ({ apps: [] }),
    "/api/setup": () => setupRead(common.csrf, guildId),
    "/api/tours": () => ({ available: [], progress: {} }),
    "/api/dashboard": () => fixture,
    "/api/event-roster": (query) => {
      const session = fixture.sessions.find((s) => s.id === query.get("event"));
      return {
        ...session,
        timeZone: fixture.settings.timeZone,
        slotMinutes: session?.slotMinutes ?? 5,
        status: "scheduled",
        workOpen: true,
        offers: { sent: 0, reserved: 0, open: 0 },
        reservations: (session?.reservations ?? []).map((item) => ({
          number: "",
          last_note: "",
          note: "",
          ...item,
        })),
        walkups: [],
        walkIns: [],
      };
    },
    "/api/settings": (query) =>
      (query.has("example")
        ? { ...postExamples[query.get("example")], guildId }
        : undefined) ??
      officeRead(query, fixture, fixture.enabledModules) ??
      (query.has("sync") ? [] : settingsFixture),
    "/api/team/overview": () => ({
      manager: true,
      players: true,
      games: true,
      league: true,
      teams: teams.map(({ id, name, logo_emoji_id }) => ({
        id,
        name,
        logo: logo_emoji_id ? `/team-logos/${logo_emoji_id}.png` : null,
      })),
      likelySuspensions: 0,
    }),
    "/api/team/overview-games": () => nextGames(),
    "/api/team/league": () => leagueStates.healthy,
    "/api/team/season": () => ({ ...seasonStates.open, guildId }),
    "/api/team/players": () => ({
      ...playersFixture,
      ...times,
      // The same teams as everywhere else, so a team's row counts what its side lists.
      teams: [
        ...teams.map(({ id, name }) => ({ id, name, logo_emoji_id: null })),
        ...playersFixture.teams,
      ],
      players: [
        ...teamMembers
          .filter((member) => !member.inactive)
          .map((member) => ({
            ...playersFixture.players[1],
            key: member.personId,
            personId: member.personId,
            name: member.name,
            number: member.number,
            // The team read answers these members for either team.
            teams: teams.map(({ id }) => id),
            leagueTeams: teams.map(({ id }) => id),
          })),
        ...playersFixture.players,
      ],
      league: { roster: true },
      matchReview: { matches: reviewMatches, revision: "r1" },
    }),
    "/api/people": (query) => peopleList(query),
    "/api/people/person": (query) => ({
      ref: query.get("ref"),
      person: peopleRows.find((row) => row.ref === query.get("ref")),
    }),
    "/api/people/join-requests": () => ({ requests: [], csrf: common.csrf }),
    "/api/people/matches": () => ({ matches: reviewMatches, revision: "r1" }),
    "/api/team/suspensions": () => ({
      suspended: [
        {
          personId: "p4",
          name: "Ziigwan",
          number: "17",
          teamId: team.id,
          team: team.name,
          teamIds: [team.id],
          logoEmojiId: null,
          kind: "Fighting",
          openEnded: false,
          remaining: 2,
          served: 1,
          games: 3,
          back: { opponent: "Night Herons", localDate: "2026-12-30" },
          appealBy: null,
          appealSentOn: null,
        },
      ],
      likely: disciplineFixture.warnings.map((row) => ({
        ...row,
        name:
          disciplineFixture.record.find((one) => one.personId === row.personId)
            ?.name ?? "Player",
        number: "",
        teamId: team.id,
        team: team.name,
        teamIds: [team.id],
        logoEmojiId: null,
      })),
      changes: disciplineFixture.reviews.map((row) => ({
        id: row.id,
        personId: row.personId,
        name:
          disciplineFixture.suspensions.find(
            (one) => one.personId === row.personId,
          )?.name ?? null,
        teamId: team.id,
        team: team.name,
        teamIds: [team.id],
      })),
      record: disciplineFixture.record
        .filter((row) => row.personId !== "p4")
        .map((row) => ({
          ...row,
          number: "",
          teamId: team.id,
          team: team.name,
          teamIds: [team.id],
          logoEmojiId: null,
          appealBy: null,
          appealSentOn: null,
          lifted: false,
        })),
    }),
    "/api/team/discipline": () => ({
      ...disciplineFixture,
      ...times,
    }),
    "/api/team/games": () => ({
      ...times,
      manager: true,
      now: Date.now() / 1000,
      teams: teams.map(({ id, name, logo_emoji_id }) => ({
        id,
        name,
        logo_emoji_id,
      })),
      seasons: [{ ref: "s1", name: "Fall 2026" }],
      season: "s1",
      games: gamesFixture,
    }),
    "/api/team/game": (query) => ({ ...gameDetail(query.get("id")), ...times }),
    "/api/team/team": (query) => ({
      ...times,
      team: (({ id, name, logo_emoji_id }) => ({ id, name, logo_emoji_id }))(
        teams.find((item) => item.id === query.get("id")) ?? team,
      ),
      administrator: true,
      manager: true,
      method: "traditional",
      serverHoneEnabled: false,
      honeEnabled: false,
      honePlusEnabled: false,
      ...lineupChoices,
      members: teamMembers,
      history: teamHistory,
      messages: messagesFixture,
    }),
    "/api/team/rules": () => rules,
    "/api/team/league-source": () => ({
      ...common,
      sources: [],
      linkSource: null,
      teams: [],
    }),
    "/api/profiles": () => ({
      ...times,
      profiles: [],
      total: 0,
      sync: null,
      hollows: [],
      teams: [],
    }),
    "/api/teams": () => ({
      ...common,
      teams,
      roles: [
        {
          id: team.role_ids[0],
          name: team.name,
          color: "#7AA7D9",
          rings: true,
        },
      ],
      guildRoleIds: [team.role_ids[0]],
      channels: [],
      emojis: [],
      teamModule: true,
      logos: {},
      leagueLogos: {},
      manager: true,
      rankRoleIds: [],
      links: [],
      suggestions: [],
    }),
  };
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (request.method() !== "GET") return route.abort();
    if (pathname === "/api/profile")
      return staffProfile(route, fixture.enabledModules);
    const answer = answers[pathname];
    return answer
      ? route.fulfill({ json: answer(searchParams) })
      : route.fulfill({ status: 503, json: { error: "Offline." } });
  });
}

/** Answers every read of an operator. The preview signs nobody in, so its own app stands in for the page. */
export async function operatorReads(page) {
  await officeReads(page);
  const csrf = "fixture-csrf";
  const now = nowSeconds * 1000;
  const day = 24 * 3600 * 1000;
  const summary = {
    modulesOn: ["team", "sharpening"],
    modulesBroken: [],
    failedPosts: 2,
    noticesRetrying: 0,
    cantPost: 1,
    missingSlots: 0,
    teams: 3,
    sessions: 2,
    lastInteractionAt: now - day,
  };
  const server = (id, name, patch) => ({
    id,
    name,
    icon: null,
    installedAt: now - 30 * day,
    removedAt: null,
    deletedAt: null,
    deletionHold: null,
    deletionWaitingAt: null,
    suspendedAt: null,
    lastActivityAt: now - day,
    summary,
    ...patch,
  });
  const servers = [
    server("100000000000000009", "Harbor Hockey"),
    server("100000000000000002", "North Shore Skaters With A Very Long Name", {
      suspendedAt: now - day,
    }),
  ];
  const account = {
    discordId: "100000000000000061",
    name: "skater",
    avatar: null,
  };
  const answers = [
    [
      /\/apps$/,
      {
        apps: [
          ["Stride", "iOS", { build: 1031, day: null }, 1048],
          ["Stride", "Android", { build: 1040, day: "2031-01-12" }, 1050],
          ["Rally", "iOS", null, null],
          ["Rally", "Android", null, 1050],
        ].map(([app, system, minimum, newest]) => ({
          app,
          system,
          minimum,
          newest,
          seenAt: system === "iOS" && newest ? now - day : null,
        })),
      },
    ],
    [/\/servers$/, { servers, next: "second" }],
    [
      /\/saved-film$/,
      {
        month: "2031-01",
        saved: 14,
        failed: 1,
        minutes: 1320,
        limit: 3600,
        last: null,
        unlisted: [],
      },
    ],
    [
      /\/servers\/\d+$/,
      {
        server: servers[0],
        live: { ...summary, suspended: false, honeEnabled: true },
        league: [{ id: "local", name: "Metro league", sent: 41, budget: 150 }],
      },
    ],
    [/\/accounts$/, { accounts: [account] }],
    [
      /\/accounts\/\d+$/,
      {
        account: {
          ...account,
          methods: [
            {
              id: "discord",
              label: "Discord",
              identity: "skater",
              removable: false,
            },
            { id: "email", label: "Email", removable: true },
          ],
          signedIn: true,
        },
      },
    ],
    [
      /\/audit$/,
      {
        audit: [
          {
            id: 1,
            at: now - day,
            operatorId: "100000000000000900",
            action: "suspend",
            guildId: servers[1].id,
            name: servers[1].name,
          },
          {
            id: 2,
            at: now - 2 * day,
            operatorId: "100000000000000900",
            action: "app-minimum",
            guildId: null,
            name: null,
            app: {
              app: "Stride",
              system: "Android",
              from: null,
              to: { build: 1040, day: "2031-01-12" },
            },
          },
        ],
      },
    ],
    [
      /\/reports$/,
      {
        more: false,
        reports: [
          {
            id: "r1",
            kind: "user",
            subject: "skater",
            context: "Rink guide",
            submittedAt: now - day,
            details: "The same words posted five times.",
            discordId: account.discordId,
          },
          {
            id: "20000000-0000-4000-8000-000000000002",
            kind: "content",
            subject: "Harbor Hockey crest",
            context: "Team page",
            submittedAt: now - 3 * 3600 * 1000,
            details:
              "The crest is our club's, taken from our site without asking.\n\nWe wrote to their captain twice and had no answer. Please take it down.",
            discordId: account.discordId,
          },
        ],
      },
    ],
    [
      /\/platform\/film$/,
      {
        machine: {
          word: "all",
          tooOld: false,
          failures: [],
          reading: now - 3600 * 1000,
        },
        networks: {
          word: "itself",
          parts: [
            { part: "numbers", learned: false },
            { part: "puck", learned: false },
          ],
        },
      },
    ],
    [/\/platform\/film\/learning$/, { learned: null }],
    [
      /\/deletions$/,
      {
        more: false,
        requests: [
          {
            id: "q1",
            requestedAt: now - day,
            accountId: "acc-1",
            name: "Reggie Dunlop",
            avatar: null,
            discordId: account.discordId,
            removed: null,
          },
        ],
      },
    ],
  ];
  await page.route(
    (url) => /^\/(api\/)?platform(\/|$)/.test(url.pathname),
    async (route) => {
      const { origin, pathname } = new URL(route.request().url());
      if (route.request().resourceType() === "document")
        return route.fulfill({
          response: await route.fetch({ url: `${origin}/hollows` }),
        });
      const answer = answers.find(([path]) => path.test(pathname));
      return pathname.startsWith("/api/") && answer
        ? route.fulfill({ json: { csrf, ...answer[1] } })
        : route.fallback();
    },
  );
}
