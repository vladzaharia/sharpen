// Every view uses the same club, Pacific clock, people and session as the other guides.
import fs from "node:fs/promises";
import { Temporal } from "@js-temporal/polyfill";
import { LEAGUE_SOURCE_NAMES, RULEBOOK_NAMES } from "../../src/copy.ts";
import { sessionStatus, workEndsAt } from "../../src/session-state.ts";
import { fixtureMedia, serverIcon } from "../browser-media.mjs";
import { peopleOf } from "../office-fixture.mjs";
import { officeRead } from "../office-home-fixture.mjs";
import { administrator } from "../staff-fixture.mjs";
import { server as club, roster, slots } from "./cast.mjs";
import { guildId, pinned, pinnedMs } from "./common.mjs";
import { assignments } from "./office-data.mjs";

const fixture = async (file) =>
  JSON.parse(await fs.readFile(new URL(file, import.meta.url), "utf8"));
const dashboard = await fixture("../../test/fixtures/dashboard.json");
const directory = await fixture("../../test/fixtures/players.json");
const labelIcon = (await fixture("../../src/label-icon.json")).data;
const timeZone = "America/Los_Angeles";
const csrf = "fixture-csrf";
const day = 86400;
const server = { ...club, icon: serverIcon };
const sample = directory.players.find((person) => person.links.length).links[0];
export const leagueId = sample.ref.split(":")[0];
export const league = { id: leagueId, name: LEAGUE_SOURCE_NAMES[leagueId] };
const linkSource = { id: "ical", name: LEAGUE_SOURCE_NAMES.ical };

export const team = {
  id: "5c4533ae-612f-4a56-9e89-249a55dac16c",
  name: "Ice Owls",
  role_ids: ["100000000000000500"],
  logo_emoji_id: "100000000000000007",
  logo_emoji_name: "team_ice_owls",
  label_color: "#E6D3C3",
};
export const team2 = {
  id: "6d5644bf-723a-4b67-8f9a-35ab66ebd27d",
  name: "Barn Owls",
  role_ids: [],
  logo_emoji_id: null,
  logo_emoji_name: null,
  label_color: "#C3D3E6",
};

const teams = [team, team2];
const teamLabels = teams.map(({ id, name, logo_emoji_id }) => ({
  id,
  name,
  logo_emoji_id,
}));
const roleGrants = {
  administrator,
  manager: {
    administrator: false,
    manager: true,
    operator: false,
    scheduler: true,
  },
  organizer: {
    administrator: false,
    manager: false,
    operator: false,
    scheduler: true,
  },
  sharpener: {
    administrator: false,
    manager: false,
    operator: true,
    scheduler: false,
  },
};
const members = [...roster, ["p13", "Mendoza", "22", ["W"], "player"]];
const cast = Object.fromEntries(
  members.map(([, name, number]) => [name, number]),
);
const discordId = (name) => `100000000000000${400 + Number(cast[name])}`;
const jersey = (name) => ({ name, number: cast[name] });
const teamMembers = members.map(([personId, name, number, , rank]) => ({
  personId,
  name,
  number,
  discordId: discordId(name),
  avatar: null,
  rank,
  fromRoles: rank,
  override: null,
  inactive: false,
  eligible: true,
  reason: null,
}));
const teamHistory = [
  { id: 1, at: pinnedMs - day * 1000, who: "Braden", what: "Roles changed" },
];

