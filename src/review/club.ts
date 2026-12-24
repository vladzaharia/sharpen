import { Temporal } from "@js-temporal/polyfill";
import { setModule } from "../core/module-registry";
import {
  HOLLOW_CATALOG,
  type HollowStock,
  INITIAL_HOLLOWS,
  RING_CYCLE_CAPACITY,
} from "../hollows";
import type { SessionConfig } from "../model";
import { type Actor, DEFAULT_SETTINGS } from "../settings";
import { changeAnnouncement } from "../team/announcements";
import { saveDutiesOn, saveDutyOptIns } from "../team/duties";
import { addEvent } from "../team/events";
import { savePositions } from "../team/positions";
import { ensureRoster, publishRoster } from "../team/roster";
import { saveGameSettings } from "../team/settings";
import { localInstant } from "../team/timing";
import { DEFAULT_TIMEZONE } from "../zones";
import { ICE_OWLS, player } from "./cast";

// The identifiers have the shape the apps expect but exceed Discord's 64-bit range.
export const REVIEW_GUILD = "90000000000000000001";
export const REVIEW_USER = "90000000000000000002";
const TEAM_ROLE = "90000000000000000003";
const CAPTAIN_ROLE = "90000000000000000004";
// This account exists only inside the sample club, with no sign-in or DM channel.
export const REVIEW_ALTERNATE = "90000000000000000005";
const ALTERNATE_ROLE = "90000000000000000006";
const SEEDED = "review-club";
const HOLLOW = "radius-1_2";

export const reviewActor: Actor & {
  server: { id: string; name: string; icon: null };
} = {
  id: REVIEW_USER,
  name: "Hollander",
  permissions: "0",
  roles: [TEAM_ROLE, CAPTAIN_ROLE],
  server: { id: REVIEW_GUILD, name: "Ice Owls", icon: null },
};

// Only the migration ledger, the untouched catalog and constructor bookkeeping
// may precede a first seed. Even an unbound Workshop can already contain data.
function fresh({ kv, sql }: DurableObjectStorage) {
  for (const [key, value] of kv.list()) {
    if (
      (key === "messageStyle" && value === "profile-actions-v1") ||
      (key === "slot-scrub" && value === "done")
    )
      continue;
    if (key === "slot-pending" && Array.isArray(value) && !value.length)
      continue;
    return false;
  }
  const stock = sql.exec<HollowStock>("SELECT * FROM hollows").toArray();
  if (
    stock.length !== HOLLOW_CATALOG.length ||
    stock.some(
      (h) =>
        !HOLLOW_CATALOG.some((row) => row.id === h.id) ||
        h.enabled !== Number(INITIAL_HOLLOWS.includes(h.id)) ||
        h.uses ||
        h.ring_uses ||
        h.cycles_used ||
        h.generation !== 1 ||
        h.installed_at ||
        h.cycle_capacity !== RING_CYCLE_CAPACITY,
    )
  )
    return false;
  // A fresh team migration inserts the server defaults even with no team.
  if (
    sql
      .exec(`SELECT 1 FROM team_game_settings WHERE team_id != '*' OR
      open_days IS NOT 7 OR ping_role IS NOT 1 OR nudge IS NOT 1 OR nudge_minutes IS NOT 2880 OR
      gameday IS NOT 'noon' OR roster_publish_minutes IS NOT NULL OR max_lines IS NOT 3 OR
      max_pairs IS NOT 3 OR goalies IS NOT 1 OR min_dressed IS NOT 10 OR max_dressed IS NOT NULL OR
      game_minutes IS NOT 75 OR max_skaters IS NOT NULL OR max_goalies IS NOT NULL LIMIT 1`)
      .toArray().length
  )
    return false;
  // Local preview also stores the object name in a private Miniflare table.
  const tables = sql
    .exec<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*'
     AND name NOT GLOB '_cf_*' AND name NOT IN ('__miniflare_do_name','_migrations','team_game_settings','hollows')`,
    )
    .toArray();
  for (const { name } of tables) {
    if (
      sql
        .exec(`SELECT 1 FROM "${name.replaceAll('"', '""')}" LIMIT 1`)
        .toArray().length
    )
      return false;
  }
  return true;
}

