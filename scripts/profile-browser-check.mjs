import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { Temporal } from "@js-temporal/polyfill";
import { Resvg } from "@resvg/resvg-js";
import jsQR from "jsqr";
import { chromium } from "playwright";
import { publicUrl } from "../src/hosts.ts";
import { labelSize, labelSvg } from "../src/labels.ts";
import { sessionStatus, workOpen } from "../src/session-state.ts";
import { openAccount } from "./account-controls.mjs";
import {
  assertAppHeader,
  assertLayerFits,
  assertReadable,
  assertToastClear,
  assertToastStable,
  assertTouchLink,
  avatarHash,
  fixtureMedia,
  headerTeam,
  serverIcon,
  teamImage,
} from "./browser-media.mjs";
import { fileChooser } from "./file-chooser.mjs";
import { game } from "./gameday-fixture.mjs";
import { checkMySignIn, mockAccount } from "./my-sign-in-check.mjs";
import { officeRead } from "./office-home-fixture.mjs";
import { checkLeagueControls } from "./office-league-check.mjs";
import {
  assertTapTargets,
  closeOfficeMenu,
  officeBar,
  officeDestinations,
  officeLink,
  openOffice,
  openOfficeGroup,
} from "./office-navigation.mjs";
import { checkOfficePeople } from "./office-people-check.mjs";
import { checkPlayerDecisions } from "./office-players-check.mjs";
import { checkRulings } from "./office-rulings-check.mjs";
import { checkGameDates, checkGameRights } from "./office-schedule-check.mjs";
import { checkTeamEditors } from "./office-teams-check.mjs";
import { checkProfileEditors } from "./profile-editor-check.mjs";