export const leagueBase = {
  now: pinned,
  seasons: [
    {
      id: "78",
      key: `${leagueId}:9941:78`,
      source: league.name,
      name: "Spring 2027",
      status: "not-started",
      first: 1804224600,
      last: 1810877400,
    },
    {
      id: "77",
      key: `${leagueId}:9941:77`,
      source: league.name,
      name: "Winter 2026",
      status: "running",
      first: 1793943000,
      last: 1803619800,
    },
  ],
  newSeason: null,
  connection: {
    host: new URL(sample.url).hostname,
    scope: "full",
    global: "full",
    effective: "full",
    admin: false,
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
    sources: [league],
  },
  paused: false,
  uploadTeams: [
    { id: team.id, name: team.name, schedule: true, roster: true },
    { id: team2.id, name: team2.name, schedule: true, roster: true },
  ],
  teams: [
    {
      id: team.id,
      name: team.name,
      logo_emoji_id: team.logo_emoji_id,
      canSync: true,
      leagueTeam: "Ice Owls",
      season: "Winter 2026",
      lastSync: pinned - 3600,
      syncOpensAt: null,
      problem: null,
    },
    {
      id: team2.id,
      name: team2.name,
      logo_emoji_id: team2.logo_emoji_id,
      canSync: true,
      leagueTeam: team2.name,
      season: "Winter 2026",
      lastSync: pinned - 7200,
      syncOpensAt: null,
      problem: null,
    },
  ],
  held: [],
  decided: [],
  runs: [
    {
      at: pinned - 3600,
      team: "Ice Owls",
      trigger: "Automatic",
      outcome: "applied",
      changes: 2,
      held: 0,
    },
    {
      at: pinned - 7200,
      team: team2.name,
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
  opponent: "Northshore",
  startsAt: pinned + 86400,
  player: null,
  league: null,
  yours: null,
  ...extra,
});

export const season = {
  id: "77",
  key: `${leagueId}:9941:77`,
  source: league.name,
  name: "Winter 2026",
  status: "running",
  startedAt: 1793638800,
  startedAutomatically: false,
  firstGameAt: 1793943000,
  lastGameAt: 1803619800,
  previous: null,
  autoRollover: false,
  teams: teams.map(({ id, name }) => ({
    id,
    name,
    previous: name,
    current: name,
    suggestion: null,
    missing: false,
  })),
  schedule: teams.map(({ id: teamId, name }) => ({
    teamId,
    name,
    games: 13,
    first: 1793943000,
    last: 1803619800,
    overlaps: 0,
  })),
  clashes: [],
  start: { games: 26, teams: 2, posts: 26, channels: 2, previousLeft: null },
  rules: {
    options: [{ id: "rs1", name: "League rules 2026–27" }],
    value: "rs1",
    server: null,
  },
  timeZone,
  csrf,
  guildId,
};
const discipline = {
  teamId: team.id,
  manager: true,
  csrf,
  guildId,
  suspensions: [],
  reviews: [],
  standing: {},
  record: [],
  penalties: [],
  warnings: [],
  dismissed: [],
  games: {},
};

const gameDay = (offsetDays, time) => {
  const date = Temporal.Instant.fromEpochMilliseconds(pinnedMs)
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .add({ days: offsetDays });
  const starts =
    date
      .toPlainDateTime(time)
      .toZonedDateTime(timeZone, { disambiguation: "reject" })
      .epochMilliseconds / 1000;
  return { starts, date: date.toString(), time };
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
    rink: "Iceplex, Rink 2",
    locker_room: "",
    opponent: "Fog Hawks",
    opponent_team_id: null,
    home: 1,
    kind: "game",
    status: "scheduled",
    goals_for: null,
    goals_against: null,
    result: null,
    result_source: null,
    source: "league",
    game_ref: id,
    provider: leagueId,
    edited: [],
    problem: null,
    previous_starts_at: null,
    moved_at: null,
    seats: null,
    ...extra,
  };
};
const gamesFixture = [
  gameRow("g-old", -14, {
    time: "21:30",
    status: "final",
    goals_for: 4,
    goals_against: 2,
    result: "W",
    result_source: "league",
    opponent: "Northshore",
    opponent_team_id: null,
    rink: "Kirkland, Rink 1",
    home: 0,
  }),
  gameRow("g-last", -7, {
    time: "21:30",
    status: "final",
    goals_for: 1,
    goals_against: 3,
    result: "L",
    result_source: "ca",
    opponent: "Lakers",
    opponent_team_id: null,
    rink: "Renton",
  }),
  gameRow("g-next", 0, {
    time: "21:30",
    locker_room: "3",
    opponent: "Northshore",
    opponent_team_id: null,
    seats: { skaters: 12, goalies: ["Goldberg 33"], most: 15 },
  }),
  gameRow("g-channel", 5, {
    opponent: "",
    kind: "practice",
    source: "manual",
    rink: "Kirkland, Rink 1",
    seats: { skaters: null, goalies: [], most: 15 },
  }),
  gameRow("g-held", 6, {
    time: "21:30",
    rink: "Kirkland, Rink 1",
    seats: { skaters: 9, goalies: [], most: 15 },
  }),
  gameRow("g-postponed", 21, {
    time: "21:30",
    opponent: "Northshore",
    opponent_team_id: null,
    rink: "Renton",
    seats: { skaters: 14, goalies: ["Goldberg 33"], most: 15 },
  }),
  gameRow("g-moved", 28, {
    time: "21:30",
    opponent: "Lakers",
    opponent_team_id: null,
    rink: "Snoqualmie",
    seats: { skaters: null, goalies: [], most: 15 },
  }),
  gameRow("g-cancelled", 35, {
    time: "21:30",
    status: "cancelled",
    opponent: "Fog Hawks",
  }),
];