// Two forward lines, two pairs, a goalie and a spare, plus players still deciding.
// Names, numbers and positions are the Ice Owls’ in the cast.
const players = (
  [
    [reviewActor.name, "in"],
    ["Dunlop", "in"],
    ["Shoresy", "in"],
    ["Dolo", "in"],
    ["Reed", "in"],
    ["Goldberg", "in"],
    ["Germaine", "in"],
    ["Braden", "in"],
    ["Moreau", "in"],
    ["Hitch", "in"],
    ["Conway", "in"],
    ["Jonesy", "in"],
    ["Mendoza", "maybe"],
    ["Averman", "out"],
    ["Wu", null],
    ["Michaels", null],
  ] as const
).map(([name, reply]) => {
  const { number, position } = player(ICE_OWLS, name);
  return [name, number, position, reply] as const;
});

function addPlayers(sql: SqlStorage, teamId: string, me: string, now: number) {
  sql.exec(
    "INSERT INTO members (id,name) VALUES (?,?)",
    REVIEW_USER,
    reviewActor.name,
  );
  return players.map(([name, number, position, reply]) => {
    const captain = name === reviewActor.name;
    const alternate = name === "Dolo";
    const id = captain ? me : crypto.randomUUID();
    sql.exec(
      "INSERT INTO people (id,name,number,team_id,origin,created_at) VALUES (?,?,?,?,?,?)",
      id,
      name,
      number,
      teamId,
      captain || alternate ? "discord" : "manual",
      now,
    );
    if (captain) {
      sql.exec(
        `INSERT INTO profiles (discord_id,person_id,preferred_hollow,current_hollow,registered_at,roles)
         VALUES (?,?,?,?,?,?)`,
        REVIEW_USER,
        id,
        HOLLOW,
        HOLLOW,
        now,
        JSON.stringify(reviewActor.roles),
      );
    } else if (alternate) {
      sql.exec(
        "INSERT INTO members(id,name) VALUES(?,?)",
        REVIEW_ALTERNATE,
        name,
      );
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,?,?)",
        REVIEW_ALTERNATE,
        id,
        JSON.stringify([TEAM_ROLE, ALTERNATE_ROLE]),
      );
      sql.exec(
        "INSERT INTO dm_channels(user_id,blocked_at,checked_at) VALUES(?,?,?)",
        REVIEW_ALTERNATE,
        now,
        now,
      );
    } else {
      // Hand-added players have neither a contact target nor an account.
      sql.exec(
        "INSERT INTO team_players (team_id,person_id,added_by,added_at) VALUES (?,?,?,?)",
        teamId,
        id,
        REVIEW_USER,
        now,
      );
    }
    savePositions(
      sql,
      id,
      position === "G"
        ? { kind: "goalie" }
        : {
            kind: "skater",
            C: null,
            W: null,
            D: null,
            [position]: 1,
          },
      captain ? "self" : "ca",
      REVIEW_USER,
      now,
      false,
    );
    return { id, name, reply };
  });
}

type Club = {
  sql: SqlStorage;
  teamId: string;
  me: string;
  members: ReturnType<typeof addPlayers>;
  date: Temporal.PlainDate;
  now: number;
};