import { checkSeasonChanges } from "./season-browser-check.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-profile-review";
await fs.mkdir(output, { recursive: true });
const fixture = JSON.parse(
  await fs.readFile(
    new URL("../test/fixtures/dashboard.json", import.meta.url),
    "utf8",
  ),
);
const guildId = "100000000000000002";
const playersFixture = JSON.parse(
  await fs.readFile(
    new URL("../test/fixtures/players.json", import.meta.url),
    "utf8",
  ),
);
const reviewMatches = playersFixture.players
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
const labelIcon = JSON.parse(
  await fs.readFile(new URL("../src/label-icon.json", import.meta.url), "utf8"),
).data;
const tileImageBytes = await fs.readFile(teamImage);
const leagueImageBytes = await fs.readFile(
  new URL("../test/fixtures/media/server.webp", import.meta.url),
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
let teamsOn = false;
// Players added by hand in this run, and the ones Remove from team took off.
let handAdded = [];
// The Captains thread note of the first team: null, "permission" or "channel".
let threadNote = null;
// Who the first team's Captains thread could not add.
let unadded = [];
let unadded2 = [];
// Whether the signed-in reader is a manager: the League nav item and page are theirs.
let teamsManager = true;
// Each staff destination marks exactly one place. The bottom bar of a phone lights only its
// own places, so the whole list is what says where a person is.
async function currentDestination(page) {
  const places = await openOffice(page);
  const marked = places.locator("a[aria-current=page]");
  assert.equal(await marked.count(), 1);
  const label = (await marked.textContent()).trim();
  await closeOfficeMenu(places);
  assert.ok(
    (await page.locator(".shell-bar [aria-current=page]").count()) <= 1,
  );
  return label;
}
// Whether Players is in the navigation for the signed-in reader.
let playersNav = true;
// Whether some team's league source offers a league page and rosters.
let leagueOffered = true;
// A Captain or Alternate who holds Game Day and nothing on the dashboard.
let captainOnly = false;
let playerApp = false;
// A manager who holds no Sharpener role still opens Settings and the Team pages.
let managerSettings = false;
// A manager who is not an operator opens people to fill in a phone number.
let managerPhone = false;
// What the team page read says of the reader; null follows the operator.
let teamAccess = null;
/** "empty", "loading" or "error" makes the Team page read fail that way. */
let teamState = null;
const lineupChoices = { lineupEnabled: true, matchPositions: true };
let teamRelease = null;
let managerPhoneSaved = "";
const nowSeconds = Math.floor(Date.now() / 1000);
const leagueBase = {
  now: nowSeconds,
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
      canSync: true,
      problem: null,
    },
    {
      id: "t-blue",
      name: "Blue Team",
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
    now: nowSeconds - 3600,
    teams: [
      { ...leagueBase.teams[0], syncOpensAt: nowSeconds - 2700 },
      leagueBase.teams[1],
    ],
  },
};
let leagueState = leagueStates.healthy;
let leagueHold = null;
let uploadResult = {};
const seasonBase = {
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
const playoffPlayer = (personId, name, number, skaterGames, short) => ({
  personId,
  name,
  number,
  skaterGames,
  goalieGames: 0,
  fromRollCall: 0,
  exempt: null,
  short,
});
const playoffSeason = (players) => ({
  ...seasonStates.running,
  playoff: {
    seasonType: "fw",
    countedSeason: "78",
    minimumGames: 8,
    teams: [
      {
        teamId: "t-blue",
        name: "Blue Team",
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
let seasonState = seasonStates.open;
let seasonHold = null;

const member = (id, name, number, rank, extra = {}) => ({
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
  ...extra,
});
const teamMembers = [
  member("p1", "Jordan Reed", "12", "captain", {
    discordId: "100000000000000099",
  }),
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
const appealDeadline = "2026-12-14";
const appealDay = Temporal.PlainDate.from(appealDeadline).toZonedDateTime(
  "America/Los_Angeles",
);
const disciplineFixture = {
  teamId: team.id,
  manager: true,
  csrf: "fixture-csrf",
  suspensions: [
    {
      id: "s1",
      personId: "p4",
      name: "Grace Liu",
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
      teamId: team.id,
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
const ownDisciplineFixture = {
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
const captainTeam = { id: team.id, name: team.name, logo, minDressed: 6 };
const captainGame = game("g-next", {
  teamId: captainTeam.id,
  team: captainTeam,
  opponent: "Fog Hawks",
  opponentLogo: null,
  startsAt: gamesFixture.find((row) => row.id === "g-next").starts_at,
});
const gameDetail = (id) => {
  const row = [...gamesFixture, todayGame].find((item) => item.id === id);
  const at = row.starts_at;
  const roster = rosterFor(id);
  const published = id === "g-next" || id === "g-today";
  return {
    ...row,
    now: Math.floor(Date.now() / 1000),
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
        retryable: row.problem === "failed",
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
const labelRevision = (label) =>
  createHash("sha256").update(JSON.stringify(label)).digest("hex");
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
for (const theme of ["dark", "light"])
  for (const height of [1, 1.25, 1.5])
    for (const variant of ["compact", "player", "team"]) {
      const svg = labelSvg(
        profile,
        labels[0].code,
        variant,
        logo,
        undefined,
        height,
        undefined,
        theme,
      );
      for (const dpi of [150, 203, 300]) {
        const png = new Resvg(svg, {
          fitTo: { mode: "height", value: Math.round(height * dpi) },
        }).render();
        const result = jsQR(
          new Uint8ClampedArray(png.pixels),
          png.width,
          png.height,
        );
        assert.equal(
          result?.data,
          `HTTPS://SHARPEN.HERE/S/${labels[0].code}`,
          `${theme} ${height}in ${variant} ${dpi}dpi QR decode`,
        );
        if (dpi === 300)
          await fs.writeFile(
            `${output}/label-${theme}-${variant}-${height}.png`,
            png.asPng(),
          );
      }
    }
const browser = await chromium.launch({ headless: true });
const errors = [];
try {
  await checkOfficePeople(browser, origin, fixture, output);
  for (const [device, width, height] of [
    ["phone", 390, 844],
    ["tablet", 820, 1180],
    ["desktop", 1280, 900],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      reducedMotion: "reduce",
    });
    page.on("pageerror", (e) => errors.push(e.message));
    const writes = [];
    const hone = { server: true, team: true, plus: false };
    const uploads = [];
    const writeWaiters = [];
    // Resolves with the write the trigger causes (the first one `match` accepts), once the route handler has recorded it.
    const written = async (trigger, match = () => true) => {
      const landed = new Promise((resolve) =>
        writeWaiters.push((payload) => {
          if (!match(payload)) return false;
          resolve(payload);
          return true;
        }),
      );
      await trigger();
      let timer;
      const missing = new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                `No write reached the app within 15s of the trigger. Writes seen: ${JSON.stringify(writes.slice(-3))}`,
              ),
            ),
          15000,
        );
      });
      try {
        return await Promise.race([landed, missing]);
      } finally {
        clearTimeout(timer);
      }
    };
    const profileRequests = [];
    const phoneRequests = [];
    const clubClock = {
      now: appealDay.epochMilliseconds / 1000,
      timeZone: appealDay.timeZoneId,
    };
    let profileFixture = structuredClone(profile);
    const loadedRing = { id: "radius-5_8", generation: 2, remaining: 135 };
    const inventory = structuredClone(labels);
    const previousBatch = {
      ...labels[1],
      code: "ABC123456789",
      batch_id: "previous",
    };
    const extraLabel = { ...labels[1], code: "9876543210AC" };
    const heldBatch = Promise.withResolvers();
    let writeFailure = false;
    let writeError = null;
    // Logo tiles: the Teams module on, and the logo state the server would hold.
    let tilesOn = false;
    let logoState = {
      source: "upload",
      upload: null,
      league: null,
      emojiId: "100000000000000007",
      emojiName: "team_ice_owls",
    };
    let logoLeagueState = "no-link";
    let signedIn = true;
    let operator = true;
    const friday = profile.reservations[0].session_id;
    const sunday = "100000000000000085";
    const jordanId = "100000000000000099";
    const walkIn = {
      user_id: "100000000000000096",
      name: "Morgan Li",
      number: "00",
      avatar: null,
      hollow_id: "radius-1_2",
      created_at: Date.now(),
      cycles: 18,
      passes_per_blade: 9,
    };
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
      actual_pairs: 1,
      outcome: "sharpened",
    };
    const jordan = {
      ...profileFixture,
      discord_id: jordanId,
      discord_name: "Jordan",
      avatar: null,
      person: {
        ...profileFixture.person,
        id: "431ea52a-0001-4000-8000-000000000099",
        name: "Jordan Reed",
        number: "12",
      },
      preferred_hollow: "fire-1_2",
      current_hollow: "fire-1_2",
      reservations: [jordanBooking],
      history: [],
    };
    const sam = {
      ...jordan,
      discord_id: "100000000000000097",
      discord_name: "Sam",
      person: {
        ...jordan.person,
        id: "431ea52a-0001-4000-8000-000000000097",
        name: "Sam Chen",
        number: "31",
      },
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
          actual_pairs: null,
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
    let playersEmpty = false;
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
      const grants = {
        operator,
        manager: managerSettings || (operator && teamsManager),
        administrator: operator && teamsManager,
        scheduler: managerSettings || (operator && teamsManager),
      };
      const common = {
        csrf: "fixture-csrf",
        guildId,
        ...grants,
        settings: operator || managerSettings,
        gameday: captainOnly,
        player: playerApp,
        enabledModules: teamsOn
          ? fixture.enabledModules
          : fixture.enabledModules.filter((id) => id !== "team"),
      };
      if (
        u.pathname === "/api/servers" ||
        u.pathname === "/api/profile-servers"
      )
        return route.fulfill({
          status: signedIn ? 200 : 401,
          json: signedIn
            ? {
                servers:
                  operator ||
                  managerSettings ||
                  u.pathname === "/api/profile-servers"
                    ? [
                        {
                          id: guildId,
                          name: "Ice Owls",
                          icon: serverIcon,
                          ...(u.pathname === "/api/servers" ? grants : {}),
                        },
                      ]
                    : [],
              }
            : { error: "Sign in with Discord." },
        });
      if (u.pathname === "/api/apps") {
        const ids = ["player"];
        if (grants.manager || operator) ids.push("dashboard");
        if (operator) ids.push("sharpening");
        if (captainOnly) ids.push("gameday");
        return route.fulfill({
          status: signedIn ? 200 : 401,
          json: signedIn
            ? {
                apps: ids.map((id) => ({
                  id,
                  servers: [
                    {
                      guildId,
                      name: "Ice Owls",
                      icon: serverIcon,
                      teams: id === "sharpening" ? [headerTeam] : undefined,
                    },
                  ],
                })),
              }
            : { error: "Sign in with Discord." },
        });
      }
      if (u.pathname === "/api/sharpening-events")
        return route.fulfill({
          json: {
            operatorId: profile.discord_id,
            events: upcoming,
            timeZone: "America/Los_Angeles",
          },
        });
      if (u.pathname === "/api/event-roster") {
        const event = [...upcoming, ...fixture.sessions].find(
          (e) => e.id === u.searchParams.get("event"),
        );
        assert(event);
        const shift = { capacity: 18, slotMinutes: slotSeconds / 60, ...event };
        return route.fulfill({
          json: {
            ...shift,
            timeZone: clubClock.timeZone,
            status: sessionStatus(shift, clubClock.now),
            workOpen: workOpen(shift, clubClock.now),
            walkups: event.id === sunday ? [walkIn] : [],
            walkIns: [],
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
        if (managerPhone && u.searchParams.has("id"))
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
            ...clubClock,
            profile:
              [jordan, sam].find(
                (p) => p.discord_id === u.searchParams.get("id"),
              ) ?? profileFixture,
            equipment: {
              epoch: 0,
              cyclesPerBlade: 6,
              rings: u.searchParams.has("id")
                ? [
                    loadedRing,
                    { id: "fire-1_2", generation: 5, remaining: 110 },
                    { id: "radius-1_2", generation: 3, remaining: 196 },
                  ]
                : undefined,
            },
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
      if (u.pathname === "/api/person-phone") {
        phoneRequests.push(u);
        if (!grants.manager || !teamsOn)
          errors.push(`${device} phone read without Teams manager access`);
        return route.fulfill({
          json: managerPhone
            ? { phone: managerPhoneSaved || null, edit: true }
            : { phone: null, edit: false },
        });
      }
      if (
        u.pathname === "/api/profiles" &&
        u.searchParams.get("q") === "Sam Chen"
      )
        return route.fulfill({
          json: {
            ...common,
            teams: [team],
            profiles: [
              sam,
              {
                ...jordan,
                discord_name: "Sam on defence",
                person: { ...sam.person, number: "00" },
              },
            ],
            hollows: fixture.hollows,
            total: 2,
          },
        });
      if (u.pathname === "/api/profiles")
        return route.fulfill({
          json: {
            ...common,
            teams: [team],
            profiles: managerPhone
              ? [jordan, sam].map((p) => ({
                  ...p,
                  preferred_hollow: null,
                  current_hollow: null,
                  reservations: [],
                  used_hollows: [],
                }))
              : [profile],
            hollows: fixture.hollows,
            total: managerPhone ? 2 : 1,
            sync: managerPhone ? null : { completedAt: 1893499200000 },
          },
        });
      if (
        u.pathname === "/api/settings" &&
        route.request().method() === "POST"
      ) {
        // Section saves post here, the same as the module switch.
        const payload = route.request().postDataJSON();
        writes.push(payload);
        for (const waiter of [...writeWaiters])
          if (waiter(payload))
            writeWaiters.splice(writeWaiters.indexOf(waiter), 1);
        return route.fulfill({ json: { saved: true } });
      }
      if (u.pathname === "/api/settings") {
        const read = officeRead(
          u.searchParams,
          fixture,
          common.enabledModules,
          grants,
        );
        if (read) return route.fulfill({ json: read });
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
      if (u.pathname === "/api/labels") {
        const batch = u.searchParams.get("batch");
        const state = u.searchParams.get("state");
        const needle = (u.searchParams.get("q") || "").toLowerCase();
        if (batch === "previous") await heldBatch.promise;
        const matches = inventory.filter((label) => {
          const status = label.revoked_at
            ? "revoked"
            : label.profile_id
              ? "assigned"
              : "unassigned";
          return (
            (!batch || label.batch_id === batch) &&
            (!state || state === status) &&
            `${label.code} ${label.label} ${label.profile_id ? profileFixture.person.name : ""}`
              .toLowerCase()
              .includes(needle)
          );
        });
        return route.fulfill({
          json: {
            ...common,
            labels: matches.map((label) => ({
              ...label,
              player_name: label.profile_id ? profileFixture.person.name : null,
              player_number: label.profile_id
                ? profileFixture.person.number
                : null,
            })),
            labelIcon,
            total: matches.length,
            batches: [
              { batch_id: "batch", created_at: 1900000000000, count: 3 },
              { batch_id: "previous", created_at: 1899900000000, count: 1 },
            ],
          },
        });
      }
      if (u.pathname === "/api/label-details") {
        const label =
          inventory.find((l) => l.code === u.searchParams.get("code")) ||
          inventory[0];
        return route.fulfill({
          json: {
            ...common,
            label,
            revision: labelRevision(label),
            profile: label.profile_id ? profileFixture : null,
          },
        });
      }
      if (u.pathname === "/api/team/players/join-people")
        return route.fulfill({
          json: {
            guildId,
            people: playersFixture.players
              .filter((row) => row.personId)
              .map((row) => ({
                personId: row.personId,
                name: row.name,
                number: row.number,
                account: !!row.discord,
                games: 2,
              })),
          },
        });
      if (u.pathname === "/api/team/players/join")
        return route.fulfill({
          json: {
            guildId,
            teams: 1,
            answers: 5,
            replaced: 1,
            stats: 3,
            penalties: 0,
            suspensions: 1,
            phone: true,
            leagueLink: true,
            lineupSpots: 2,
          },
        });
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
                      accounts: playersFixture.accounts.map((account) => ({
                        ...account,
                        leagueLinkRefs: Object.fromEntries(
                          Object.keys(account.leagueLinks).map((key) => [
                            key,
                            `${key}:990009`,
                          ]),
                        ),
                      })),
                      matchReview: { matches: reviewMatches, revision: "r1" },
                      strong: {
                        count: 2,
                        teams: [{ id: "blue", name: "Blue Team", count: 2 }],
                      },
                      players: [...playersFixture.players, ...handAdded]
                        .map((p) =>
                          p.name === "Jane Doe"
                            ? {
                                ...p,
                                suspended: true,
                                history: p.history.map((entry) => ({
                                  ...entry,
                                  at: Date.parse("2026-01-02T05:30:00Z"),
                                })),
                                passedOver: p.passedOver.map((entry) => ({
                                  ...entry,
                                  at: Date.parse("2026-01-02T04:30:00Z"),
                                })),
                              }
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
                            !u.searchParams.get("team") ||
                            [...p.teams, ...p.leagueTeams].includes(
                              u.searchParams.get("team"),
                            ),
                        )
                        .filter(
                          (p) =>
                            u.searchParams.get("status") !== "review" ||
                            p.status === "review",
                        ),
                    }),
                league: { roster: leagueOffered },
                timeZone: "America/Toronto",
                csrf: "fixture-csrf",
                guildId,
              },
            })
          : route.fulfill({
              status: 400,
              json: { error: "Teams are off." },
            });
      if (u.pathname === "/api/tours")
        return route.fulfill({
          json: { progress: {}, available: [], csrf: "csrf" },
        });
      // This week reads the coming games only for a reader of the teams; the
      // member it turns away falls through to the unexpected route below.
      if (
        u.pathname === "/api/team/overview-games" &&
        grants.manager &&
        teamsOn
      )
        return route.fulfill({
          json: { teams: [], games: [], today: "2026-12-15" },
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
                  teams:
                    new URL(page.url()).pathname === "/players"
                      ? playersFixture.teams
                      : [],
                  manager: teamsManager,
                  players: playersNav,
                  league: leagueOffered,
                  games: true,
                  likelySuspensions: 1,
                },
              })
            : route.fulfill({
                status: 400,
                json: { error: "Teams are off." },
              });
      if (u.pathname.startsWith("/api/gameday/")) {
        if (!captainOnly)
          return route.fulfill({
            status: 403,
            json: { error: "Not allowed.", code: "not-captain" },
          });
        const captainView = {
          guildId,
          csrf: "fixture-csrf",
          viewer: { discordId: profile.discord_id, personId: null },
          timeZone: "America/Los_Angeles",
        };
        if (u.pathname === "/api/gameday/today")
          return route.fulfill({
            json: {
              ...captainView,
              date: captainGame.date,
              teams: [captainTeam],
              games: [],
              calledOff: [],
            },
          });
        if (u.pathname === "/api/gameday/home") {
          assert.equal(u.searchParams.get("team"), captainTeam.id);
          return route.fulfill({
            json: {
              ...captainView,
              date: captainGame.date,
              team: captainTeam,
              teams: [captainTeam],
              today: null,
              upcoming: [
                {
                  ...captainGame,
                  standing: {
                    in: 1,
                    skaters: 1,
                    skatersOf: captainGame.people.length,
                    goalie: null,
                    noReply: 0,
                    lineup: "published",
                    duties: 0,
                    hasGoalie: true,
                    nudge: { count: 0, people: [] },
                  },
                },
              ],
              calledOff: [],
              played: [],
              players: captainGame.people.length,
              leagueLinked: false,
              subs: 0,
              attention: [],
            },
          });
        }
        if (
          u.pathname === "/api/gameday/bench/events" &&
          route.request().method() === "GET"
        ) {
          assert.equal(u.searchParams.get("team"), captainTeam.id);
          return route.fulfill({
            json: { ...captainView, events: [], mayManage: true },
          });
        }
        if (
          u.pathname === "/api/gameday/bench/waitlist" &&
          route.request().method() === "GET"
        ) {
          assert.equal(u.searchParams.get("team"), captainTeam.id);
          assert.equal(u.searchParams.get("game"), captainGame.id);
          const skaters = { in: 0, max: null };
          return route.fulfill({
            json: {
              ...captainView,
              game: captainGame.id,
              whoIsIn: {
                header: { skaters, goalies: 0 },
                groups: [],
                gap: null,
                duties: [],
                viewerIsSub: false,
              },
              bench: { skaters, goalies: { in: 0, max: null } },
              may: {},
            },
          });
        }
        if (u.pathname === "/api/gameday/game")
          return u.searchParams.get("id") === captainGame.id
            ? route.fulfill({ json: { ...captainGame, ...captainView } })
            : route.fulfill({
                status: 404,
                json: { error: "Game not found.", code: "unknown-game" },
              });
      }
      if (u.pathname === "/api/team/league") {
        if (leagueHold) await leagueHold;
        if (leagueState === "error")
          return route.fulfill({
            status: 500,
            json: { error: "Couldn’t load the league." },
          });
        return route.fulfill({ json: leagueState });
      }
      if (u.pathname === "/api/team/upload") {
        uploads.push(route.request().postDataJSON());
        return route.fulfill({ json: uploadResult });
      }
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
            manager: teamsManager,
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
        return route.fulfill({
          json: {
            ...disciplineFixture,
            ...clubClock,
            guildId,
          },
        });
      }
      if (u.pathname === "/api/team/team") {
        assert.equal(u.searchParams.get("id"), team.id);
        if (typeof teamState === "number")
          return route.fulfill({
            status: teamState,
            json: { error: "Access changed." },
          });
        if (teamState === "error")
          return route.fulfill({
            status: 500,
            json: { error: "Something went wrong." },
          });
        if (teamState === "loading")
          await new Promise((resolve) => {
            teamRelease = resolve;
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
            method: hone.server && hone.team ? "smart" : "traditional",
            serverHoneEnabled: hone.server,
            honeEnabled: hone.server && hone.team,
            honePlusEnabled: hone.server && hone.team && hone.plus,
            ...lineupChoices,
            timeZone: "America/Los_Angeles",
            members: teamState === "empty" ? [] : teamMembers,
            history: teamHistory,
            messages: messagesFixture,
          },
        });
      }
      if (u.pathname === "/api/teams" && u.searchParams.has("logos")) {
        if (logoLeagueState === "pending" && !logoState.league) {
          logoLeagueState = "ready";
          logoState = { ...logoState, league: "a".repeat(64) };
        }
        return route.fulfill({
          json: {
            logos: { [team.id]: logoState },
            leagueLogos: { [team.id]: logoLeagueState },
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
            reinstallUrl: `https://discord.com/oauth2/authorize?client_id=100000000000000001&scope=bot+applications.commands&permissions=2252143411186688&guild_id=${guildId}&disable_guild_select=true`,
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
        const reviewed = inventory.find((l) => l.code === code);
        assert.equal(
          route.request().headers()["if-match"],
          `"${labelRevision(reviewed)}"`,
        );
        const linked = reviewed?.profile_id;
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
        if (payload.action === "hone") hone.team = payload.enabled;
        if (payload.action === "hone-plus") hone.plus = payload.enabled;
        if (payload.action === "lineup-method") {
          for (const key of Object.keys(lineupChoices))
            if (key in payload) lineupChoices[key] = payload[key];
        }
        if (payload.action === "league-decide") {
          leagueState = {
            ...leagueState,
            held: leagueState.held.filter((row) => row.id !== payload.id),
          };
          return route.fulfill({ json: { saved: true } });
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
          const skipped = payload.pairs === 0;
          profileFixture = {
            ...profileFixture,
            current_hollow: skipped ? profile.current_hollow : payload.hollow,
            preferred_hollow: payload.preferredHollow,
            reservations: profileFixture.reservations.map((booking) =>
              booking.session_id === payload.sessionId &&
              booking.slot === payload.slot
                ? {
                    ...booking,
                    completed_at: Date.now(),
                    actual_cycles_per_blade: payload.cyclesPerBlade,
                    actual_pairs: payload.pairs ?? 1,
                    actual_hollow_id: skipped ? null : payload.hollow,
                    outcome: skipped ? "not-sharpened" : "sharpened",
                  }
                : booking,
            ),
          };
        }
        if (payload.action === "team-logo-retry" && logoLeagueState === "fetch")
          logoLeagueState = "pending";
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
        if (payload.action === "label-revoke")
          inventory.find((l) => l.code === payload.code).revoked_at =
            Date.now();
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
      if (u.pathname === "/api/setup")
        return route.fulfill({ json: { offered: false } });
      // No tour is offered here: the tours have their own check.
      if (u.pathname === "/api/tours")
        return route.fulfill({
          json: { progress: {}, available: [], csrf: "csrf" },
        });
      // The Player app's own reads are not under test here: the redirect is.
      if (u.pathname.startsWith("/api/player"))
        return route.fulfill({ status: 404, json: { error: "Not found." } });
      throw new Error(`Unexpected route ${u.pathname}`);
    });
    // Every profile shows the sign-in methods panel; it is absent (a demo session) except in its own check.
    const account = await mockAccount(page, origin, { demo: true });
    async function screenshot(name) {
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        `${device}: ${name} overflow`,
      );
      if (name.startsWith("league"))
        assert.deepEqual(
          await page.evaluate(() =>
            [...document.querySelectorAll("main *")]
              .filter((element) => {
                const box = element.getBoundingClientRect();
                return (
                  (box.width > 0 && box.right > innerWidth + 0.5) ||
                  box.left < -0.5 ||
                  (element.classList.contains("table-scroll") &&
                    element.scrollWidth > element.clientWidth + 1)
                );
              })
              .map((element) => `${element.tagName}.${element.className}`),
          ),
          [],
          `${device}: ${name} has elements wider than the viewport`,
        );
      await page.screenshot({
        path: `${output}/${device}-${name}.png`,
        fullPage: false,
      });
    }
    for (const [path, heading] of [
      ["profiles", "People"],
      ["profile", profile.person.name],
      ["teams", "Teams"],
      ["labels", "Labels"],
    ]) {
      await page.goto(`${origin}/${path}?guild=${guildId}`);
      await page
        .getByRole("heading", { name: heading, exact: true })
        .waitFor({ timeout: 8000 });
      if (path === "profile") {
        assert.equal(profileRequests.at(-1)?.searchParams.has("id"), false);
        await page.getByRole("region", { name: "My profile" }).waitFor();
        assert.equal(phoneRequests.length, 0);
        await page
          .getByRole("button", { name: "Change hollow", exact: true })
          .waitFor();
        const controls = await openAccount(page);
        assert.equal(
          await controls.getByRole("button", { name: /^Switch club/ }).count(),
          0,
        );
        await page.keyboard.press("Escape");
        await controls.waitFor({ state: "hidden" });
        assert.deepEqual(
          await page.locator(".staff-hollows dt").allTextContents(),
          ["On skates", "Preferred hollow"],
        );
        assert.deepEqual(
          await page
            .locator(".staff-hollows img")
            .evaluateAll((images) =>
              images.map((img) => img.getAttribute("src")),
            ),
          ["/ring-icons/radius-1_2.webp", "/ring-icons/fire-5_8.webp"],
        );
        assert.equal(
          await page.getByRole("button", { name: "Edit phone" }).count(),
          0,
        );
        if (device === "phone") {
          await page.setViewportSize({ width: 320, height: 568 });
          await page.evaluate(() => {
            document.documentElement.style.fontSize = "200%";
          });
          await page.getByRole("button", { name: "Change hollow" }).click();
          const picker = page.getByRole("dialog", { name: "Change hollow" });
          await picker.locator('input[type="radio"]:checked:focus').waitFor();
          await assertLayerFits(picker, "Profile hollow picker at double text");
          assert.equal(
            await picker.evaluate((node) => node.scrollTop),
            0,
            "Focus skipped past the heading and quick picks",
          );
          await screenshot("profile-hollow-double");
          await page.keyboard.press("Escape");
          await picker.waitFor({ state: "hidden" });
          await page.evaluate(() => {
            document.documentElement.style.removeProperty("font-size");
          });
          await page.setViewportSize({ width, height });
        }
        const own = page.locator(".profile-rulings", {
          has: page.getByRole("heading", { name: "Discipline", exact: true }),
        });
        // A stale profile can still contain team data after Teams is disabled.
        for (const name of ["Positions", "Discipline"])
          assert.equal(
            await page.getByRole("heading", { name, exact: true }).count(),
            0,
            `${device} exposed ${name} with Teams off`,
          );
        assert.equal(await page.getByText("Fog Hawks vs Ice Owls").count(), 0);
        await screenshot("profile-teams-off");
        if (device === "phone") {
          account.demo = false;
          await checkMySignIn(page, account, {
            surface: "dashboard",
            open: async () => {
              await page.goto(`${origin}/${path}?guild=${guildId}`);
              await page.getByRole("region", { name: "My profile" }).waitFor();
            },
          });
          account.demo = true;
          await page.setViewportSize({ width, height });
        }
        teamsOn = true;
        await page.reload();
        await own.waitFor();
        await own.getByText("2 games left").waitFor();
        await own.getByText("Fog Hawks vs Ice Owls").waitFor();
        await own.scrollIntoViewIfNeeded();
        await screenshot("profile-discipline");
        const beforeAppeal = writes.length;
        const startAppeal = own.getByRole("button", { name: "Record appeal" });
        await startAppeal.click();
        const appeal = page.getByRole("dialog", { name: "Record appeal" });
        await appeal.getByText(/already sent your appeal/).waitFor();
        await appeal.getByRole("button", { name: "Cancel" }).click();
        await appeal.waitFor({ state: "hidden" });
        assert.equal(writes.length, beforeAppeal);
        await startAppeal.click();
        const ownAppeal = await written(() =>
          appeal.getByRole("button", { name: "Record", exact: true }).click(),
        );
        await appeal.waitFor({ state: "hidden" });
        assert.equal(ownAppeal.action, "susp-appeal");
        assert.equal(ownAppeal.expectedVersion, 2);
        await page.evaluate(() => window.scrollTo(0, 0));
        {
          const direct = page
            .locator("main")
            .getByRole("link", { name: "Labels", exact: true });
          assert.equal(await direct.count(), device === "desktop" ? 1 : 0);
          if (device === "desktop")
            assert.equal(
              new URL(
                await direct.getAttribute("href"),
                origin,
              ).searchParams.get("id"),
              profile.discord_id,
            );
          const menu = await openOfficeGroup(page, "Sharpening");
          const target = await menu
            .getByRole("link", { name: "Labels", exact: true })
            .getAttribute("href");
          assert.equal(
            new URL(target, origin).searchParams.get("id"),
            profile.discord_id,
          );
          await closeOfficeMenu(menu);
        }
        teamsOn = false;
      }
      if (path === "teams") {
        await page.getByRole("list", { name: "Teams" }).waitFor();
        await screenshot("teams-table");
        await page
          .getByRole("button", { name: "Review 2 for Fog Hawks" })
          .click();
        const review = page.getByRole("dialog", { name: "Link Fog Hawks?" });
        await review.getByText("@Fog Hawks", { exact: true }).waitFor();
        await review.getByText("#fog-hawks", { exact: true }).waitFor();
        await review.getByText("No access", { exact: true }).waitFor();
        await screenshot("team-review");
        const accepted = await written(() =>
          review.getByRole("button", { name: "Accept", exact: true }).click(),
        );
        await page
          .getByRole("status")
          .filter({ hasText: "Saved @Fog Hawks" })
          .waitFor();
        assert.equal(accepted.action, "team-suggestions-accept");
        assert.equal(accepted.items.length, 1);
        assert.equal(accepted.items[0].teamId, team2.id);
        const teamAction = async (name) => {
          await page
            .getByRole("button", { name: "Actions for Ice Owls", exact: true })
            .click();
          await page.getByRole("menuitem", { name, exact: true }).click();
        };
        await teamAction("Edit roles");
        const rolesDialog = page.getByRole("dialog", {
          name: "Ice Owls roles",
          exact: true,
        });
        await rolesDialog.waitFor();
        await screenshot("teams-roles");
        await rolesDialog.getByRole("checkbox", { name: /Fog Hawks/ }).check();
        const rolesSaved = await written(() =>
          rolesDialog.getByRole("button", { name: /Move link|Save/ }).click(),
        );
        await rolesDialog.waitFor({ state: "hidden" });
        assert.equal(rolesSaved.action, "team-link-roles");
        assert.equal(rolesSaved.expected, "s1");
        await teamAction("Edit channel");
        const channelDialog = page.getByRole("dialog", {
          name: "Ice Owls channel",
          exact: true,
        });
        await channelDialog.waitFor();
        await screenshot("teams-channel");
        await page.keyboard.press("Escape");
        await channelDialog.waitFor({ state: "hidden" });
        await page.getByRole("button", { name: "Add team" }).click();
        await page.getByRole("dialog", { name: "Add team" }).waitFor();
        await screenshot("teams-add");
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Edit Ice Owls" }).click();
        const teamDialog = page.getByRole("dialog", {
          name: "Edit team",
          exact: true,
        });
        assert.equal(await teamDialog.locator(".team-logo").count(), 1);
        await page.locator(".toast").waitFor({ state: "detached" });
        await screenshot("team-logo");
        await assertToastStable(page, `${device} toast over a dialog`, () =>
          teamDialog.locator('input[type="file"]').setInputFiles(teamImage),
        );
        await teamDialog.locator('input[type="file"]').setInputFiles(teamImage);
        await page
          .getByRole("status")
          .filter({ hasText: "Logo uploaded." })
          .waitFor();
        await screenshot("toast-over-dialog");
        assert.equal(
          await teamDialog.locator(".team-logo").getAttribute("src"),
          "/team-logos/100000000000000008.png",
        );
        const teamSaved = await written(() =>
          teamDialog
            .getByRole("button", { name: "Save team", exact: true })
            .click(),
        );
        await teamDialog.waitFor({ state: "hidden" });
        assert.equal(teamSaved.logoEmojiId, "100000000000000008");
        // Logo tiles: only an upload and no league link.
        tilesOn = true;
        await page.reload();
        await teamAction("Edit team");
        const tileDialog = page.getByRole("dialog", {
          name: "Edit team",
          exact: true,
        });
        await tileDialog.locator(".logo-tiles").waitFor();
        assert.equal(await tileDialog.getByText("No link").count(), 1);
        assert.equal(
          await tileDialog.getByRole("radio", { name: "League" }).isDisabled(),
          true,
        );
        assert.equal(
          await tileDialog.getByRole("radio", { name: "Uploaded" }).isChecked(),
          true,
        );
        await page.waitForFunction(() =>
          [
            ...document.querySelectorAll(".logo-tile img, .logo-swap img"),
          ].every((image) => image.complete),
        );
        await screenshot("team-logo-tiles-no-link");
        const replacement = await fileChooser(page, () =>
          tileDialog.getByText("Replace", { exact: true }).click(),
        );
        await replacement.setFiles([]);
        assert.equal(
          await tileDialog.getByRole("radio", { name: "Uploaded" }).isChecked(),
          true,
        );
        const invalid = await fileChooser(page, () =>
          tileDialog.getByText("Replace", { exact: true }).click(),
        );
        await invalid.setFiles({
          name: "sample.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("not an image"),
        });
        await tileDialog
          .getByRole("alert")
          .filter({ hasText: "Choose a PNG" })
          .waitFor();
        await page.keyboard.press("Escape");
        logoLeagueState = "fetch";
        await page.reload();
        await teamAction("Edit team");
        const draft = tileDialog.locator('input[name="name"]');
        await draft.fill("Draft name");
        await screenshot("team-logo-fetch");
        await tileDialog.getByRole("button", { name: "Fetch logo" }).click();
        await tileDialog
          .locator(".logo-tile:has(input:not(:disabled))")
          .filter({ hasText: "League" })
          .waitFor();
        assert.equal(await draft.inputValue(), "Draft name");
        await page.keyboard.press("Escape");
        // Both logos kept: choose each.
        logoState = {
          ...logoState,
          league: "a".repeat(64),
          upload: "b".repeat(64),
        };
        await page.reload();
        await teamAction("Edit team");
        await tileDialog.locator(".logo-tiles").waitFor();
        await page.waitForFunction(() =>
          [
            ...document.querySelectorAll(".logo-tile img, .logo-swap img"),
          ].every((image) => image.complete),
        );
        await screenshot("team-logo-tiles");
        // League tile states: a badge only for an exception, Try again only after a failure.
        for (const [state, label] of [
          ["pending", null],
          ["no-image", "No image"],
          ["failed", "Failed"],
          ["no-emoji", "Not in Discord"],
          ["upload-only", "League has no logo"],
          ["ready", null],
        ]) {
          await page.keyboard.press("Escape");
          logoLeagueState = state;
          await page.reload();
          await teamAction("Edit team");
          await tileDialog.locator(".logo-tiles").waitFor();
          assert.equal(
            await tileDialog.locator(".logo-tile .badge").count(),
            label ? 1 : 0,
            `${state} badge`,
          );
          if (label)
            assert.equal(
              await tileDialog.locator(".logo-tile .badge").textContent(),
              label,
            );
          // A fetch in flight is an indicator, never a badge.
          assert.equal(
            await tileDialog.locator(".logo-tile .in-flight").count(),
            state === "pending" ? 1 : 0,
            `${state} indicator`,
          );
          // A badge stays inside its tile.
          assert.equal(
            await page.evaluate(() =>
              [...document.querySelectorAll(".logo-tile")].every((tile) => {
                const box = tile.getBoundingClientRect();
                return [...tile.querySelectorAll(".badge")].every((badge) => {
                  const inner = badge.getBoundingClientRect();
                  return inner.left >= box.left && inner.right <= box.right;
                });
              }),
            ),
            true,
            `${state} badge inside tile`,
          );
          assert.equal(
            await tileDialog.getByRole("button", { name: "Try again" }).count(),
            state === "failed" ? 1 : 0,
          );
          await page.waitForFunction(() =>
            [
              ...document.querySelectorAll(".logo-tile img, .logo-swap img"),
            ].every((image) => image.complete),
          );
          await screenshot(`team-logo-league-${state}`);
          if (state === "failed") {
            writeError = { error: "The league image could not be fetched." };
            await tileDialog.getByRole("button", { name: "Try again" }).click();
            await page
              .getByRole("alert")
              .filter({ hasText: "The league image could not be fetched." })
              .first()
              .waitFor();
            // Shown inline, so not toasted a second time.
            assert.equal(await page.locator(".toast").count(), 0);
            assert.equal(
              await page
                .getByText("The league image could not be fetched.")
                .count(),
              1,
            );
            const retried = await written(() =>
              tileDialog.getByRole("button", { name: "Try again" }).click(),
            );
            assert.equal(retried.action, "team-logo-retry");
            assert.equal(retried.teamId, team.id);
          }
        }
        const sourced = await written(() =>
          tileDialog.getByRole("radio", { name: "League" }).click(),
        );
        await page
          .locator(".logo-tile:has(:checked)")
          .filter({ hasText: "League" })
          .waitFor();
        assert.equal(sourced.action, "team-logo-source");
        assert.equal(sourced.source, "league");
        assert.equal(sourced.teamId, team.id);
        await tileDialog.getByRole("button", { name: "Remove logo" }).click();
        const removeDialog = page.getByRole("dialog", {
          name: "Remove uploaded logo?",
          exact: true,
        });
        await removeDialog.waitFor();
        await page.waitForFunction(() =>
          [
            ...document.querySelectorAll(".logo-tile img, .logo-swap img"),
          ].every((image) => image.complete),
        );
        await screenshot("team-logo-remove");
        const removed = await written(() =>
          removeDialog.getByRole("button", { name: "Remove" }).click(),
        );
        await removeDialog.waitFor({ state: "hidden" });
        assert.equal(removed.action, "team-logo-remove");
        tilesOn = true;
        teamsOn = true;
        // A team whose Captains thread could not be made: No thread, Reinstall for this server, Check again.
        threadNote = "permission";
        await page.goto(`${origin}/teams?guild=${guildId}`);
        await page.getByText("No thread", { exact: true }).waitFor();
        const teamRow = (name) =>
          page.locator(".team-line").filter({ hasText: name });
        const reinstall = new URL(
          await teamRow(team.name)
            .getByRole("link", { name: "Reinstall", exact: true })
            .getAttribute("href"),
        );
        assert.equal(reinstall.searchParams.get("guild_id"), guildId);
        assert.equal(
          reinstall.searchParams.get("permissions"),
          "2252143411186688",
        );
        await screenshot("teams-no-thread");
        await teamRow(team.name)
          .getByRole("button", { name: `Actions for ${team.name}` })
          .click();
        const gameDay = await page
          .getByRole("menuitem", { name: "Rally", exact: true })
          .evaluate((link) => link.href);
        const teamGameDay = publicUrl(
          `/apps/gameday?guild=${guildId}&team=${team.id}`,
          page.url(),
        );
        assert.equal(gameDay, new URL(teamGameDay, page.url()).href);
        await screenshot("teams-game-day-menu");
        const threadCheck = await written(() =>
          page
            .getByRole("menuitem", { name: "Check again", exact: true })
            .click(),
        );
        assert.equal(threadCheck.action, "thread-check");
        assert.equal(threadCheck.teamId, team.id);
        threadNote = null;
        // A Captain the thread could not add: named in the badge, with Check again.
        unadded = ["Raj"];
        await page.goto(`${origin}/teams?guild=${guildId}`);
        await page.getByText("Can't add Raj", { exact: true }).waitFor();
        assert.equal(
          await page.getByRole("link", { name: "Reinstall" }).count(),
          0,
        );
        await screenshot("teams-cant-add");
        const addCheck = await written(() =>
          teamRow(team.name)
            .getByRole("button", { name: "Check again", exact: true })
            .click(),
        );
        assert.equal(addCheck.action, "thread-check");
        unadded = [];
        // A team without a channel whose thread lives in the Captains channel: both badges, one Check again.
        unadded2 = ["Kim"];
        await page.goto(`${origin}/teams?guild=${guildId}`);
        const bothRow = teamRow(team2.name);
        await bothRow.getByText("Can't add Kim", { exact: true }).waitFor();
        assert.equal(
          await bothRow.getByText("No channel", { exact: true }).count(),
          1,
        );
        await screenshot("teams-no-channel-cant-add");
        await bothRow
          .getByRole("button", { name: `Actions for ${team2.name}` })
          .click();
        const bothCheck = await written(() =>
          page
            .getByRole("menuitem", { name: "Check again", exact: true })
            .click(),
        );
        assert.equal(bothCheck.action, "thread-check");
        assert.equal(bothCheck.teamId, team2.id);
        unadded2 = [];
        if (device === "phone")
          await checkTeamEditors({
            page,
            origin,
            guildId,
            team,
            team2,
            screenshot,
          });
        await page.goto(`${origin}/teams?guild=${guildId}`);
        await page
          .getByRole("list", { name: "Teams", exact: true })
          .getByRole("link", { name: team.name, exact: true })
          .click();
        await page
          .getByRole("heading", { name: "Ice Owls", exact: true })
          .waitFor();
        await page.getByRole("list", { name: "Members" }).waitFor();
        // The fixture's office read names no teams, so their list stays marked.
        assert.equal(await currentDestination(page), "Teams");
        // The rank menu is offered only on rows of members who are on the team with an account.
        assert.equal(
          await page.getByRole("main").getByRole("combobox").count(),
          1,
        );
        assert.equal(
          await page
            .getByRole("button", { name: "Change rank: Mia Tran" })
            .isDisabled(),
          true,
        );
        // The lineup method is the manager's choice here: two options, saved on change, no helper line.
        const method = page.getByRole("combobox", { name: "Lineup method" });
        const allowHone = page.getByRole("switch", {
          name: "Allow Hone",
          exact: true,
        });
        const plus = page.getByRole("switch", { name: "Hone+", exact: true });
        assert.equal(await allowHone.isChecked(), true);
        assert.equal(await plus.isChecked(), false);
        const plusSet = await written(() => plus.click());
        assert.equal(plusSet.action, "hone-plus");
        assert.equal(plusSet.enabled, true);
        assert.equal(plusSet.teamId, team.id);
        await plus.and(page.locator(":checked")).waitFor();
        await screenshot("team-hone-plus");
        const honeSet = await written(() => allowHone.click());
        assert.equal(honeSet.action, "hone");
        assert.equal(honeSet.enabled, false);
        assert.equal(honeSet.teamId, team.id);
        await method.waitFor({ state: "detached" });
        assert.equal(await plus.isDisabled(), true);
        assert.equal(await plus.isChecked(), false);
        await screenshot("team-hone-off");
        await written(() => allowHone.click());
        await method.waitFor();
        assert.equal(await plus.isChecked(), true);
        await written(() => plus.click());
        await plus.and(page.locator(":not(:checked)")).waitFor();
        hone.server = false;
        await page.reload();
        await allowHone.waitFor();
        assert.equal(await allowHone.isDisabled(), true);
        assert.equal(await allowHone.isChecked(), false);
        assert.equal(await plus.isDisabled(), true);
        assert.equal(await method.count(), 0);
        await allowHone.scrollIntoViewIfNeeded();
        await screenshot("team-server-hone-off");
        hone.server = true;
        await page.reload();
        await method.waitFor();
        assert.match(await method.textContent(), /Hone/);
        await method.click();
        await page.getByRole("option").first().waitFor();
        assert.deepEqual(await page.getByRole("option").allTextContents(), [
          "Hone",
          "Traditional",
        ]);
        await screenshot("team-lineup-method");
        const methodSet = await written(() =>
          page.getByRole("option", { name: "Traditional" }).click(),
        );
        assert.equal(methodSet.action, "lineup-method");
        assert.equal(methodSet.method, "traditional");
        assert.equal(methodSet.teamId, team.id);
        const lineups = page.getByRole("switch", { name: "Team lineups" });
        const match = page.getByRole("switch", { name: "Match positions" });
        await written(
          () => match.click(),
          (body) =>
            body.action === "lineup-method" && body.matchPositions === false,
        );
        await page.getByText("Skater lines", { exact: true }).waitFor();
        assert.equal(await match.isChecked(), false);
        assert.equal(
          await page.getByText("Defense pairs", { exact: true }).count(),
          0,
        );
        await lineups.scrollIntoViewIfNeeded();
        await screenshot("team-numbered-lines");
        await lineups.click();
        await written(
          () => page.getByRole("button", { name: "Turn off lineups" }).click(),
          (body) => body.lineupEnabled === false,
        );
        await method.waitFor({ state: "detached" });
        assert.equal(await match.count(), 0);
        assert.equal(await lineups.isChecked(), false);
        await screenshot("team-no-lineup");
        await written(
          () => lineups.click(),
          (body) => body.lineupEnabled === true,
        );
        await match.waitFor();
        assert.equal(await match.isChecked(), false);
        await written(
          () => match.click(),
          (body) => body.matchPositions === true,
        );
        await page.getByText("Forward lines", { exact: true }).waitFor();
        // Losing access during a roster refresh removes the old members and focuses recovery.
        for (const status of [401, 403]) {
          await page.reload();
          await page.getByRole("list", { name: "Members" }).waitFor();
          await method.click();
          teamState = status;
          await written(() =>
            page.getByRole("option", { name: "Traditional" }).click(),
          );
          const problem = page.locator("main .failure");
          await problem.getByText("Access changed.").waitFor();
          assert.equal(
            await page.getByText("Nadia Okafor", { exact: true }).count(),
            0,
          );
          assert.equal(
            await page.getByRole("list", { name: "Members" }).count(),
            0,
          );
          const recovery = problem.getByRole("link", {
            name: status === 401 ? "Sign in" : "Teams",
            exact: true,
          });
          await recovery.waitFor();
          await problem.locator("a:focus").waitFor();
          await screenshot(`team-access-${status}`);
          teamState = null;
        }
        // A manager who is not an administrator sets the method but not ranks; anyone else has no select.
        teamAccess = { administrator: false, manager: true };
        await page.reload();
        await page.getByRole("list", { name: "Members" }).waitFor();
        await method.waitFor();
        assert.equal(await allowHone.count(), 0);
        assert.equal(await plus.count(), 0);
        assert.equal(
          await page.getByRole("main").getByRole("combobox").count(),
          1,
        );
        assert.equal(
          await page.getByRole("button", { name: /Change rank/ }).count(),
          0,
        );
        await page
          .getByRole("list", { name: "Members" })
          .getByRole("link", { name: "Jordan Reed" })
          .click();
        await page.waitForURL(
          (url) =>
            url.pathname === "/profile" &&
            url.searchParams.get("id") === jordanId &&
            url.searchParams.get("guild") === guildId,
        );
        await page
          .getByRole("heading", { name: "Jordan Reed", exact: true })
          .first()
          .waitFor();
        await page.goBack();
        await method.waitFor();
        teamAccess = { administrator: false, manager: false };
        await page.reload();
        await page.getByRole("list", { name: "Members" }).waitFor();
        assert.equal(await method.count(), 0);
        assert.equal(
          await page
            .getByRole("list", { name: "Members" })
            .getByRole("link")
            .count(),
          0,
        );
        assert.equal(
          await page
            .getByRole("button", { name: "Review", exact: true })
            .count(),
          0,
        );
        teamAccess = null;
        await page.reload();
        await page.getByRole("list", { name: "Members" }).waitFor();
        await screenshot("team-members");
        const teamTitle = page.locator(".page-heading h1");
        assert.equal(await teamTitle.locator(".crest").count(), 1);
        if (width >= 1024) {
          const [members, lineup] = await Promise.all([
            page.getByRole("list", { name: "Members" }).boundingBox(),
            page
              .getByRole("heading", { name: "Lineup", exact: true })
              .boundingBox(),
          ]);
          assert.ok(Math.abs(members.y - lineup.y) < 1 && members.x < lineup.x);
        }
        if (device === "phone") {
          const menu = page.getByRole("button", { name: "Team actions" });
          for (const [label, title] of [
            ["Edit team", "Edit team"],
            ["Edit roles", "Ice Owls roles"],
            ["Edit channel", "Ice Owls channel"],
            ["Upload", "Upload"],
          ]) {
            await menu.click();
            await page
              .getByRole("menuitem", { name: label, exact: true })
              .click();
            const modal = page.getByRole("dialog", {
              name: title,
              exact: true,
            });
            await modal.waitFor();
            await page.keyboard.press("Escape");
            await modal.waitFor({ state: "hidden" });
            await menu.and(page.locator(":focus")).waitFor();
          }
          await page
            .getByRole("button", { name: "Messages", exact: true })
            .click();
          await page.waitForURL(
            (url) => url.searchParams.get("part") === "messages",
          );
          await page.getByText("Default 7 days before").waitFor();
          await page.goBack();
          await method.waitFor();
          await page.goForward();
          await page.getByText("Default 7 days before").waitFor();
          await page.goBack();
          await method.waitFor();
        }
        // The rank menu, then the page with no members, while loading and when the read fails.
        const rank = page.getByRole("button", {
          name: "Change rank: Nadia Okafor",
        });
        await rank.click();
        await page.getByRole("menuitem", { name: "Use roles" }).waitFor();
        await screenshot("team-members-menu");
        // While the menu is open the trigger can move outside the viewport.
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "200%";
        });
        await page.waitForFunction(() => {
          const menu = document
            .querySelector(".row-menu-popup")
            ?.getBoundingClientRect();
          return (
            menu &&
            menu.left >= 0 &&
            menu.right <= innerWidth &&
            menu.top >= 0 &&
            menu.bottom <= innerHeight &&
            document.documentElement.scrollWidth <= innerWidth
          );
        });
        await page.keyboard.press("Escape");
        await rank.and(page.locator(":focus-visible")).waitFor();
        assert.ok(
          await rank.evaluate((button) => {
            const { left, top, width, height } = button.getBoundingClientRect();
            return button.contains(
              document.elementFromPoint(left + width / 2, top + height / 2),
            );
          }),
          "Escape returns focus to the visible rank button",
        );
        await page.evaluate(() => {
          document.documentElement.style.removeProperty("font-size");
        });
        teamState = "empty";
        await page.reload();
        await page.getByText("No members.").waitFor();
        await screenshot("team-state-empty");
        teamState = "loading";
        await Promise.all([
          page.waitForRequest(/\/api\/team\/team\?/),
          page.reload(),
        ]);
        await page.getByRole("main").locator(".pending--page").waitFor();
        await screenshot("team-state-loading");
        teamRelease?.();
        teamState = "error";
        await page.reload();
        await page.getByRole("alert").waitFor({ timeout: 15000 });
        await screenshot("team-state-error");
        teamState = null;
        await page.reload();
        await page.getByRole("list", { name: "Members" }).waitFor();
        // Discipline: the record, then one person's sheet with its actions.
        await page.getByRole("button", { name: "Review", exact: true }).click();
        await page.waitForURL(
          (url) => url.searchParams.get("part") === "discipline",
        );
        const record = page.locator("section.roster-list", {
          has: page.getByRole("heading", { name: "Records", exact: true }),
        });
        await record.waitFor();
        assert.equal(
          await record
            .getByRole("list", { name: "Discipline" })
            .getByRole("listitem")
            .count(),
          2,
        );
        assert.equal(
          await record.getByText("Likely suspension", { exact: true }).count(),
          1,
        );
        assert.equal(
          await record
            .getByRole("list", { name: "Discipline" })
            .getByText("2 games left", { exact: true })
            .count(),
          1,
        );
        await record.scrollIntoViewIfNeeded();
        await screenshot("team-discipline");
        const held = page
          .locator(".discipline-held li")
          .filter({ hasText: "Grace Liu" });
        await held.getByText("League", { exact: true }).waitFor();
        await held.getByText("2 games", { exact: true }).waitFor();
        await held.getByText("Ice Owls", { exact: true }).waitFor();
        await held.getByText("3 games", { exact: true }).waitFor();
        await held.scrollIntoViewIfNeeded();
        await screenshot("team-discipline-league-change");
        const deciding = await written(async () => {
          await held.getByRole("button", { name: "Use league" }).click();
          const confirm = page.getByRole("dialog", {
            name: "Use league for Grace Liu?",
          });
          await confirm.waitFor();
          await screenshot("team-discipline-league-confirm");
          await confirm.getByRole("button", { name: "Use league" }).click();
        });
        assert.equal(deciding.version, "2026-12-10 08:00:00");
        assert.equal(deciding.action, "susp-review");
        assert.equal(deciding.reviewId, "r1");
        assert.equal(deciding.decision, "apply");
        await record.getByRole("button", { name: "Grace Liu" }).click();
        const sheet = page.getByRole("dialog", { name: "Grace Liu" });
        await sheet.getByText("Games served").waitFor();
        await sheet.getByText("Appeal by Dec 14").waitFor();
        await screenshot("team-discipline-sheet");
        await sheet.getByRole("button", { name: "Appeal sent" }).click();
        const appeal = page.getByRole("dialog", {
          name: "Record appeal for Grace Liu?",
        });
        await appeal.getByText("Appeal by Dec 14").waitFor();
        await screenshot("team-discipline-record-appeal");
        const appealed = await written(() =>
          appeal.getByRole("button", { name: "Record", exact: true }).click(),
        );
        await appeal.waitFor({ state: "hidden" });
        assert.equal(appealed.action, "susp-appeal");
        assert.equal(appealed.id, "s1");
        assert.equal(appealed.expectedVersion, 2);
        await sheet.getByRole("button", { name: "Lift" }).click();
        await page
          .getByRole("dialog", { name: "Lift suspension for Grace Liu?" })
          .waitFor();
        await screenshot("team-discipline-lift");
        const lifted = await written(() =>
          page
            .getByRole("dialog", { name: "Lift suspension for Grace Liu?" })
            .getByRole("button", { name: "Lift" })
            .click(),
        );
        assert.equal(lifted.action, "susp-lift");
        assert.equal(lifted.reason, "league");
        await page
          .getByRole("dialog", { name: "Lift suspension for Grace Liu?" })
          .waitFor({ state: "hidden" });
        await sheet.getByRole("button", { name: "Close" }).click();
        await sheet.waitFor({ state: "hidden" });
        await page.getByRole("button", { name: /^Members/ }).click();
        await page.waitForURL((url) => !url.searchParams.has("part"));
        // A member with no rank can be set to any of the three, Player included.
        await page
          .getByRole("button", { name: "Change rank: Tess Wu" })
          .click();
        await page.getByRole("menuitem").first().waitFor();
        assert.deepEqual(await page.getByRole("menuitem").allTextContents(), [
          "Captain",
          "Alternate",
          "Player",
        ]);
        await page.keyboard.press("Escape");
        await page
          .getByRole("button", { name: "Change rank: Grace Liu" })
          .click();
        const rankSet = await written(() =>
          page.getByRole("menuitem", { name: "Captain" }).click(),
        );
        assert.equal(rankSet.action, "rank-set");
        assert.equal(rankSet.personId, "p4");
        assert.equal(rankSet.rank, "captain");
        await page
          .getByRole("button", { name: "Change rank: Nadia Okafor" })
          .click();
        const rankUse = await written(() =>
          page.getByRole("menuitem", { name: "Use roles" }).click(),
        );
        assert.equal(rankUse.action, "rank-clear");
        await page
          .getByRole("button", { name: "Change rank: Ivan Petrov" })
          .click();
        const rankClear = await written(() =>
          page.getByRole("menuitem", { name: "Clear rank" }).click(),
        );
        assert.equal(rankClear.personId, "p7");
        await page.getByRole("button", { name: "Team actions" }).click();
        await screenshot("team-actions");
        await page.getByRole("menuitem", { name: "History" }).click();
        await page.getByRole("list", { name: "History" }).waitFor();
        await screenshot("team-history");
        await page.keyboard.press("Escape");
        await page
          .getByRole("button", { name: "Team actions" })
          .and(page.locator(":focus"))
          .waitFor();
        if (device === "phone")
          await checkRulings({
            page,
            origin,
            guildId,
            team,
            disciplineFixture,
            clubClock,
            screenshot,
          });
        teamsOn = false;
        await page.goto(`${origin}/teams?guild=${guildId}`);
        await page.getByRole("list", { name: "Teams" }).waitFor();
      }
      await screenshot(path);
    }
    // Players: matched, suggested, conflict, unlinked and empty.
    teamsOn = true;
    await page.goto(`${origin}/players?guild=${guildId}`);
    await page.getByRole("heading", { name: "Players", exact: true }).waitFor();
    const players = page.getByRole("table", { name: "Players", exact: true });
    const playerRows = players.locator("tbody > tr");
    await players.waitFor();
    const teamChips = page.getByRole("group", { name: "Show" });
    for (const [to, id] of [
      [/^Blue Team/, "blue"],
      [/^All/, null],
    ]) {
      await teamChips.getByRole("button", { name: to }).click();
      await page.waitForURL((url) => url.searchParams.get("team") === id);
      await players.waitFor();
    }
    // A number plate doubles with the text and must stay inside its own cell.
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    assert.ok(
      await players.locator("tbody .ui-plate").evaluateAll(
        (plates) =>
          plates.length > 0 &&
          plates.every((plate) => {
            const cell = plate.parentElement.getBoundingClientRect();
            const disc = plate.getBoundingClientRect();
            return disc.left >= cell.left - 1 && disc.right <= cell.right + 1;
          }),
      ),
      `${device}: a jersey overlaps another column at double text size`,
    );
    await page.evaluate(() => {
      document.documentElement.style.removeProperty("font-size");
    });
    assert.equal(await playerRows.count(), playersFixture.players.length);
    assert.equal(
      await players.getByText("Conflict", { exact: true }).count(),
      3,
    );
    const reviewRows = playersFixture.players.filter(
      (row) => row.status === "review",
    );
    assert.equal(
      await players.getByText(/^(Suggested link|Claimed)$/).count(),
      reviewRows.length,
    );
    assert.equal(await players.getByText("Review", { exact: true }).count(), 0);
    assert.ok(reviewRows.length > 0);
    const reviewChip = teamChips.getByRole("button", { name: /^Review/ });
    await reviewChip.click();
    await page.waitForFunction(
      (count) =>
        document.querySelectorAll('table[aria-label="Players"] tbody > tr')
          .length === count,
      reviewRows.length,
    );
    assert.equal(await playerRows.count(), reviewRows.length);
    await reviewChip.click();
    await playerRows.nth(playersFixture.players.length - 1).waitFor();
    assert.equal(
      await players.getByText("Suspended", { exact: true }).count(),
      1,
    );
    await screenshot("players");
    const selectPlayers = page.getByRole("checkbox", {
      name: "Select all",
    });
    await selectPlayers.focus();
    await page.keyboard.press("Space");
    for (const action of ["Confirm", "Dismiss", "Ignore"])
      await page.getByRole("button", { name: action, exact: true }).waitFor();
    await page.getByRole("button", { name: "Clear selection" }).click();
    const playerSearch = page.getByRole("searchbox", {
      name: "Find a player",
    });
    // Beside the list, the add form is not left without asking about what was typed.
    if (device === "desktop") {
      await page.getByRole("button", { name: "Add player" }).first().click();
      const typed = page.getByRole("textbox", { name: "Name" });
      await typed.fill("Kept Name");
      await page.getByRole("button", { name: "Review 2 matches" }).click();
      const asked = page.getByRole("dialog", { name: "Discard changes?" });
      await asked.waitFor();
      await asked.getByRole("button", { name: "Cancel" }).click();
      await asked.waitFor({ state: "detached" });
      assert.equal(await typed.inputValue(), "Kept Name");
      await players
        .getByRole("button", { name: "Jane Doe", exact: true })
        .click();
      await asked.getByRole("button", { name: "Discard", exact: true }).click();
      await typed.waitFor({ state: "detached" });
      await page.getByRole("button", { name: "Close" }).click();
    }
    await playerSearch.fill("#17");
    assert.equal(await playerRows.count(), 1);
    assert.equal(await selectPlayers.isChecked(), false);
    await players
      .getByRole("button", { name: "Jane Doe", exact: true })
      .waitFor();
    await playerSearch.fill("No matching player");
    await page.getByRole("button", { name: "Clear filters" }).click();
    assert.equal(await playerRows.count(), playersFixture.players.length);
    await page.getByRole("button", { name: "Review 2 matches" }).click();
    // A task is a sheet where the list takes the width, and stands at the side of a desktop.
    const task = (name) =>
      page.getByRole(device === "desktop" ? "region" : "dialog", { name });
    const acceptDialog = task("Confirm 2 matches?");
    await acceptDialog.getByText("All teams", { exact: true }).waitFor();
    const matches = acceptDialog.getByRole("list", { name: "Matches" });
    // Team and evidence stand on one line under each name.
    assert.equal(
      await matches.getByText(/^Blue Team · Kraken Blue\. Same /).count(),
      2,
    );
    for (const row of reviewMatches) {
      await matches.getByText(row.name, { exact: true }).waitFor();
    }
    await matches.getByText("Claimed", { exact: true }).first().waitFor();
    await screenshot("players-confirm");
    const confirmed = await written(() =>
      acceptDialog
        .getByRole("button", { name: "Confirm 2", exact: true })
        .click(),
    );
    assert.equal(confirmed.action, "player-confirm-strong");
    assert.equal(confirmed.expectedMatches, "r1");
    await acceptDialog.waitFor({ state: "detached" });
    assert.equal(await page.getByRole("dialog").count(), 0);
    // Join two records: the menu, the other record, which one stays, then the confirm with real numbers.
    const joinable = playersFixture.players.filter((row) => row.personId);
    const first = joinable.find((row) => !row.discord);
    const second =
      joinable.find((row) => row !== first && !row.discord) ??
      joinable.find((row) => row !== first);
    const label = (row) => `${row.name} #${row.number}`;
    await players
      .getByRole("checkbox", { name: `Select ${first.name}`, exact: true })
      .check();
    await page
      .getByRole("button", { name: "Join with another record", exact: true })
      .click();
    const joinSheet = page.getByRole("dialog", {
      name: "Join with another record",
    });
    await joinSheet.waitFor();
    await joinSheet.getByRole("combobox").click();
    await page
      .getByRole("option", { name: new RegExp(`^${second.name}`) })
      .click();
    await joinSheet.getByRole("radio").nth(1).check();
    // A failed preview must never permit an unreviewed join.
    await page.route(
      "**/api/team/players/join?*",
      (route) =>
        route.fulfill({
          status: 503,
          json: { error: "Couldn’t check records." },
        }),
      { times: 1 },
    );
    await joinSheet
      .getByRole("button", { name: "Review join", exact: true })
      .click();
    const joinDialog = page.getByRole("dialog", {
      name: `Join ${label(first)} into ${label(second)}?`,
    });
    await joinDialog.getByText("Couldn’t check records.").waitFor();
    assert.equal(
      await joinDialog
        .getByRole("button", { name: "Join", exact: true })
        .isDisabled(),
      true,
    );
    await joinDialog
      .getByRole("button", { name: "Try again", exact: true })
      .click();
    await joinDialog
      .getByText("This cannot be undone.", { exact: true })
      .waitFor();
    assert.deepEqual(
      await joinDialog
        .locator("dl > div")
        .evaluateAll((pairs) =>
          pairs.map((pair) => [
            pair.querySelector("dt").textContent,
            pair.querySelector("dd").textContent,
          ]),
        ),
      [
        ...(second.discord ? [["Discord account", label(second)]] : []),
        ["Teams", "1"],
        ["Answers", "5"],
        ["Game records", "3"],
        ["Suspensions", "1"],
        ["Lineup spots", "2"],
        ["League link", "Moves"],
        ["Phone number", "Moves"],
      ],
    );
    await joinDialog
      .getByText(
        `1 record for a game both have: ${label(second)}'s stays, except a served suspension game or an accepted sub request.`,
      )
      .waitFor();
    await screenshot("players-join");
    if (device === "desktop") {
      await page.setViewportSize({ width: 1440, height: 900 });
      await screenshot("players-join-1440");
      await page.setViewportSize({ width, height });
    }
    const joined = await written(() =>
      joinDialog.getByRole("button", { name: "Join", exact: true }).click(),
    );
    assert.equal(joined.action, "player-join");
    assert.equal(joined.keepId, second.personId);
    assert.equal(joined.dropId, first.personId);
    assert.equal(joined.expectedJoin.keep.personId, second.personId);
    assert.equal(joined.expectedJoin.drop.personId, first.personId);
    assert.deepEqual(joined.expectedJoin.moved, {
      teams: 1,
      answers: 5,
      replaced: 1,
      stats: 3,
      penalties: 0,
      suspensions: 1,
      phone: true,
      leagueLink: true,
      lineupSpots: 2,
    });
    await page.getByRole("dialog").first().waitFor({ state: "detached" });
    // Import positions: choose the file, read the preview, import.
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page
      .getByRole("menuitem", { name: "Import positions", exact: true })
      .click();
    const importDialog = task("Import positions");
    await importDialog.waitFor();
    assert.equal(
      await importDialog.getByRole("button", { name: "Import" }).isDisabled(),
      true,
    );
    await screenshot("players-import");
    const signups = {
      name: "signups.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "Name,Center,Wing,Defense,Goalie\nJane Doe,1,2,3,4\n",
      ),
    };
    const positionFile = importDialog.locator('input[type="file"]');
    await positionFile.setInputFiles(signups);
    await importDialog
      .getByRole("button", { name: "Import 3", exact: true })
      .waitFor();
    await positionFile.setInputFiles({
      ...signups,
      buffer: Buffer.alloc(150001),
    });
    await importDialog.getByText(/file is too large/).waitFor();
    assert.equal(
      await importDialog.getByRole("button", { name: "Import" }).isDisabled(),
      true,
    );
    assert.equal(
      await importDialog.getByRole("button", { name: "Import 3" }).count(),
      0,
    );
    await positionFile.setInputFiles(signups);
    await importDialog
      .getByRole("button", { name: "Import 3", exact: true })
      .waitFor();
    await importDialog.getByText("Jordan Pike").waitFor();
    await screenshot("players-import-preview");
    const imported = await written(() =>
      importDialog.getByRole("button", { name: "Import" }).click(),
    );
    await importDialog.waitFor({ state: "detached" });
    assert.equal(imported.action, "positions-import");
    assert.equal(imported.dryRun, false);
    for (const [name, shot] of [
      ["Theodore Brandt", "players-suggested"],
      ["Mika Rowan", "players-conflict"],
      ["Jane Doe", "players-matched"],
      ["Sam Ilves", "players-unlinked"],
    ]) {
      await players.getByRole("button", { name }).first().click();
      await page.getByRole("dialog").waitFor();
      if (name === "Jane Doe") {
        // Either side of midnight on the server, still the same Pacific date.
        const player = page.getByRole("dialog");
        await player.getByText(/Jan 1(?:,| at) 11:30\sPM EST/).waitFor();
        await player.getByText(/Jan 2(?:,| at) 12:30\sAM EST/).waitFor();
      }
      await screenshot(shot);
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
    }
    // Link account on a league-only player: the Merge profiles choice, then Unlink.
    await players.getByRole("button", { name: "Jamie Holt" }).first().click();
    const sheet = page.getByRole("dialog", { name: "Jamie Holt" });
    await sheet.waitFor();
    await sheet.getByRole("combobox", { name: "Link account" }).click();
    await page.getByRole("option", { name: "Jamie H", exact: true }).click();
    const mergeDialog = page.getByRole("dialog", { name: "Merge profiles" });
    await mergeDialog.waitFor();
    assert.equal(await mergeDialog.locator("fieldset").count(), 2);
    assert.equal(
      await mergeDialog
        .getByRole("radio", { name: "Jamie H", exact: true })
        .isChecked(),
      true,
    );
    assert.equal(
      await mergeDialog
        .getByRole("radio", { name: "Red Team", exact: true })
        .isChecked(),
      true,
    );
    await mergeDialog
      .getByRole("radio", { name: "Jamie Holt", exact: true })
      .check();
    await screenshot("players-merge");
    const merged = await written(() =>
      mergeDialog.getByRole("button", { name: "Merge", exact: true }).click(),
    );
    assert.deepEqual(merged, {
      ...merged,
      action: "player-merge",
      personId: "px",
      discordId: "100000000000000407",
      fields: { name: "player", team: "account" },
    });
    await mergeDialog.waitFor({ state: "detached" });
    await sheet.waitFor({ state: "detached" });
    await page.locator(".toast").waitFor();
    await assertToastClear(page, `${device} players toast`);
    await screenshot("players-toast");
    await players.getByRole("button", { name: "Jamie Holt" }).first().click();
    await sheet.waitFor();
    await sheet.getByText("Merged", { exact: true }).waitFor();
    assert.equal(
      await sheet.getByRole("combobox", { name: "Link account" }).count(),
      0,
    );
    await screenshot("players-merged");
    await sheet
      .getByRole("button", { name: "Undo merge", exact: true })
      .click();
    const unlinkDialog = page.getByRole("dialog", {
      name: "Undo merge with Jamie H?",
    });
    await unlinkDialog
      .getByText("Jamie H gets back their own answers and lineup spots.")
      .waitFor();
    await screenshot("players-account-unlink");
    const unlinked = await written(() =>
      unlinkDialog
        .getByRole("button", { name: "Undo merge", exact: true })
        .click(),
    );
    assert.deepEqual(unlinked, {
      ...unlinked,
      action: "player-account-unlink",
      discordId: "100000000000000407",
    });
    await unlinkDialog.waitFor({ state: "detached" });
    await sheet.waitFor({ state: "detached" });
    await players.getByRole("button", { name: "Jamie Holt" }).first().click();
    await sheet.getByRole("combobox", { name: "Link account" }).waitFor();
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    // Add player: the field errors, Add anyway, the saved row, then Remove from team with its confirmation.
    handAdded = [];
    const janes = await players
      .getByRole("button", { name: "Jane Doe" })
      .count();
    await page.getByRole("button", { name: "Add player", exact: true }).click();
    const addDialog = task("Add player");
    await addDialog.waitFor();
    await screenshot("players-add");
    assert.equal(
      await addDialog
        .getByRole("button", { name: "Add player", exact: true })
        .isDisabled(),
      true,
    );
    await addDialog
      .getByRole("group", { name: "Team" })
      .getByRole("radio", { name: "Blue Team", exact: true })
      .click();
    await written(() =>
      addDialog
        .getByRole("button", { name: "Add player", exact: true })
        .click(),
    );
    await addDialog.getByText("Enter a name.", { exact: true }).waitFor();
    await addDialog
      .getByLabel("Name", { exact: true })
      .and(page.locator(":focus"))
      .waitFor();
    await screenshot("players-add-name-error");
    await addDialog.getByLabel("Name", { exact: true }).fill("Bea Marsh");
    await addDialog.getByLabel("Number", { exact: true }).fill("12");
    await written(() =>
      addDialog
        .getByRole("button", { name: "Add player", exact: true })
        .click(),
    );
    await addDialog.getByText("Cara Lind has number 12.").waitFor();
    await addDialog
      .getByLabel("Number", { exact: true })
      .and(page.locator(":focus"))
      .waitFor();
    await screenshot("players-add-jersey-error");
    await addDialog.getByLabel("Number", { exact: true }).fill("");
    await addDialog.getByLabel("Name", { exact: true }).fill("Jane Doe");
    await written(() =>
      addDialog
        .getByRole("button", { name: "Add player", exact: true })
        .click(),
    );
    await addDialog.getByText("Jane Doe is already on the team.").waitFor();
    await screenshot("players-add-anyway");
    const overridePlayer = addDialog.getByRole("button", {
      name: "Add anyway",
      exact: true,
    });
    await addDialog.getByLabel("Number", { exact: true }).fill("19");
    assert.equal(await overridePlayer.count(), 0);
    const checkedPlayer = await written(() =>
      addDialog.getByLabel("Number", { exact: true }).press("Enter"),
    );
    assert.equal(checkedPlayer.confirm, false);
    assert.equal(checkedPlayer.jersey, "19");
    await overridePlayer.waitFor();
    const anyway = await written(() =>
      addDialog
        .getByRole("button", { name: "Add anyway", exact: true })
        .click(),
    );
    assert.equal(anyway.confirm, true);
    await addDialog.waitFor({ state: "detached" });
    await players
      .getByRole("button", { name: "Jane Doe", exact: true })
      .last()
      .waitFor();
    await screenshot("players-added");
    await players
      .getByRole("button", { name: "Jane Doe", exact: true })
      .last()
      .click();
    const handSheet = page.getByRole("dialog", { name: "Jane Doe" });
    await handSheet.waitFor();
    await handSheet
      .getByRole("button", { name: "Remove from team", exact: true })
      .click();
    const removeDialog = page.getByRole("dialog", {
      name: "Remove Jane Doe from the team?",
    });
    await removeDialog.waitFor();
    await screenshot("players-remove-confirm");
    const removed = await written(() =>
      removeDialog
        .getByRole("button", { name: "Remove from team", exact: true })
        .click(),
    );
    assert.equal(removed.action, "player-remove");
    await removeDialog.waitFor({ state: "detached" });
    await players
      .getByRole("button", { name: "Jane Doe" })
      .nth(janes)
      .waitFor({ state: "detached" });
    await screenshot("players-removed");
    // Link account on a league-only row asks first, naming the link it replaces.
    await players.getByRole("button", { name: "Sam Ilves" }).first().click();
    const leagueSheet = page.getByRole("dialog", { name: "Sam Ilves" });
    await leagueSheet.waitFor();
    const writesBefore = writes.length;
    await leagueSheet.getByRole("combobox", { name: "Link account" }).click();
    await page.getByRole("option", { name: "Rae Holm", exact: true }).click();
    const linkDialog = page.getByRole("dialog", {
      name: "Link Rae Holm to Sam Ilves?",
    });
    await linkDialog.getByText("Replaces Rae Holm.").waitFor();
    assert.equal(writes.length, writesBefore);
    await screenshot("players-link-confirm");
    await linkDialog.getByRole("button", { name: "Cancel" }).click();
    await linkDialog.waitFor({ state: "detached" });
    assert.equal(writes.length, writesBefore);
    await leagueSheet.getByRole("combobox", { name: "Link account" }).click();
    await page.getByRole("option", { name: "Rae Holm", exact: true }).click();
    const relink = await written(() =>
      linkDialog.getByRole("button", { name: "Link", exact: true }).click(),
    );
    assert.equal(relink.action, "player-link");
    assert.equal(relink.move, true);
    assert.deepEqual(relink.expectedCandidates, ["pq"]);
    assert.equal(relink.items[0].personId, "pm");
    assert.equal(relink.expectedLink.holderId, null);
    assert.ok(relink.expectedLink.previous.endsWith(":990009"));
    await leagueSheet.waitFor({ state: "detached" });
    if (device === "phone")
      await checkPlayerDecisions({
        page,
        origin,
        guildId,
        playersFixture,
        reviewMatches,
        screenshot,
      });
    playersEmpty = true;
    await page.reload();
    await page.getByText("No players", { exact: true }).waitFor();
    assert.equal(
      await page.getByRole("button", { name: /^Review \d/ }).count(),
      0,
    );
    await screenshot("players-empty");
    // League page: healthy, failed, fetching stopped, changes to review, refusals.
    await checkLeagueControls({
      page,
      origin,
      guildId,
      leagueBase,
      heldRow,
      screenshot,
    });
    leagueState = leagueStates.healthy;
    await page.goto(`${origin}/league?guild=${guildId}`);
    await page.getByRole("heading", { name: "League", exact: true }).waitFor();
    await page.getByRole("list", { name: "Teams" }).waitFor();
    assert.equal(await currentDestination(page), "League sync");
    assert.equal(await page.locator(".badge").count(), 0);
    // Columns with nothing in them are left out; the budget shows only near its limit.
    assert.equal(
      await page.getByRole("columnheader", { name: "Problem" }).count(),
      0,
    );
    assert.equal(await page.getByText("41 of 150").count(), 0);
    // One Update all for the page; each row keeps its own Update now in a menu.
    assert.equal(
      await page.getByRole("button", { name: "Update all" }).count(),
      1,
    );
    assert.equal(
      await page.getByRole("button", { name: "Update now" }).count(),
      0,
    );
    const updateItem = async (which) => {
      await page
        .getByRole("button", { name: /^Actions for / })
        [which]()
        .click();
      return page.getByRole("menuitem", { name: "Update now" });
    };
    assert.equal(await (await updateItem("first")).isEnabled(), true);
    await page.keyboard.press("Escape");
    // The nav shows League only to a manager.
    assert.equal(
      (await officeDestinations(page)).includes("League sync"),
      true,
    );
    await screenshot("league");
    await page
      .getByRole("button", { name: /^Actions for / })
      .first()
      .click();
    await page.getByRole("menuitem", { name: "Update now" }).waitFor();
    await screenshot("league-menu");
    await page.keyboard.press("Escape");
    // A source without schedules has no update action even beside one with schedules.
    leagueState = {
      ...leagueBase,
      teams: [leagueBase.teams[0], { ...leagueBase.teams[1], canSync: false }],
    };
    await page.goto(`${origin}/league?guild=${guildId}`);
    await page
      .getByRole("button", { name: "Actions for Blue Team", exact: true })
      .click();
    await page.getByRole("menuitem", { name: "Upload file" }).waitFor();
    assert.equal(
      await page.getByRole("menuitem", { name: "Update now" }).count(),
      0,
    );
    await page.keyboard.press("Escape");
    leagueState = leagueStates.healthy;
    // Loading, no league connected, and a failed read.
    let release = () => {};
    leagueHold = new Promise((resolve) => {
      release = resolve;
    });
    await page.goto(`${origin}/league?guild=${guildId}`);
    await page.getByRole("status").filter({ hasText: "Loading" }).waitFor();
    await screenshot("league-loading");
    release();
    leagueHold = null;
    leagueState = leagueStates.unlinked;
    await page.goto(`${origin}/league?guild=${guildId}`);
    await page.getByText("No team is linked to Kraken Hockey League").waitFor();
    await screenshot("league-empty");
    leagueState = "error";
    await page.goto(`${origin}/league?guild=${guildId}`);
    await page.getByRole("button", { name: "Try again" }).waitFor();
    await screenshot("league-error");
    leagueState = leagueStates.healthy;
    await page.goto(`${origin}/league?guild=${guildId}`);
    await page.getByRole("list", { name: "Teams" }).waitFor();
    // The page speaks in tasks: no fetcher words, no run log, no quota.
    const leagueText = await page.locator("main").textContent();
    assert.doesNotMatch(
      leagueText,
      /Fetch|Runs|Last sync|Sync now|requests today/,
    );
    assert.equal((await page.getByText(/(^|· )Updated /).count()) > 0, true);
    // Sync Now shows the cooldown refusal as it is.
    writeError = { error: "Synced at 7:10 AM. Try again after 7:25 AM." };
    await (await updateItem("first")).click();
    await page.getByText("Try again after 7:25 AM.").first().waitFor();
    await screenshot("league-cooldown");
    // A team on cooldown keeps its label and looks disabled.
    leagueState = leagueStates.cooling;
    await page.goto(`${origin}/league?guild=${guildId}`);
    await page.getByRole("list", { name: "Teams" }).waitFor();
    assert.equal(await (await updateItem("first")).isDisabled(), true);
    await page.keyboard.press("Escape");
    assert.equal(await (await updateItem("last")).isEnabled(), true);
    await page.keyboard.press("Escape");
    // The device is an hour ahead. Resuming after the server's wait reopens the same action.
    await page.evaluate(() => {
      const advanced = Date.now() + 901000;
      Date.now = () => advanced;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    assert.equal(await (await updateItem("first")).isEnabled(), true);
    await page.keyboard.press("Escape");
    leagueState = leagueStates.paused;
    await page.goto(`${origin}/league?guild=${guildId}`);
    await page
      .getByText(
        "League updates are paused until tomorrow. Upload the schedule to add games now.",
        {
          exact: true,
        },
      )
      .waitFor();
    assert.equal(await page.getByText(/requests today/).count(), 0);
    assert.equal(
      await page.getByRole("button", { name: "Update all" }).isDisabled(),
      true,
    );
    assert.equal(await (await updateItem("first")).isDisabled(), true);
    await page.keyboard.press("Escape");
    await screenshot("league-budget");
    leagueState = leagueStates.failed;
    await page.goto(`${origin}/league?guild=${guildId}`);
    await page.getByText("Update failed", { exact: true }).first().waitFor();
    assert.equal((await page.getByText(/^Retrying \d/).count()) > 0, true);
    await screenshot("league-failed");
    leagueState = leagueStates.stopped;
    await page.goto(`${origin}/league?guild=${guildId}`);
    await page
      .getByText(
        "Couldn’t read the league site. Upload the schedule instead.",
        { exact: true },
      )
      .waitFor();
    await page
      .getByText(
        "The league site doesn’t allow reading game pages. Upload the schedule instead.",
        { exact: true },
      )
      .waitFor();
    await screenshot("league-stopped");
    leagueState = leagueStates.review;
    await page.goto(`${origin}/league?guild=${guildId}`);
    const leagueTab = (name) =>
      page
        .getByRole("group", { name: "League", exact: true })
        .getByRole("button", { name, exact: true });
    await leagueTab("Review").focus();
    assert.match(await leagueTab("Review").textContent(), /Review7/);
    await page.keyboard.press("Enter");
    const reviews = page.getByRole("list", {
      name: "Changes to review",
      exact: true,
    });
    await reviews.waitFor();
    assert.equal(
      await reviews.getByRole("listitem").count(),
      leagueState.held.length,
    );
    assert.equal(new URL(page.url()).searchParams.get("part"), "review");
    await screenshot("league-review");
    const decision = page.locator(".league-decision, .league-decision-sheet");
    const chooseChange = async (index) => {
      const row = reviews.getByRole("listitem").nth(index);
      await row.getByRole("link").click();
      await page.waitForURL(
        (url) => url.searchParams.get("change") === leagueState.held[index].id,
      );
      await decision.waitFor();
    };
    // The write reaches the mock before its response, the new list and the
    // sheet's Back navigation. Exercise all three before leaving the page.
    const waitForReviewList = async (id) => {
      await page.waitForURL(
        (url) =>
          url.pathname === "/league" &&
          url.searchParams.get("part") === "review" &&
          !url.searchParams.has("change"),
      );
      await reviews.waitFor();
      await reviews
        .locator(`a[href$="change=${id}"], a[href*="change=${id}&"]`)
        .waitFor({ state: "detached" });
    };
    const leaveChange = async () => {
      if (await page.locator(".league-decision-sheet").isVisible()) {
        await page.keyboard.press("Escape");
        await decision.waitFor({ state: "hidden" });
      }
    };
    const decideButton = (name) =>
      decision.getByRole("button", { name, exact: true });
    const beforeReview = writes.length;
    for (const [index, ours, league] of [
      [0, "6:00 PM", "5:30 PM"],
      [1, "9:00 PM", "8:30 PM"],
      [2, "Scheduled", "Postponed"],
      [3, "Lost 2–3", "Won 3–2"],
    ]) {
      await chooseChange(index);
      assert.deepEqual(
        (await decision.locator("dd").allTextContents()).map((value) =>
          value.replaceAll("\u00a0", " "),
        ),
        [ours, league],
      );
      assert.match(
        await decideButton("Use league").getAttribute("class"),
        /button--primary/,
      );
      if (index === 0) {
        assert.match(
          await decision.locator("dd").first().textContent(),
          /\u00a0/,
        );
        await screenshot("league-time");
      }
      await leaveChange();
    }
    for (const [index, action, title] of [
      [4, "Cancel game", "Cancel Ice Owls vs Wolves?"],
      [6, "Remove from team", "Remove Marco Ruiz from Ice Owls?"],
    ]) {
      await chooseChange(index);
      assert.match(
        await decideButton(action).getAttribute("class"),
        /button--danger/,
      );
      await decideButton(action).click();
      const confirm = page.getByRole("dialog", { name: title, exact: true });
      await confirm.waitFor();
      await screenshot(index === 4 ? "league-cancel" : "league-remove");
      await confirm
        .getByRole("button", { name: "Cancel", exact: true })
        .click();
      await confirm.waitFor({ state: "hidden" });
      await decision.waitFor();
      await leaveChange();
    }
    assert.equal(writes.length, beforeReview);
    await chooseChange(5);
    await decideButton("Merge").click();
    const mergeGame = page.getByRole("dialog", {
      name: "Merge Ice Owls vs Wolves?",
    });
    await mergeGame.waitFor();
    const mergeButton = mergeGame.getByRole("button", {
      name: "Merge",
      exact: true,
    });
    assert.equal(await mergeButton.isDisabled(), true);
    await mergeGame.getByRole("combobox", { name: "Game to merge" }).click();
    const mergeOptions = page.getByRole("option", { name: /Wolves/ });
    await mergeOptions.last().waitFor();
    assert.equal(await mergeOptions.count(), 2);
    await mergeOptions.last().click();
    await screenshot("league-merge");
    const mergedGame = await written(() => mergeButton.click());
    assert.deepEqual(
      [
        mergedGame.action,
        mergedGame.id,
        mergedGame.decision,
        mergedGame.target,
      ],
      ["league-decide", "r4", "apply", "g2"],
    );
    await mergeGame.waitFor({ state: "hidden" });
    await waitForReviewList("r4");
    // Upload: the segmented control is the Type, the file is the File.
    await page
      .getByRole("button", { name: "More actions", exact: true })
      .click();
    await page
      .getByRole("menuitem", { name: "Sync history", exact: true })
      .waitFor();
    await page.getByRole("menuitem", { name: "Upload", exact: true }).click();
    const uploadDialog = page.getByRole("dialog", { name: "Upload" });
    await uploadDialog.getByRole("group", { name: "Type" }).waitFor();
    await screenshot("league-upload");
    // A team with no league link can be chosen.
    await uploadDialog.getByRole("combobox", { name: "Team" }).click();
    await page.getByRole("option", { name: "New Team" }).click();
    // Rows that were skipped stay on screen, each with its reason.
    uploadResult = {
      summary: "1 game added, 2 games not added",
      warnings: [
        "Sun, Mar 10, 2:30 AM vs Night Ferns: That time doesn't exist or happens twice. Add it by hand.",
        "Sun, Nov 3, 1:30 AM vs Pine Hawks: That time doesn't exist or happens twice. Add it by hand.",
      ],
      moves: [
        "Wed, Jan 9, 7:00 PM vs Night Ferns moves to Wed, Jan 9, 8:00 PM vs Night Ferns",
      ],
      pending: [{ gameId: "g1", from: 1, to: 2 }],
    };
    await uploadDialog.locator('input[type="file"]').setInputFiles({
      name: "schedule.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("date,time,rink,opponent,home\n"),
    });
    await uploadDialog.getByRole("button", { name: "Upload" }).click();
    await uploadDialog.getByText("1 game added, 2 games not added").waitFor();
    assert.equal(
      await uploadDialog
        .getByRole("list", { name: "Rows to check" })
        .locator("li")
        .count(),
      3,
    );
    await uploadDialog
      .getByText("Sun, Nov 3, 1:30 AM vs Pine Hawks: That time doesn't exist")
      .waitFor();
    await uploadDialog.getByRole("button", { name: "Move 1 game" }).waitFor();
    await uploadDialog.getByRole("link", { name: "Open games" }).waitFor();
    await screenshot("league-upload-rows");
    const firstUpload = uploads.at(-1);
    assert.equal(firstUpload.teamId, "t-new");
    assert.equal(firstUpload.confirmMoves, undefined);
    const previewed = uploadResult.pending;
    uploadResult = { summary: "1 game moved." };
    await uploadDialog
      .getByRole("button", { name: "Move 1 game", exact: true })
      .click();
    await uploadDialog.waitFor({ state: "hidden" });
    const moveUpload = uploads.at(-1);
    assert.deepEqual(moveUpload.confirmMoves, previewed);
    assert.equal(moveUpload.text, firstUpload.text);
    assert.notEqual(moveUpload.requestId, firstUpload.requestId);
    uploadResult = {};
    await chooseChange(0);
    const decided = await written(() => decideButton("Use league").click());
    assert.deepEqual(
      [decided.action, decided.id, decided.decision],
      ["league-decide", "r1", "apply"],
    );
    await waitForReviewList("r1");
    const setupRowOf = (name) =>
      page
        .getByRole("list", { name: "Teams" })
        .locator("li")
        .filter({ hasText: name });
    // A found season: the League page links to its Season page.
    leagueState = {
      ...leagueStates.healthy,
      newSeason: { id: "78", name: "Spring 2030", key: seasonState.key },
    };
    await page.goto(`${origin}/league?guild=${guildId}`);
    await page.getByRole("link", { name: "Set up season" }).waitFor();
    await screenshot("league-setup-season");
    await leagueTab("Seasons").click();
    const seasonsList = page.getByRole("list", { name: "Seasons" });
    await seasonsList.waitFor();
    await seasonsList
      .getByRole("listitem")
      .filter({ hasText: "Spring 2030" })
      .getByRole("link", { name: "Set up season" })
      .waitFor();
    assert.equal(
      await page.getByText("Spring 2030", { exact: true }).count(),
      1,
    );
    await screenshot("league-new-season");
    await page.getByRole("link", { name: "Set up season" }).click();
    await page
      .getByRole("heading", { name: "Spring 2030", exact: true })
      .waitFor();
    assert.equal(await currentDestination(page), "League sync");
    assert.equal(
      await page
        .getByRole("checkbox", { name: "Start next season automatically" })
        .count(),
      0,
    );
    assert.equal(
      await page.getByText("Not linked", { exact: true }).count(),
      1,
    );
    await page.getByRole("list", { name: "Schedule" }).waitFor();
    // A missing team shows one badge and Link; a linked team shows neither.
    const missingRow = setupRowOf("Purple Team");
    await missingRow.getByText("Not in season", { exact: true }).waitFor();
    await missingRow.getByRole("link", { name: "Link", exact: true }).waitFor();
    assert.equal(await missingRow.getByText("None").count(), 0);
    assert.equal(
      await setupRowOf("Red Team").getByText("Not linked").count(),
      0,
    );
    // Setup and schedule are separate lists: link state in the first, overlaps in the second.
    const setupRows = page.getByRole("list", { name: "Teams" }).locator("li");
    assert.equal(await setupRows.count(), 3);
    assert.equal(
      await page
        .getByRole("list", { name: "Teams" })
        .getByText("overlap")
        .count(),
      0,
    );
    await page
      .getByRole("list", { name: "Schedule" })
      .getByText("2 overlaps", { exact: true })
      .waitFor();
    await screenshot("season-not-started");
    await page
      .getByRole("button", { name: "More actions", exact: true })
      .click();
    await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
    await page.getByRole("dialog", { name: "Rename season" }).waitFor();
    await page.keyboard.press("Escape");
    await page
      .getByRole("dialog", { name: "Rename season" })
      .waitFor({ state: "hidden" });
    const seasonRules = page.getByRole("combobox", {
      name: "Rules",
      exact: true,
    });
    await seasonRules.click();
    await page.getByRole("option", { name: "No rules", exact: true }).waitFor();
    assert.equal(
      await page.getByRole("option", { name: "No rules", exact: true }).count(),
      1,
    );
    const chosenRules = await written(() =>
      page
        .getByRole("option", {
          name: seasonState.rules.options[0].name,
          exact: true,
        })
        .click(),
    );
    assert.deepEqual(
      [chosenRules.action, chosenRules.season, chosenRules.setId],
      ["season-rules", seasonState.key, seasonState.rules.options[0].id],
    );
    const seasonLinked = await written(() =>
      page.getByRole("button", { name: "Accept 1 match" }).click(),
    );
    assert.deepEqual(
      [seasonLinked.action, seasonLinked.season],
      ["season-link", seasonState.key],
    );
    await page
      .getByRole("button", { name: "Start season", exact: true })
      .click();
    const startDialog = page.getByRole("dialog", {
      name: "Start Spring 2030?",
    });
    await startDialog.getByText("26 games · 2 teams").waitFor();
    await startDialog.getByText("26 posts in 2 channels").waitFor();
    await startDialog.getByText("Winter 2030", { exact: true }).waitFor();
    await startDialog.getByText("7 games left", { exact: true }).waitFor();
    await screenshot("season-start");
    const seasonStarted = await written(() =>
      startDialog.getByRole("button", { name: "Start season" }).click(),
    );
    await startDialog.waitFor({ state: "hidden" });
    assert.deepEqual(
      [seasonStarted.action, seasonStarted.season],
      ["season-start", seasonState.key],
    );
    seasonState = seasonStates.running;
    await page.reload();
    await page.getByRole("list", { name: "Teams" }).waitFor();
    await page.mouse.move(0, 0);
    await page
      .locator(".toast")
      .first()
      .waitFor({ state: "hidden", timeout: 15000 });
    await page
      .getByRole("button", { name: "More actions", exact: true })
      .click();
    await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
    const rename = page.getByRole("dialog", { name: "Rename season" });
    await screenshot("season-rename");
    await rename.getByLabel("Name").fill("Spring league");
    const seasonRenamed = await written(() =>
      rename.getByRole("button", { name: "Save" }).click(),
    );
    await rename.waitFor({ state: "hidden" });
    assert.deepEqual(
      [seasonRenamed.action, seasonRenamed.season, seasonRenamed.name],
      ["season-name", seasonState.key, "Spring league"],
    );
    assert.equal(
      await page.getByRole("button", { name: "Start season" }).count(),
      0,
    );
    assert.equal(
      await page.getByRole("columnheader", { name: "Problem" }).count(),
      0,
    );
    assert.equal(await page.locator("main .badge").count(), 1);
    await screenshot("season-running");
    seasonState = seasonStates.archived;
    await page.goto(`${origin}/league/seasons/77?guild=${guildId}`);
    await page.getByText("Ended", { exact: true }).waitFor();
    assert.equal(
      await page.getByRole("button", { name: "Start season" }).count(),
      0,
    );
    await screenshot("season-archived");
    // Loading, no teams, and a failed read.
    let seasonRelease = () => {};
    seasonHold = new Promise((resolve) => {
      seasonRelease = resolve;
    });
    await page.goto(`${origin}/league/seasons/78?guild=${guildId}`);
    await page.getByRole("status").filter({ hasText: "Loading" }).waitFor();
    await screenshot("season-loading");
    seasonRelease();
    seasonHold = null;
    seasonState = {
      ...seasonStates.open,
      teams: [],
      schedule: [],
      firstGameAt: null,
      lastGameAt: null,
      start: { ...seasonStates.open.start, games: 0 },
    };
    await page.goto(`${origin}/league/seasons/78?guild=${guildId}`);
    await page.getByText("No teams linked to this season.").waitFor();
    assert.ok(
      await page
        .getByRole("button", { name: "Start season", exact: true })
        .isDisabled(),
    );
    await screenshot("season-empty");
    seasonState = "error";
    await page.goto(`${origin}/league/seasons/78?guild=${guildId}`);
    await page.getByRole("button", { name: "Try again" }).waitFor();
    await screenshot("season-error");
    seasonState = seasonStates.open;
    await page.goto(`${origin}/league/seasons/78?guild=${guildId}`);
    await page.getByRole("list", { name: "Teams" }).waitFor();
    await page.getByRole("link", { name: "Link", exact: true }).focus();
    await screenshot("season-focus");
    // A playoff season with two players short: marking one exempt takes the row away.
    const mia = playoffPlayer("p-mia", "Mia Stone", "7", 5, true);
    const noor = playoffPlayer("p-noor", "Noor Vale", "12", 3, true);
    const ready = playoffPlayer("p-ada", "Ada Fox", "4", 9, false);
    seasonState = playoffSeason([mia, noor, ready]);
    await page.goto(`${origin}/league/seasons/78?guild=${guildId}`);
    const shortList = page.getByRole("list", {
      name: "Playoff minimum",
    });
    await shortList.waitFor();
    assert.equal(await shortList.locator("li").count(), 2);
    await shortList.getByText("5 of 8 games", { exact: true }).waitFor();
    await screenshot("season-playoff");
    seasonState = playoffSeason([
      { ...mia, exempt: "", short: null },
      noor,
      ready,
    ]);
    await shortList
      .locator("li", { hasText: "Mia Stone" })
      .getByRole("button", { name: "Mark exempt" })
      .click();
    const exemptDialog = page.getByRole("dialog", {
      name: "Mark Mia Stone exempt?",
    });
    await screenshot("season-playoff-exempt");
    const exempted = await written(() =>
      exemptDialog.getByRole("button", { name: "Mark exempt" }).click(),
    );
    assert.deepEqual(
      [exempted.action, exempted.teamId, exempted.personId],
      ["season-exempt", "t-blue", "p-mia"],
    );
    await exemptDialog.waitFor({ state: "hidden" });
    // The exempt player moves to the end of the same list, with a badge and the way back.
    const miaRow = shortList.locator("li", { hasText: "Mia Stone" });
    await miaRow.getByText("Exempt", { exact: true }).waitFor();
    assert.equal(await shortList.locator("li").count(), 2);
    assert.equal(
      await shortList
        .locator("li")
        .last()
        .textContent()
        .then((t) => t.includes("Mia Stone")),
      true,
    );
    await screenshot("season-playoff-exempted");
    seasonState = playoffSeason([mia, noor, ready]);
    const unexempted = await written(() =>
      miaRow.getByRole("button", { name: "Remove exemption" }).click(),
    );
    assert.deepEqual(
      [unexempted.action, unexempted.teamId, unexempted.personId],
      ["season-unexempt", "t-blue", "p-mia"],
    );
    await shortList
      .locator("li", { hasText: "Mia Stone" })
      .getByRole("button", { name: "Mark exempt" })
      .waitFor();
    assert.equal(
      await shortList.getByText("Exempt", { exact: true }).count(),
      0,
    );
    // Changing the season type of a season with games asks first.
    await page.getByRole("combobox", { name: "Season type" }).click();
    await page.getByRole("option", { name: "Summer" }).click();
    const typeDialog = page.getByRole("dialog", { name: "Change to Summer?" });
    await typeDialog.getByText("Who counts as short will change.").waitFor();
    await screenshot("season-playoff-type");
    await typeDialog.getByRole("button", { name: "Cancel" }).click();
    await typeDialog.waitFor({ state: "hidden" });
    seasonState = playoffSeason([
      { ...mia, exempt: "", short: null },
      { ...noor, exempt: "", short: null },
      ready,
    ]);
    await page.reload();
    await shortList.waitFor();
    // Both exempt players are listed with the badge and the way back; the player who has the games is not.
    assert.equal(await shortList.locator("li").count(), 2);
    assert.equal(
      await shortList.getByText("Exempt", { exact: true }).count(),
      2,
    );
    assert.equal(
      await shortList.locator("li", { hasText: "Ada Fox" }).count(),
      0,
    );
    await screenshot("season-playoff-clear");
    seasonState = seasonStates.open;
    leagueState = leagueStates.healthy;
    await checkSeasonChanges({
      page,
      origin,
      guildId,
      screenshot,
      league: leagueBase,
      season: seasonStates.running,
      asAdmin: (allowed) => {
        operator = allowed;
        managerSettings = !allowed;
      },
    });
    // An operator who is not a manager has no Team pages in the navigation.
    teamsManager = false;
    await page.goto(`${origin}/profile?guild=${guildId}`);
    await page
      .getByRole("region", { name: "My profile", exact: true })
      .waitFor();
    for (const name of ["Games", "League sync"])
      assert.equal((await officeDestinations(page)).includes(name), false);
    // Someone who cannot open Players does not see it in navigation.
    teamsManager = true;
    playersNav = false;
    await page.goto(`${origin}/games?guild=${guildId}`);
    await page
      .getByRole("heading", { name: "Games", exact: true, level: 1 })
      .waitFor();
    assert.equal((await officeDestinations(page)).includes("Players"), false);
    playersNav = true;
    // No team has a league source: League is out of the menu, its path opens Teams, and the roster statuses are gone.
    leagueOffered = false;
    await page.goto(`${origin}/games?guild=${guildId}`);
    await page
      .getByRole("heading", { name: "Games", exact: true, level: 1 })
      .waitFor();
    assert.equal(
      (await officeDestinations(page)).includes("League sync"),
      false,
    );
    await page.goto(`${origin}/league?guild=${guildId}`);
    await page.waitForURL((url) => url.pathname === "/teams", {
      timeout: 10000,
    });
    await page.getByRole("heading", { name: "Teams", exact: true }).waitFor();
    await screenshot("no-source-teams");
    await page.goto(`${origin}/players?guild=${guildId}`);
    await page.getByRole("heading", { name: "Players", exact: true }).waitFor();
    await page.getByRole("button", { name: "Status", exact: true }).click();
    await page.getByRole("menuitem", { name: /^Suspended/ }).waitFor();
    assert.equal(
      await page.getByRole("menuitem", { name: /^Not on league/ }).count(),
      0,
    );
    await page.keyboard.press("Escape");
    leagueOffered = true;
    leagueState = leagueStates.unlinked;
    await page.goto(`${origin}/league?guild=${guildId}`);
    await page
      .getByText("No team is linked to Kraken Hockey League", { exact: true })
      .waitFor();
    await page
      .getByRole("link", { name: "Link a team", exact: true })
      .waitFor();
    assert.equal(
      await page.getByRole("button", { name: "Update all" }).count(),
      0,
    );
    await screenshot("league-source-unlinked");
    teamsManager = true;
    leagueState = leagueStates.healthy;
    // Every place of the office is listed in its group, at every width.
    {
      const listed = async () => {
        const places = await openOffice(page);
        const groups = [];
        for (const section of await places
          .locator("section[data-group]")
          .all()) {
          const fold = section.locator("button[aria-expanded=false]");
          if (await fold.count()) await fold.click();
          const links = section.getByRole("link");
          for (const link of await links.all()) {
            assert.equal(await link.isVisible(), true);
            assert.ok(await link.getAttribute("href"));
          }
          await assertTapTargets(links);
          groups.push([
            (
              await section.locator(".shell-everything__title").textContent()
            ).trim(),
            await links.locator(".shell-everything__name").allTextContents(),
          ]);
        }
        await screenshot(`navigation-places${teamsOn ? "" : "-teams-off"}`);
        await closeOfficeMenu(places);
        return groups;
      };
      await page.goto(`${origin}/games?guild=${guildId}`);
      await page
        .getByRole("heading", { name: "Games", exact: true, level: 1 })
        .waitFor();
      // The phone's bar has its own places; wider, the side list is the whole of it.
      const bar = page.locator(".shell-bar");
      if (await bar.isVisible())
        assert.deepEqual(
          await bar
            .locator(".shell-bar__place > span:not(.shell-bar__sign, .sr-only)")
            .allTextContents(),
          ["Next", "Players", "Everything"],
        );
      assert.equal(await currentDestination(page), "Games");
      assert.deepEqual(await listed(), [
        [
          "Games",
          ["This week", "Games", "League sync", "Sync history", "Rules"],
        ],
        ["Team", ["Players", "People", "Teams", "Roles"]],
        [
          "Sharpening",
          [
            "Sessions",
            "Hollows",
            "Requests",
            "Labels",
            "Reports",
            "Bookings",
            "Equipment",
            "Offers",
          ],
        ],
        ["Ice Times", ["Area and rinks", "Weekly posts"]],
        [
          "Settings",
          [
            "Messages",
            "Channels",
            "Session posts",
            "Team defaults",
            "League and rinks",
            "Rulebooks",
            "Settings",
            "Time zone",
          ],
        ],
      ]);
      // Each team is a place under Teams, once the office has the team list.
      await page.goto(`${origin}/players?guild=${guildId}`);
      await page
        .getByRole("heading", { name: "Players", exact: true })
        .waitFor();
      assert.equal(await currentDestination(page), "Players");
      assert.deepEqual((await listed())[1], [
        "Team",
        [
          "Players",
          "People",
          "Teams",
          ...playersFixture.teams.map(({ name }) => name),
          "Roles",
        ],
      ]);
      // The settings links also stand inside their own page, under its headings.
      await page.goto(`${origin}/settings?guild=${guildId}`);
      for (const [heading, links] of [
        ["Server", ["Roles", "Channels", "Time zone"]],
        [
          "Teams",
          ["League and rinks", "Rulebooks", "Team defaults", "Messages"],
        ],
        ["Sharpening", ["Bookings", "Session posts", "Equipment", "Offers"]],
        ["Ice times", ["Area and rinks", "Weekly posts"]],
      ]) {
        const list = page.getByRole("list", { name: heading, exact: true });
        await list.waitFor();
        assert.deepEqual(
          await list
            .getByRole("link")
            .evaluateAll((nodes) =>
              nodes.map((node) => node.getAttribute("aria-label")),
            ),
          links,
        );
      }
      teamsOn = false;
      await page.goto(`${origin}/dashboard?guild=${guildId}`);
      await page.getByRole("list", { name: "Totals" }).waitFor();
      assert.equal(await currentDestination(page), "This week");
      const other = await officeDestinations(page);
      assert.ok(!other.includes("Games"));
      assert.ok(!other.includes("Teams"));
      assert.ok(
        playersFixture.teams.every(({ name }) => !other.includes(name)),
      );
      assert.ok(!other.includes("Offers"));
      assert.ok(other.includes("People"));
      await listed();
      teamsOn = true;
    }
    // Games, the game page, Add game, team Messages and the settings panels.
    await checkGameRights({ page, origin, guildId, gameDetail, screenshot });
    await checkGameDates({
      page,
      origin,
      guildId,
      team,
      team2,
      gameRow,
      screenshot,
    });
    await page.goto(`${origin}/games?guild=${guildId}`);
    await page
      .getByRole("heading", { name: "Games", exact: true, level: 1 })
      .waitFor();
    await page
      .getByRole("list", { name: /^[A-Z][a-z]+ \d{4}$/ })
      .first()
      .waitFor();
    assert.equal(await currentDestination(page), "Games");
    // A missing logo shows the Crest's initial plate.
    assert.equal((await page.locator(".list-row .crest").count()) > 0, true);
    assert.equal(await page.locator(".list-row--next").count(), 1);
    assert.equal(await page.getByText("Postponed", { exact: true }).count(), 1);
    assert.equal(
      await page.getByText("Post failed", { exact: true }).count(),
      1,
    );
    assert.equal(await page.getByText("Held", { exact: true }).count(), 1);
    assert.equal(
      await page.getByText("No channel", { exact: true }).count(),
      1,
    );
    assert.equal(
      (await page.locator(".list-row__meta", { hasText: team.name }).count()) >
        0,
      true,
    );
    assert.equal(await page.locator(".games-schedule").count(), 1);
    assert.equal(
      await page.locator(".games-schedule .nr-day").count(),
      await page.locator(".games-schedule .list-row").count(),
    );
    assert.equal(await page.evaluate(() => window.scrollY), 0);
    await screenshot("games");
    await page.getByRole("combobox", { name: "Team", exact: true }).click();
    await page.getByRole("option", { name: team.name }).click();
    assert.equal(
      await page.locator(".list-row__meta", { hasText: team.name }).count(),
      0,
    );
    assert.equal(await page.locator(".list-row--next").count(), 1);
    const upcomingButton = page.getByRole("button", {
      name: "Upcoming",
      exact: true,
    });
    const pastButton = page.getByRole("button", { name: "Past", exact: true });
    assert.equal(await upcomingButton.getAttribute("aria-pressed"), "true");
    await pastButton.click();
    assert.equal(await pastButton.getAttribute("aria-pressed"), "true");
    assert.equal(await upcomingButton.getAttribute("aria-pressed"), "false");
    assert.equal(await page.locator(".list-row--next").count(), 0);
    // A scrimmage says so once; it is not also "Unofficial".
    assert.equal(
      await page.getByText("Unofficial", { exact: true }).count(),
      0,
    );
    assert.equal((await page.getByText("Scrimmage").count()) > 0, true);
    assert.equal((await page.getByText("Wolves").count()) > 0, true);
    await upcomingButton.click();
    assert.equal(await page.locator(".list-row--next").count(), 1);
    await page
      .getByRole("searchbox", { name: "Opponent or rink" })
      .fill("orcas");
    assert.equal(await page.locator(".list-row").count(), 1);
    await screenshot("games-filtered");
    await page.getByRole("searchbox", { name: "Opponent or rink" }).fill("zzz");
    await page.getByText("No games.").waitFor();
    assert.equal(
      await page.getByRole("button", { name: "Add game", exact: true }).count(),
      1,
    );
    await screenshot("games-empty");
    await page.getByRole("button", { name: "Clear filters" }).click();
    assert.equal(
      await page
        .getByRole("searchbox", { name: "Opponent or rink" })
        .inputValue(),
      "",
    );
    await page.getByRole("combobox", { name: "Team", exact: true }).click();
    await page.getByRole("option", { name: team.name }).click();
    await page
      .getByRole("button", { name: "Add game", exact: true })
      .first()
      .click();
    const adding = page.getByRole("dialog", { name: "Add game" });
    await adding.waitFor();
    await adding.getByRole("button", { name: "Game", exact: true }).click();
    await adding.getByLabel("Team name").fill("Wolves");
    await adding.getByRole("button", { name: "Practice", exact: true }).click();
    assert.equal(await adding.getByLabel("Team name").count(), 0);
    await adding.getByRole("button", { name: "Game", exact: true }).click();
    assert.equal(await adding.getByLabel("Team name").inputValue(), "Wolves");
    await adding.getByLabel("Date").fill("2031-03-09");
    await adding.getByLabel("Time").fill("02:30");
    writeError = {
      error: "2:30 AM does not exist on that day.",
      field: "time",
    };
    await adding.getByRole("button", { name: "Add game", exact: true }).click();
    await adding.getByText("2:30 AM does not exist on that day.").waitFor();
    await adding.getByLabel("Date").fill("2031-11-02");
    await adding.getByLabel("Time", { exact: true }).fill("01:30");
    assert.equal(
      await adding.getByText("2:30 AM does not exist on that day.").count(),
      0,
    );
    writeError = {
      error: "That time happens twice on Nov 2. Pick PDT or PST.",
      field: "pick",
    };
    await adding.getByRole("button", { name: "Add game", exact: true }).click();
    // The fold error moves focus to the new field so it can be resolved immediately.
    await adding
      .getByRole("combobox", { name: "Time zone" })
      .and(page.locator(":focus"))
      .waitFor();
    await screenshot("game-add");
    await page.keyboard.press("Enter");
    await page.getByRole("option", { name: /PST \(second\)/ }).click();
    writeError = { error: "A league game is within 3 hours.", field: "force" };
    const nearby = await written(() =>
      adding.getByRole("button", { name: "Add game", exact: true }).click(),
    );
    assert.equal(nearby.pick, "PST");
    assert.equal("force" in nearby, false);
    await adding
      .getByRole("button", { name: "Add anyway", exact: true })
      .waitFor();
    writeError = { error: "A league game is within 3 hours.", field: "force" };
    const implicit = await written(() =>
      adding.getByLabel("Rink").press("Enter"),
    );
    assert.equal("force" in implicit, false);
    const gameAdded = await written(() =>
      adding.getByRole("button", { name: "Add anyway", exact: true }).click(),
    );
    assert.equal(gameAdded.force, true);
    await adding.waitFor({ state: "hidden" });
    assert.equal(gameAdded.action, "game-add");
    assert.equal(gameAdded.pick, "PST");
    assert.equal(gameAdded.opponent, "Wolves");
    assert.equal(gameAdded.kind, "game");
    assert.equal(gameAdded.teamId, team.id);
    await page
      .getByRole("link", { name: /Fog Hawks|\d{1,2}:\d{2}/ })
      .first()
      .waitFor();
    // A league opponent's stored logo sits beside the title; a game without one shows none.
    await page.goto(`${origin}/games/g-last?guild=${guildId}`);
    await page.locator("img.crest[src*='/league-logos/']").waitFor();
    await screenshot("game-opponent-logo");
    // A scrimmage with a score and no league result: Edit result sends the score as the app does.
    // Under the digits: the outcome the digits do not say, and Unofficial only because the shared isUnofficial says so.
    await page
      .locator(".game-hero .sport-detail", { hasText: /^Lost$/ })
      .waitFor();
    await page
      .locator(".game-hero .facts-row")
      .getByText("Unofficial", { exact: true })
      .waitFor();
    assert.equal(await page.getByText("Lost 1–3").count(), 0);
    assert.equal(
      await page.getByRole("heading", { name: "Result" }).count(),
      0,
    );
    await page.getByText("Unofficial", { exact: true }).waitFor();
    assert.equal(await page.getByText(/^(W|L|OT|SO)$/).count(), 0);
    const resulted = await written(async () => {
      await page.getByRole("button", { name: "Edit result" }).click();
      const entering = page.getByRole("dialog");
      await entering.getByLabel("Ice Owls").fill("2");
      await entering.getByLabel("Wolves").fill("1");
      await screenshot("game-result-modal");
      await entering.getByRole("button", { name: "Save", exact: true }).click();
    });
    assert.equal(resulted.action, "result-enter");
    assert.equal(resulted.goalsFor, "2");
    assert.equal(resulted.goalsAgainst, "1");
    // The league's own result lists the MVP and the sheet's goals, with nothing to enter.
    // Closing the dialog is a step back through history, which would cancel a goto begun before it lands.
    await page.waitForFunction(() => !history.state?.layers);
    await page.goto(`${origin}/games/g-old?guild=${guildId}`);
    await page.getByText("MVP Jane Doe", { exact: true }).waitFor();
    await page.getByRole("heading", { name: "Goals", exact: true }).waitFor();
    await page.getByText("1st period 5:12 Jane Doe (Sam Roe)").waitFor();
    await page
      .locator(".game-hero")
      .getByText("Won", { exact: true })
      .waitFor();
    await page.getByRole("img", { name: "2 to 4", exact: true }).waitFor();
    assert.equal(await page.title(), "Fog Hawks vs Ice Owls · Front Office");
    assert.equal(await page.getByText("Won 4–2 in overtime").count(), 0);
    assert.equal(
      await page.getByText("Unofficial", { exact: true }).count(),
      0,
    );
    assert.equal(
      await page.getByRole("button", { name: /result$/i }).count(),
      0,
    );
    await screenshot("game-result");
    await page.goto(`${origin}/games/g-next?guild=${guildId}`);
    await page
      .getByRole("heading", {
        name: "Ice Owls vs Fog Hawks",
        exact: true,
        level: 1,
      })
      .waitFor();
    assert.equal(await page.title(), "Ice Owls vs Fog Hawks · Front Office");
    assert.equal(
      await page
        .getByRole("heading", { name: "Ice Owls vs Fog Hawks", exact: true })
        .count(),
      1,
    );
    const matchup = page.locator("main .game-hero");
    await matchup
      .getByRole("heading", {
        name: "Ice Owls vs Fog Hawks",
        level: 1,
        exact: true,
      })
      .waitFor();
    const heroBox = await matchup.boundingBox();
    // The matchup stands under the header and fills the rest of the width: all of it
    // on a phone, what is beside the places on a wider screen.
    {
      const barBox = await page.getByRole("banner").boundingBox();
      const sideBox = await page
        .getByRole("navigation", { name: "Places" })
        .boundingBox();
      const left = sideBox.width < width ? sideBox.x + sideBox.width : 0;
      assert.ok(Math.abs(heroBox.y - (barBox.y + barBox.height)) < 1);
      assert.ok(Math.abs(heroBox.x - left) < 1);
      assert.ok(
        Math.abs(
          heroBox.x +
            heroBox.width -
            (await page.evaluate(() => document.documentElement.clientWidth)),
        ) < 1,
      );
    }
    await page.locator('[data-tour="office-game-facts"]').waitFor();
    const gameDetails = page.getByRole("group", { name: "Game details" });
    const selectGamePanel = async (name) => {
      if (!(await gameDetails.isVisible())) return;
      const button = gameDetails.getByRole("button", { name, exact: true });
      await button.focus();
      await page.keyboard.press("Enter");
      await button.and(page.locator('[aria-pressed="true"]')).waitFor();
    };
    if (width >= 1024) {
      await page
        .getByRole("link", { name: "1 failed post", exact: true })
        .click();
      await page.waitForURL((url) => url.hash === "#game-posts");
    } else await selectGamePanel("Posts");
    await page.getByRole("link", { name: "Open in Discord" }).waitFor();
    assert.equal(
      await page.locator("img.crest[src*='/league-logos/']").count(),
      0,
    );
    await page.getByText("The channel is missing.").waitFor();
    await page.getByText("Post failed", { exact: true }).waitFor();
    await screenshot("game-posts");
    await selectGamePanel("Who's in");
    // Who's in: counts from the rows, answers in order, an empty group left out, exception badges only.
    const whosIn = page.locator("section.panel", {
      has: page.getByRole("heading", { name: "Who's in", exact: true }),
    });
    await whosIn.waitFor();
    assert.equal(await whosIn.locator(".nr-headcount > li").count(), 5);
    assert.match(
      (await whosIn.locator(".nr-headcount").textContent()) ?? "",
      /In\s*9.*Waitlist\s*2.*Maybe\s*1.*Out\s*1.*No reply\s*2/,
    );
    assert.deepEqual(
      (await whosIn.locator(".game-group > h3").allTextContents()).map((text) =>
        text.replace(/\s*\d+$/, ""),
      ),
      ["In", "Waitlist", "Goalie waitlist", "Maybe", "Out", "No reply"],
    );
    assert.equal(await whosIn.locator(".game-person").count(), 15);
    await whosIn.getByText("Skaters", { exact: false }).first().waitFor();
    assert.equal(await whosIn.locator(".jersey-disc").count(), 15);
    assert.deepEqual(await whosIn.locator(".badge").allTextContents(), [
      "1st",
      "1st",
      "Suspended",
    ]);
    // The lineup by line and pair, with the open place shown.
    await selectGamePanel("Lineup");
    const ice = page.locator(".game-lineup");
    await ice.waitFor();
    const rink = ice.locator(".tactical-rink");
    await rink.locator('[data-place="C"]').getByText("Kim Lee").waitFor();
    assert.equal(await rink.getByRole("button").count(), 0);
    await ice.getByRole("button", { name: "Line 2", exact: true }).click();
    await rink
      .locator('[data-place="RW"][data-open]')
      .getByText("Open", { exact: true })
      .waitFor();
    assert.equal(await rink.locator('[data-place="RD"]').count(), 0);
    await rink.locator('[data-place="G"]').getByText("Vic Hart").waitFor();
    await screenshot("game-line-two");
    await ice.getByRole("button", { name: "Full lineup", exact: true }).click();
    await ice.locator(".game-seat--open").waitFor();
    assert.deepEqual(
      await ice.locator(".game-line:visible > h3").allTextContents(),
      ["Line 1", "Line 2", "Pair 1", "Goalies"],
    );
    assert.equal(await ice.locator(".game-seat--open").count(), 1);
    assert.equal(await ice.locator(".jersey-disc--gap").count(), 1);
    await screenshot("game-lineup-full");
    // Phone and tablet keep every area a single tap away. Wide screens
    // place the lineup and posts in a second column alongside attendance.
    if (width >= 1024) {
      assert.equal(await gameDetails.isVisible(), false);
      const boxes = await Promise.all(
        ["Who's in", "Lineup", "Posts"].map((name) =>
          page.getByRole("heading", { name, exact: true }).boundingBox(),
        ),
      );
      assert.ok(
        Math.abs(boxes[0].y - boxes[1].y) < 4 &&
          boxes[0].x < boxes[1].x &&
          boxes[1].y < boxes[2].y,
      );
    } else {
      assert.deepEqual(
        await gameDetails
          .getByRole("button")
          .evaluateAll((buttons) =>
            buttons.map((button) => button.getAttribute("aria-label")),
          ),
        ["Who's in", "Lineup", "Posts"],
      );
      assert.equal(
        await page.locator(".game-panels .panel:visible").count(),
        1,
      );
      assert.equal(new URL(page.url()).searchParams.get("part"), "lineup");
      assert.equal(new URL(page.url()).searchParams.get("line"), "all");
      await page.goBack();
      await rink.locator('[data-place="RW"][data-open]').waitFor();
      assert.equal(new URL(page.url()).searchParams.get("line"), "2");
      await page.goBack();
      await rink.locator('[data-place="C"]').getByText("Kim Lee").waitFor();
      await page.goBack();
      await whosIn.waitFor();
      await page.goForward();
      await rink.locator('[data-place="C"]').getByText("Kim Lee").waitFor();
      await page.goForward();
      await rink.locator('[data-place="RW"][data-open]').waitFor();
      await page.goForward();
      await ice.locator(".game-seat--open").waitFor();
    }
    if (device === "phone") {
      // A private matchup leaves the browser tab on navigation or lost access.
      await (await officeLink(page, "Games")).click();
      // The list of places has its own "Games" heading; the page's is level 1.
      await page
        .getByRole("heading", { name: "Games", exact: true, level: 1 })
        .waitFor();
      assert.equal(await page.title(), "Games · Front Office");
      await page.goBack();
      await matchup.waitFor();
      assert.equal(await page.title(), "Ice Owls vs Fog Hawks · Front Office");
      await page.route(
        "**/api/profile?*",
        (route) =>
          route.fulfill({
            status: 403,
            json: { error: "This server is unavailable." },
          }),
        { times: 1 },
      );
      await page.evaluate(() =>
        window.dispatchEvent(new Event("visibilitychange")),
      );
      await page.getByRole("heading", { name: "Access required" }).waitFor();
      assert.equal(await matchup.count(), 0);
      assert.equal(await page.title(), "Access required · Sharpen");
      await page
        .getByRole("button", { name: "Try again" })
        .and(page.locator(":focus"))
        .waitFor();
      await page.keyboard.press("Enter");
      await matchup.waitFor();
      assert.equal(await page.title(), "Ice Owls vs Fog Hawks · Front Office");
    }
    // A tab reopened at puck drop refreshes its result permission before showing the action.
    const drop = {
      ...gameDetail("g-next"),
      now: nowSeconds - 3600,
      starts_at: nowSeconds - 2700,
      timeZone: "America/Los_Angeles",
      csrf: "fixture-csrf",
      guildId,
    };
    assert.equal(drop.mayEnterResult, false);
    // The device is already past puck drop but the server still has 15 minutes to go.
    await page.route(
      "**/api/team/game?*",
      (route) => route.fulfill({ json: drop }),
      { times: 1 },
    );
    await page.reload();
    await page.locator(".game-hero__top").waitFor();
    assert.notEqual(
      await page.locator(".game-hero__top").textContent(),
      "In progress",
    );
    assert.equal(
      await page
        .getByRole("button", { name: "Enter result", exact: true })
        .count(),
      0,
    );
    const grantAtDrop = (route) =>
      route.fulfill({
        json: {
          ...drop,
          now: drop.starts_at,
          mayEnterResult: true,
          timeZone: "America/Los_Angeles",
          csrf: "fixture-csrf",
          guildId,
        },
      });
    await page.route("**/api/team/game?*", grantAtDrop);
    await page.evaluate((elapsed) => {
      const advanced = Date.now() + elapsed * 1000;
      Date.now = () => advanced;
      document.dispatchEvent(new Event("visibilitychange"));
    }, drop.starts_at - drop.now);
    await page
      .locator(".game-hero__top", { hasText: /^In progress$/ })
      .waitFor();
    await page
      .getByRole("button", { name: "Enter result", exact: true })
      .waitFor();
    await page.unroute("**/api/team/game?*", grantAtDrop);
    // Nobody has answered. Only the No reply group has players.
    await page.goto(`${origin}/games/g-held?guild=${guildId}`);
    await page.getByRole("heading", { name: /^No reply 15$/ }).waitFor();
    assert.equal(await page.locator(".game-group").count(), 1);
    assert.equal(await page.locator(".game-lineup").count(), 0);
    await selectGamePanel("Lineup");
    await page.getByText("No lineup yet.").waitFor();
    await page.goto(`${origin}/games/g-next?guild=${guildId}`);
    // The rink and the locker room are separate facts under the crests.
    const rinkFact = page.locator(".facts-row__item", {
      hasText: /^Home · Kraken Iceplex, Rink 2$/,
    });
    const rinkGuide = rinkFact.getByRole("link", {
      name: "Rink guide, Kraken Iceplex, Rink 2",
    });
    await rinkGuide.waitFor();
    const rinkUrl = new URL(await rinkGuide.getAttribute("href"), origin);
    assert.equal(rinkUrl.pathname, "/rinks/iceplex");
    assert.equal(rinkUrl.search, "?sheet=2");
    assert.equal(rinkUrl.hash, "");
    await page
      .locator(".facts-row__item", { hasText: /^Locker room 5$/ })
      .waitFor();
    await screenshot("game");
    await selectGamePanel("Posts");
    const postRetried = await written(() =>
      page.getByRole("button", { name: "Try again", exact: true }).click(),
    );
    await page.getByText("Retrying.").waitFor();
    await assertToastClear(page, `${device} game toast`);
    await screenshot("game-toast");
    assert.equal(postRetried.action, "post-retry");
    assert.equal(postRetried.key, "game-day");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const editing = page.getByRole("dialog");
    await editing.getByLabel("Rink").fill("Rink 4");
    await screenshot("game-edit");
    const gameEdited = await written(() =>
      editing.getByRole("button", { name: "Save", exact: true }).click(),
    );
    await editing.waitFor({ state: "hidden" });
    assert.equal(gameEdited.action, "game-edit");
    assert.equal(gameEdited.id, "g-next");
    assert.equal(gameEdited.rink, "Rink 4");
    assert.equal("date" in gameEdited, false);
    await page
      .getByRole("button", { name: "Game actions", exact: true })
      .click();
    await page
      .getByRole("menuitem", { name: "Cancel game", exact: true })
      .click();
    const cancelling = page.getByRole("dialog", {
      name: "Cancel Ice Owls vs Fog Hawks?",
    });
    await cancelling.waitFor();
    await screenshot("game-cancel");
    const gameCancelled = await written(() =>
      cancelling.getByRole("button", { name: "Cancel game" }).click(),
    );
    await cancelling.waitFor({ state: "hidden" });
    assert.equal(gameCancelled.action, "game-cancel");
    await page.goto(`${origin}/games/g-cancelled?guild=${guildId}`);
    // The header names a cancelled game once. Its old time is struck, the stale sheet hidden.
    await page.locator(".game-hero__top", { hasText: /^Cancelled$/ }).waitFor();
    assert.equal(await page.getByText("Cancelled", { exact: true }).count(), 1);
    await page.locator(".game-hero s time").waitFor();
    assert.equal(await page.getByText("MVP Jane Doe").count(), 0);
    assert.equal(
      await page.getByRole("heading", { name: "Goals", exact: true }).count(),
      0,
    );
    await page.goto(`${origin}/games?guild=${guildId}`);
    // One label and one tone per state: Cancelled is neutral, Post failed is an error.
    assert.match(
      (await page
        .locator(".badge", { hasText: /^Cancelled$/ })
        .getAttribute("class")) ?? "",
      /badge--neutral/,
    );
    assert.match(
      (await page
        .locator(".badge", { hasText: /^Post failed$/ })
        .getAttribute("class")) ?? "",
      /badge--error/,
    );
    await page.goto(`${origin}/games/g-cancelled?guild=${guildId}`);
    await page
      .getByRole("button", { name: "Restore game", exact: true })
      .click();
    const restoring = page.getByRole("dialog", {
      name: "Restore Ice Owls vs Wolves?",
    });
    await restoring.waitFor();
    await screenshot("game-restore");
    const gameRestored = await written(() =>
      restoring.getByRole("button", { name: "Restore game" }).click(),
    );
    await restoring.waitFor({ state: "hidden" });
    assert.equal(gameRestored.action, "game-restore");
    // A postponed game is restored, never cancelled or edited.
    await page.goto(`${origin}/games/g-postponed?guild=${guildId}`);
    await page.getByText("Postponed", { exact: true }).waitFor();
    for (const name of ["Cancel game", "Edit"])
      assert.equal(
        await page.getByRole("button", { name, exact: true }).count(),
        0,
      );
    await screenshot("game-postponed");
    await page
      .getByRole("button", { name: "Restore game", exact: true })
      .click();
    const unpostponing = page.getByRole("dialog", {
      name: "Restore Ice Owls vs Wolves?",
    });
    await unpostponing.waitFor();
    await unpostponing.getByRole("button", { name: "Keep postponed" }).click();
    await unpostponing.waitFor({ state: "hidden" });
    // A moved game says where it was.
    await page.goto(`${origin}/games/g-moved?guild=${guildId}`);
    await page.getByText(/^Moved from \w{3} \w{3} \d+, 7:00\sPM$/).waitFor();
    assert.equal(await page.getByText("Postponed").count(), 0);
    await screenshot("game-moved");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const editMoved = page.getByRole("dialog");
    await editMoved.getByLabel("Opponent", { exact: true }).fill("Ravens");
    await screenshot("game-edit-moved");
    const renamed = await written(() =>
      editMoved.getByRole("button", { name: "Save", exact: true }).click(),
    );
    await editMoved.waitFor({ state: "hidden" });
    assert.equal(renamed.action, "game-edit");
    assert.equal(renamed.opponent, "Ravens");
    await page.goto(`${origin}/games/g-channel?guild=${guildId}`);
    await page
      .getByRole("heading", { name: "Ice Owls practice", exact: true })
      .waitFor();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByRole("button", { name: "Delete game" }).click();
    await page.getByRole("dialog", { name: "Delete this game?" }).waitFor();
    await screenshot("game-delete");
    await page.keyboard.press("Escape");
    const deleteOpener = page.getByRole("button", {
      name: "Delete game",
      exact: true,
    });
    await deleteOpener.and(page.locator(":focus")).waitFor();
    await page.keyboard.press("Enter");
    const gameDeleted = await written(() =>
      page
        .getByRole("dialog", { name: "Delete this game?" })
        .getByRole("button", { name: "Delete game" })
        .click(),
    );
    await page
      .getByRole("heading", { name: "Games", exact: true, level: 1 })
      .waitFor();
    assert.equal(gameDeleted.action, "game-delete");
    await page.goto(
      `${origin}/teams/${team.id}?guild=${guildId}&part=messages`,
    );
    const messagesPanel = page.locator("section.panel", {
      has: page.getByRole("heading", { name: "Messages", exact: true }),
    });
    await messagesPanel.getByText("Default 7 days before").waitFor();
    const nextGameLink = messagesPanel.getByRole("link", {
      name: /vs Fog Hawks/,
    });
    await nextGameLink.scrollIntoViewIfNeeded();
    await assertTouchLink(nextGameLink);
    await screenshot("team-messages");
    await messagesPanel
      .getByRole("button", { name: "Edit", exact: true })
      .click();
    const messages = page.getByRole("dialog", { name: "Messages · Ice Owls" });
    await messages.waitFor();
    await messages
      .getByRole("combobox", { name: "Players get the Who's in card" })
      .click();
    await page.getByRole("option", { name: "3 days before" }).click();
    await screenshot("team-messages-edit");
    const teamSettings = await written(() =>
      messages.getByRole("button", { name: "Save", exact: true }).click(),
    );
    await messages.waitFor({ state: "hidden" });
    assert.equal(teamSettings.action, "settings-team");
    assert.deepEqual(teamSettings.patch, { open_days: 3 });
    await page.getByRole("button", { name: "Use defaults" }).click();
    const resetMessages = page.getByRole("dialog", {
      name: "Use defaults for Ice Owls?",
    });
    await resetMessages.waitFor();
    await screenshot("team-messages-reset");
    const usedDefaults = await written(() =>
      resetMessages.getByRole("button", { name: "Use defaults" }).click(),
    );
    assert.equal(usedDefaults.useDefaults, true);
    await page.waitForFunction(() => !history.state?.layers);
    await page.goto(`${origin}/settings/offers?guild=${guildId}`);
    await page.getByRole("heading", { name: "Offers", exact: true }).waitFor();
    await screenshot("settings-offers");
    // Friday and Sunday are relative to this run, independent of the appeal date.
    clubClock.now = nowSeconds;
    await page.goto(`${origin}/events/${sunday}?guild=${guildId}`);
    await page.getByText("Offers: 3 sent, 1 reserved, 1 open").waitFor();
    await screenshot("event-offers");
    teamsOn = false;
    inventory.push(previousBatch, extraLabel);
    await page.goto(`${origin}/labels?guild=${guildId}`);
    await page.getByRole("heading", { name: "Labels", exact: true }).waitFor();
    await page.evaluate(() => {
      window.printedJobs = [];
      window.print = () => {
        window.printedJobs.push(
          Array.from(
            document.querySelectorAll(".print-sheet img"),
            (image) => image.alt,
          ),
        );
      };
    });
    await page
      .getByRole("button", { name: "Create batch", exact: true })
      .click();
    const create = page.getByRole("dialog", {
      name: "Create label batch",
      exact: true,
    });
    await create
      .getByRole("spinbutton", { name: "Labels", exact: true })
      .fill("3");
    await assertLayerFits(create, "Create batch");
    await create
      .getByRole("button", { name: "Create batch", exact: true })
      .click()
      .catch(async (error) => {
        console.error(await page.locator("body").textContent());
        throw error;
      });
    await page.waitForURL((url) => url.searchParams.get("batch") === "batch");
    const codeLink = (code) =>
      page.getByRole("link", { name: code, exact: true });
    await codeLink(extraLabel.code).click();
    const extraEditor = page.getByRole("dialog", {
      name: `Label ${extraLabel.code}`,
      exact: true,
    });
    await extraEditor.getByRole("button", { name: "Label actions" }).click();
    await page.getByRole("menuitem", { name: "Revoke code" }).click();
    const revokeLabel = page.getByRole("dialog", {
      name: "Revoke label code?",
    });
    const reviewedRevoke = labelRevision(extraLabel);
    const revocation = await written(() =>
      revokeLabel.getByRole("button", { name: "Revoke code" }).click(),
    );
    assert.equal(revocation.code, extraLabel.code);
    assert.equal(revocation.expectedLabelRevision, reviewedRevoke);
    await page.getByText("Revoked", { exact: true }).waitFor();
    await screenshot("labels");
    await page.getByRole("combobox", { name: "Status", exact: true }).click();
    await page.getByRole("option", { name: "Assigned", exact: true }).click();
    const labelSearch = page.getByPlaceholder("Code or player");
    await labelSearch.fill("Alex");
    await page.waitForURL(
      (url) =>
        url.searchParams.get("q") === "Alex" &&
        url.searchParams.get("state") === "assigned",
    );
    await codeLink(labels[0].code).waitFor();
    assert.equal(await codeLink(labels[1].code).count(), 0);
    // The chosen batch also has an unassigned label and a revoked one.
    await page
      .getByRole("button", { name: "Print batch", exact: true })
      .click();
    await page.waitForFunction(() => window.printedJobs.length === 1);
    assert.deepEqual(
      await page.evaluate(() => window.printedJobs[0]),
      labels.map((l) => `Skate label ${l.code}`),
    );
    assert.equal(await page.locator(".print-sheet img").count(), 2);
    const source = await page
      .locator(".print-sheet img")
      .first()
      .getAttribute("src");
    const svg = decodeURIComponent(source.slice(source.indexOf(",") + 1));
    const rendered = new Resvg(svg, {
      fitTo: { mode: "height", value: 188 },
    }).render();
    assert.equal(
      jsQR(
        new Uint8ClampedArray(rendered.pixels),
        rendered.width,
        rendered.height,
      )?.data,
      `HTTPS://SHARPEN.HERE/S/${labels[0].code}`,
    );
    await page.emulateMedia({ media: "print" });
    const bounds = await page.locator(".print-sheet img").first().boundingBox();
    assert.equal(Math.round(bounds.width), 120);
    assert.equal(Math.round(bounds.height), 120);
    await page.emulateMedia({ media: "screen" });
    await page.getByRole("combobox", { name: "Status", exact: true }).click();
    await page.getByRole("option", { name: "All labels", exact: true }).click();
    await labelSearch.clear();
    await codeLink(labels[1].code).click();
    const editor = page.getByRole("dialog", {
      name: `Label ${labels[1].code}`,
      exact: true,
    });
    await editor
      .getByRole("searchbox", { name: "Player", exact: true })
      .fill("87");
    await editor.getByRole("button", { name: /Alex Skater/ }).click();
    await editor.getByLabel("Name", { exact: true }).fill("Right skate");
    const printOneButton = editor.getByRole("button", {
      name: "Print label",
      exact: true,
    });
    assert.equal(await printOneButton.count(), 0);
    assert.equal(
      await editor.getByRole("button", { name: "Download SVG" }).count(),
      0,
    );
    assert.equal(
      await editor.getByRole("img", { name: "Skate label preview" }).count(),
      0,
    );
    const assigned = await written(() =>
      editor.getByRole("button", { name: "Save", exact: true }).click(),
    );
    await page
      .getByRole("status")
      .filter({ hasText: "Label assigned." })
      .waitFor();
    assert.equal(assigned.action, "label-assign");
    assert.equal(assigned.expectedProfileId, null);
    assert.equal(assigned.expectedLabelRevision, labelRevision(labels[1]));
    await editor.getByLabel("Design", { exact: true }).selectOption("team");
    await editor.getByRole("img", { name: "Skate label preview" }).waitFor();
    await assertLayerFits(editor, "Label editor");
    await editor
      .locator(".label-preview[aria-busy=false] img:not([data-stale])")
      .waitFor();
    await screenshot("label-design");
    const [labelDownload] = await Promise.all([
      page.waitForEvent("download"),
      editor.getByRole("button", { name: "Download SVG" }).click(),
    ]);
    assert.equal(
      labelDownload.suggestedFilename(),
      `sharpen-${labels[1].code}.svg`,
    );
    assert.equal(await labelDownload.failure(), null);
    const labelCopyInput = editor.getByLabel("Copies", { exact: true });
    await labelCopyInput.fill("21");
    await printOneButton.click();
    await editor.getByText("Choose 1 to 20.", { exact: true }).waitFor();
    await labelCopyInput.fill("2");
    await printOneButton.click();
    await page.waitForFunction(() => window.printedJobs.length === 2);
    const printed = `Skate label ${labels[1].code}`;
    assert.deepEqual(await page.evaluate(() => window.printedJobs[1]), [
      printed,
      printed,
    ]);
    await labelCopyInput.fill("1");
    await printOneButton.click();
    await page.waitForFunction(() => window.printedJobs.length === 3);
    assert.deepEqual(await page.evaluate(() => window.printedJobs[2]), [
      printed,
    ]);
    await editor.getByRole("button", { name: "Close", exact: true }).click();
    await editor.waitFor({ state: "hidden" });
    assert.equal(await page.locator(".print-sheet img").count(), 0);
    await page.getByRole("combobox", { name: "Batch", exact: true }).click();
    await page.getByRole("option", { name: /^1 ·/ }).click();
    await page.waitForURL(
      (url) => url.searchParams.get("batch") === "previous",
    );
    await codeLink(labels[0].code).waitFor({ state: "hidden" });
    assert.equal(await page.locator(".print-sheet img").count(), 0);
    heldBatch.resolve();
    await codeLink(previousBatch.code).waitFor();

    async function chooseSession(eventId) {
      const title = upcoming.find((event) => event.id === eventId).description;
      // The frame's places: a bar on a phone, a column on a wide screen.
      await page
        .getByRole("navigation", { name: "Places", exact: true })
        .waitFor();
      await page.getByRole("heading", { level: 1 }).first().waitFor();
      const session = page.getByRole("button", {
        name: "Session actions",
        exact: true,
      });
      if (await session.count()) {
        await session.click();
        await page
          .getByRole("menuitem", { name: "Switch session", exact: true })
          .click();
        const list = page.getByRole("dialog", {
          name: "Sessions",
          exact: true,
        });
        await list.getByRole("button", { name: title, exact: true }).click();
      } else if (
        await page.getByRole("heading", { name: title, exact: true }).count()
      ) {
        await page
          .getByRole("button", { name: "Open session", exact: true })
          .click();
      } else {
        await page.getByRole("button", { name: title, exact: true }).click();
      }
      await page.getByRole("heading", { name: title, exact: true }).waitFor();
      await page
        .getByRole("heading", { name: "Skates", exact: true })
        .waitFor();
    }
    async function chooseRun(kind, eventId, entry, capture) {
      if (entry !== "Open label") {
        await chooseSession(eventId);
        if (capture) await screenshot(capture);
        await page
          .getByRole("button", {
            name: entry === "Options" ? "Session actions" : "Scan label",
            exact: true,
          })
          .click();
        if (entry === "Options") {
          await page
            .getByRole("menuitem", { name: "Find player", exact: true })
            .click();
          const lookup = page.getByRole("dialog", { name: "Find player" });
          await lookup.getByRole("button", { name: "Options" }).click();
          await page.getByRole("dialog", { name: "Scan skates" }).waitFor();
        }
        return;
      }
      const setup = page.getByRole("form", { name: "Open label", exact: true });
      await setup.getByRole("radio", { name: kind, exact: true }).check();
      if (kind === "Event")
        await setup
          .getByRole("combobox", { name: "Event", exact: true })
          .selectOption(eventId);
      if (capture) await screenshot(capture);
      await setup.getByRole("button", { name: entry, exact: true }).click();
    }
    await page.goto(`${origin}/s/${labels[0].code}`);
    await chooseRun("Event", friday, "Open label", "scan-sharpen-event");
    const review = page.getByRole("dialog", {
      name: "Jersey 87 · Alex Skater",
      exact: true,
    });
    await review.waitFor();
    const hollowChanged = page.getByRole("dialog", {
      name: "Hollow changed",
      exact: true,
    });
    const instructions = review.getByRole("region", {
      name: "Sharpening instructions",
    });
    const displayedRing = instructions.locator("img");
    const displayedPasses = instructions.getByRole("spinbutton", {
      name: "Passes per blade",
      exact: true,
    });
    const jersey = review.getByRole("img", { name: "Jersey 87", exact: true });
    await assertReadable(page, ".work-player .jersey-disc", "jersey number");
    assert.equal(await jersey.textContent(), "87");
    assert.equal(
      await review.getByText("Left skate", { exact: true }).count(),
      0,
    );
    assert.equal(
      await displayedRing.getAttribute("src"),
      "/ring-icons/radius-5_8.webp",
    );
    assert.equal(await displayedPasses.inputValue(), "10");
    await instructions
      .getByRole("combobox", { name: "Actual hollow", exact: true })
      .waitFor();
    const size = await instructions
      .locator(".scan-ring strong")
      .evaluate((text) => parseFloat(getComputedStyle(text).fontSize));
    assert.ok(size >= 39);
    assert.ok((await displayedRing.boundingBox()).width >= 55);
    await assertLayerFits(review, "Scan booking");
    await screenshot("scan-booking");
    assert.equal(await review.getByRole("combobox").count(), 1);
    const completeBox = await review
      .getByRole("button", { name: "Complete reservation", exact: true })
      .boundingBox();
    const skipBox = await review
      .getByRole("button", { name: "Not sharpened", exact: true })
      .boundingBox();
    assert.ok(
      skipBox.y >= completeBox.y + completeBox.height &&
        skipBox.y + skipBox.height <= height,
    );
    await review.getByText("Player hollows", { exact: true }).click();
    const preferredField = review.getByRole("combobox", {
      name: "Preferred hollow",
      exact: true,
    });
    const currentField = review.getByRole("combobox", {
      name: "Current hollow",
      exact: true,
    });
    // A resize can move the whole sheet between two boundingBox calls.
    async function assertHollowsAligned() {
      const boxes = await preferredField
        .or(currentField)
        .evaluateAll((fields) =>
          fields.map((field) => field.getBoundingClientRect().toJSON()),
        );
      assert.equal(boxes.length, 2);
      const [preferredBox, currentBox] = boxes;
      assert.equal(preferredBox.y, currentBox.y);
      assert.ok(currentBox.x >= preferredBox.x + preferredBox.width);
    }
    await currentField.waitFor();
    await assertHollowsAligned();
    assert.equal(await preferredField.getAttribute("aria-required"), "false");
    assert.equal(await currentField.getAttribute("aria-required"), "false");
    if (device === "phone") {
      await page.setViewportSize({ width: 320, height: 568 });
      await assertHollowsAligned();
      await screenshot("small-scan-booking");
      await page.setViewportSize({ width, height });
    }
    await preferredField.click();
    const preferredList = page.getByRole("listbox");
    await preferredList.getByRole("option").first().waitFor();
    await screenshot("scan-edit-hollows");
    await page.keyboard.press("Escape");
    await preferredList.waitFor({ state: "hidden" });
    await review.getByText("20 cycles", { exact: true }).waitFor();
    assert.equal(
      await review.getByLabel("Passes per blade").inputValue(),
      "10",
    );
    await review.getByRole("combobox", { name: "Actual hollow" }).click();
    await page
      .getByRole("option", {
        name: fixture.hollows.find((h) => h.id === "fire-1_2").label,
        exact: true,
      })
      .click();
    assert.equal(
      await displayedRing.getAttribute("src"),
      "/ring-icons/fire-1_2.webp",
    );
    await instructions
      .getByRole("combobox", { name: "Actual hollow", exact: true })
      .waitFor();
    const before = writes.length;
    assert.equal(await review.getByRole("radio").count(), 0);
    await review.getByRole("button", { name: "Complete reservation" }).click();
    await hollowChanged
      .getByRole("button", { name: "Back", exact: true })
      .click();
    assert.equal(writes.length, before);
    await review.getByRole("button", { name: "Complete reservation" }).click();
    await screenshot("scanner-confirm-passes");
    writeFailure = true;
    const failedBooking = await written(() =>
      hollowChanged.getByRole("button", { name: "Confirm 10 passes" }).click(),
    );
    await hollowChanged
      .getByRole("alert")
      .filter({ hasText: "Unable to confirm" })
      .waitFor();
    const booked = await written(() =>
      hollowChanged.getByRole("button", { name: "Confirm 10 passes" }).click(),
    );
    await review.waitFor({ state: "hidden" });
    assert.equal(booked.hollow, "fire-1_2");
    assert.equal(booked.cyclesPerBlade, 10);
    assert.equal(booked.hollowChangeConfirmed, true);
    assert.equal(booked.requestId, failedBooking.requestId);
    await page.waitForURL(
      (url) =>
        url.pathname === "/apps/sharpening" &&
        url.searchParams.get("guild") === guildId &&
        url.searchParams.get("event") === friday,
    );
    await page
      .getByRole("list", { name: "Reservations" })
      .getByRole("button", { name: /Alex Skater.*Sharpened/ })
      .waitFor();
    const afterBooking = writes.length;
    profileFixture.reservations.push({
      ...profile.reservations[0],
      session_id: "100000000000000051",
      starts_at: Date.now() / 1000 + 86400,
    });
    await page.goto(`${origin}/s/${labels[1].code}`);
    await review.getByText(/^Already recorded at /).waitFor();
    await review.getByText("Sharpened", { exact: true }).waitFor();
    await review.getByText(/^Slot [1-9][0-9]* ·/).waitFor();
    await review.getByText("20 cycles", { exact: true }).waitFor();
    await review.getByText("10", { exact: true }).waitFor();
    assert.equal(
      await review.getByText("Right skate", { exact: true }).count(),
      0,
    );
    assert.equal(
      await review
        .getByRole("button", { name: "Complete reservation" })
        .count(),
      0,
    );
    await screenshot("scan-completed");
    assert.equal(writes.length, afterBooking);
    profileFixture = structuredClone(profile);

    await page.goto(`${origin}/apps/sharpening?guild=${guildId}`);
    await chooseRun("Event", friday, "Options");
    await page.locator('input[aria-label="Scan label image"]').setInputFiles({
      name: "skate-label.png",
      mimeType: "image/png",
      buffer: new Resvg(labelSvg(null, labels[0].code, "compact"), {
        fitTo: { mode: "width", value: 480 },
      })
        .render()
        .asPng(),
    });
    await review.waitFor();
    await page.addInitScript(() => {
      class Detector {
        static async getSupportedFormats() {
          return ["qr_code"];
        }
        async detect() {
          return window.testQr ? [{ rawValue: window.testQr }] : [];
        }
      }
      Object.defineProperty(globalThis, "BarcodeDetector", {
        value: Detector,
        configurable: true,
      });
      // Keep the synthetic camera on navigator. WebKit can recreate its
      // native mediaDevices wrapper and discard a method stub on that object.
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => {
            const canvas = document.createElement("canvas");
            canvas.width = 390;
            canvas.height = 844;
            const context = canvas.getContext("2d");
            const scene = new Image();
            scene.src = "/__test-media/camera.webp";
            await scene.decode();
            context.drawImage(scene, 0, 0, canvas.width, canvas.height);
            const stream = canvas.captureStream(10);
            const paint = () => {
              if (!stream.active) return;
              context.drawImage(scene, 0, 0, canvas.width, canvas.height);
              requestAnimationFrame(paint);
            };
            requestAnimationFrame(paint);
            window.testCamera = stream;
            return stream;
          },
        },
      });
    });
    await page.goto(`${origin}/apps/sharpening?guild=${guildId}`);
    assert.equal(await page.evaluate(() => Boolean(window.testCamera)), false);
    await chooseRun("Event", friday, "Start camera", "scan-start-event");
    await page.waitForFunction(
      () =>
        document.querySelector(".grind-camera video")?.srcObject &&
        document.querySelector(".scanner-status[role=status]")?.textContent ===
          "",
    );
    // On the bench the header names the session, which also changes it.
    await assertAppHeader(page, { name: "Friday game" });
    await screenshot("scanner-camera");
    // The camera fills all that the frame leaves it: under the header, over the
    // bar on a phone and beside the places on a wide screen.
    const masthead = await page.getByRole("banner").boundingBox();
    const places = await page
      .getByRole("navigation", { name: "Places" })
      .boundingBox();
    const beside = places.width < width;
    const left = beside ? places.x + places.width : 0;
    assert.deepEqual(
      await page.locator(".grind-camera video").evaluate((video) => {
        const box = video.getBoundingClientRect();
        return [box.x, box.y, box.width, box.height];
      }),
      [
        left,
        masthead.height,
        width - left,
        (beside ? height : places.y) - masthead.height,
      ],
    );
    await page.evaluate((code) => {
      window.testQr = code;
    }, labels[0].code);
    await review.waitFor();
    await screenshot("scanner-live-result");
    await review.getByRole("button", { name: "Close", exact: true }).click();
    await page.waitForFunction(
      () =>
        document.querySelector(".grind-camera video")?.srcObject &&
        document.querySelector(".scanner-status[role=status]")?.textContent ===
          "",
    );
    await page.evaluate((code) => {
      window.testQr = code;
    }, labels[1].code);
    await review.waitFor();
    await review.getByRole("button", { name: "Close", exact: true }).click();
    await page.keyboard.press("/");
    const lookup = page.getByRole("dialog", {
      name: "Find player",
      exact: true,
    });
    const search = lookup.getByRole("searchbox", {
      name: "Search for a player",
    });
    await search.fill("Sam Chen");
    await lookup.getByRole("button", { name: /Sam Chen.*jersey 31/ }).waitFor();
    const namesake = lookup.getByRole("button", {
      name: /Sam Chen.*jersey 00/,
    });
    await namesake.waitFor();
    await lookup.getByText(/Sam on defence/).waitFor();
    await search.press("Enter");
    await namesake.waitFor();
    await screenshot("scanner-same-name");
    await search.fill("Ice Owls");
    await lookup.getByRole("button", { name: /Alex Skater/ }).waitFor();
    await screenshot("scanner-lookup");
    await search.press("ArrowDown");
    await page.keyboard.press("Enter");
    await review.waitFor();
    await screenshot("scanner-lookup-result");
    await review.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Options", exact: true }).click();
    await page.getByRole("button", { name: "Enter code", exact: true }).click();
    const typedCode = page.getByRole("dialog", { name: "Enter code" });
    await typedCode.getByRole("textbox").fill("abc");
    await typedCode.getByRole("button", { name: "Look up" }).click();
    await typedCode
      .locator(".field-error")
      .filter({ hasText: "12-character" })
      .waitFor();
    assert.equal(await typedCode.getByRole("textbox").inputValue(), "abc");
    await screenshot("scanner-code-invalid");
    await typedCode.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Options", exact: true }).click();
    assert.equal(
      await page
        .getByRole("link", { name: "My apps", exact: true })
        .getAttribute("href"),
      `/apps?guild=${guildId}&from=app`,
    );
    await screenshot("scanner-options-apps");
    await page
      .getByRole("button", { name: "Exit scanner", exact: true })
      .click();
    await page.waitForURL(
      (url) =>
        url.pathname === "/apps/sharpening" &&
        url.searchParams.get("guild") === guildId,
    );
    assert.equal(
      await page.evaluate(() => window.testCamera.getTracks()[0].readyState),
      "ended",
    );
    profileFixture = {
      ...profileFixture,
      current_hollow: null,
      preferred_hollow: "fire-1_2",
      reservations: [],
    };
    await page.goto(`${origin}/s/${labels[0].code}`);
    await chooseRun("Walk-in", null, "Open label", "scan-sharpen-adhoc");
    await currentField.waitFor();
    const recordWork = review.getByRole("button", {
      name: "Record sharpening",
      exact: true,
    });
    assert(await recordWork.isDisabled());
    assert.equal(
      await displayedRing.getAttribute("src"),
      "/ring-icons/fire-1_2.webp",
    );
    assert.equal(await displayedPasses.count(), 0);
    await screenshot("scan-first-walk-in");
    await currentField.click();
    await page.getByRole("option", { name: '1/2" FIRE', exact: true }).click();
    const hollowsSaved = await written(() =>
      review.getByRole("button", { name: "Save hollows" }).click(),
    );
    await page
      .getByRole("status")
      .filter({ hasText: "Hollows saved." })
      .waitFor();
    assert.equal(hollowsSaved.action, "profile-hollows");
    assert.equal(hollowsSaved.currentHollow, "fire-1_2");
    assert(await recordWork.isEnabled());
    assert.equal(await displayedPasses.inputValue(), "6");
    await instructions
      .getByRole("combobox", { name: "Actual hollow", exact: true })
      .waitFor();
    await screenshot("scan-confirmed-walk-in");
    await preferredField.click();
    await page.getByRole("option", { name: '5/8"', exact: true }).click();
    await recordWork.click();
    const sharpened = await written(() =>
      hollowChanged.getByRole("button", { name: "Confirm 10 passes" }).click(),
    );
    await review.waitFor({ state: "hidden" });
    assert.equal(sharpened.preferredHollow, "radius-5_8");
    assert.equal(sharpened.confirmProfileHollows, true);
    assert.equal(sharpened.action, "profile-sharpen");

    assert.equal(sharpened.eventId, undefined);
    await page.waitForURL(
      (url) =>
        url.pathname === "/apps/sharpening/walk-in" &&
        !url.searchParams.has("event"),
    );
    await page.getByRole("heading", { name: "Walk-in", exact: true }).waitFor();
    await page.goto(`${origin}/apps/sharpening?guild=${guildId}`);
    await chooseRun("Event", sunday, "Options");
    await page.goto(`${origin}/s/${labels[0].code}`);
    await review.getByText(/Walk-in · Sunday practice/).waitFor();
    const recorded = await written(() =>
      review
        .getByRole("button", { name: "Record sharpening", exact: true })
        .click(),
    );
    await review.waitFor({ state: "hidden" });
    assert.equal(recorded.eventId, "100000000000000085");
    assert.equal(recorded.sessionId, undefined);
    await page.waitForURL(
      (url) =>
        url.pathname === "/apps/sharpening" &&
        url.searchParams.get("event") === sunday,
    );
    await page
      .getByRole("heading", { name: "Sunday practice", exact: true })
      .waitFor();

    profileFixture = structuredClone(profile);
    profileFixture.reservations.push({
      ...profileFixture.reservations[0],
      session_id: sunday,
      description: "Sunday practice",
      slot: 3,
      starts_at: sundayStarts + 3 * slotSeconds,
      hollow_id: "fire-1_2",
    });
    if (device === "desktop") {
      const previousProfile = structuredClone(profileFixture);
      const originalSam = sam.person,
        originalJordan = jordan.person;
      const beforeWork = writes.length;
      // Same printed name and plate still identify different bookings. A numeric
      // search is exact even when a Walk-in has a double zero.
      const near = { name: walkIn.name, number: "0" };
      sam.person = { ...sam.person, ...near };
      jordan.person = { ...jordan.person, ...near };
      const bookingIndex = profileFixture.reservations.findIndex(
        (r) => r.session_id === sunday,
      );
      const booked = profileFixture.reservations[bookingIndex];
      profileFixture.reservations[bookingIndex] = {
        ...booked,
        hollow_id: "radius-1_2",
        hollow_change: 0,
      };
      const roster = page.getByRole("list", { name: "Reservations" });
      const findJersey = page.getByPlaceholder("Name or jersey");
      const action = (where, name) =>
        where.getByRole("button", { name, exact: true });
      const reviewName = "Jersey 87 · Alex Skater";
      const currentEditor = page.getByRole("region", { name: reviewName });
      const currentSheet = page.getByRole("dialog", { name: reviewName });
      const open = page.getByRole("button", { name: /Alex Skater.*slot 4/ });
      const refocus = () =>
        page.evaluate(() =>
          window.dispatchEvent(new Event("visibilitychange")),
        );
      const expectFocus = (locator) =>
        locator.and(page.locator(":focus")).waitFor();
      await page.goto(`${origin}/events/${sunday}?guild=${guildId}`);
      await findJersey.fill("No matching jersey");
      await action(page, "Clear filters").click();
      assert.equal(await findJersey.inputValue(), "");
      await findJersey.fill("#0");
      assert.equal(await roster.getByRole("button").count(), 2);
      await roster.getByText(/Slot 1$/).waitFor();
      await roster.getByText("Slot 2", { exact: true }).waitFor();
      await findJersey.fill("00");
      assert.equal(await roster.getByRole("button").count(), 1);
      await roster
        .getByRole("button", { name: /Morgan Li.*jersey 00/ })
        .waitFor();
      await findJersey.fill("");
      await open.click();
      await currentEditor
        .getByRole("combobox", { name: "Actual hollow" })
        .click();
      await page.getByRole("option", { name: '5/8"', exact: true }).click();
      await currentEditor.getByRole("spinbutton").fill("13");
      await currentEditor.getByText("26 cycles", { exact: true }).waitFor();
      await currentEditor
        .getByText("135 left on ring", { exact: true })
        .waitFor();
      // Move the same draft and then its nested confirmation across the breakpoint.
      await currentEditor.getByText("Player hollows", { exact: true }).click();
      await currentEditor
        .getByRole("combobox", { name: "Preferred hollow" })
        .waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      await currentSheet
        .getByRole("combobox", { name: "Preferred hollow" })
        .waitFor();
      await currentSheet.getByText("Player hollows", { exact: true }).click();
      assert.equal(
        await currentSheet.getByRole("spinbutton").inputValue(),
        "13",
      );
      assert.equal(await page.locator(".work-form").count(), 1);
      await action(currentSheet, "Complete reservation").click();
      await hollowChanged.getByText("26 cycles", { exact: true }).waitFor();
      await hollowChanged.getByText('5/8"', { exact: true }).waitFor();
      await hollowChanged.getByText('1/2"', { exact: true }).waitFor();
      await screenshot("work-swap-compact");
      await page.setViewportSize({ width, height });
      await page.locator(".session-work__editor .work-form").waitFor();
      await action(hollowChanged, "Back").click();
      const complete = action(currentEditor, "Complete reservation");
      await expectFocus(complete);
      assert.equal(
        await currentEditor.getByRole("spinbutton").inputValue(),
        "13",
      );
      assert.equal(writes.length, beforeWork);
      // A failed read suspends edits. Incoming stock and player changes must be
      // acknowledged without losing the unfinished pass count.
      await page.route(
        (url) =>
          url.pathname === "/api/profile" &&
          url.searchParams.get("id") === profile.discord_id,
        (route) =>
          route.fulfill({
            status: 408,
            json: { error: "Update unavailable." },
          }),
        { times: 1 },
      );
      await refocus();
      await currentEditor.getByText("Update unavailable.").waitFor();
      assert.ok(await complete.isDisabled());
      await action(currentEditor, "Try again").click();
      await currentEditor
        .getByText("135 left on ring", { exact: true })
        .waitFor();
      assert.equal(
        await currentEditor.getByRole("spinbutton").inputValue(),
        "13",
      );
      loadedRing.generation += 1;
      loadedRing.remaining = 320;
      await refocus();
      await currentEditor
        .getByText("The equipment changed.", { exact: true })
        .waitFor();
      assert.ok(await complete.isDisabled());
      assert.equal(
        await currentEditor.getByText("135 left on ring").count(),
        0,
      );
      await action(currentEditor, "Use current ring").click();
      await currentEditor
        .getByText("320 left on ring", { exact: true })
        .waitFor();
      profileFixture.current_hollow = "fire-1_2";
      await refocus();
      await currentEditor.getByText("Player hollows changed.").waitFor();
      assert.ok(await complete.isDisabled());
      await action(currentEditor, "Use latest hollows").click();
      assert.equal(
        await currentEditor.getByRole("spinbutton").inputValue(),
        "13",
      );
      await complete.click();
      await action(hollowChanged, "Confirm 13 passes").waitFor();
      // Lose the initial reply while resizing. Double activation and retry must
      // carry one operation ID for the original skater and ring.
      const captured = Promise.withResolvers();
      const release = Promise.withResolvers();
      await page.route(
        "**/api/profile-action**",
        async (route) => {
          captured.resolve(route.request().postDataJSON());
          await release.promise;
          return route.fulfill({
            status: 503,
            json: { error: "Unable to confirm sharpening." },
          });
        },
        { times: 1 },
      );
      await action(hollowChanged, "Confirm 13 passes").evaluate((button) => {
        button.click();
        button.click();
      });
      const lost = await captured.promise;
      await page.keyboard.press("Escape");
      assert.ok(await action(hollowChanged, "Confirm 13 passes").isDisabled());
      assert.ok(await action(hollowChanged, "Back").isDisabled());
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator(".work-sheet .work-form").waitFor();
      assert.equal(await page.locator(".work-form").count(), 1);
      assert.ok(await action(hollowChanged, "Confirm 13 passes").isDisabled());
      assert.equal(writes.length, beforeWork);
      release.resolve();
      await hollowChanged.getByText("Unable to confirm sharpening.").waitFor();
      await screenshot("work-retry");
      const saved = await written(() =>
        action(hollowChanged, "Confirm 13 passes").click(),
      );
      assert.deepEqual(saved, lost);
      assert.equal(saved.profileId, profile.discord_id);
      assert.equal(saved.slot, 3);
      assert.equal(saved.sessionId, sunday);
      assert.equal(saved.cyclesPerBlade, 13);
      assert.equal(saved.ringGeneration, loadedRing.generation);
      assert.equal(saved.hollow, "radius-5_8");
      await currentSheet.getByText("26 cycles", { exact: true }).waitFor();
      await screenshot("work-13-passes");
      assert.equal(writes.length, beforeWork + 1);
      await action(currentSheet, "Close").click();
      await expectFocus(open);
      await page.setViewportSize({ width, height });
      await roster.getByText('13 passes · Was 1/2"', { exact: true }).waitFor();
      await page.getByText("3 of 4 reviewed", { exact: true }).waitFor();
      await screenshot("work-roster");
      const sameRow = roster.getByRole("button", {
        name: /Morgan Li.*jersey 0, slot 2/,
      });
      await sameRow.click();
      const duplicate = page.getByRole("region", {
        name: "Jersey 0 · Morgan Li · Slot 2",
      });
      await duplicate.getByRole("spinbutton").waitFor();
      const reservation = sam.reservations;
      sam.reservations = [];
      await refocus();
      await page.getByText("This work is no longer available.").waitFor();
      assert.equal(await page.locator(".work-form").count(), 0);
      assert.equal(writes.length, beforeWork + 1);
      sam.reservations = reservation;
      profileFixture = previousProfile;
      sam.person = originalSam;
      jordan.person = originalJordan;
    }
    await page.goto(`${origin}/apps/sharpening?guild=${guildId}`);
    await chooseSession(friday);
    const runRoster = page.getByRole("list", { name: "Reservations" });
    await runRoster.getByRole("button", { name: /Alex Skater/ }).waitFor();
    assert.equal(
      await runRoster.getByRole("button", { name: /Jordan Reed/ }).count(),
      0,
    );
    Object.assign(jordanBooking, {
      hollow_id: "radius-1_2",
      actual_hollow_id: "radius-5_8",
      actual_cycles_per_blade: 13,
    });
    await chooseSession(sunday);
    await runRoster.getByRole("button", { name: /Jordan Reed/ }).waitFor();
    assert.deepEqual(
      (
        await runRoster
          .locator("li .list-row__name")
          .evaluateAll((elements) =>
            elements.map((el) => el.firstChild.textContent),
          )
      ).map((name) => name.trim()),
      ["Sam Chen", "Alex Skater", "Jordan Reed", "Morgan Li"],
    );
    const completedRow = runRoster
      .getByRole("listitem")
      .filter({ hasText: "Jordan Reed" });
    await completedRow.getByText("5/8″", { exact: true }).waitFor();
    await completedRow
      .getByText('13 passes · Was 1/2"', { exact: true })
      .waitFor();
    const usage = page.getByRole("region", { name: "Ring usage", exact: true });
    await usage.getByText("44 cycles", { exact: true }).waitFor();
    await usage.getByText("13 passes · 26 cycles", { exact: true }).waitFor();
    await screenshot("event-reservation-picker");
    const beforePick = writes.length;
    await runRoster.getByRole("button", { name: /Morgan Li/ }).click();
    const inline = device === "desktop";
    function sessionEditor(name) {
      return page.getByRole(inline ? "region" : "dialog", {
        name,
        exact: true,
      });
    }
    const receipt = sessionEditor("Jersey 00 · Morgan Li");
    await receipt.getByText("Passes per blade", { exact: true }).waitFor();
    await receipt.getByText("9", { exact: true }).waitFor();
    await receipt.getByText("18 cycles", { exact: true }).waitFor();
    assert.equal(await receipt.getByRole("button").count(), 2);
    await receipt.getByRole("button", { name: "Done", exact: true }).waitFor();
    assert.equal(
      profileRequests.some((u) => u.searchParams.get("id") === walkIn.user_id),
      false,
    );
    await screenshot("event-walk-in");
    await receipt.getByRole("button", { name: "Close", exact: true }).click();
    await receipt.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: /Jordan Reed.*Sharpened/ }).click();
    const jordanSheet = sessionEditor("Jersey 12 · Jordan Reed");
    await (inline ? page : jordanSheet)
      .getByRole("heading", { name: "Sunday practice", exact: true })
      .waitFor();
    await jordanSheet.getByText("26 cycles", { exact: true }).waitFor();
    await jordanSheet.getByText("13", { exact: true }).waitFor();
    await screenshot("event-booked-receipt");
    assert.equal(
      await jordanSheet
        .getByRole("button", { name: "Complete reservation" })
        .count(),
      0,
    );
    await jordanSheet
      .getByRole("button", { name: "Close", exact: true })
      .click();
    await jordanSheet.waitFor({ state: "hidden" });
    assert.equal(writes.length, beforePick);
    assert.equal(new URL(page.url()).searchParams.has("reservation"), false);
    await page
      .getByRole("heading", { name: "Sunday practice", exact: true })
      .waitFor();
    await screenshot("event-view");
    await page.getByRole("button", { name: /Alex Skater/ }).click();
    const bookingEditor = sessionEditor("Jersey 87 · Alex Skater");
    await bookingEditor
      .getByText("110 left on ring", { exact: true })
      .waitFor();
    await bookingEditor.getByText("Booked", { exact: true }).waitFor();
    await bookingEditor
      .getByRole("term")
      .filter({ hasText: "Current hollow" })
      .waitFor();
    const actualRing = bookingEditor.getByRole("combobox", {
      name: "Actual hollow",
    });
    await actualRing.getByText("1/2″", { exact: true }).waitFor();
    await actualRing.getByText("FIRE ring", { exact: true }).waitFor();
    assert.equal(
      await actualRing.locator("img").getAttribute("src"),
      "/ring-icons/fire-1_2.webp",
    );
    assert.equal(await bookingEditor.getByRole("radio").count(), 0);
    if (inline) {
      const rosterBox = await runRoster.boundingBox();
      const editorBox = await bookingEditor.boundingBox();
      assert.ok(editorBox.x >= rosterBox.x + rosterBox.width);
      assert.ok(editorBox.x + editorBox.width <= width);
      assert.equal(await page.getByRole("dialog").count(), 0);
    } else await assertLayerFits(bookingEditor, "Session booking");
    await screenshot("event-view-sheet");
    await bookingEditor
      .getByRole("button", { name: "Complete reservation", exact: true })
      .click();
    const completed = await written(() =>
      hollowChanged
        .getByRole("button", { name: "Confirm 10 passes", exact: true })
        .click(),
    );
    assert.equal(completed.sessionId, sunday);
    assert.equal(completed.slot, 3);
    assert.equal(completed.expectedBookedHollow, "fire-1_2");
    assert.equal(completed.expectedCompletedAt, null);
    assert.equal(completed.ringGeneration, 5);
    await page
      .getByRole("status")
      .filter({ hasText: "Reservation completed." })
      .waitFor();
    await bookingEditor.getByText("20 cycles", { exact: true }).waitFor();
    await bookingEditor.getByRole("button", { name: "Next player" }).waitFor();
    await screenshot("event-receipt");
    await bookingEditor
      .getByRole("button", { name: "Close", exact: true })
      .click();
    await bookingEditor.waitFor({ state: "hidden" });
    await page
      .getByRole("list", { name: "Reservations" })
      .getByRole("button", { name: /Alex Skater.*Sharpened/ })
      .waitFor();
    // Reversing work removes its cycles, but a negative outcome is still reviewed.
    await usage.getByText("64 cycles", { exact: true }).waitFor();
    const reviewed = page.getByText("3 of 4 reviewed", { exact: true });
    await reviewed.waitFor();
    await runRoster
      .getByRole("button", { name: /Alex Skater.*Sharpened/ })
      .click();
    await bookingEditor
      .getByRole("button", { name: "Correct outcome" })
      .click();
    const reversed = await written(() =>
      bookingEditor.getByRole("button", { name: "Not sharpened" }).click(),
    );
    assert.equal(reversed.correct, true);
    assert.equal(reversed.pairs, 0);
    assert.equal(reversed.cyclesPerBlade, 0);
    assert.ok(reversed.expectedCompletedAt);
    await bookingEditor.getByText("0 cycles", { exact: true }).waitFor();
    await bookingEditor.getByRole("button", { name: "Next player" }).click();
    const nextEditor = sessionEditor("Jersey 31 · Sam Chen");
    await nextEditor.getByText("196 left on ring", { exact: true }).waitFor();
    await nextEditor
      .getByRole("button", { name: "Close", exact: true })
      .click();
    await nextEditor.waitFor({ state: "hidden" });
    await runRoster
      .getByRole("button", { name: /Alex Skater.*Not sharpened/ })
      .waitFor();
    await usage.getByText("44 cycles", { exact: true }).waitFor();
    await reviewed.waitFor();
    await screenshot("event-corrected");
    await page.goto(`${origin}/events/${sunday}?guild=${guildId}`);
    await page.getByRole("button", { name: "Reviewed", exact: true }).click();
    assert.equal(await runRoster.getByRole("button").count(), 3);
    await page.getByPlaceholder("Name or jersey").fill("00");
    await runRoster.getByRole("button", { name: /Morgan Li/ }).waitFor();
    assert.equal(await runRoster.getByRole("button").count(), 1);
    await usage.getByText("44 cycles", { exact: true }).waitFor();
    await reviewed.waitFor();
    await screenshot("event-filtered");
    profileFixture = {
      ...profileFixture,
      registered_at: null,
      person: { ...profileFixture.person, name: "", number: "" },
      preferred_hollow: null,
      current_hollow: null,
    };
    await page.goto(`${origin}/profile?guild=${guildId}`);
    await page
      .getByRole("button", { name: "Set up profile", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Set up profile", exact: true })
      .waitFor();
    if (device === "phone") {
      signedIn = false;
      await page.route(`${origin}/auth/discord?*`, (route) =>
        route.fulfill({ body: "Discord authorization" }),
      );
      await page.goto(`${origin}/profile?guild=${guildId}`);
      await page.waitForURL((url) => url.pathname === "/signin");
      assert.equal(
        new URL(page.url()).searchParams.get("next"),
        `/profile?guild=${guildId}`,
      );
      await page.getByRole("link", { name: "Continue with Discord" }).click();
      await page.waitForURL((url) => url.pathname === "/auth/discord");
      assert.equal(
        new URL(page.url()).searchParams.get("next"),
        `/profile?guild=${guildId}`,
      );
    }
    signedIn = true;
    operator = false;
    for (const entry of [
      "/dashboard",
      "/settings",
      "/apps/sharpening",
      `/events/${sunday}`,
      "/profile?id=100000000000000099",
      `/s/${labels[0].code}`,
    ]) {
      await page.goto(origin + entry);
      // The Front Office's own address refuses in place; every other page of it leads home.
      const refused = entry === "/dashboard";
      await (refused
        ? page.getByText("Staff access required", { exact: true })
        : page.getByRole("region", { name: "My profile", exact: true })
      )
        .waitFor()
        .catch(async (error) => {
          throw new Error(
            `Member entry ${entry} opened ${page.url()}: ${await page.title()}`,
            { cause: error },
          );
        });
      if (refused) {
        assert.equal(new URL(page.url()).pathname, "/dashboard");
        await page
          .getByRole("main")
          .getByRole("link", { name: "My apps", exact: true })
          .waitFor();
        assert.equal(
          await page
            .getByRole("region", { name: "My profile", exact: true })
            .count(),
          0,
        );
      }
      assert.equal(
        await page.getByRole("button", { name: "Menu", exact: true }).count(),
        0,
      );
      assert.equal(
        await page
          .locator(
            ["players", "people", "roles", "settings"]
              .map((path) => `nav a[href*="/${path}"]`)
              .join(),
          )
          .count(),
        0,
      );
    }
    await screenshot("member-only");
    // Holding the Player app, my own profile is its Profile; a manager's view of someone else stays here.
    playerApp = true;
    await page.goto(`${origin}/profile?guild=${guildId}`);
    await page.waitForURL(
      (url) =>
        url.pathname === "/apps/player/profile" &&
        url.searchParams.get("guild") === guildId,
    );
    playerApp = false;
    // A Captain or Alternate with no dashboard standing has no Team pages in the header: Game Day is one link away.
    teamsOn = true;
    teamsManager = false;
    captainOnly = true;
    await page.goto(`${origin}/profile?guild=${guildId}`);
    const header = page.locator(".office-member .shell-header");
    await page
      .getByRole("region", { name: "My profile", exact: true })
      .waitFor();
    // Captains switch apps from the wordmark, with no administration menu.
    const switcher = header.getByRole("button", {
      name: "Stride, switch app",
      exact: true,
    });
    await switcher.click();
    const chooser = page.getByRole("dialog", { name: "Switch apps" });
    await chooser.waitFor();
    await screenshot("captain-chooser");
    await page.keyboard.press("Escape");
    await chooser.waitFor({ state: "hidden" });
    assert.equal(await header.getByRole("button", { name: "Menu" }).count(), 0);
    for (const name of ["Games", "Players", "Blue Team", "Dashboard"])
      assert.equal(
        await header.getByRole("link", { name, exact: true }).count(),
        0,
        `${device} Captain header has ${name}`,
      );
    await screenshot("captain-navigation");
    // A dashboard address opens Rally: the same game when it names one, else Next, with the
    // team's next game and the way into its lineup.
    const onNext = async () => {
      const main = page.getByRole("main");
      await main
        .getByRole("heading", { name: "Next", level: 1, exact: true })
        .waitFor();
      await page
        .getByRole("banner")
        .getByText(captainTeam.name, { exact: true })
        .waitFor();
      const next = main.getByRole("region", { name: "Next", exact: true });
      await next
        .getByRole("heading", { name: /^vs Fog Hawks /, level: 2 })
        .waitFor();
      const lineup = new URL(
        await next
          .getByRole("link", { name: "Open lineup", exact: true })
          .getAttribute("href"),
        origin,
      );
      assert.equal(lineup.pathname, "/apps/gameday/g-next");
      assert.equal(lineup.searchParams.get("team"), captainTeam.id);
      assert.equal(lineup.searchParams.get("tab"), "lineup");
    };
    for (const [path, landed] of [
      ["/games/g-next", "/apps/gameday/g-next"],
      ["/games/g-cancelled", "/apps/gameday"],
      ["/games", "/apps/gameday"],
      ["/players", "/apps/gameday"],
      [`/teams/${team.id}`, "/apps/gameday"],
    ]) {
      await page.goto(`${origin}${path}?guild=${guildId}`);
      await page
        .waitForURL((url) => url.pathname === landed, { timeout: 10000 })
        .catch(() => {
          throw new Error(`${device} ${path} opened ${page.url()}`);
        });
      if (path === "/games/g-next")
        await page
          .getByRole("heading", {
            name: "Ice Owls vs Fog Hawks",
            level: 2,
            exact: true,
          })
          .waitFor();
      else await onNext();
    }
    const officeGame = new URL(
      publicUrl(`/games/g-next?guild=${guildId}&part=lineup`, origin),
      origin,
    );
    await page.goto(officeGame.href);
    await page.waitForURL(
      (url) =>
        url.pathname === "/apps/gameday/g-next" &&
        url.searchParams.get("team") === captainTeam.id &&
        url.searchParams.get("tab") === "lineup",
    );
    await page
      .getByRole("heading", { name: "Ice Owls vs Fog Hawks", level: 2 })
      .waitFor();
    await page.goBack();
    await onNext();
    await screenshot("captain-gameday");
    captainOnly = false;
    // A manager with no Sharpener role keeps Games and Players.
    managerSettings = true;
    teamsManager = true;
    await page.goto(`${origin}/profile?guild=${guildId}`);
    await page
      .getByRole("region", { name: "My profile", exact: true })
      .waitFor();
    const links = officeBar(page);
    assert.equal(
      await links.locator("a[aria-current],button[data-active]").count(),
      0,
      "My profile is outside the staff directory",
    );
    const gamesMenu = await openOfficeGroup(page, "Games");
    await gamesMenu.getByRole("link", { name: "Games", exact: true }).waitFor();
    const teamMenu = await openOfficeGroup(page, "Teams");
    await teamMenu
      .getByRole("link", { name: "Players", exact: true })
      .waitFor();
    await screenshot("manager-navigation");
    await closeOfficeMenu(teamMenu);
    // A manager with no Sharpener role checks a finished league game again, as the dashboard sends it.
    await page.goto(`${origin}/games/g-last?guild=${guildId}`);
    await page
      .getByRole("button", { name: "Game actions", exact: true })
      .click();
    const again = page.getByRole("menuitem", {
      name: "Check again",
      exact: true,
    });
    await again.waitFor();
    const checked = await written(() => again.click());
    assert.equal(checked.action, "game-check-again");
    await page
      .getByRole("status")
      .filter({ hasText: "Checking again" })
      .waitFor();
    await screenshot("manager-check-again");
    await page.goto(`${origin}/profile?guild=${guildId}`);
    await page
      .getByRole("region", { name: "My profile", exact: true })
      .waitFor();
    await (await officeLink(page, "Players")).click();
    await page.getByRole("heading", { name: "Players", exact: true }).waitFor();
    // A manager who is not an operator lists people and fills in a phone number, and nothing else.
    managerPhone = true;
    managerPhoneSaved = "";
    await (await officeLink(page, "People")).click();
    await page
      .getByRole("heading", { name: "People", exact: true })
      .waitFor({ timeout: 8000 });
    await page.getByRole("link", { name: /Jordan Reed/ }).waitFor();
    for (const name of ["Sync members"])
      assert.equal(
        await page.getByRole("button", { name }).count(),
        0,
        `${device} manager sees ${name}`,
      );
    await screenshot("manager-people");
    await page.getByRole("link", { name: /Jordan Reed/ }).click();
    await page
      .getByRole("region", { name: "Player profile", exact: true })
      .getByRole("heading", { name: "Jordan Reed", exact: true })
      .waitFor();
    assert.equal(
      await page.getByRole("button", { name: "Edit profile" }).count(),
      0,
    );
    assert.equal(
      await page.getByRole("button", { name: "Sharpen", exact: true }).count(),
      0,
    );
    assert.equal(phoneRequests.length, 0);
    for (const name of ["Reservations", "Sharpening history"])
      assert.equal(
        await page.getByRole("heading", { name, exact: true }).count(),
        0,
        `${device} manager sees ${name}`,
      );
    const editPhone = page.getByRole("button", { name: "Edit phone" });
    const phoneModal = page.getByRole("dialog", { name: "Edit phone" });
    if (device === "phone") {
      const phoneSave = phoneModal.getByRole("button", {
        name: "Save",
        exact: true,
      });
      const endpoint = `${origin}/api/person-phone**`;
      const beforePhone = writes.length;
      await page.route(
        endpoint,
        (route) => route.fulfill({ json: { edit: false, phone: null } }),
        { times: 1 },
      );
      await editPhone.click();
      await phoneModal.getByText("Phone editing unavailable.").waitFor();
      assert.equal(await phoneSave.count(), 0);
      assert.equal(await phoneModal.getByRole("textbox").count(), 0);
      await screenshot("manager-phone-unavailable");
      await page.keyboard.press("Escape");
      await phoneModal.waitFor({ state: "hidden" });
      await page.route(
        endpoint,
        (route) =>
          route.fulfill({ json: { edit: false, phone: null, refused: true } }),
        { times: 1 },
      );
      await editPhone.click();
      await phoneModal
        .getByText("They asked us not to keep a number.")
        .waitFor();
      assert.equal(await phoneSave.count(), 0);
      assert.equal(await phoneModal.getByRole("textbox").count(), 0);
      await screenshot("manager-phone-refused");
      await phoneModal.getByRole("button", { name: "Back to player" }).click();
      await phoneModal.waitFor({ state: "hidden" });
      const hold = Promise.withResolvers();
      await page.route(
        endpoint,
        async (route) => {
          await hold.promise;
          return route.fulfill({
            status: 400,
            json: { error: "Could not read the phone number." },
          });
        },
        { times: 1 },
      );
      await editPhone.click();
      await phoneModal.getByRole("status").waitFor();
      assert.equal(await phoneSave.count(), 0);
      hold.resolve();
      await phoneModal.getByRole("alert").waitFor();
      assert.equal(await phoneSave.count(), 0);
      await screenshot("manager-phone-error");
      assert.equal(writes.length, beforePhone);
      await phoneModal
        .getByRole("button", { name: "Try again", exact: true })
        .click();
    } else await editPhone.click();
    await phoneModal.getByLabel("Phone", { exact: true }).waitFor();
    assert.equal(
      await phoneModal
        .getByRole("button", { name: "Save", exact: true })
        .isDisabled(),
      true,
      "The manager must change the phone before saving",
    );
    await phoneModal
      .getByText("Their Captains, Alternates and managers see it.")
      .waitFor();
    for (const name of ["Name", "Number", "Jersey number", "Team", "Hollow"])
      assert.equal(
        await phoneModal.getByLabel(name, { exact: true }).count(),
        0,
        `${device} manager modal has ${name}`,
      );
    await screenshot("manager-phone-modal");
    if (device === "desktop") {
      await page.setViewportSize({ width: 1440, height: 900 });
      await screenshot("manager-phone-modal-1440");
      await page.setViewportSize({ width, height });
    }
    await phoneModal.getByLabel("Phone", { exact: true }).fill("415 555 0132");
    const phoneSaved = await written(() =>
      phoneModal.getByRole("button", { name: "Save", exact: true }).click(),
    );
    assert.equal(phoneSaved.action, "phone-save");
    assert.equal(
      phoneRequests.at(-1)?.searchParams.get("person"),
      jordan.person.id,
    );
    assert.equal(phoneSaved.personId, jordan.person.id);
    assert.equal(phoneSaved.phone, "(415) 555-0132");
    await page
      .getByRole("status")
      .filter({ hasText: "Phone saved." })
      .waitFor();
    assert.equal(
      writes.some((w) => w.action === "profile-save"),
      false,
      `${device} manager saved the profile`,
    );
    managerPhone = false;
    managerSettings = false;
    teamsManager = true;
    teamsOn = true;
    await page.goto(`${origin}/profile?guild=${guildId}`);
    const editRanks = page.getByRole("button", { name: "Edit positions" });
    await editRanks.click();
    const panel = page.getByRole("dialog", { name: "Positions", exact: true });
    const pick = async (position, rank) => {
      await panel
        .getByRole("combobox", { name: position, exact: true })
        .click();
      await page.getByRole("option", { name: rank, exact: true }).click();
    };
    const save = panel.getByRole("button", { name: "Save", exact: true });
    assert.equal(await save.isDisabled(), true);
    await screenshot("positions");
    // A first and second swap is one save of the whole ranking.
    await pick("Center", "2nd");
    await pick("Wing", "1st");
    assert.equal(await save.isDisabled(), false);
    await screenshot("positions-swapped");
    const positionsSaved = await written(() => save.click());
    await page
      .getByRole("status")
      .filter({ hasText: "Positions saved." })
      .waitFor();
    assert.deepEqual(positionsSaved.positions, {
      kind: "skater",
      C: 2,
      W: 1,
      D: 3,
    });
    await panel.waitFor({ state: "hidden" });
    await editRanks.click();
    await pick("Wing", "2nd");
    await panel.getByText("Use each rank once", { exact: true }).waitFor();
    assert.equal(await save.isDisabled(), true);
    await screenshot("positions-error");
    // Goalie removes the ranking only on Save.
    const beforeGoalie = writes.length;
    await panel.getByRole("button", { name: "Goalie", exact: true }).click();
    assert.equal(writes.length, beforeGoalie);
    assert.equal(
      await panel
        .getByRole("combobox", { name: "Center", exact: true })
        .count(),
      0,
    );
    assert.equal(await save.isDisabled(), false);
    const goalieSaved = await written(() => save.click());
    assert.deepEqual(goalieSaved.positions, { kind: "goalie" });
    await panel.waitFor({ state: "hidden" });
    await page.locator(".member-positions").getByText("Goalie").waitFor();
    await screenshot("positions-goalie");
    if (device === "phone")
      await checkProfileEditors({
        page,
        origin,
        guildId,
        profile,
        jordan,
        loadedRing,
        hollows: fixture.hollows,
        team,
        screenshot,
      });
    // A manager with no Sharpener role opens team pages in the dashboard shell.
    managerSettings = true;
    teamsOn = true;
    teamsManager = true;
    await page.goto(`${origin}/teams/${team.id}?guild=${guildId}`);
    await page
      .getByRole("heading", { name: team.name, exact: true })
      .waitFor()
      .catch(async (error) => {
        throw new Error(
          `Manager team page opened ${page.url()}: ${await page.locator("main").textContent()}`,
          { cause: error },
        );
      });
    assert.equal(new URL(page.url()).pathname, `/teams/${team.id}`);
    assert.ok((await officeDestinations(page)).includes("Games"));
    await screenshot("team-manager");
    for (const [path, heading] of [
      ["/games", "Games"],
      ["/games/g-next", "Ice Owls vs Fog Hawks"],
      ["/players", "Players"],
      [`/teams/${team.id}`, team.name],
    ]) {
      await page.goto(`${origin}${path}?guild=${guildId}`);
      await page
        .locator("main")
        .getByRole("heading", { name: heading, exact: true, level: 1 })
        .waitFor()
        .catch((error) => {
          throw new Error(`${device} ${path} did not show ${heading}`, {
            cause: error,
          });
        });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        `${device} ${path} is wider than the viewport`,
      );
      await screenshot(
        `member-${path.split("/")[1]}${path.split("/").length > 2 ? "-detail" : ""}`,
      );
    }
    // A schedule left open over rink midnight keeps the active search and the draft.
    if (device === "phone") {
      const rinkNow = Date.parse("2031-02-05T07:59:00Z") / 1000;
      await page.clock.setFixedTime(new Date("2031-02-05T14:05:00Z"));
      await page.route(
        `${origin}/api/team/games**`,
        (route) =>
          route.fulfill({
            json: {
              manager: true,
              now: rinkNow,
              teams: [{ id: team.id, name: team.name }],
              games: [
                gameRow("tonight", 0, {
                  starts_at: rinkNow - 3600,
                  ends_at: rinkNow + 60,
                }),
              ],
              seasons: [],
              timeZone: "America/Los_Angeles",
              csrf: "fixture-csrf",
              guildId,
            },
          }),
        { times: 1 },
      );
      await page.goto(`${origin}/games?guild=${guildId}`);
      const scheduled = page.locator(".games-schedule .list-row");
      await scheduled.locator('[aria-current="date"]').waitFor();
      const search = page.getByRole("searchbox", { name: "Opponent or rink" });
      await search.fill("Fog");
      await page.getByRole("button", { name: "Add game", exact: true }).click();
      const draft = page
        .getByRole("dialog", { name: "Add game" })
        .getByLabel("Team name");
      await draft.fill("Orcas");
      await page.clock.setFixedTime(new Date("2031-02-05T14:06:00Z"));
      await page.evaluate(() =>
        document.dispatchEvent(new Event("visibilitychange")),
      );
      await scheduled
        .locator('[aria-current="date"]')
        .waitFor({ state: "hidden" });
      assert.equal(await scheduled.count(), 1);
      await page.clock.setFixedTime(new Date("2031-02-05T14:06:01Z"));
      await page.evaluate(() =>
        document.dispatchEvent(new Event("visibilitychange")),
      );
      await scheduled.waitFor({ state: "hidden" });
      assert.equal(await draft.inputValue(), "Orcas");
      await page.keyboard.press("Escape");
      await draft.waitFor({ state: "hidden" });
      assert.equal(await search.inputValue(), "Fog");
      await page.getByRole("button", { name: "Past", exact: true }).click();
      await scheduled.getByText(/Fog Hawks/).waitFor();
    }
    teamsManager = true;
    teamsOn = false;
    await page.goto(`${origin}/games?guild=${guildId}`);
    await page
      .getByRole("heading", { name: "Games", exact: true, level: 1 })
      .waitFor();
    await page.getByText("Teams are off", { exact: true }).waitFor();
    await links.waitFor();
    assert.ok(!(await officeDestinations(page)).includes("Games"));
    await page.goto(`${origin}/games/g-next?guild=${guildId}`);
    await page
      .locator(".app-content")
      .getByText("Teams are off", { exact: true })
      .waitFor();
    assert.equal(await page.locator(".game-hero").count(), 0);
    managerSettings = false;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setTimezoneOverride", {
      timezoneId: "America/New_York",
    });
    teamsOn = true;
    operator = true;
    // Seven minutes into the shift, a fast device would already have closed it.
    if (device === "phone") {
      const shift = fixture.sessions[0];
      clubClock.now = shift.startsAt + 7 * 60;
      const active = page.getByText(shift.description, { exact: true });
      for (const skew of [-7200, 7200]) {
        await page.clock.setFixedTime((clubClock.now + skew) * 1000);
        await page.goto(`${origin}/dashboard?guild=${guildId}`);
        await page.getByRole("list", { name: "Settings" }).waitFor();
        assert.equal(await active.count(), 0, "Home is server-wide");
        assert.equal(await page.locator(".game-hero").count(), 0);
        if (skew < 0) {
          await page.goto(`${origin}/sessions?guild=${guildId}&range=upcoming`);
          await page.locator(".session-row button").first().waitFor();
          assert.ok(
            await active.isVisible(),
            "Slow device hid the active shift",
          );
        }
      }
      await page.goto(`${origin}/sessions?guild=${guildId}&range=upcoming`);
      await page.locator(".session-row button").first().waitFor();
      assert.ok(await active.isVisible(), "The active shift left Upcoming");
      await page.goto(`${origin}/events/${shift.id}?guild=${guildId}`);
      await page.getByRole("heading", { name: shift.description }).waitFor();
      assert.ok(
        await page.getByRole("link", { name: "Open in Grind" }).isVisible(),
        "The active shift lost Open in Grind",
      );
    }
    // The device is already on Dec 15. The club has one minute left on Dec 14.
    const midnight = appealDay.add({ days: 1 }).epochMilliseconds;
    for (const self of [true, false]) {
      teamsManager = !self;
      clubClock.now = midnight / 1000 - 60;
      await page.clock.setFixedTime(midnight);
      const path = self ? "/profiles" : `/teams/${team.id}`;
      await page.goto(
        `${origin}${path}?guild=${guildId}${self ? "" : "&part=discipline"}`,
      );
      if (self) await (await officeLink(page, "My profile")).click();
      const list = self
        ? page.locator(".profile-discipline")
        : page.getByRole("list", { name: "Discipline" });
      await list.getByText("Appeal by Dec 14").waitFor();
      await list.scrollIntoViewIfNeeded();
      const view = self
        ? list
        : page.getByRole("dialog", { name: "Grace Liu" });
      if (!self) {
        await list.getByRole("button", { name: "Grace Liu" }).click();
        await view.getByText("Appeal by Dec 14").waitFor();
      }
      clubClock.now += 60;
      await page.clock.setFixedTime(midnight + 60_000);
      await page.clock.fastForward(60_000);
      await page.evaluate(() =>
        document.dispatchEvent(new Event("visibilitychange")),
      );
      const passed = "Appeal deadline passed Dec 14";
      await view.getByText(passed).waitFor();
      assert.ok(
        await view
          .getByRole("button", { name: self ? "Record appeal" : "Appeal sent" })
          .isEnabled(),
      );
      await screenshot(
        self ? "profile-appeal-passed" : "team-appeal-sheet-passed",
      );
      if (!self) {
        await view.getByRole("button", { name: "Close" }).click();
        await list.getByText(passed).waitFor();
        await screenshot("team-appeal-passed");
      }
    }
    teamsOn = false;
    await page.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(labelSize("compact"), [31.75, 31.75]);
  console.log(
    "Profiles: 3 widths, assignment, hollow warning, scanner upload, all print sizes decoded.",
  );
} finally {
  await browser.close();
}