// A separate, just-finished game has no result yet.
const startedGame = gameRow("g-started", -1, {
  time: "21:30",
  opponent: "Northshore",
  rink: "Iceplex, Rink 2",
});
export function disciplineExample() {
  const { personId, name } = teamMembers.find(
    (player) => player.name === "Dolo",
  );
  const next = gamesFixture.find((game) => game.id === "g-next");
  const ruling = {
    id: "s1",
    personId,
    name,
    teamId: team.id,
    leagueTeam: null,
    source: "league",
    state: "active",
    onDate: startedGame.local_date,
    games: 3,
    openEnded: false,
    edited: [],
    note: "",
    appealSentOn: null,
    appealDeadline: gameDay(1, "09:00").date,
    appealable: true,
    liftReason: null,
    version: 2,
    served: [
      { gameId: startedGame.id, state: "served", source: "system", version: 1 },
    ],
  };
  return {
    ...discipline,
    now: pinned,
    timeZone,
    suspensions: [ruling],
    reviews: [
      {
        id: "r1",
        field: "games",
        personId,
        suspensionId: ruling.id,
        league: 2,
        yours: ruling.games,
        teams: null,
        version: "2026-12-17 08:00:00",
        options: null,
      },
    ],
    standing: {
      [personId]: {
        owed: ruling.games,
        served: 1,
        remaining: 2,
        openEnded: false,
        covered: [next.id],
        warnings: [],
      },
    },
    games: Object.fromEntries(
      [startedGame, next].map((game) => [
        game.id,
        {
          opponent: game.opponent,
          startsAt: game.starts_at,
          localDate: game.local_date,
          teamId: team.id,
        },
      ]),
    ),
  };
}
const people = members.map(([personId, name, number, [position], rank]) => ({
  personId,
  name,
  number,
  kind: "member",
  position,
  mark: rank === "player" ? null : rank,
  answer: name === "Mendoza" ? "none" : "in",
  place: null,
  answeredAt: name === "Mendoza" ? null : pinned - 3 * day,
  suspended: false,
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
const lineupFixture = {
  at: pinned - 3600,
  lines: [
    ["line", "L1", 1],
    ["line", "L2", 2],
    ["pair", "P1", 1],
    ["pair", "P2", 2],
    ["goal", "G", 1],
    ["spare", "S", 1],
  ].map(([kind, prefix, number]) => ({
    kind,
    number,
    slots: slots
      .filter(({ slot }) => slot.startsWith(prefix))
      .map(({ slot, personId, position }) => ({
        slot,
        personId,
        label:
          kind === "spare"
            ? "Spare"
            : { G: "Goalie", C: "Center", W: "Wing", D: "Defense" }[position],
      })),
  })),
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
export const gameDetail = (id) => {
  const row = [...gamesFixture, startedGame].find((item) => item.id === id);
  const at = row.starts_at;
  const roster = rosterFor(id);
  const published = id === "g-next";
  return {
    ...row,
    now: pinned,
    roster,
    counts: countsOf(roster, { lineup: published ? "published" : null }),
    lineup: published ? lineupFixture : null,
    colours: { team: "#C3E8DE", opponent: null },
    settings: { ...defaultMessages, open_days: 5 },
    team: { id: team.id, name: team.name, logo_emoji_id: team.logo_emoji_id },
    opponentTeam: row.opponent_team_id
      ? { id: team2.id, name: team2.name, logo_emoji_id: null }
      : null,
    season: "Winter 2026",
    opponentLogo: null,
    deletable: row.source === "manual",
    // The league's last game can be asked about again.
    checkable: id === "g-last",
    checkedToday: false,
    mayEnterResult:
      row.result_source !== "league" &&
      row.starts_at <= pinned &&
      row.kind !== "practice",
    resultInfo: {
      score:
        row.goals_for === null
          ? null
          : {
              text: id === "g-old" ? "Won 4–2" : "Lost 1–3",
              outcome: id === "g-old" ? "Won" : "Lost",
              unofficial: row.result_source === "ca",
            },
      mvp: null,
      goals: [],
    },
    changes: [],
    posts: [
      {
        key: "whos-in",
        label: "Who's in",
        at: at - 5 * 86400,
        state: "posted",
        channelId: "100000000000000601",
        messageId: "100000000000000700",
        error: null,
      },
      {
        key: "game-day",
        label: "Game day",
        at: at - 9.5 * 3600,
        state: "planned",
        channelId: null,
        messageId: null,
        error: null,
      },
      {
        key: "result",
        label: "Result",
        at: row.status === "final" ? at + 10.5 * 3600 : null,
        state: row.status === "final" ? "posted" : "planned",
        channelId: row.status === "final" ? "100000000000000601" : null,
        messageId: row.status === "final" ? "100000000000000702" : null,
        error: null,
      },
    ].filter((post) => post.key !== "game-day" || row.status === "scheduled"),
  };
};
const settingsChannels = [
  ["100000000000000003", "sessions"],
  ["100000000000000602", "general"],
  ["100000000000000610", "game-posts"],
  ["100000000000000611", "captains"],
  ["100000000000000612", "league-alerts"],
  ["100000000000000613", "ice-times"],
  ["100000000000000614", "drop-in"],
].map(([id, name]) => ({ id, name }));
const settingsRoles = [
  ["100000000000000500", "Ice Owls"],
  ["100000000000000501", "Barn Owls"],
  ["100000000000000502", "Captains"],
  ["100000000000000503", "Alternates"],
  ["100000000000000504", "Managers"],
  ["100000000000000505", "Sharpeners"],
  ["100000000000000506", "Organizers"],
  ["100000000000000507", "Early birds"],
].map(([id, name]) => ({ id, name }));
const seattleRinks = [
  ["kraken", "Kraken Community Iceplex"],
  ["snoking-kirkland", "Sno-King Kirkland"],
  ["snoking-renton", "Sno-King Renton"],
  ["snoking-snoqualmie", "Sno-King Snoqualmie"],
  ["olympicview", "Olympicview Arena"],
  ["lynnwood", "Lynnwood Ice Center"],
  ["everett", "Everett Community Ice Rink"],
  ["kent-valley", "Kent Valley Ice Centre"],
];
const settingsOwn = {
  teams: {
    maxSkaters: 12,
    maxGoalies: 2,
    dutiesOn: ["beer", "pucks", "water"],
  },
  "ice-times": {
    area: "seattle",
    rinkCount: `${seattleRinks.length} rinks`,
    channelId: "100000000000000613",
    dropInChannelId: "100000000000000614",
    postDay: 7,
    postHour: 18,
    groups: [],
    follow: seattleRinks.map(([id]) => `rink:${id}`),
    followChoices: seattleRinks.map(([id, name]) => ({
      value: `rink:${id}`,
      label: name,
    })),
    groupChoices: [
      ["stick-puck:youth-family", "Stick and Puck · Youth and family"],
      ["stick-puck:female", "Stick and Puck · Female only"],
      ["drop-in:45-plus", "Drop-in · 45 and over"],
      ["drop-in:invite-only", "Drop-in · Invite only"],
      ["drop-in:skills", "Drop-in · Skills classes"],
      ["drop-in:female", "Drop-in · Female only"],
      ["drop-in:youth", "Drop-in · Youth"],
    ].map(([value, label]) => ({ value, label })),
    postTimeLabel: "Post time (Pacific)",
    receives: [
      "Stick and Puck posts Sunday at 6 PM in <#100000000000000613>",
      "Drop-in posts Sunday at 6 PM in <#100000000000000614>",
    ],
  },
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
const nextGame = gameDetail("g-next");
const messagesFixture = {
  settings: nextGame.settings,
  defaults: defaultMessages,
  overrides: ["open_days"],
  next: {
    id: nextGame.id,
    opponent: nextGame.opponent,
    starts_at: nextGame.starts_at,
    times: nextGame.posts.filter((post) => post.key !== "result"),
  },
};

const settings = {
  ...dashboard.settings,
  timeZone,
  everyoneCanSchedule: false,
  managerRoleIds: ["100000000000000504"],
  captainRoleId: "100000000000000502",
  alternateRoleId: "100000000000000503",
  operatorRoleId: "100000000000000505",
  organizerRoleId: "100000000000000506",
  priorityRoleId: "",
  announcementsChannelId: "100000000000000602",
  announcementChannelId: "100000000000000003",
  sharpening: {
    ...dashboard.settings.sharpening,
    panelChannelId: "100000000000000003",
  },
  team: {
    ...dashboard.settings.team,
    gamesChannelId: "100000000000000610",
    captainsChannelId: "100000000000000611",
    alertsChannelId: "100000000000000612",
  },
};
const { hollows } = dashboard;
const equipment = {
  id: "fixture-pool",
  epoch: 0,
  guildId,
  members: [guildId],
  shared: false,
  exclusive: false,
  cyclesPerBlade: settings.cyclesPerBlade,
  rings: hollows.map((r) => ({
    id: r.id,
    generation: r.generation,
    remaining: Math.max(0, r.cycle_capacity - r.cycles_used),
  })),
};
const session = (
  id,
  description,
  startsAt,
  capacity,
  reservations = [],
  walkups = [],
) => ({
  id,
  description,
  guildId,
  channelId: settings.announcementChannelId,
  creatorId: discordId("Braden"),
  startsAt,
  capacity,
  slotMinutes: settings.slotMinutes,
  publishAt: startsAt - 3 * day,
  priorityRoleId: null,
  publicAt: null,
  deliveryAttempts: 0,
  deliveryActive: 1,
  deliveryError: null,
  messageId:
    startsAt - 3 * day < pinned ? `100000000000000${id.slice(-3)}` : null,
  status: sessionStatus({ startsAt }, pinned),
  reservations,
  walkups,
  walkIns: [],
});
const skates = (name, hollow_id) => ({
  ...jersey(name),
  hollow_id,
  user_id: discordId(name),
  avatar: null,
});
const booked = (name, slot, hollow, extra = {}) => ({
  ...skates(name, hollow),
  slot,
  hollow_change: 0,
  completed_at: null,
  actual_hollow_id: null,
  actual_cycles_per_blade: null,
  actual_pairs: null,
  outcome: null,
  ...extra,
});
export const shift = session(
  "100000000000000085",
  "Before Northshore",
  pinned - 18 * 60,
  6,
  [
    booked("Dunlop", 0, "radius-1_2", {
      completed_at: pinnedMs - 14 * 60000,
      actual_pairs: 0,
      actual_cycles_per_blade: 0,
      outcome: "not-sharpened",
    }),
    booked("Germaine", 1, "radius-1_2", {
      completed_at: pinnedMs - 9 * 60000,
      actual_hollow_id: "radius-5_8",
      actual_cycles_per_blade: 11,
      actual_pairs: 1,
      outcome: "sharpened",
    }),
    booked("Hollander", 3, "radius-1_2"),
    booked("Dolo", 5, "radius-5_8", { hollow_change: 1 }),
  ],
  [
    {
      ...skates("Goldberg", "fire-1_2"),
      created_at: pinnedMs - 4 * 60000,
      passes_per_blade: 4,
      cycles: 8,
    },
  ],
);
const sessions = [
  session(
    "100000000000000086",
    "Sunday practice",
    gameDay(3, "18:00").starts,
    5,
  ),
  session(
    "100000000000000050",
    "Friday skills class",
    gameDay(1, "18:00").starts,
    4,
    [booked("Conway", 0, "radius-1_2"), booked("Shoresy", 1, "fire-1_2")],
  ),
  shift,
];
const events = sessions
  .toReversed()
  .map(({ id, description, startsAt, ...session }) => ({
    id,
    description,
    startsAt,
    endsAt: workEndsAt({ startsAt, ...session }),
  }));
const labels = [
  {
    id: "b3fb3570-735e-40dc-8fac-ac79a9e3ca13",
    code: "0123456789AB",
    profile_id: discordId("Hollander"),
    label: "Left skate",
    player_name: "Hollander",
    player_number: cast.Hollander,
  },
  {
    id: "aa761da5-b80b-40ba-9d3e-8a0c3248ab70",
    code: "9876543210AB",
    profile_id: null,
    label: "Skates",
  },
].map((label) => ({
  ...label,
  created_at: pinnedMs - 9 * day * 1000,
  batch_id: "batch",
  revoked_at: null,
}));
const profileFor = (name) => {
  const id = discordId(name);
  const current =
    name === "Germaine"
      ? "radius-5_8"
      : name === "Goldberg" || name === "Shoresy"
        ? "fire-1_2"
        : "radius-1_2";
  const reservations = sessions.flatMap((s) =>
    s.reservations
      .filter((r) => r.user_id === id)
      .map((r) => ({
        ...r,
        session_id: s.id,
        description: s.description,
        channel_id: s.channelId,
        session_starts_at: s.startsAt,
        starts_at: s.startsAt + r.slot * s.slotMinutes * 60,
        cancelled: 0,
      })),
  );
  const history = [
    ...shift.walkups
      .filter((w) => w.user_id === id)
      .map((w) => ({
        ...w,
        session_id: shift.id,
        description: shift.description,
      })),
    ...reservations
      .filter((r) => r.outcome === "sharpened")
      .map((r) => ({
        ...r,
        hollow_id: r.actual_hollow_id,
        passes_per_blade: r.actual_cycles_per_blade,
        cycles: r.actual_cycles_per_blade * 2,
        created_at: r.completed_at,
      })),
    {
      id: 1,
      session_id: "old",
      description: "Wednesday game",
      hollow_id: current,
      created_at: pinnedMs - 8 * day * 1000,
      passes_per_blade: 4,
      cycles: 8,
    },
  ];
  return {
    discord_id: id,
    discord_name: name,
    name,
    avatar: null,
    person: { ...jersey(name), id: name, team_id: team.id, team_override: "" },
    registered_at: pinnedMs - 80 * day * 1000,
    preferred_hollow: name === "Dolo" ? "radius-5_8" : current,
    current_hollow: current,
    team,
    team_name: team.name,
    codes: labels.filter((l) => l.profile_id === id),
    reservations,
    history,
    used_hollows: [
      {
        hollow_id: current,
        completed: history.length,
        last_used: history[0].created_at,
      },
    ],
  };
};
const profiles = Object.keys(cast).sort().map(profileFor);
const work = {
  hollows,
  sessions: sessions.map(({ walkups, reservations, ...fields }) => ({
    ...fields,
    unreservedWork: walkups,
    reservations: reservations.map((r) => ({
      ...r,
      player_name: r.name,
      player_number: r.number,
    })),
  })),
  ringHistory: [],
  people: dashboard.people.map(
    ({ reservations, cancellations, completed }, i) => {
      const name = ["Hollander", "Shoresy", "Dunlop", "Jonesy"][i];
      return {
        id: discordId(name),
        name,
        reservations,
        cancellations,
        completed,
      };
    },
  ),
  requests: dashboard.requests.map((r, i) => ({
    ...r,
    ...skates(["Shoresy", "Dunlop", "Jonesy"][i], r.hollow_id),
  })),
  stats: dashboard.stats,
};

const rulebooks = {
  serverDefault: { choice: "usah", selected: ["usah"], version: 1 },
  books: Object.entries(RULEBOOK_NAMES).map(([id, name]) => ({
    id,
    name,
    edition:
      id === "usah" ? "2025–29" : id === leagueId ? "rev 9/15/2026" : null,
    enabled: ["usah", leagueId].includes(id),
  })),
  teams: teams.map(({ id, name }, i) => ({
    id,
    name,
    rulebook: i ? "usah" : leagueId,
    selected: i ? ["usah"] : [leagueId, "usah"],
    inherited: Boolean(i),
    version: 1,
    suspensions: 0,
  })),
};
const leagueSources = {
  serverDefault: { choice: leagueId, version: 1 },
  rulebooks,
  sources: [league],
  linkSource,
  teams: teams.map(({ id, name }) => ({
    id,
    name,
    source: leagueId,
    linked: name,
    inherited: true,
  })),
  scoped: true,
  csrf,
};
export const savedCalendar = {
  ...leagueSources,
  teams: [
    leagueSources.teams[0],
    {
      id: team2.id,
      name: team2.name,
      source: linkSource.id,
      inherited: false,
      linked: null,
    },
  ],
  links: [
    {
      teamId: team2.id,
      host: "calendar.example.test",
      zone: timeZone,
      failure: null,
    },
  ],
};
const rink = {
  teamId: team.id,
  companies: ["rinkco"],
  names: { rinkco: "Lakeside Ice Arena" },
  links: [],
  candidates: [],
  matched: [],
  unmatched: [],
  ties: [],
  csrf,
  guildId,
};
export const linkedRink = {
  ...rink,
  links: [
    {
      company: "rinkco",
      rinkTeamId: 501,
      name: team.name,
      season: "Winter 2026",
      confirmedBy: discordId("Braden"),
      confirmedAt: pinned - 7 * day,
      status: null,
    },
  ],
};

const players = [
  "Jonesy",
  "Reed",
  "Moreau",
  "Moreau",
  "Germaine",
  "Hitch",
  "Braden",
  "Conway",
].map((name, index) => {
  const original = directory.players[index];
  const entry = structuredClone(original);
  const side = ["Moreau", "Germaine"].includes(name) ? team2 : team;
  const number = original.number ? cast[name] : "";
  const player = {
    ...entry,
    name,
    number,
    team: original.team ? side.name : "",
    teams: entry.teams.map(() => side.id),
    leagueTeams: entry.leagueTeams.map(() => side.id),
    discord: entry.discord
      ? {
          ...entry.discord,
          name,
          id: index === 3 ? entry.discord.id : discordId(name),
        }
      : null,
    history: entry.history.map((row) => ({
      ...row,
      at: pinnedMs - 3 * day * 1000,
    })),
    passedOver: [],
    suspended: false,
    candidates: [],
  };
  for (const item of [...player.links, ...player.suggestions]) {
    Object.assign(item, {
      name,
      number: cast[name],
      teamId: side.id,
      leagueTeam: side.name,
    });
    if (item.others) item.others = item.others.map((p) => ({ ...p, name }));
  }
  if (name === "Conway")
    Object.assign(player, {
      personId: "pl",
      key: "pl",
      teams: [team.id],
      links: [],
      leagueTeams: [],
      discord: { id: discordId("Conway"), name, avatar: null },
      status: null,
    });
  return player;
});
/** A player list row's facts, as `PersonFacts` in src/team/list-people.ts sends them. */
const answers = ["in", "out", "maybe", null];
players.forEach((player, index) => {
  const { starts } = gameDay(0, "21:30");
  const rank = { Jonesy: "C", Reed: "A" }[player.name];
  Object.assign(player, {
    letters: rank ? { [player.teams[0]]: rank } : {},
    // Conway has no next game and no lines: the empty case.
    next:
      player.name === "Conway"
        ? null
        : {
            startsAt: starts,
            opponent: "Northshore",
            answer: answers[index % 4],
            asked: index !== 7,
          },
    stats:
      player.name === "Conway"
        ? null
        : { games: 14 - index, goals: (index * 5) % 11, assists: index + 2 },
  });
});
const matched = players.find((row) => row.name === "Jonesy");
const target = matched.suggestions[0];
const playerDirectory = {
  matchReview: {
    revision: "owls-review",
    matches: [
      {
        name: matched.name,
        personId: matched.personId,
        number: matched.number,
        account: matched.discord?.id ?? null,
        targetRef: target.ref,
        targetName: target.name,
        targetNumber: target.number,
        teamId: target.teamId,
        teamName: team.name,
        leagueTeam: target.leagueTeam,
        evidence: target.evidence,
        claim: target.claim,
      },
    ],
  },
  players,
  teams: teamLabels,
  manager: true,
  league: { roster: true },
  strong: { count: 1, teams: [{ id: team.id, name: team.name, count: 1 }] },
  accounts: players
    .filter((p) => p.discord)
    .map((p) => ({
      discordId: p.discord.id,
      personId: p.personId,
      name: p.name,
      number: p.number,
      team: p.team,
      leagueLinks: {},
    })),
  csrf,
  guildId,
};
/** `GET /api/people`: one row for each member, then the league players nobody holds. */
const listed = peopleOf(players).map((row, index) => {
  const { letters, next, stats } = players[index];
  const linked = row.known.league && { ...row.known.league, name: league.name };
  return {
    ...row,
    known: { ...row.known, league: linked },
    letters,
    next,
    stats,
  };
});
const peopleRows = [
  ...profiles.map(
    (profile) =>
      listed.find((row) => row.discord?.id === profile.discord_id) ?? {
        ref: profile.person.id,
        personId: profile.person.id,
        name: profile.name,
        number: profile.person.number,
        discord: {
          id: profile.discord_id,
          name: profile.discord_name,
          avatar: null,
        },
        teams: [team.id],
        team: "",
        state: null,
        registeredAt: profile.registered_at,
        known: {
          discord: profile.discord_name.toLowerCase(),
          league: null,
          missing: "league",
        },
        letters: {},
        positions: "",
        next: null,
        stats: null,
      },
  ),
  ...listed.filter((row) => !row.discord),
];
// A team's own list marks where each of its people is known from.
for (const member of teamMembers)
  member.known = peopleRows.find((row) => row.name === member.name)?.known ?? {
    discord: member.name.toLowerCase(),
    league: null,
    missing: "league",
  };
function peopleList(query) {
  const term = (query.get("q") ?? "").toLowerCase();
  const found = peopleRows.filter((row) =>
    [row.name, row.number].join(" ").toLowerCase().includes(term),
  );
  const shown = (is) => peopleRows.filter(is).length;
  return {
    people: found,
    total: found.length,
    all: peopleRows.length,
    everybody: peopleRows.length,
    noTeam: shown((row) => !row.teams.length),
    offset: 0,
    counts: {
      players: shown((row) => row.teams.length),
      decide: shown((row) =>
        ["review", "waiting", "conflict"].includes(row.state),
      ),
      unlinked: shown((row) => row.known.missing),
      registered: shown((row) => row.registeredAt),
      suspended: shown((row) => row.state === "suspended"),
    },
    teams: teams.map(({ id, name }) => ({
      id,
      name,
      count: shown((row) => row.teams.includes(id)),
    })),
    matches: playerDirectory.strong.count,
    halves: { discord: true, league: true },
    sync: null,
    timeZone,
    csrf,
    guildId,
  };
}
const teamView = {
  teams,
  roles: settingsRoles.map((r) => ({
    ...r,
    color: r.name === team.name ? "#7AA7D9" : null,
  })),
  guildRoleIds: settingsRoles.map((r) => r.id),
  channels: [
    {
      id: "100000000000000601",
      name: "ice-owls",
      state: "ok",
      viewRoleIds: team.role_ids,
    },
    {
      id: "100000000000000602",
      name: "general",
      state: "public",
      viewRoleIds: [],
    },
    {
      id: "100000000000000603",
      name: "barn-owls",
      state: "no-access",
      viewRoleIds: [],
    },
  ],
  emojis: [{ id: team.logo_emoji_id, name: team.logo_emoji_name }],
  teamModule: true,
  logos: {
    [team.id]: {
      source: "upload",
      upload: null,
      league: null,
      emojiId: team.logo_emoji_id,
      emojiName: team.logo_emoji_name,
    },
  },
  leagueLogos: { [team.id]: "no-link" },
  manager: true,
  rankRoleIds: [settings.captainRoleId, settings.alternateRoleId],
  links: teams.map((t, i) => ({
    id: t.id,
    channelId: i ? null : "100000000000000601",
    channelConflict: null,
    roles: t.role_ids.map((id) => ({ id, conflict: null })),
    stamp: `s${i}`,
    posts: 0,
    thread: null,
    unadded: [],
  })),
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
  setup: null,
  records: { [team.id]: "9–4–1" },
  honePlus: { [team.id]: true },
  games: { [team.id]: gamesFixture.length },
  csrf,
  guildId,
};
const overview = {
  today: "2026-12-17",
  teams: teams.map(({ id, name }) => ({ id, name, logo: null })),
  games: gamesFixture
    .filter((g) => ["g-next", "g-held"].includes(g.id))
    .map((g, i) => ({
      id: g.id,
      teamId: team.id,
      startsAt: g.starts_at,
      date: g.local_date,
      time: g.local_time,
      opponent: g.opponent,
      rink: g.rink,
      lockerRoom: g.locker_room,
      jersey: i ? "light" : "dark",
      kind: "league",
      counts: i
        ? { in: 0, maybe: 0, out: 0, noReply: 13 }
        : { in: 12, maybe: 0, out: 0, noReply: 1 },
      lineup: i ? null : "published",
      seats: i
        ? { skaters: 0, goalies: [] }
        : { skaters: 11, goalies: ["Stevens 1"] },
      postFailed: false,
    })),
};

/** The next post of a kind, in the shape the settings read answers with. */
function postExample(kind) {
  const at = pinned + 86400;
  const words = {
    session: [
      "**Before practice**",
      "Mon Dec 21 at 6:00 PM \u00b7 8 slots",
      "Reserve",
    ],
    week: [
      "**Stick and puck this week**",
      "Sun Dec 20 at 10:15 AM \u00b7 Kirkland, Rink 1",
      "I\u2019m going",
    ],
  }[kind] ?? [
    "**Ice Owls vs Northshore**",
    "Thu Dec 24 at 9:30 PM \u00b7 Kirkland, Rink 1",
    "In",
  ];
  const [title, when, button] = words;
  return {
    timeZone,
    guildId,
    post: {
      at,
      channelId: settingsChannels[0].id,
      parts: [
        {
          type: "box",
          parts: [
            { type: "text", text: title },
            { type: "text", text: when },
            { type: "buttons", buttons: [{ label: button, style: 1 }] },
          ],
        },
      ],
    },
    out: [],
  };
}

/** Keep the page's grants, app list and API reads together. An unexpected read fails the capture.
 * `tell` may change an answer: it gets the path, the answer and the search. */
export async function installAdmin(
  page,
  origin,
  role = "administrator",
  tell = (_path, answer) => answer,
) {
  const grants = roleGrants[role];
  const { operator, manager, administrator: admin, scheduler } = grants;
  const viewer = profileFor("Braden");
  const access = {
    tier: role,
    administrator: admin,
    manager,
    sharpener: operator,
    organizer: scheduler,
    captain: false,
    alternate: false,
  };
  const actor = {
    id: viewer.discord_id,
    name: "Braden",
    avatar: null,
    admin,
    manager,
    canSwitchModules: admin,
  };
  const { enabledModules } = dashboard;
  const common = {
    guildId,
    csrf,
    timeZone,
    server,
    enabledModules,
    ...grants,
    settings: operator || manager,
    gameday: manager,
    player: true,
  };
  const choices = { csrf, channels: settingsChannels, roles: settingsRoles };
  const adminSettings = {
    ...choices,
    enabledModules,
    scope: "manager",
    setupModules: [],
    setupLeft: {},
    access,
    actor,
    panels: [],
    equipment,
    settings,
    own: settingsOwn,
    messageDefaults: defaultMessages,
    teamModule: { ...dashboard.teamModule, teams: teams.length, withRole: 1 },
  };
  const scheduleSettings = {
    timeZone,
    maxSlots: settings.maxSlots,
    announcementChannelId: settings.announcementChannelId,
    announcementDaysBefore: settings.announcementDaysBefore,
    priorityRoleId: settings.priorityRoleId,
  };
  const scheduleOnly = {
    ...choices,
    schedulingOnly: true,
    settings: scheduleSettings,
    actor,
    hollows: [],
    sessions: [],
    requests: [],
    panels: [],
    people: [],
    ringHistory: [],
    stats: {
      reservations: 0,
      cancellations: 0,
      completed: 0,
      ringUses: 0,
      lowRings: 0,
    },
  };
  const shop = {
    ...choices,
    ...work,
    enabledModules,
    settings: {
      ...scheduleSettings,
      slotMinutes: settings.slotMinutes,
      cyclesPerBlade: settings.cyclesPerBlade,
      lowRingPercent: settings.lowRingPercent,
    },
    equipment: { epoch: 0 },
  };
  const home = officeRead(
    new URLSearchParams({ home: "1" }),
    { ...work, settings },
    enabledModules,
    grants,
  );
  if (home?.server) {
    const ice = settingsOwn["ice-times"];
    Object.assign(
      home.server,
      assignments(settings, access, { enabledModules }, ice),
    );
    if (home.server.teams)
      home.server.teams = { count: teams.length, held: leagueBase.held.length };
    if (home.server.ice) home.server.ice.rinks = seattleRinks.length;
  }
  if (home?.registered !== undefined)
    home.registered = profiles.filter((p) => p.registered_at).length;
  if (home?.sharpening) home.sharpening.failedPanels = 0;
  const sync = [team, team2].map(({ id, name }, index) => ({
    id: JSON.stringify([id, "games"]),
    name,
    task: "Schedule",
    attempts: Array.from({ length: 10 }, (_, i) => {
      const failed = index ? i === 0 : i === 2;
      return {
        id: String(i + 1),
        at: pinnedMs - (index + 1 + i * 2) * 3600000,
        outcome: failed ? "Failed" : "Updated",
        ...(failed ? { reason: "Incomplete league data" } : {}),
      };
    }),
  }));
  const appIds = [
    "player",
    "dashboard",
    ...(operator ? ["sharpening"] : []),
    ...(manager ? ["gameday"] : []),
  ];
  const appServer = {
    guildId,
    name: server.name,
    icon: server.icon,
    identity: jersey("Braden"),
  };
  const responses = {
    "/api/apps": {
      apps: appIds.map((id) => ({
        id,
        servers: [
          { ...appServer, ...(id === "gameday" && { teams: teamLabels }) },
        ],
      })),
    },
    "/api/servers": { servers: [{ ...server, ...grants }] },
    "/api/profile-servers": { servers: [server] },
    "/api/tours": { progress: {}, available: [], csrf },
    "/api/setup": { offered: false },
    "/api/dashboard": operator
      ? manager
        ? { ...adminSettings, ...work }
        : shop
      : scheduleOnly,
    ...(manager || operator
      ? {
          "/api/settings": manager
            ? adminSettings
            : {
                scope: "posts",
                access,
                actor,
                channels: settingsChannels,
                enabledModules,
                panels: [],
                csrf,
                settings: {
                  timeZone,
                  announcementChannelId: settings.announcementChannelId,
                  announcementDaysBefore: settings.announcementDaysBefore,
                },
              },
        }
      : {}),
    // Somebody who is no manager reads the teams without what a manager's list adds.
    ...(!manager && operator
      ? { "/api/teams": { ...teamView, records: {}, honePlus: {}, games: {} } }
      : {}),
    ...(manager
      ? {
          "/api/team/overview": {
            teams: teamLabels,
            manager,
            players: true,
            games: true,
            league: true,
            likelySuspensions: 0,
          },
          "/api/team/overview-games": overview,
          "/api/teams": {
            ...teamView,
            honePlus: admin ? teamView.honePlus : {},
          },
          "/api/team/team": {
            ...common,
            team: teamLabels[0],
            method: "smart",
            lineupEnabled: true,
            matchPositions: true,
            ...(admin && { serverHoneEnabled: true }),
            honeEnabled: true,
            members: teamMembers,
            history: teamHistory,
            messages: messagesFixture,
          },
          "/api/team/discipline": discipline,
          "/api/team/suspensions": { suspended: [] },
          "/api/team/players": playerDirectory,
          "/api/team/league": leagueBase,
          "/api/team/league-source": {
            ...leagueSources,
            links: admin ? [] : null,
            linkSource: admin ? linkSource : null,
          },
          "/api/team/rink": rink,
          "/api/team/season": season,
          "/api/team/games": {
            manager,
            now: pinned,
            teams: teamLabels,
            seasons: [{ ref: "s1", name: "Winter 2026" }],
            season: "s1",
            games: gamesFixture,
            timeZone,
            csrf,
            guildId,
          },
          "/api/person-phone": { phone: null, edit: true },
          "/api/people/join-requests": { requests: [], csrf },
        }
      : {}),
    ...(operator
      ? {
          "/api/sharpening-events": {
            operatorId: viewer.discord_id,
            timeZone,
            events,
          },
          "/api/label": { guildId },
          "/api/sharpening-counts": { toGo: null, requests: 0 },
          "/api/labels": {
            ...common,
            labels,
            labelIcon,
            total: labels.length,
            batches: [
              {
                batch_id: "batch",
                created_at: labels[0].created_at,
                count: labels.length,
              },
            ],
          },
        }
      : {}),
  };
  await fixtureMedia(page);
  await page.route(`${origin}/api/**`, (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const send = (json) =>
      route.fulfill({ json: tell(pathname, json, searchParams) });
    const id = searchParams.get("id");
    if (route.request().method() === "GET") {
      if (pathname === "/api/settings") {
        const kind = searchParams.get("example");
        if (kind) return send(postExample(kind));
        if (home && searchParams.get("home") === "1") return send(home);
        if (manager && searchParams.get("sync") === "1") return send(sync);
      }
      // "To review": the players a league suggestion is open for.
      if (
        pathname === "/api/team/players" &&
        manager &&
        searchParams.get("status") === "review"
      )
        return send({
          ...playerDirectory,
          players: players.filter((player) => player.suggestions.length),
        });
      if (pathname === "/api/profile" && (!id || operator || manager)) {
        const profile = id ? profiles.find((p) => p.discord_id === id) : viewer;
        if (profile)
          return send({
            ...common,
            profile,
            teams,
            hollows,
            ...(operator && { equipment, events }),
          });
      }
      if (pathname === "/api/people" && (operator || manager))
        return send(peopleList(searchParams));
      if (pathname === "/api/people/person" && (operator || manager)) {
        const ref = searchParams.get("ref");
        const person = peopleRows.find(
          (row) => row.ref === ref || row.discord?.id === ref,
        );
        if (person) return send({ ref: person.ref, person });
      }
      if (pathname === "/api/profiles" && operator) {
        const term = (searchParams.get("q") ?? "").toLowerCase();
        const matches = profiles.filter(({ person }) =>
          [person.name, person.number, team.name].some((value) =>
            value.toLowerCase().includes(term),
          ),
        );
        return send({
          ...common,
          profiles: matches,
          teams,
          hollows,
          total: matches.length,
          sync: {
            count: profiles.length,
            completedAt: pinnedMs - day * 1000,
            error: null,
          },
        });
      }
      if (pathname === "/api/label-details" && operator) {
        const label = labels.find(
          (item) => item.code === searchParams.get("code"),
        );
        if (label)
          return send({
            ...common,
            label,
            profile:
              profiles.find((p) => p.discord_id === label.profile_id) ?? null,
          });
      }
      if (pathname === "/api/event-roster" && operator) {
        const event = sessions.find((s) => s.id === searchParams.get("event"));
        if (event)
          return send({
            ...event,
            timeZone,
            workOpen: true,
            offers: { sent: 0, reserved: 0, open: 0 },
            order: [...(event.reservations ?? []), ...(event.walkIns ?? [])]
              .filter((pair) => !pair.completed_at)
              .sort((a, b) => (a.place ?? 0) - (b.place ?? 0))
              .map((pair) => pair.user_id),
          });
      }
      if (pathname === "/api/team/game" && manager)
        return send({ ...gameDetail(id), timeZone, csrf, guildId });
      if (responses[pathname]) return send(responses[pathname]);
    }
    return route.fulfill({
      status: 404,
      json: { error: "Unexpected guide request." },
    });
  });
}
