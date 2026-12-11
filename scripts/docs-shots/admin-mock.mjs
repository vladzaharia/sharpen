import fs from "node:fs/promises";
import { Temporal } from "@js-temporal/polyfill";
import {
  avatarHash,
  fixtureMedia,
  serverIcon,
  teamImage,
} from "../browser-media.mjs";

const output =
  process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-profile-review";
await fs.mkdir(output, { recursive: true });
const fixture = JSON.parse(
  await fs.readFile(
    new URL("../../test/fixtures/dashboard.json", import.meta.url),
    "utf8",
  ),
);
const guildId = "100000000000000002";
const playersFixture = JSON.parse(
  await fs.readFile(
    new URL("../../test/fixtures/players.json", import.meta.url),
    "utf8",
  ),
);
const labelIcon = JSON.parse(
  await fs.readFile(
    new URL("../../src/label-icon.json", import.meta.url),
    "utf8",
  ),
).data;
const tileImageBytes = await fs.readFile(teamImage);
const leagueImageBytes = await fs.readFile(
  new URL("../../test/fixtures/media/server.webp", import.meta.url),
);
const logo = `data:image/png;base64,${(await fs.readFile(teamImage)).toString("base64")}`;
const team = {
  id: "5c4533ae-612f-4a56-9e89-249a55dac16c",
  name: "Ice Owls",
  role_ids: ["100000000000000500"],
  logo_emoji_id: "100000000000000007",
  logo_emoji_name: "team_ice_owls",
  label_color: "#E6D3C3",
};
/** The mock's own checks are not needed to take pictures. */
const assert = Object.assign(() => {}, {
  equal() {},
  ok() {},
  deepEqual() {},
});
const teamsOn = true;
// Players added by hand in this run, and the ones Remove from team took off.
let handAdded = [];
// The Captains thread note of the first team: null, "permission" or "channel".
const threadNote = null;
// Who the first team's Captains thread could not add.
const unadded = [];
const unadded2 = [];
// Whether the signed-in reader is a manager: the League nav item and page are theirs.
const teamsManager = true;
const playersNav = true;
// A Captain or Alternate who holds Game Day and nothing on the dashboard.
const captainOnly = false;
const playerApp = false;
// A manager who holds no Sharpener role still opens Settings and the Team pages.
const managerSettings = false;
// A manager who is not an operator opens people to fill in a phone number.
const managerPhone = false;
// What the team page read says of the reader; null follows the operator.
const teamAccess = null;
/** "empty", "loading" or "error" makes the Team page read fail that way. */
const teamState = null;
let managerPhoneSaved = "";
const nowSeconds = Math.floor(Date.now() / 1000);
const leagueBase = {
  seasons: [
    {
      id: "78",
      name: "Spring 2030",
      status: "not-started",
      first: 1898204400,
      last: 1902272400,
    },
    {
      id: "77",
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
  paused: false,
  uploadTeams: [
    { id: team.id, name: team.name },
    { id: "t-blue", name: "Blue Team" },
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
      problem: null,
    },
    {
      id: "t-blue",
      name: "Blue Team",
      leagueTeam: "Blue Line",
      season: "Fall 2026",
      lastSync: nowSeconds - 7200,
      syncOpensAt: null,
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
      team: "Blue Team",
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
const heldRow = (id, kind, extra) => ({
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
const leagueStates = {
  healthy: leagueBase,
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
      }),
      heldRow("r1b", "edited", {
        field: "status",
        league: "postponed",
        yours: "scheduled",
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
        player: "Marco Ruiz",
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
    teams: [
      { ...leagueBase.teams[0], syncOpensAt: nowSeconds + 900 },
      leagueBase.teams[1],
    ],
  },
};
const leagueState = leagueStates.healthy;
const leagueHold = null;
const uploadResult = {};
const seasonBase = {
  id: "78",
  key: "khl:9941:78",
  name: "Spring 2030",
  status: "not-started",
  startedAt: null,
  startedAutomatically: false,
  firstGameAt: 1898204400,
  lastGameAt: 1902272400,
  previous: { id: "77", name: "Winter 2030" },
  autoRollover: false,
  teams: [
    {
      id: "t-blue",
      name: "Blue Team",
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
      name: "Red Team",
      previous: "Harbor Red",
      current: "Harbor Red",
      suggestion: null,
      missing: false,
    },
  ],
  schedule: [
    {
      teamId: "t-blue",
      name: "Blue Team",
      games: 13,
      first: 1898204400,
      last: 1902272400,
      overlaps: 2,
    },
    {
      teamId: "t-red",
      name: "Red Team",
      games: 13,
      first: 1898290800,
      last: 1902358800,
      overlaps: 0,
    },
  ],
  start: {
    games: 26,
    teams: 2,
    posts: 26,
    channels: 2,
    previousLeft: { name: "Winter 2030", games: 7 },
  },
  rules: { options: [{ id: "rs1", name: "League rules 2030" }], value: null },
  timeZone: "America/Los_Angeles",
  csrf: "fixture-csrf",
};
const seasonStates = {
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
    name: "Winter 2030",
    status: "archived",
    previous: null,
    autoRollover: null,
    teams: [seasonBase.teams[2]],
    schedule: [seasonBase.schedule[1]],
  },
};
const seasonState = seasonStates.open;
const seasonHold = null;

const member = (id, name, number, rank, extra = {}) => ({
  personId: id,
  name,
  number,
  discordId: id,
  avatar: null,
  rank,
  fromRoles: rank,
  override: null,
  inactive: false,
  eligible: true,
  reason: null,
  ...extra,
});
const teamMembers = [
  member("p1", "Marco Ruiz", "17", "captain"),
  member("p2", "Priya Shah", "4", "alternate"),
  member("p3", "Nadia Okafor", "9", "alternate", {
    override: "alternate",
    fromRoles: "player",
  }),
  member("p4", "Grace Liu", "31", "player"),
  member("p8", "Tess Wu", "12", null),
  member("p5", "Mia Tran", "6", null, { eligible: false, reason: "role" }),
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
const disciplineFixture = {
  teamId: "t1",
  manager: true,
  csrf: "fixture-csrf",
  suspensions: [
    {
      id: "s1",
      personId: "p4",
      name: "Grace Liu",
      teamId: "t1",
      leagueTeam: null,
      source: "league",
      state: "active",
      onDate: "2026-12-01",
      games: 3,
      openEnded: false,
      edited: [],
      note: "",
      appealSentOn: null,
      appealDeadline: "2026-12-14",
      appealable: true,
      liftReason: null,
      version: 2,
      served: [{ gameId: "g1", state: "served", source: "system", version: 1 }],
    },
  ],
  reviews: [],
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
      name: "Grace Liu",
      threePenalty: 2,
      majors: 1,
      likely: false,
    },
    {
      personId: "p2",
      name: "Priya Shah",
      threePenalty: 1,
      majors: 0,
      likely: true,
    },
  ],
  warnings: [
    {
      id: "e1",
      personId: "p2",
      name: "Priya Shah",
      kind: "three-penalty",
      gameId: "g1",
      teamId: "t1",
      opponent: "Fog Hawks",
      startsAt: 1900000000,
      localDate: "2026-12-05",
      ordinal: 1,
      minimum: 1,
      openEnded: false,
      leagueDecides: false,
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
  games: {
    g1: {
      opponent: "Fog Hawks",
      startsAt: 1900000000,
      localDate: "2026-12-05",
      teamId: "t1",
    },
    g2: {
      opponent: "Ice Owls",
      startsAt: 1900600000,
      localDate: "2026-12-12",
      teamId: "t1",
    },
  },
};
const ownDisciplineFixture = {
  suspensions: [
    {
      id: "s1",
      version: 2,
      teamName: "Fog Hawks",
      left: 2,
      appealDeadline: "2026-12-14",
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
const teamHistory = [
  {
    id: 2,
    at: 1900000100000,
    who: "Operator",
    what: "Nadia Okafor set to Alternate",
  },
  { id: 1, at: 1900000000000, who: "Operator", what: "Roles changed" },
];
const team2 = {
  id: "6d5644bf-723a-4b67-8f9a-35ab66ebd27d",
  name: "Fog Hawks",
  role_ids: [],
  logo_emoji_id: null,
  logo_emoji_name: null,
  label_color: "#C3D3E6",
};
const gameDay = (offsetDays, time = "18:00") => {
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
const gameRow = (id, offsetDays, extra = {}) => {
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
const gamesFixture = [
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
const todayGame = gameRow("g-today", 0, { time: "23:30" });
const people = [
  ["p1", "Rae Park", "9", "W", "in"],
  ["p2", "Kim Lee", "19", "C", "in"],
  ["p3", "Lu Chen", "27", "W", "in"],
  ["p4", "Moe Diaz", "88", "W", "in"],
  ["p5", "Sam Roe", "7", "C", "in"],
  ["p6", "Nik Voss", "4", "D", "in"],
  ["p7", "Ola Berg", "2", "D", "in"],
  ["p8", "Vic Hart", "17", "G", "in"],
  ["p9", "Bo Reyes", "12", "W", "maybe"],
  ["p10", "Tom Fry", "23", "D", "out"],
  ["p11", "Jo Kim", "14", "W", "waiting"],
  ["p12", "Dee Wolfe", "100", "C", "none"],
  ["p13", "Pip Moss", "6", "D", "none"],
  ["p14", "Cal Ward", "31", "G", "waiting"],
  ["p15", "Sid Park", "55", null, "in"],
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
const countsOf = (roster, extra = {}) => ({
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
const seat = (slot, label, personId) => ({ slot, label, personId });
const lineupFixture = {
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
const rosterFor = (id) => {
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
const gameDetail = (id) => {
  const row = [...gamesFixture, todayGame].find((item) => item.id === id);
  const at = row.starts_at;
  const roster = rosterFor(id);
  const published = id === "g-next" || id === "g-today";
  return {
    ...row,
    roster,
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
            mvp: "Jane Doe",
            goals: [
              "1st period 5:12 Jane Doe (Sam Roe)",
              "Overtime 2:01 Sam Roe",
            ],
          }
        : { mvp: null, goals: [] }),
    },
    changes: [],
    posts: [
      {
        key: "whos-in",
        label: "Who's in",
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
        channelId: null,
        messageId: null,
        error: row.problem === "failed" ? "The channel is missing." : null,
      },
      {
        key: "result",
        label: "Result",
        at: null,
        state: "planned",
        channelId: null,
        messageId: null,
        error: null,
      },
    ],
  };
};
const defaultMessages = {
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
const nextTimes = gameDay(3, "19:15").starts;
const messagesFixture = {
  settings: { ...defaultMessages, open_days: 5 },
  defaults: defaultMessages,
  overrides: ["open_days"],
  next: {
    id: "g-next",
    opponent: "Fog Hawks",
    starts_at: nextTimes,
    times: [
      { key: "whos-in", label: "Who's in", at: nextTimes - 5 * 86400 },
      { key: "game-day", label: "Game day", at: nextTimes - 7 * 3600 },
    ],
  },
};
const labels = [
  {
    id: "b3fb3570-735e-40dc-8fac-ac79a9e3ca13",
    code: "0123456789AB",
    profile_id: "100000000000000004",
    label: "Left skate",
    created_at: 1900000000000,
    batch_id: "batch",
    revoked_at: null,
  },
  {
    id: "aa761da5-b80b-40ba-9d3e-8a0c3248ab70",
    code: "9876543210AB",
    profile_id: null,
    label: "Skates",
    created_at: 1900000000000,
    batch_id: "batch",
    revoked_at: null,
  },
];
function nextGame(weekday) {
  const now = Temporal.Now.zonedDateTimeISO(
    fixture.settings.timeZone ?? "America/Los_Angeles",
  );
  const date = now
    .toPlainDate()
    .add({ days: (weekday - now.dayOfWeek + 7) % 7 });
  const game = date.toZonedDateTime({
    timeZone: now.timeZoneId,
    plainTime: "18:00",
  });
  return (
    (game.epochMilliseconds > now.epochMilliseconds
      ? game
      : game.add({ weeks: 1 })
    ).epochMilliseconds / 1000
  );
}
const fridayStarts = nextGame(5);
const sundayStarts = nextGame(7);
const slotSeconds = 5 * 60;
const profile = {
  discord_id: "100000000000000004",
  discord_name: "Alex S",
  avatar: avatarHash,
  person: {
    id: "431ea52a-0001-4000-8000-000000000001",
    name: "Alex Skater",
    number: "87",
    team_id: team.id,
    team_override: "",
  },
  registered_at: 1893499200000,
  preferred_hollow: "fire-5_8",
  current_hollow: "radius-1_2",
  team,
  team_name: team.name,
  codes: labels.filter((l) => l.profile_id).map((l) => ({ ...l })),
  reservations: [
    {
      session_id: "100000000000000050",
      description: "Friday game",
      channel_id: "100000000000000003",
      starts_at: fridayStarts + 2 * slotSeconds,
      slot: 2,
      hollow_id: "radius-5_8",
      completed_at: null,
      cancelled: 0,
      hollow_change: 1,
    },
  ],
  history: [
    {
      id: 1,
      session_id: "old",
      description: "Wednesday game",
      hollow_id: "radius-1_2",
      created_at: 1893499200000,
      cycles: 8,
    },
  ],
  used_hollows: [
    { hollow_id: "radius-1_2", completed: 1, last_used: 1893499200000 },
  ],
};
// Decode every physical size and variant, including the smallest print at 150 DPI.

export async function installAdmin(page, origin) {
  const writes = [];
  const writeWaiters = [];
  // Resolves with the write the trigger causes (the first one `match` accepts), once the route handler has recorded it.
  const profileRequests = [];
  let profileFixture = structuredClone(profile);
  const inventory = structuredClone(labels);
  let writeFailure = false;
  let writeError = null;
  // Logo tiles: the Teams module on, and the logo state the server would hold.
  const tilesOn = false;
  let logoState = {
    source: "upload",
    upload: null,
    league: null,
    emojiId: "100000000000000007",
    emojiName: "team_ice_owls",
  };
  const logoLeagueState = "no-link";
  const signedIn = true;
  const operator = true;
  const friday = profile.reservations[0].session_id;
  const sunday = "100000000000000085";
  const jordanId = "100000000000000099";
  const jordanBooking = {
    ...profileFixture.reservations[0],
    session_id: sunday,
    description: "Sunday practice",
    slot: 0,
    starts_at: sundayStarts,
    hollow_id: "fire-1_2",
    hollow_change: 0,
    completed_at: Date.now(),
    actual_hollow_id: "fire-1_2",
    actual_cycles_per_blade: 6,
    outcome: "sharpened",
  };
  const jordan = {
    ...profileFixture,
    discord_id: jordanId,
    discord_name: "Jordan",
    avatar: null,
    person: { ...profileFixture.person, name: "Jordan Reed", number: "12" },
    preferred_hollow: "fire-1_2",
    current_hollow: "fire-1_2",
    reservations: [jordanBooking],
    history: [],
  };
  const sam = {
    ...jordan,
    discord_id: "100000000000000097",
    discord_name: "Sam",
    person: { ...jordan.person, name: "Sam Chen", number: "31" },
    preferred_hollow: "radius-1_2",
    current_hollow: "radius-1_2",
    reservations: [
      {
        ...jordanBooking,
        hollow_id: "radius-1_2",
        slot: 1,
        starts_at: sundayStarts + slotSeconds,
        completed_at: null,
        actual_hollow_id: null,
        actual_cycles_per_blade: null,
        outcome: null,
      },
    ],
  };
  const upcoming = [
    {
      id: friday,
      description: "Friday game",
      startsAt: fridayStarts,
      endsAt: fridayStarts + 7200,
    },
    {
      id: sunday,
      description: "Sunday practice",
      startsAt: sundayStarts,
      endsAt: sundayStarts + 7200,
    },
  ];
  let positions = { kind: "skater", ranking: { C: 1, W: 2, D: 3 } };
  const playersEmpty = false;
  // Jamie H's account merged into the league player Jamie Holt, until Unlink.
  let playersMerged = false;
  await fixtureMedia(page);
  // A league logo is a different image from a team logo, so a crest that borrows the other's shows.
  await page.route(`${origin}/league-logos/**`, (route) =>
    route.fulfill({ contentType: "image/webp", body: leagueImageBytes }),
  );
  await page.route(`${origin}/team-logos/*`, (route) =>
    route.fulfill({
      contentType: "image/png",
      body: tileImageBytes,
    }),
  );
  await page.route(`${origin}/api/**`, async (route) => {
    const u = new URL(route.request().url());
    const common = {
      csrf: "fixture-csrf",
      guildId,
      operator,
      settings: operator || managerSettings,
      gameday: captainOnly,
      player: playerApp,
      enabledModules: teamsOn
        ? fixture.enabledModules
        : fixture.enabledModules.filter((id) => id !== "team"),
    };
    if (u.pathname === "/api/servers" || u.pathname === "/api/profile-servers")
      return route.fulfill({
        status: signedIn ? 200 : 401,
        json: signedIn
          ? {
              servers:
                operator || u.pathname === "/api/profile-servers"
                  ? [{ id: guildId, name: "Owls Hockey", icon: serverIcon }]
                  : [],
            }
          : { error: "Sign in with Discord." },
      });
    if (u.pathname === "/api/sharpening-events")
      return route.fulfill({
        json: { operatorId: profile.discord_id, events: upcoming },
      });
    if (u.pathname === "/api/event-roster") {
      const event = upcoming.find((e) => e.id === u.searchParams.get("event"));
      assert(event);
      return route.fulfill({
        json: {
          ...event,
          status: "scheduled",
          workOpen: true,
          walkups: [],
          offers: teamsOn
            ? { sent: 3, reserved: 1, open: 1 }
            : { sent: 0, reserved: 0, open: 0 },
          reservations: [profileFixture, jordan, sam]
            .flatMap((p) =>
              p.reservations
                .filter((r) => r.session_id === event.id)
                .map((r) => ({
                  ...r,
                  user_id: p.discord_id,
                  name: p.person.name,
                  number: p.person.number,
                  avatar: p.avatar,
                })),
            )
            .sort((a, b) => a.slot - b.slot),
        },
      });
    }
    if (u.pathname === "/api/profile") {
      if (!signedIn)
        return route.fulfill({
          status: 401,
          json: { error: "Sign in with Discord." },
        });
      profileRequests.push(u);
      if (
        u.searchParams.has("id") &&
        ![profile.discord_id, jordanId, sam.discord_id].includes(
          u.searchParams.get("id"),
        )
      )
        return route.fulfill({
          status: 400,
          json: { error: "Profile not found." },
        });
      if (managerPhone)
        return route.fulfill({
          json: {
            ...common,
            profile: {
              ...jordan,
              preferred_hollow: null,
              current_hollow: null,
              codes: [],
              reservations: [],
              history: [],
              used_hollows: [],
            },
            teams: [team],
            hollows: fixture.hollows,
          },
        });
      return route.fulfill({
        json: {
          ...common,
          profile:
            [jordan, sam].find(
              (p) => p.discord_id === u.searchParams.get("id"),
            ) ?? profileFixture,
          equipment: { epoch: 0, cyclesPerBlade: 6 },
          events: [
            {
              id: "100000000000000085",
              description: "Sunday practice",
              startsAt: sundayStarts,
              endsAt: sundayStarts + 7200,
            },
          ],
          teams: [team],
          positions: u.searchParams.has("id") ? undefined : positions,
          discipline: u.searchParams.has("id")
            ? undefined
            : ownDisciplineFixture,
          hollows: fixture.hollows,
        },
      });
    }
    if (u.pathname === "/api/person-phone")
      return route.fulfill({
        json: managerPhone
          ? { phone: managerPhoneSaved || null, edit: true }
          : { phone: null, edit: false },
      });
    if (u.pathname === "/api/profiles")
      return route.fulfill({
        json: {
          ...common,
          profiles: managerPhone
            ? [jordan, sam].map((p) => ({
                ...p,
                preferred_hollow: null,
                current_hollow: null,
                reservations: [],
                used_hollows: [],
              }))
            : [profile, jordan, sam],
          hollows: fixture.hollows,
          total: managerPhone ? 2 : 3,
          sync: managerPhone ? null : { completedAt: 1893499200000 },
        },
      });
    if (u.pathname === "/api/settings" && route.request().method() === "POST") {
      // Section saves post here, the same as the module switch.
      const payload = route.request().postDataJSON();
      writes.push(payload);
      for (const waiter of [...writeWaiters])
        if (waiter(payload))
          writeWaiters.splice(writeWaiters.indexOf(waiter), 1);
      return route.fulfill({ json: { saved: true } });
    }
    if (u.pathname === "/api/dashboard" || u.pathname === "/api/settings")
      return route.fulfill({
        json: teamsOn
          ? {
              ...fixture,
              scope: "manager",
              access: {
                tier: "administrator",
                administrator: true,
                manager: true,
                sharpener: true,
                organizer: true,
                captain: false,
                alternate: false,
              },
              panels: [],
              equipment: {
                id: "fixture-pool",
                epoch: 0,
                members: [guildId],
                shared: false,
                exclusive: false,
              },
              settings: {
                ...fixture.settings,
                sharpening: {
                  offerHoldDays: 14,
                  offerExtra: 0,
                  offerSweepHours: 24,
                },
                team: {
                  quietStart: "22:00",
                  quietEnd: "07:00",
                  fetchScope: "full",
                },
              },
              messageDefaults: defaultMessages,
            }
          : {
              ...fixture,
              scope: "manager",
              enabledModules: fixture.enabledModules.filter(
                (id) => id !== "team",
              ),
            },
      });
    if (u.pathname === "/api/label")
      return route.fulfill({ json: { guildId } });
    if (u.pathname === "/api/labels")
      return route.fulfill({
        json: {
          ...common,
          labels: inventory,
          labelIcon,
          total: inventory.length,
          batches: [{ batch_id: "batch", created_at: 1900000000000, count: 2 }],
        },
      });
    if (u.pathname === "/api/label-details") {
      const label =
        inventory.find((l) => l.code === u.searchParams.get("code")) ||
        inventory[0];
      return route.fulfill({
        json: {
          ...common,
          label,
          profile: label.profile_id ? profileFixture : null,
        },
      });
    }
    if (u.pathname === "/api/team/players")
      return teamsOn
        ? route.fulfill({
            json: {
              ...(playersEmpty
                ? {
                    ...playersFixture,
                    players: [],
                    strong: { count: 0, teams: [] },
                  }
                : {
                    ...playersFixture,
                    strong: {
                      count: 2,
                      teams: [{ id: "blue", name: "Blue Team", count: 2 }],
                    },
                    players: [...playersFixture.players, ...handAdded]
                      .map((p) =>
                        p.name === "Jane Doe"
                          ? { ...p, suspended: true }
                          : p.key === "px" && playersMerged
                            ? {
                                ...p,
                                status: null,
                                discord: {
                                  id: "100000000000000407",
                                  name: "Jamie H",
                                  avatar: null,
                                },
                                merge: {
                                  discordId: "100000000000000407",
                                  name: "Jamie H",
                                },
                                history: [
                                  {
                                    at: Date.now(),
                                    before: null,
                                    after: "{}",
                                    subject: "merge",
                                  },
                                ],
                              }
                            : p,
                      )
                      .filter(
                        (p) =>
                          u.searchParams.get("status") !== "review" ||
                          p.status === "review",
                      ),
                  }),
              csrf: "fixture-csrf",
              guildId,
            },
          })
        : route.fulfill({
            status: 400,
            json: { error: "Teams are off." },
          });
    if (u.pathname === "/api/team/overview")
      return !teamsManager
        ? route.fulfill({
            status: 403,
            json: { error: "Only a manager can see this." },
          })
        : teamsOn
          ? route.fulfill({
              json: {
                teams: [],
                manager: teamsManager,
                players: playersNav,
                games: true,
                likelySuspensions: 1,
              },
            })
          : route.fulfill({
              status: 400,
              json: { error: "Teams are off." },
            });
    if (
      u.pathname === "/api/gameday/game" &&
      u.searchParams.get("id") === "g-next"
    )
      return route.fulfill({ json: {} });
    if (u.pathname.startsWith("/api/gameday/"))
      return route.fulfill({
        status: 403,
        json: { error: "Not allowed.", code: "not-captain" },
      });
    if (u.pathname === "/api/team/league") {
      if (leagueHold) await leagueHold;
      if (leagueState === "error")
        return route.fulfill({
          status: 500,
          json: { error: "Couldn’t load the league." },
        });
      return route.fulfill({ json: leagueState });
    }
    if (u.pathname === "/api/team/upload")
      return route.fulfill({ json: uploadResult });
    if (u.pathname === "/api/team/season") {
      if (seasonHold) await seasonHold;
      if (seasonState === "error")
        return route.fulfill({
          status: 500,
          json: { error: "Couldn’t load the season." },
        });
      return route.fulfill({ json: { ...seasonState, guildId } });
    }
    if (u.pathname === "/api/team/games")
      return route.fulfill({
        json: {
          manager: operator,
          now: Date.now() / 1000,
          teams: [
            {
              id: team.id,
              name: team.name,
              logo_emoji_id: team.logo_emoji_id,
            },
            { id: team2.id, name: team2.name, logo_emoji_id: null },
          ],
          seasons: [{ ref: "s1", name: "Fall 2026" }],
          season: "s1",
          games: gamesFixture,
          timeZone: "America/Los_Angeles",
          csrf: "fixture-csrf",
          guildId,
        },
      });
    if (u.pathname === "/api/team/game")
      return route.fulfill({
        json: {
          ...gameDetail(u.searchParams.get("id")),
          timeZone: "America/Los_Angeles",
          csrf: "fixture-csrf",
          guildId,
        },
      });
    if (u.pathname === "/api/team/discipline") {
      assert.equal(u.searchParams.get("team"), team.id);
      return route.fulfill({ json: { ...disciplineFixture, guildId } });
    }
    if (u.pathname === "/api/team/team") {
      assert.equal(u.searchParams.get("id"), team.id);
      if (teamState === "error")
        return route.fulfill({
          status: 500,
          json: { error: "Something went wrong." },
        });
      if (teamState === "loading")
        await new Promise((resolve) => {
          resolve();
        });
      return route.fulfill({
        json: {
          ...common,
          team: {
            id: team.id,
            name: team.name,
            logo_emoji_id: team.logo_emoji_id,
          },
          administrator: teamAccess ? teamAccess.administrator : operator,
          manager: teamAccess ? teamAccess.manager : operator,
          method: "smart",
          timeZone: "America/Los_Angeles",
          members: teamState === "empty" ? [] : teamMembers,
          history: teamHistory,
          messages: messagesFixture,
        },
      });
    }
    if (u.pathname === "/api/teams")
      return route.fulfill({
        json: {
          ...common,
          teams: [team, team2],
          roles: [
            { id: team.role_ids[0], name: team.name, color: "#7AA7D9" },
            { id: "100000000000000501", name: "Fog Hawks", color: null },
            { id: "100000000000000502", name: "Captain", color: null },
          ],
          guildRoleIds: [
            team.role_ids[0],
            "100000000000000501",
            "100000000000000502",
          ],
          channels: [
            {
              id: "100000000000000601",
              name: "ice-owls",
              state: "ok",
              viewRoleIds: [team.role_ids[0]],
            },
            {
              id: "100000000000000602",
              name: "general",
              state: "public",
              viewRoleIds: [],
            },
            {
              id: "100000000000000603",
              name: "fog-hawks",
              state: "no-access",
              viewRoleIds: [],
            },
          ],
          emojis: [{ id: team.logo_emoji_id, name: team.logo_emoji_name }],
          teamModule: tilesOn,
          logos: { [team.id]: logoState },
          leagueLogos: { [team.id]: logoLeagueState },
          manager: true,
          rankRoleIds: ["100000000000000502"],
          links: [
            {
              id: team.id,
              channelId: "100000000000000601",
              channelConflict: null,
              roles: [{ id: team.role_ids[0], conflict: null }],
              stamp: "s1",
              posts: 0,
              thread: threadNote,
              unadded,
            },
            {
              id: team2.id,
              channelId: null,
              channelConflict: null,
              roles: [],
              stamp: "s2",
              posts: 0,
              thread: null,
              unadded: unadded2,
            },
          ],
          suggestions: [
            {
              kind: "team-role",
              teamId: team2.id,
              targetRef: "100000000000000501",
              confidence: 1,
              evidence: ["name"],
              strong: true,
            },
            {
              kind: "team-channel",
              teamId: team2.id,
              targetRef: "100000000000000603",
              confidence: 0.4,
              evidence: ["name"],
              strong: false,
            },
          ],
          reinstallUrl: `https://discord.com/oauth2/authorize?client_id=100000000000000001&scope=bot+applications.commands&permissions=2252143411088384&guild_id=${guildId}&disable_guild_select=true`,
          setup: teamsOn
            ? null
            : { captainRoleId: "100000000000000502", alternateRoleId: "" },
        },
      });
    if (u.pathname === "/api/team-logo") {
      const body = route.request().postDataJSON();
      assert.equal(body.teamName, team.name);
      assert.equal(body.image, logo);
      return route.fulfill({
        json: {
          emoji: { id: "100000000000000008", name: "team_ice_owls_new" },
        },
      });
    }
    if (u.pathname === "/api/logo-image")
      return route.fulfill({
        contentType: "image/png",
        body: tileImageBytes,
      });
    if (u.pathname === "/api/profile-label") {
      const code = u.searchParams.get("code");
      const linked = inventory.find((l) => l.code === code)?.profile_id;
      return route.fulfill({
        contentType: "image/svg+xml",
        body: labelSvg(
          linked
            ? {
                ...profileFixture,
                codes: inventory.filter((l) => l.profile_id),
              }
            : null,
          code,
          u.searchParams.get("variant") || "compact",
          logo,
          undefined,
          Number(u.searchParams.get("size") || 1.25),
          undefined,
          u.searchParams.get("theme") === "light" ? "light" : "dark",
        ),
      });
    }
    if (
      u.pathname === "/api/profile-action" ||
      u.pathname === "/api/team/action"
    ) {
      const payload = route.request().postDataJSON();
      writes.push(payload);
      for (const waiter of [...writeWaiters])
        if (waiter(payload))
          writeWaiters.splice(writeWaiters.indexOf(waiter), 1);
      if (writeError) {
        const error = writeError;
        writeError = null;
        return route.fulfill({ status: 400, json: error });
      }
      if (writeFailure) {
        writeFailure = false;
        return route.fulfill({
          status: 503,
          json: { error: "Unable to confirm sharpening." },
        });
      }
      if (payload.action === "team-suggestions-accept")
        return route.fulfill({
          json: { saved: true, applied: payload.items.length },
        });
      if (payload.action === "positions-import") {
        assert.match(payload.csv, /^Name,/);
        const imported = payload.dryRun ? 0 : 3;
        return route.fulfill({
          json: {
            saved: true,
            positions: {
              matched: 3,
              kept: 1,
              unmatched: 2,
              invalid: 1,
              imported,
              rows: [
                { line: 4, name: "Jordan Pike", reason: "No match" },
                { line: 7, name: "Sam Ilves", reason: "More than one match" },
                { line: 9, name: "Alex Rowe", reason: "Rank used twice" },
              ],
            },
          },
        });
      }
      if (payload.action === "phone-save") managerPhoneSaved = payload.phone;
      if (payload.action === "profile-hollows") {
        assert.equal(
          payload.expectedCurrentHollow,
          profileFixture.current_hollow,
        );
        assert.equal(
          payload.expectedPreferredHollow,
          profileFixture.preferred_hollow,
        );
        profileFixture = {
          ...profileFixture,
          current_hollow: payload.currentHollow,
          preferred_hollow: payload.preferredHollow,
        };
        return route.fulfill({
          json: { saved: true, profile: profileFixture },
        });
      }
      if (payload.action === "profile-complete") {
        profileFixture = {
          ...profileFixture,
          current_hollow: payload.hollow,
          preferred_hollow: payload.preferredHollow,
          reservations: profileFixture.reservations.map((booking) =>
            booking.session_id === payload.sessionId &&
            booking.slot === payload.slot
              ? {
                  ...booking,
                  completed_at: Date.now(),
                  actual_cycles_per_blade: payload.cyclesPerBlade,
                  actual_hollow_id: payload.hollow,
                  outcome: "sharpened",
                }
              : booking,
          ),
        };
      }
      if (payload.action === "team-logo-source")
        logoState = {
          ...logoState,
          source: payload.source,
          emojiId:
            payload.source === "league"
              ? "100000000000000009"
              : "100000000000000007",
        };
      if (payload.action === "team-logo-remove")
        logoState = { ...logoState, source: "league", upload: null };
      if (payload.action === "label-assign") {
        const label = inventory.find((l) => l.code === payload.code);
        label.profile_id = payload.profileId;
        label.label = payload.label;
      }
      if (payload.action === "profile-preference")
        profileFixture.preferred_hollow = payload.preferredHollow;
      if (payload.action === "positions")
        positions = {
          kind: payload.positions.kind,
          ranking: payload.positions,
        };
      if (payload.action === "player-create") {
        const taken = playersFixture.players.find(
          (p) => p.number === payload.jersey && payload.jersey,
        );
        if (!payload.name.trim())
          return route.fulfill({
            status: 400,
            json: { error: "Enter a name.", field: "name" },
          });
        if (taken)
          return route.fulfill({
            status: 400,
            json: {
              error: `${taken.name} has number ${payload.jersey}.`,
              field: "jersey",
            },
          });
        const same = playersFixture.players.find(
          (p) => p.name === payload.name.trim(),
        );
        if (same && payload.confirm !== true)
          return route.fulfill({
            status: 400,
            json: {
              error: `${same.name} is already on the team.`,
              field: "force",
            },
          });
        handAdded.push({
          ...playersFixture.players[0],
          key: `hand${handAdded.length}`,
          personId: `hand${handAdded.length}`,
          name: payload.name.trim(),
          number: payload.jersey,
          discord: null,
          links: [],
          suggestions: [],
          teams: [payload.teamId],
          status: null,
          positions: payload.kind === "goalie" ? "Goalie" : "C, W, D",
          claims: [],
          removable: [{ id: payload.teamId, name: "Blue Team" }],
        });
        return route.fulfill({
          json: { saved: true, message: `${payload.name.trim()} added` },
        });
      }
      if (payload.action === "player-remove") {
        handAdded = handAdded.filter((p) => p.personId !== payload.personId);
        return route.fulfill({
          json: { saved: true, message: "Removed" },
        });
      }
      if (payload.action === "player-merge") playersMerged = true;
      if (payload.action === "player-account-unlink") playersMerged = false;
      return route.fulfill({ json: { saved: true, batchId: "batch" } });
    }
    // The Player app's own reads are not under test here: the redirect is.
    if (u.pathname.startsWith("/api/player"))
      return route.fulfill({ status: 404, json: { error: "Not found." } });
    if (u.pathname === "/api/team/overview-games") {
      const game = (
        id,
        teamId,
        at,
        date,
        time,
        opponent,
        rink,
        room,
        jersey,
        counts,
        lineup,
      ) => ({
        id,
        teamId,
        startsAt: at,
        date,
        time,
        opponent,
        rink,
        lockerRoom: room,
        jersey,
        kind: "league",
        counts,
        lineup,
        postFailed: false,
      });
      const thursday = Math.floor(Date.UTC(2026, 11, 18, 5, 30) / 1000);
      return route.fulfill({
        json: {
          today: "2026-12-17",
          teams: [
            { id: team.id, name: "Ice Owls", logo: null },
            { id: "t-blue", name: "Blue Team", logo: null },
          ],
          games: [
            game(
              "g1",
              team.id,
              thursday,
              "2026-12-17",
              "21:30",
              "Northshore",
              "Kirkland, Rink 2",
              "3",
              "dark",
              { in: 12, maybe: 1, out: 1, noReply: 1 },
              "published",
            ),
            game(
              "g2",
              "t-blue",
              thursday + 4 * 86400 - 3600,
              "2026-12-21",
              "20:30",
              "Wolves",
              "Kirkland, Rink 1",
              "1",
              "light",
              { in: 10, maybe: 2, out: 0, noReply: 3 },
              "draft",
            ),
            game(
              "g3",
              team.id,
              thursday + 11 * 86400,
              "2026-12-28",
              "21:30",
              "Lakers",
              "Snoqualmie, Rink 1",
              "",
              null,
              { in: 6, maybe: 1, out: 0, noReply: 8 },
              null,
            ),
          ],
        },
      });
    }
    console.log(`unmocked ${u.pathname}${u.search}`);
    return route.fulfill({ status: 404, json: { error: "Not found." } });
  });
}
