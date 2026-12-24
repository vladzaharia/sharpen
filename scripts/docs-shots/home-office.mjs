// What the home page's pictures of Front Office and Grind add to the guides' club: a full week,
// four different things to fix, a schedule that failed, and the teams' own logos.
import fs from "node:fs/promises";
import { BARN_OWLS, ICE_OWLS } from "../../src/review/cast.ts";
import { heldRow, league, team, team2 } from "./admin-mock.mjs";
import { guildId, pinned, pinnedMs } from "./common.mjs";
import { logo, sides } from "./home-club.mjs";
import { at } from "./player-club.mjs";

const LEAGUE = "Harbor Ice League";
const hour = 3600;
/** The passes a pair gets at this bench. */
const PASSES = 10;
/** A team's logo is served by its emoji's id, so the ids are the pictures' names. */
const marks = { [team.id]: "ice-owls", [team2.id]: "barn-owls" };
const numbers = Object.fromEntries(
  [...ICE_OWLS, ...BARN_OWLS].map(({ name, number }) => [name, number]),
);

const next = (id, side, day, time, opponent, rink, skaters, goalies = []) => ({
  id,
  teamId: side.id,
  startsAt: at(day, time),
  date: day,
  time,
  opponent: opponent ? sides[opponent].name : "",
  opponentLogo: opponent ? logo(opponent) : null,
  opponentColor: opponent ? sides[opponent].color : null,
  rink: `Iceplex, Rink ${rink}`,
  lockerRoom: "",
  jersey: "dark",
  kind: opponent ? "league" : "practice",
  counts: { in: skaters + goalies.length, maybe: 1, out: 1, noReply: 1 },
  lineup: null,
  seats: { skaters, goalies },
  postFailed: false,
});
const fogHawks = at("2026-12-23", "21:00");
const week = [
  next("g-next", team, "2026-12-17", "21:30", "northshore", 2, 11, ["g"]),
  next("b-wolves", team2, "2026-12-20", "19:15", "wolves", 1, 11, ["g"]),
  next("b-fog", team2, "2026-12-21", "20:45", "fog-hawks", 2, 9),
  next("g-practice", team, "2026-12-22", "20:15", null, 3, 10, ["g"]),
  next("g-held", team, "2026-12-23", "21:00", "fog-hawks", 1, 7, ["g"]),
];
const openIce = [
  { id: "ice-fri", at: at("2026-12-18", "21:45"), name: "Drop in" },
  { id: "ice-sat", at: at("2026-12-19", "12:30"), name: "Stick and Puck" },
].map((time) => ({ ...time, rink: "Iceplex" }));

/** Hours ago of each attempt, latest first; a failure names its place and its reason. */
const source = (side, kind, task, latest, failures = {}) => ({
  id: JSON.stringify([side.id, kind]),
  name: side.name,
  task,
  attempts: Array.from({ length: 20 }, (_, i) => ({
    id: String(i + 1),
    at: pinnedMs - (latest + i * 4) * hour * 1000,
    outcome: failures[i] ? "Failed" : "Updated",
    ...(failures[i] && { reason: failures[i] }),
  })),
});
const incomplete = "Incomplete league data";
const syncs = [
  source(team2, "schedule-check", "Schedule", 1, {
    0: incomplete,
    1: incomplete,
  }),
  source(team2, "results", "Results", 2),
  source(team2, "roster", "Roster", 3),
  source(team, "schedule-check", "Schedule", 1, {
    7: "League returned HTTP 503",
  }),
  source(team, "results", "Results", 2),
  source(team, "roster", "Roster", 3),
];

const reviewed = ["Germaine", "Hitch", "Reed", "Conway"];
const asked = ["Shoresy", "Dunlop", "Jonesy"];
const plans = [
  ["Before practice", "2026-12-22", "19:30", 2],
  ["Saturday skate", "2026-12-19", "11:00", 4],
];
/** The two sessions to come get a day of their own and as many pairs as they say. */
const planned = (sessions) => {
  const tonight = sessions.at(-1);
  const pairs = tonight.reservations;
  return sessions.map((session, index) => {
    const plan = plans[index];
    if (!plan) return session;
    const [description, day, time, count] = plan;
    return {
      ...session,
      description,
      startsAt: at(day, time),
      reservations: pairs.slice(0, count).map((pair, slot) => ({
        ...pair,
        slot,
        completed_at: null,
        actual_pairs: null,
        outcome: null,
      })),
    };
  });
};