function game(
  club: Club,
  days: number,
  time: string,
  opponent: string,
  home: boolean,
  score?: [number, number],
) {
  const { sql, teamId, me, members, date, now } = club;
  const id = crypto.randomUUID();
  const day = date.add({ days }).toString();
  const startsAt = localInstant(day, time, DEFAULT_TIMEZONE);
  const endsAt = startsAt + 75 * 60;
  const at = Math.min(now, startsAt) - 3600;
  sql.exec(
    `INSERT INTO games (id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,rink,locker_room,home,jersey,source,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'manual',?,?)`,
    id,
    teamId,
    startsAt,
    endsAt,
    DEFAULT_TIMEZONE,
    day,
    time,
    opponent,
    home ? "Pineglass Arena, Rink 2" : "Gullwing Ice Hall",
    home ? "3" : "6",
    Number(home),
    home ? "dark" : "light",
    at - 3600,
    at,
  );
  for (const [index, { id: person, name, reply }] of members.entries()) {
    // Leave the next matchup unanswered for Hollander and the later fixture open for everyone.
    if (
      !reply ||
      days > 7 ||
      (days > 0 && (person === me || name === "Jonesy"))
    )
      continue;
    const answeredAt = at - 3600 + (index + 1) * 180;
    sql.exec(
      `INSERT INTO availability (game_id,person_id,status,source,set_by,set_at,first_set_at,note)
       VALUES (?,?,?,?,?,?,?,?)`,
      id,
      person,
      reply,
      person === me ? "web" : "ca",
      me,
      answeredAt,
      answeredAt,
      days === 0 && name === "Dolo" ? "I have the spare jerseys." : "",
    );
  }
  if (days === 0 || days === 4) {
    const roster = ensureRoster(sql, id, me, at);
    if (days === 0) publishRoster(sql, id, me, roster.revision, at);
  }
  if (score) {
    const [us, them] = score;
    sql.exec(
      `UPDATE games SET status='final',goals_for=?,goals_against=?,result=?,decided_in='REG',
       result_source='ca',result_by=?,roll_call_confirmed_by=?,roll_call_confirmed_at=?,updated_at=? WHERE id=?`,
      us,
      them,
      us > them ? "W" : "L",
      REVIEW_USER,
      REVIEW_USER,
      startsAt,
      endsAt,
      id,
    );
    sql.exec(
      `INSERT INTO attendance (game_id,person_id,status,source,recorded_by,recorded_at)
       SELECT game_id,person_id,'here','confirm',?,? FROM availability WHERE game_id=? AND status='in'`,
      REVIEW_USER,
      startsAt,
      id,
    );
    sql.exec(
      `INSERT INTO game_awards (game_id,person_id,set_by,set_at) SELECT ?,id,?,? FROM people WHERE name=?`,
      id,
      REVIEW_USER,
      endsAt,
      us > them ? reviewActor.name : "Goldberg",
    );
  }
  return { id, startsAt };
}

function gameDay(club: Club, gameId: string, startsAt: number) {
  const { sql, teamId, me, now, members } = club;
  const alternate = members.find((m) => m.name === "Dolo");
  if (!alternate) throw new Error("Sample alternate missing.");
  const posted = now - 1800;
  changeAnnouncement(
    sql,
    { teamId, gameId, personId: alternate.id },
    {
      action: "announcement-add",
      id: crypto.randomUUID(),
      text: "The south lot is closed. Park by the skate shop.",
    },
    posted,
  );
  const event = addEvent(
    sql,
    { personId: me, mayManage: true },
    teamId,
    {
      id: crypto.randomUUID(),
      gameId,
      title: "Team photo",
      place: "North entrance",
      startsAt: startsAt - 40 * 60,
      endsAt: startsAt - 25 * 60,
    },
    posted,
  );
  sql.exec(
    `INSERT INTO event_answers (event_id,person_id,status,set_at)
     SELECT ?,person_id,status,? FROM availability WHERE game_id=? AND person_id<>?`,
    event.id,
    now,
    gameId,
    me,
  );
  saveDutiesOn(sql, teamId, ["pucks", "water"], now);
  for (const { id, name } of members) {
    if (name === "Dolo" || name === "Shoresy" || id === me)
      saveDutyOptIns(
        sql,
        id,
        teamId,
        [name === "Shoresy" ? "water" : "pucks"],
        now,
      );
  }
  // Record assignments directly. A real handover would also queue a DM.
  sql.exec(
    `INSERT INTO game_duties (game_id,duty,person_id,set_by,set_at)
     SELECT ?,duty,person_id,?,? FROM duty_optins WHERE team_id=? AND (person_id=? OR duty='water')`,
    gameId,
    me,
    now,
    teamId,
    me,
  );
}

function reservation(sql: SqlStorage, startsAt: number, guildId: string) {
  const session: SessionConfig = {
    id: crypto.randomUUID(),
    guildId,
    channelId: "90000000000000000005",
    creatorId: "90000000000000000006",
    description: "Ice Owls sharpening",
    startsAt,
    capacity: 6,
    slotMinutes: 5,
    priorityRoleId: null,
    publicAt: null,
  };
  // An existing booking appears on Hollander's calendar without a public session post.
  sql.exec(
    "INSERT INTO sessions (id,config) VALUES (?,?)",
    session.id,
    JSON.stringify(session),
  );
  sql.exec(
    "INSERT INTO reservations (session_id,slot,user_id,hollow_id) VALUES (?,0,?,?)",
    session.id,
    REVIEW_USER,
    HOLLOW,
  );
}

/** Once per isolated review Workshop after migration. The input clock is epoch milliseconds. */
export function seedReviewClub(
  storage: DurableObjectStorage,
  now: number,
  guildId = REVIEW_GUILD,
): void {
  const { kv, sql } = storage;
  storage.transactionSync(() => {
    if (kv.get(SEEDED) === true && kv.get("guild-id") === guildId) return;
    if (!fresh(storage))
      throw new Error("Review club requires a new Workshop.");
    const local =
      Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(
        DEFAULT_TIMEZONE,
      );
    // Allow at least 75 minutes for the pregame actions. Late arrivals
    // start with tomorrow's matchup and still have an open RSVP.
    const time =
      local.hour < 18 || local.hour >= 22
        ? "19:45"
        : local.hour < 20
          ? "21:30"
          : "23:15";
    const date = local.toPlainDate().add({ days: local.hour >= 22 ? 1 : 0 });
    const teamId = crypto.randomUUID();
    const me = crypto.randomUUID();
    kv.put("guild-id", guildId);
    kv.put("settings", {
      ...DEFAULT_SETTINGS,
      captainRoleId: CAPTAIN_ROLE,
      alternateRoleId: ALTERNATE_ROLE,
      team: { ...DEFAULT_SETTINGS.team, fetchScope: "off" },
    });
    setModule(storage, "stick-puck", false, REVIEW_USER, now);
    sql.exec(
      "INSERT INTO teams (id,name,label_color) VALUES (?,?,'#9ED5EF')",
      teamId,
      reviewActor.server.name,
    );
    sql.exec(
      "INSERT INTO team_roles (team_id,role_id,confirmed_by,confirmed_at) VALUES (?,?,?,?)",
      teamId,
      TEAM_ROLE,
      REVIEW_USER,
      now,
    );
    saveGameSettings(sql, teamId, {
      max_lines: 2,
      max_pairs: 2,
      nudge: false,
      ping_role: false,
      gameday: "off",
    });
    const joinedAt = date
      .subtract({ days: 21 })
      .toZonedDateTime(DEFAULT_TIMEZONE).epochMilliseconds;
    const members = addPlayers(sql, teamId, me, joinedAt);
    const club: Club = {
      sql,
      teamId,
      me,
      members,
      date,
      now: Math.floor(now / 1000),
    };
    game(club, -12, "20:15", "Copper Kites", false, [2, 3]);
    game(club, -5, "18:45", "Gullwing Lynx", true, [4, 2]);
    const today = game(club, 0, time, "Lake Lanterns", true);
    gameDay(club, today.id, today.startsAt);
    const next = game(club, 4, "20:30", "Copper Kites", false);
    reservation(sql, next.startsAt - 3600, guildId);
    game(club, 10, "19:00", "Gullwing Lynx", true);
    kv.put(SEEDED, true);
  });
}