const posted = "100000000000000610";
/** What each team sends for its next game, and when; Barn Owls open theirs later. */
const messages = (side, opponent, day, time, own) => {
  const start = at(day, time);
  const defaults = {
    open_days: 7,
    ping_role: true,
    nudge: true,
    nudge_minutes: 2880,
    gameday: "noon",
    roster_publish_minutes: 120,
    max_lines: 3,
    max_pairs: 3,
    goalies: 1,
    min_dressed: 8,
    max_dressed: null,
    game_minutes: 75,
  };
  const settings = { ...defaults, ...own };
  const times = [
    ["whos-in", "Who’s in", start - settings.open_days * 24 * hour],
    ["nudge", "Nudge", start - settings.nudge_minutes * 60],
    ["game-day", "Game-day reminder", at(day, "12:00")],
    ["lineup", "Lineup", start - settings.roster_publish_minutes * 60],
  ].map(([key, label, when], index) => ({
    key,
    label,
    at: when,
    ...(when < pinned
      ? { channelId: posted, messageId: `10000000000000070${index}` }
      : { channelId: null, messageId: null }),
  }));
  return {
    settings,
    defaults,
    overrides: Object.keys(own),
    next: { id: `next-${side.id}`, opponent, starts_at: start, times },
  };
};
const sends = {
  [team.id]: messages(team, "Northshore", "2026-12-17", "21:30", {}),
  [team2.id]: messages(team2, "Wolves", "2026-12-20", "19:15", {
    open_days: 5,
  }),
};
/** The post as the server draws it, with the cast's answers. */
const example = async (kind) => {
  const file = new URL(
    `../fixtures/post-examples/${kind}.json`,
    import.meta.url,
  );
  const text = await fs.readFile(file, "utf8").catch(() => null);
  if (!text) return null;
  const drawn = JSON.parse(
    text
      .replace(
        "Kim, Rae, Bo, Nik and Dee",
        "Hollander, Shoresy, Dunlop, Dolo and Hitch",
      )
      .replace(":** Tay", ":** Conway")
      .replace(":** Sam", ":** Goldberg"),
  );
  return {
    ...drawn,
    post: { ...drawn.post, at: at("2026-12-10", "21:30"), channelId: posted },
  };
};
const card = await example("card");

/** The staff member in the head: a manager in Front Office, Hans at the bench. */
const answers = (self) => ({
  "/api/apps": (json) => ({
    ...json,
    apps: json.apps.map((app) => ({
      ...app,
      servers: app.servers.map((server) => ({
        ...server,
        identity: self,
      })),
    })),
  }),
  "/api/profile": (json) => ({
    ...json,
    profile: {
      ...json.profile,
      discord_name: self.name,
      name: self.name,
      person: { ...json.profile.person, ...self },
    },
  }),
  "/api/team/team": (json, search) => {
    const side = search.get("id") === team2.id ? team2 : team;
    return {
      ...json,
      team: { ...json.team, id: side.id, name: side.name },
      messages: sends[side.id],
    };
  },
  "/api/settings": (json, search) =>
    search.has("example")
      ? { ...card, guildId }
      : search.get("sync") === "1"
        ? syncs
        : search.get("home") === "1"
          ? {
              ...json,
              openIce,
              server: { ...json.server, teams: { count: 2, held: 1 } },
            }
          : json.messageDefaults
            ? { ...json, messageDefaults: sends[team.id].settings }
            : json,
  "/api/dashboard": (json) => ({
    ...json,
    ...(json.sessions && { sessions: planned(json.sessions) }),
    ...(json.requests && {
      requests: json.requests.map((request, index) => ({
        ...request,
        name: asked[index],
        number: numbers[asked[index]],
        hollow_id: "radius-3_8",
        created_at: pinnedMs - 3 * 24 * hour * 1000,
      })),
    }),
  }),
  "/api/team/overview-games": (json) => ({
    ...json,
    teams: json.teams.map((side) => ({ ...side, logo: logo(marks[side.id]) })),
    games: week,
  }),
  "/api/team/players": (json, search) =>
    search.get("status") === "review"
      ? {
          ...json,
          players: reviewed.map((name, index) => ({
            ...json.players[index % json.players.length],
            personId: `review-${index}`,
            key: `review-${index}`,
            name,
            number: numbers[name],
          })),
        }
      : json,
  "/api/team/league": (json) => ({
    ...json,
    held: [
      heldRow("fog-later", "edited", {
        field: "time",
        opponent: sides["fog-hawks"].name,
        startsAt: fogHawks,
        leagueAt: at("2026-12-23", "21:20"),
        sourceZone: null,
        source: "league",
        seenAt: pinned,
        tells: { players: 8, channel: true },
      }),
    ],
  }),
});

/** Changes `installAdmin`'s answers for the person in the head. */
export function staffOf(self) {
  const change = answers(self);
  const dressed = (key, value) => {
    if (key === "icon" && value) return logo("ice-owls");
    if (key === "cyclesPerBlade") return PASSES;
    const mark = marks[value?.id];
    return mark && "logo_emoji_id" in value
      ? { ...value, logo_emoji_id: mark }
      : value;
  };
  return (path, json, search) => {
    const told = change[path]?.(json, search) ?? json;
    const named = JSON.stringify(told).replaceAll(league.name, LEAGUE);
    return JSON.parse(named, dressed);
  };
}
