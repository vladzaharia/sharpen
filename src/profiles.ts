import { WALK_IN } from "./copy";
import {
  type JerseySettings,
  jerseySettings,
  storedJerseys,
} from "./core/jerseys";
import { logoEmoji, TeamLogos } from "./core/team-logos";
import { HOLLOW_CATALOG } from "./hollows";
import { InputError } from "./model";
import {
  namesOf,
  numberKey,
  numbersOf,
  sameNumber,
  spellingsOf,
  storedNumber,
} from "./people/facts";
import { isKeptAway, liftMark } from "./people/removed";
import { agreedNumber, type Membership } from "./player/registration";
import { avatarHash, isSnowflake } from "./protocol";
import type { Actor } from "./settings";
import { removeTeamGames } from "./team/games";
import { pruneDivisionRows } from "./team/league/division-rows";
import { currentRoster } from "./team/league/matching";
import {
  sameTeam,
  TEAM_EDIT_CHANGED,
  TEAM_EDIT_REMOVED,
  teamSnapshot,
} from "./team-edit";

export type Team = Partial<JerseySettings> & {
  id: string;
  name: string;
  role_ids: string[];
  logo_emoji_id: string | null;
  logo_emoji_name: string | null;
  label_color: string;
};
type ProfileDetail = "identity" | "sharpening";
export type Person = {
  id: string;
  name: string;
  /** The number they wear, as every screen shows it. */
  number: string;
  /** The saved one, where it differs: only an edit form reads it. */
  stored_number?: string;
  team_id: string | null;
  team_override: string;
};
export type Profile = {
  discord_id: string;
  discord_name: string;
  /** The name to read; `person.name` is only what they registered. */
  name: string;
  avatar?: string | null;
  person: Person;
  registered_at: number | null;
  preferred_hollow: string | null;
  current_hollow: string | null;
  team: Team | null;
  team_name: string;
  codes: { id: string; code: string; label: string; created_at: number }[];
  reservations: {
    session_id: string;
    description: string;
    channel_id: string;
    starts_at: number;
    session_starts_at: number;
    slot: number;
    hollow_id: string;
    completed_at: number | null;
    actual_hollow_id: string | null;
    actual_cycles_per_blade: number | null;
    actual_pairs?: number | null;
    outcome: string | null;
    cancelled: number;
    hollow_change: number;
  }[];
  history: {
    id: number;
    session_id: string;
    description: string;
    hollow_id: string;
    created_at: number;
    cycles: number | null;
    passes_per_blade?: number | null;
    pairs?: number | null;
  }[];
  used_hollows: { hollow_id: string; completed: number; last_used: number }[];
};
type ProfileRow = Omit<Person, "id"> &
  Pick<
    Profile,
    | "registered_at"
    | "preferred_hollow"
    | "current_hollow"
    | "discord_id"
    | "discord_name"
  > & {
    avatar: string | null;
    person_id: string;
    roles: string;
  };
const GONE_AFTER_MS = 3600_000;
const profileTables = `FROM profiles JOIN people ON people.id=profiles.person_id
  JOIN members ON members.id=profiles.discord_id`;
// One profile per Discord account. Directory search and Home use the same
// inclusion rule even across departures, rejoining and account merges.
const registeredProfile = `profiles.registered_at IS NOT NULL
  AND members.left_at IS NULL AND people.merged_into IS NULL`;
const profileColumns = (
  detail: ProfileDetail,
) => `profiles.discord_id, profiles.person_id, profiles.registered_at, profiles.roles,
  ${detail === "identity" ? "NULL AS preferred_hollow, NULL AS current_hollow" : "profiles.preferred_hollow, profiles.current_hollow"},
  members.name AS discord_name, members.avatar, people.name, people.number, people.team_id, people.team_override`;

export type GuildMember = {
  user: {
    id: string;
    username?: string;
    global_name?: string | null;
    avatar?: string | null;
    bot?: boolean;
  };
  nick?: string | null;
  roles: string[];
};
export type SkateLabel = {
  id: string;
  code: string;
  profile_id: string | null;
  label: string;
  created_at: number;
  batch_id: string;
  revoked_at: number | null;
  /** When the code was claimed in the shared directory. */
  published_at?: number | null;
};

// Two full print runs a day is more than a shop needs, and each label costs a row in a directory every server shares.
export const LABELS_PER_DAY = 1000;
// Labels are never deleted; this is years of printing for a large club.
export const LABELS_PER_SERVER = 10_000;

// Controls, direction marks, line breaks, zero-width spaces and stray tag characters. Joiners stay (scripts
// and emoji need them), and so do the tags that spell a flag.
const UNSEEN =
  /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}\u200B\u2060\uFEFF]|(?<!\u{1F3F4}[\u{E0020}-\u{E007E}]*)[\u{E0000}-\u{E007F}]/gu;
const BLANK = /[\p{Default_Ignorable_Code_Point}\p{C}\p{Z}\s\u2800]/gu;
/** A name as it is stored: empty when nothing in it can be seen. */
export function cleanName(value: string) {
  const name = value.replace(UNSEEN, "").trim();
  return name.replace(BLANK, "") ? name : "";
}

const text = (value: unknown, max: number) => {
  if (typeof value !== "string" || value.length > max)
    throw new InputError("Enter a valid name, team, and jersey number.");
  return cleanName(value);
};
export const validCode = (code: string) =>
  /^[0-9A-HJKMNP-TV-Z]{12}$/.test(code);
const validUuid = (id: string) =>
  /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id);
function preference(value: unknown) {
  if (value === undefined || value === null || value === "") return null;
  const hollow = HOLLOW_CATALOG.find((entry) => entry.id === value);
  if (!hollow) throw new InputError("Choose a valid hollow.");
  return hollow.id;
}
export function newLabelCode() {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  return Array.from(
    crypto.getRandomValues(new Uint8Array(12)),
    (byte) => alphabet[byte & 31],
  ).join("");
}

/**
 * Points an account at another person (account merge and unlink, design 6.5). Sharpening data is keyed by
 * the Discord id, so it stays with the account; a merged-away person is never an account's person.
 */
export function repointProfile(
  sql: Pick<SqlStorage, "exec">,
  discordId: string,
  personId: string,
) {
  if (
    !sql
      .exec(
        "SELECT 1 FROM people WHERE id = ? AND merged_into IS NULL",
        personId,
      )
      .toArray().length
  )
    throw new InputError("Player not found.");
  if (
    !sql.exec(
      "UPDATE profiles SET person_id = ? WHERE discord_id = ?",
      personId,
      discordId,
    ).rowsWritten
  )
    throw new InputError("Profile not found.");
}

// All callers run writes within the Workshop's synchronous transaction.
export class Profiles {
  constructor(
    private sql: SqlStorage,
    private teamOn: () => boolean = () => true,
  ) {}

  /** The shared people and teams tables, created before anything reads or alters them. */
  createTables() {
    if (
      !this.sql
        .exec<{ name: string }>("PRAGMA table_info(members)")
        .toArray()
        .some((column) => column.name === "avatar")
    )
      this.sql.exec("ALTER TABLE members ADD COLUMN avatar TEXT");
    if (
      !this.sql
        .exec<{ name: string }>("PRAGMA table_info(members)")
        .toArray()
        .some((column) => column.name === "left_at")
    )
      this.sql.exec("ALTER TABLE members ADD COLUMN left_at INTEGER");
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS teams (
        id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        role_id TEXT UNIQUE, logo_emoji_id TEXT, logo_emoji_name TEXT, label_color TEXT NOT NULL DEFAULT '#C3E8DE',
        jerseys TEXT
      );
      CREATE TABLE IF NOT EXISTS people (
        id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', number TEXT NOT NULL DEFAULT '',
        team_id TEXT REFERENCES teams(id), team_override TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS profiles (
        discord_id TEXT PRIMARY KEY, person_id TEXT NOT NULL UNIQUE REFERENCES people(id),
        preferred_hollow TEXT, current_hollow TEXT, registered_at INTEGER, roles TEXT NOT NULL DEFAULT '[]'
      );
      CREATE TABLE IF NOT EXISTS skate_labels (
        code TEXT PRIMARY KEY, profile_id TEXT REFERENCES profiles(discord_id),
        label TEXT NOT NULL, created_at INTEGER NOT NULL, id TEXT NOT NULL UNIQUE,
        batch_id TEXT NOT NULL, revoked_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS member_sync_seen (discord_id TEXT PRIMARY KEY);
      CREATE INDEX IF NOT EXISTS skate_labels_owner ON skate_labels(profile_id);
      CREATE INDEX IF NOT EXISTS skate_labels_batch ON skate_labels(batch_id);
      CREATE INDEX IF NOT EXISTS events_person ON events(user_id, kind, created_at);
    `);
  }

  initialize() {
    this.createTables();
    // Preserve identities, reservations, requests, and history from before profiles existed.
    for (const { id } of this.sql
      .exec<{ id: string }>(
        `SELECT user_id AS id FROM events UNION SELECT user_id FROM reservations
         UNION SELECT user_id FROM requests`,
      )
      .toArray())
      if (!isKeptAway(this.sql, id))
        this.sql.exec(
          "INSERT OR IGNORE INTO members(id, name) VALUES (?, ?)",
          id,
          id,
        );
    for (const member of this.sql
      .exec<{ id: string; name: string }>(
        "SELECT id, name FROM members WHERE id NOT IN (SELECT discord_id FROM profiles)",
      )
      .toArray())
      this.ensure({ ...member, roles: [], permissions: "0" });
  }

  /**
   * Saves the person behind a request or a sync. Somebody removed stays away: nothing is written
   * for them until their own press or a write (`press`).
   */
  ensure(actor: Actor) {
    if (isKeptAway(this.sql, actor.id)) return;
    this.sql.exec(
      "INSERT INTO members(id, name) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name",
      actor.id,
      actor.name,
    );
    const avatar = avatarHash(actor.avatar);
    if (avatar !== undefined)
      this.sql.exec("UPDATE members SET avatar=? WHERE id=?", avatar, actor.id);
    if (
      !this.sql
        .exec("SELECT discord_id FROM profiles WHERE discord_id=?", actor.id)
        .toArray().length
    ) {
      const id = crypto.randomUUID();
      this.sql.exec("INSERT INTO people(id) VALUES (?)", id);
      this.sql.exec(
        "INSERT INTO profiles(discord_id, person_id, roles) VALUES (?, ?, ?)",
        actor.id,
        id,
        JSON.stringify(actor.roles),
      );
    } else
      this.sql.exec(
        "UPDATE profiles SET roles=? WHERE discord_id=?",
        JSON.stringify(actor.roles),
        actor.id,
      );
  }

  /**
   * `ensure` for their own press or a write: somebody who was removed is a new, empty person from
   * here on. Never for a read, a sync or what somebody else does about them.
   */
  press(actor: Actor) {
    if (!liftMark(this.sql, actor.id, () => this.ensure(actor)))
      this.ensure(actor);
  }

  /**
   * A member object came with this request: they are in the server. Only somebody marked as missing
   * changes, and takes this request's roles; `ensure` cannot tell, so it clears nothing.
   */
  seen(actor: Actor) {
    const back = this.sql
      .exec(
        "UPDATE members SET left_at = NULL, gone_at = NULL WHERE id = ? AND (left_at IS NOT NULL OR gone_at IS NOT NULL) RETURNING id",
        actor.id,
      )
      .toArray().length;
    if (back)
      this.sql.exec(
        "UPDATE profiles SET roles = ? WHERE discord_id = ?",
        JSON.stringify(actor.roles),
        actor.id,
      );
  }

  importMembers(members: GuildMember[]) {
    let count = 0;
    for (const member of members) {
      if (member.user.bot || !isSnowflake(member.user.id)) continue;
      if (isKeptAway(this.sql, member.user.id)) continue;
      this.ensure({
        id: member.user.id,
        name:
          member.nick ||
          member.user.global_name ||
          member.user.username ||
          member.user.id,
        roles: member.roles,
        avatar: avatarHash(member.user.avatar),
        permissions: "0",
      });
      // Listed by the server: present again.
      this.sql.exec(
        "UPDATE members SET left_at = NULL, gone_at = NULL WHERE id = ?",
        member.user.id,
      );
      this.sql.exec(
        "INSERT OR IGNORE INTO member_sync_seen(discord_id) VALUES (?)",
        member.user.id,
      );
      count++;
    }
    return count;
  }

  /** Starts a member pass at the beginning of the list: nobody is seen yet. */
  beginMemberPass() {
    this.sql.exec("DELETE FROM member_sync_seen");
  }

  /**
   * Ends a full member pass: the people it did not list have left the server. Returns their
   * person ids (none when the pass listed nobody, which is a bad listing and not an exodus, or when it did not begin at
   * the start of the list, so its seen list is partial).
   */
  finishMemberPass(full: boolean): string[] {
    const listed = this.sql
      .exec<{ n: number }>("SELECT COUNT(*) AS n FROM member_sync_seen")
      .one().n;
    const gone =
      listed && full
        ? this.sql
            .exec<{ person_id: string }>(
              "SELECT person_id FROM profiles WHERE discord_id NOT IN (SELECT discord_id FROM member_sync_seen)",
            )
            .toArray()
            .map((row) => row.person_id)
        : [];
    // Gone needs a second whole pass, an hour or more after the first that missed them.
    if (listed && full)
      this.sql.exec(
        "UPDATE members SET gone_at = ?1 WHERE gone_at IS NULL AND left_at <= ?2 AND id IN (SELECT discord_id FROM profiles) AND id NOT IN (SELECT discord_id FROM member_sync_seen)",
        Date.now(),
        Date.now() - GONE_AFTER_MS,
      );
    if (listed && full)
      this.sql.exec(
        "UPDATE members SET left_at = COALESCE(left_at, ?) WHERE id IN (SELECT discord_id FROM profiles) AND id NOT IN (SELECT discord_id FROM member_sync_seen)",
        Date.now(),
      );
    this.sql.exec("DELETE FROM member_sync_seen");
    return gone;
  }

  teams(): Team[] {
    const roles = new Map<string, string[]>();
    for (const row of this.sql
      .exec<{ team_id: string; role_id: string }>(
        "SELECT team_id, role_id FROM team_roles ORDER BY confirmed_at, role_id",
      )
      .toArray())
      roles.set(row.team_id, [...(roles.get(row.team_id) ?? []), row.role_id]);
    return this.sql
      .exec<
        Omit<Team, "role_ids" | keyof JerseySettings> & {
          jerseys: string | null;
        }
      >(
        "SELECT id, name, logo_emoji_id, logo_emoji_name, label_color, jerseys FROM teams ORDER BY name COLLATE NOCASE",
      )
      .toArray()
      .map(({ jerseys, ...team }) => ({
        ...team,
        ...storedJerseys(jerseys),
        role_ids: roles.get(team.id) ?? [],
      }));
  }
  saveTeam(input: Record<string, unknown>) {
    const name = text(input.name, 80);
    if (!name) throw new InputError("Enter a team name.");
    const id = input.id ? String(input.id) : crypto.randomUUID();
    if (!validUuid(id)) throw new InputError("Choose a valid team.");
    const teams = this.teams();
    const before = teams.find((team) => team.id === id);
    // Existing web editors send a baseline. Check it inside the caller's
    // mutation transaction, after replay detection and before the upsert.
    if (input.expectedTeam !== undefined) {
      if (!before) throw new InputError(TEAM_EDIT_REMOVED);
      const state = new TeamLogos(this.sql).state(id);
      if (!state || !sameTeam(teamSnapshot(before, state), input.expectedTeam))
        throw new InputError(TEAM_EDIT_CHANGED);
    }
    const logo = input.logoEmojiId || null;
    const logoName = logo ? text(input.logoEmojiName || "team", 32) : null;
    if (logo) logoEmoji(logo, logoName);
    if (
      teams.some(
        (t) =>
          t.id !== id &&
          t.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
      )
    )
      throw new InputError("That team name is already assigned.");
    const color = input.labelColor ?? before?.label_color ?? "#C3E8DE";
    if (typeof color !== "string" || !/^#[a-f\d]{6}$/i.test(color))
      throw new InputError("Choose a label color.");
    // Older editors and imports omit both fields. Only an explicit null clears them.
    let jerseys = jerseySettings(before);
    if (input.jerseyColors === null && input.loginJersey === undefined)
      jerseys = undefined;
    else if (
      input.jerseyColors !== undefined ||
      input.loginJersey !== undefined
    ) {
      jerseys = jerseySettings(input);
      if (!jerseys)
        throw new InputError("Choose four jersey colors and a sign-in option.");
    }
    this.sql.exec(
      `INSERT INTO teams (id, name, logo_emoji_id, logo_emoji_name, label_color, jerseys)
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
       name=excluded.name, logo_emoji_id=excluded.logo_emoji_id,
       logo_emoji_name=excluded.logo_emoji_name, label_color=excluded.label_color, jerseys=excluded.jerseys`,
      id,
      name,
      logo,
      logoName,
      color,
      jerseys ? JSON.stringify(jerseys) : null,
    );
    // A picked emoji or a new upload is the upload source; the league image and
    // the source chosen before a save are otherwise left alone.
    const hash = typeof input.logoImage === "string" ? input.logoImage : null;
    if (hash) new TeamLogos(this.sql).adopt(id, hash);
    else if (logo && (before?.logo_emoji_id ?? null) !== logo)
      this.sql.exec(
        "UPDATE teams SET logo_source = 'upload', upload_image = NULL WHERE id = ?",
        id,
      );
    else if (!logo && before?.logo_emoji_id)
      this.sql.exec(
        "UPDATE teams SET logo_source = 'league', upload_image = NULL WHERE id = ?",
        id,
      );
    return id;
  }
  deleteTeam(id: string) {
    const team = this.teams().find((t) => t.id === id);
    if (!team) throw new InputError("Team not found.");
    removeTeamGames(this.sql, id);
    // Keep the member's confirmed team text when its configuration is removed.
    this.sql.exec(
      "UPDATE people SET team_override=CASE WHEN team_override='' THEN ? ELSE team_override END, team_id=NULL WHERE team_id=?",
      team.name,
      id,
    );
    this.sql.exec("DELETE FROM team_roles WHERE team_id=?", id);
    this.sql.exec("DELETE FROM teams WHERE id=?", id);
    pruneDivisionRows(this.sql);
  }
  registeredCount() {
    return this.sql
      .exec<{ total: number }>(
        `SELECT COUNT(*) AS total ${profileTables} WHERE ${registeredProfile}`,
      )
      .one().total;
  }
  private wearing(number: string, teamOn: boolean) {
    return [...numbersOf(this.sql, undefined, undefined, { teamOn })].flatMap(
      ([id, worn]) => (sameNumber(worn, number) ? [id] : []),
    );
  }
  /** Who a typed search finds by any spelling of their name or by the number they wear. */
  private matching(
    names: Map<string, string[]>,
    query: string,
    teamOn: boolean,
  ) {
    const worn = numbersOf(this.sql, undefined, undefined, {
      teamOn,
    });
    return [...names].flatMap(([id, spellings]) =>
      [...spellings, worn.get(id) ?? ""].some((value) =>
        value.toLowerCase().includes(query),
      )
        ? [id]
        : [],
    );
  }
  list(
    query = "",
    offset = 0,
    detail: ProfileDetail = "sharpening",
    registered = false,
    number?: string,
    teamOn = this.teamOn(),
  ) {
    const found = number
      ? "people.id IN (SELECT value FROM json_each(?))"
      : "(instr(lower(members.name || ' ' || COALESCE(teams.name, '') || ' ' || people.team_override), lower(?)) > 0 OR people.id IN (SELECT value FROM json_each(?)))";
    const matches = `${profileTables} LEFT JOIN teams ON teams.id=people.team_id
      WHERE ${registered ? `${registeredProfile} AND` : ""}
      ${found}`;
    const names = spellingsOf(this.sql, undefined, { teamOn });
    const typed = query.slice(0, 100);
    const terms = number
      ? [JSON.stringify(this.wearing(number.slice(0, 100), teamOn))]
      : [
          typed,
          JSON.stringify(this.matching(names, typed.toLowerCase(), teamOn)),
        ];
    const shown = JSON.stringify(
      Object.fromEntries([...names].map(([id, [name]]) => [id, name])),
    );
    const start = Math.floor(offset);
    const rows = this.sql
      .exec<ProfileRow>(
        `SELECT ${profileColumns(detail)} ${matches}
       ORDER BY COALESCE((SELECT value FROM json_each(?) WHERE key = people.id), members.name) COLLATE NOCASE, profiles.discord_id LIMIT 100 OFFSET ?`,
        ...terms,
        shown,
        Number.isSafeInteger(start) ? Math.max(0, start) : 0,
      )
      .toArray();
    const teams = this.teams();
    return {
      teams,
      profiles: this.profilesOf(rows, detail, teams, teamOn),
      total: this.sql
        .exec<{ total: number }>(
          `SELECT COUNT(*) AS total ${matches}`,
          ...terms,
        )
        .one().total,
    };
  }
  /** What somebody who was removed reads of themselves: not signed up, and nothing is saved. */
  blank(actor: Actor): Profile {
    return this.profile(
      {
        discord_id: actor.id,
        discord_name: actor.name,
        person_id: "",
        roles: JSON.stringify(actor.roles),
        avatar: null,
        name: "",
        number: "",
        team_id: null,
        team_override: "",
        registered_at: null,
        preferred_hollow: null,
        current_hollow: null,
      },
      "sharpening",
      this.teams(),
    );
  }

  read(id: string, detail: ProfileDetail = "sharpening"): Profile {
    const row = this.sql
      .exec<ProfileRow>(
        `SELECT ${profileColumns(detail)} ${profileTables} WHERE profiles.discord_id=?`,
        id,
      )
      .toArray()[0];
    if (!row) throw new InputError("Profile not found.");
    const [profile] = this.profilesOf([row], detail, this.teams());
    return profile as Profile;
  }
  /** Each with the number they wear; the saved one is beside it, for the form that changes it. */
  private profilesOf(
    rows: ProfileRow[],
    detail: ProfileDetail,
    teams: Team[],
    teamOn = this.teamOn(),
  ): Profile[] {
    const ids = rows.map((row) => row.person_id);
    const worn = numbersOf(this.sql, ids, undefined, { teamOn });
    const called = namesOf(this.sql, ids, { teamOn });
    return rows.map((row) => {
      const profile = this.profile(row, detail, teams);
      profile.name = called.get(row.person_id) ?? profile.name;
      profile.person.stored_number = profile.person.number;
      profile.person.number = worn.get(row.person_id) || profile.person.number;
      return profile;
    });
  }
  private profile(
    row: ProfileRow,
    detail: ProfileDetail,
    teams: Team[],
  ): Profile {
    const id = row.discord_id;
    let team = teams.find((candidate) => candidate.id === row.team_id);
    if (!team && !row.registered_at) {
      const roles = new Set<string>(JSON.parse(row.roles));
      const matches = teams.filter((candidate) =>
        candidate.role_ids.some((role) => roles.has(role)),
      );
      if (matches.length === 1) team = matches[0];
    }
    const identity = {
      discord_id: row.discord_id,
      discord_name: row.discord_name,
      name: row.name || row.discord_name,
      avatar: row.avatar,
      person: {
        id: row.person_id,
        name: row.name,
        number: row.number,
        team_id: row.team_id,
        team_override: row.team_override,
      },
      registered_at: row.registered_at,
      preferred_hollow: row.preferred_hollow,
      current_hollow: row.current_hollow,
      team: team ?? null,
      team_name: row.team_override || team?.name || "",
    };
    if (detail === "identity")
      return {
        ...identity,
        codes: [],
        reservations: [],
        history: [],
        used_hollows: [],
      };
    return {
      ...identity,
      codes: this.sql
        .exec<Profile["codes"][number]>(
          "SELECT id, code, label, created_at FROM skate_labels WHERE profile_id=? AND revoked_at IS NULL ORDER BY created_at, code",
          id,
        )
        .toArray(),
      reservations: this.sql
        .exec<Profile["reservations"][number]>(
          `SELECT session_id, slot, hollow_id, completed_at, hollow_change, actual_hollow_id, actual_cycles_per_blade, actual_pairs, outcome,
        json_extract(config, '$.description') AS description, json_extract(config, '$.channelId') AS channel_id, json_extract(config, '$.startsAt') AS session_starts_at,
        json_extract(config, '$.startsAt') + slot * COALESCE(json_extract(config, '$.slotMinutes'), 5) * 60 AS starts_at,
        COALESCE(json_extract(config, '$.cancelled'), 0) AS cancelled
        FROM reservations JOIN sessions ON sessions.id=reservations.session_id WHERE user_id=? ORDER BY starts_at DESC`,
          id,
        )
        .toArray(),
      history: this.sql
        .exec<Profile["history"][number]>(
          `SELECT events.id, session_id, events.hollow_id, events.created_at,
        COALESCE(json_extract(config, '$.description'), ?) AS description,
        usage_log.cycles, usage_log.uses AS pairs, usage_log.cycles / NULLIF(2 * usage_log.uses,0) AS passes_per_blade FROM events LEFT JOIN sessions ON sessions.id=events.session_id
        LEFT JOIN usage_log ON usage_log.id='booking:' || events.session_id || ':' || events.user_id OR usage_log.id='event:' || events.session_id || ':' || events.user_id OR usage_log.id=events.session_id
        WHERE user_id=? AND kind='completed' ORDER BY events.created_at DESC, events.id DESC LIMIT 200`,
          WALK_IN,
          id,
        )
        .toArray(),
      used_hollows: this.sql
        .exec<Profile["used_hollows"][number]>(
          "SELECT hollow_id, COUNT(*) AS completed, MAX(created_at) AS last_used FROM events WHERE user_id=? AND kind='completed' GROUP BY hollow_id ORDER BY last_used DESC",
          id,
        )
        .toArray(),
    };
  }
  profileIdForCode(code: string) {
    const row = this.sql
      .exec<{ profile_id: string | null }>(
        "SELECT profile_id FROM skate_labels WHERE code=? AND revoked_at IS NULL",
        code,
      )
      .toArray()[0];
    if (!row) throw new InputError("QR code not found.");
    if (!row.profile_id) throw new InputError("QR code is unassigned.");
    return row.profile_id;
  }
  /** The numbers the others of these teams wear, by comparing key, with who wears each. */
  numbersTaken(
    personId: string,
    teamIds: readonly string[],
    members: (teamId: string) => readonly string[],
  ) {
    const taken = new Map<string, string>();
    const teamOn = this.teamOn();
    for (const teamId of teamIds) {
      const others = this.sql
        .exec<{ id: string }>(
          "SELECT id FROM people WHERE (team_id = ? OR id IN (SELECT value FROM json_each(?))) AND id != ? AND merged_into IS NULL",
          teamId,
          JSON.stringify(members(teamId)),
          personId,
        )
        .toArray();
      const ids = others.map((row) => row.id);
      const worn = numbersOf(this.sql, ids, teamId, { teamOn });
      const called = namesOf(this.sql, ids, { teamOn });
      for (const row of others) {
        const number = worn.get(row.id);
        if (number)
          taken.set(numberKey(number), called.get(row.id) ?? "Player");
      }
    }
    if (!teamOn) return taken;
    // Somebody on the league's roster with no account here still wears theirs.
    const mine = new Set(
      currentRoster(this.sql, personId).map((r) => r.player_ref),
    );
    // A linked person on the roster goes by their own name, not the league's.
    const linked = new Map(
      this.sql
        .exec<{ ref: string; person_id: string }>(
          "SELECT provider || ':' || league_ref || ':' || player_ref AS ref, person_id FROM player_league_links WHERE conflict IS NULL",
        )
        .toArray()
        .map((row) => [row.ref, row.person_id]),
    );
    const theirs = namesOf(this.sql, [...linked.values()]);
    for (const row of currentRoster(this.sql))
      if (teamIds.includes(row.team_id) && !mine.has(row.player_ref)) {
        const person = linked.get(
          `${row.provider}:${row.league_ref}:${row.player_ref}`,
        );
        taken.set(
          numberKey(row.roster_number),
          (person && theirs.get(person)) || row.name,
        );
      }
    return taken;
  }
  register(
    id: string,
    input: Record<string, unknown>,
    memberships: Membership[] = [],
    /** The number asked for is a teammate's: save the rest, still without one. */
    { unnumbered = false } = {},
  ) {
    const profile = this.read(id);
    const name = text(input.name, 80);
    const needsNumber =
      !memberships.length || memberships.some((team) => !team.numeral);
    const number = storedNumber(
      needsNumber
        ? text(input.number, 2)
        : agreedNumber(memberships.map((team) => team.numeral)),
    );
    const teamName = memberships.length ? "" : text(input.team, 80);
    if (
      !name ||
      (needsNumber && !/^\d{1,2}$/.test(number) && !(unnumbered && !number)) ||
      (!memberships.length && !teamName)
    )
      throw new InputError("Enter your name, team, and number (0–99 or 00).");
    const hollow =
      input.preferredHollow === undefined
        ? profile.preferred_hollow
        : preference(input.preferredHollow);
    const current = input.currentHollow || null;
    if (current !== null && !HOLLOW_CATALOG.some((h) => h.id === current))
      throw new InputError("Choose a valid current hollow.");
    if (input.currentHollowConfirmed === true)
      this.sql.exec(
        "UPDATE profiles SET current_hollow=? WHERE discord_id=?",
        current,
        id,
      );
    const team = teamName
      ? this.teams().find(
          (t) => t.name.toLocaleLowerCase() === teamName.toLocaleLowerCase(),
        )
      : memberships.length === 1
        ? memberships[0]
        : undefined;
    this.sql.exec(
      "UPDATE people SET name=?, number=COALESCE(NULLIF(?,''),number), team_id=?, team_override=? WHERE id=?",
      name,
      number,
      team?.id ?? null,
      team ? "" : teamName,
      profile.person.id,
    );
    this.sql.exec(
      "UPDATE profiles SET preferred_hollow=?, registered_at=COALESCE(registered_at, ?) WHERE discord_id=?",
      hollow,
      Date.now(),
      id,
    );
  }
  setPreferredHollow(id: string, value: unknown) {
    const saved = this.sql
      .exec<{ discord_id: string }>(
        "UPDATE profiles SET preferred_hollow=? WHERE discord_id=? AND registered_at IS NOT NULL RETURNING discord_id",
        preference(value),
        id,
      )
      .toArray();
    if (!saved.length) throw new InputError("Create a player profile first.");
  }
  confirmHollows(id: string, input: Record<string, unknown>) {
    if (
      input.currentHollow === undefined ||
      input.preferredHollow === undefined ||
      input.expectedCurrentHollow === undefined ||
      input.expectedPreferredHollow === undefined
    )
      throw new InputError("Confirm the hollow on the skates.");
    const current = preference(input.currentHollow);
    const preferred = preference(input.preferredHollow);
    if (!current || !preferred)
      throw new InputError("Choose the preferred and current hollows.");
    const saved = this.sql
      .exec(
        `UPDATE profiles SET current_hollow=?, preferred_hollow=? WHERE discord_id=?
       AND current_hollow IS ? AND preferred_hollow IS ? RETURNING discord_id`,
        current,
        preferred,
        id,
        preference(input.expectedCurrentHollow),
        preference(input.expectedPreferredHollow),
      )
      .toArray();
    if (!saved.length)
      throw new InputError("Hollows changed. Reopen this player to review.");
    if (current === input.expectedCurrentHollow) return [];
    return this.updateReservationHollows(id, current);
  }
  recordCut(id: string, hollow: string) {
    const changed = this.sql
      .exec(
        "UPDATE profiles SET current_hollow=? WHERE discord_id=? AND current_hollow IS NOT ? RETURNING discord_id",
        hollow,
        id,
        hollow,
      )
      .toArray();
    return changed.length ? this.updateReservationHollows(id, hollow) : [];
  }
  // Puts back the hollow a completion replaced, unless the profile moved on since.
  restoreCut(id: string, expected: string, prior: string | null) {
    const restored = this.sql
      .exec(
        "UPDATE profiles SET current_hollow=? WHERE discord_id=? AND current_hollow IS ? RETURNING discord_id",
        prior,
        id,
        expected,
      )
      .toArray();
    return restored.length && prior
      ? this.updateReservationHollows(id, prior)
      : [];
  }
  private updateReservationHollows(id: string, current: string) {
    return this.sql
      .exec<{ session_id: string }>(
        `UPDATE reservations SET hollow_change=CASE WHEN hollow_id=? THEN 0 ELSE 1 END
       WHERE user_id=? AND completed_at IS NULL AND hollow_change IS NOT (CASE WHEN hollow_id=? THEN 0 ELSE 1 END)
       RETURNING session_id`,
        current,
        id,
        current,
      )
      .toArray();
  }
  createLabels(count: unknown, batchId: string) {
    if (
      typeof count !== "number" ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > 200
    )
      throw new InputError("Create 1–200 labels per batch.");
    const made = this.sql
      .exec<{ total: number; today: number }>(
        "SELECT COUNT(*) AS total, COUNT(CASE WHEN created_at > ? THEN 1 END) AS today FROM skate_labels",
        Date.now() - 86_400_000,
      )
      .one();
    if (made.total + count > LABELS_PER_SERVER)
      throw new InputError("This server has reached its label limit.");
    if (made.today + count > LABELS_PER_DAY)
      throw new InputError("That is today's label limit. Try again tomorrow.");
    for (let i = 0; i < count; i++) {
      let code = newLabelCode();
      while (
        this.sql
          .exec("SELECT code FROM skate_labels WHERE code=?", code)
          .toArray().length
      )
        code = newLabelCode();
      this.sql.exec(
        "INSERT INTO skate_labels (code, label, created_at, id, batch_id) VALUES (?, 'Skates', ?, ?, ?)",
        code,
        Date.now(),
        crypto.randomUUID(),
        batchId,
      );
    }
  }
  label(code: string) {
    const row = this.sql
      .exec<SkateLabel>("SELECT * FROM skate_labels WHERE code=?", code)
      .toArray()[0];
    if (!row) throw new InputError("QR code not found.");
    return row;
  }
  labels(
    query = "",
    state = "",
    batch = "",
    offset = 0,
    teamOn = this.teamOn(),
  ) {
    const matches = `FROM skate_labels LEFT JOIN people ON people.id=(SELECT person_id FROM profiles WHERE discord_id=skate_labels.profile_id)
      WHERE (instr(lower(code || ' ' || label),lower(?))>0 OR people.id IN (SELECT value FROM json_each(?)))
      AND (?='' OR batch_id=?) AND (?='' OR (?='unassigned' AND profile_id IS NULL AND revoked_at IS NULL) OR (?='assigned' AND profile_id IS NOT NULL AND revoked_at IS NULL) OR (?='revoked' AND revoked_at IS NOT NULL))`;
    const typed = query.slice(0, 100);
    const names = spellingsOf(this.sql, undefined, { teamOn });
    const args = [
      typed,
      JSON.stringify(
        [...names].flatMap(([id, spellings]) =>
          spellings.some((name) =>
            name.toLowerCase().includes(typed.toLowerCase()),
          )
            ? [id]
            : [],
        ),
      ),
      batch,
      batch,
      state,
      state,
      state,
      state,
    ];
    // Inventory pages hold 100 rows. A print batch is a single ordered set of up to 200.
    const page = batch
      ? "ORDER BY code"
      : "ORDER BY created_at DESC, code LIMIT 100 OFFSET ?";
    const labels = this.sql
      .exec<
        SkateLabel & {
          person_id: string | null;
          player_number: string | null;
        }
      >(
        `SELECT skate_labels.*, people.id AS person_id, people.number AS player_number ${matches} ${page}`,
        ...args,
        ...(batch ? [] : [Math.max(0, Math.floor(offset))]),
      )
      .toArray()
      .map(({ person_id, ...label }) => ({
        ...label,
        player_name: (person_id && names.get(person_id)?.[0]) || null,
      }));
    return {
      labels,
      total: batch
        ? labels.length
        : this.sql
            .exec<{ total: number }>(
              `SELECT COUNT(*) AS total ${matches}`,
              ...args,
            )
            .one().total,
    };
  }
  batch(batchId: string) {
    return this.sql
      .exec<SkateLabel>(
        "SELECT * FROM skate_labels WHERE batch_id=? ORDER BY code",
        batchId,
      )
      .toArray();
  }
  batches() {
    return this.sql
      .exec<{ batch_id: string; created_at: number; count: number }>(
        "SELECT batch_id, MIN(created_at) AS created_at, COUNT(*) AS count FROM skate_labels GROUP BY batch_id ORDER BY created_at DESC LIMIT 200",
      )
      .toArray();
  }
  assignLabel(
    code: string,
    profileId: string | null,
    label: unknown,
    expectedProfileId: unknown,
  ) {
    const current = this.label(code);
    if (current.revoked_at) throw new InputError("This QR code was revoked.");
    if (current.profile_id !== (expectedProfileId ?? null))
      throw new InputError(
        "This label's assignment changed. Refresh before assigning it.",
      );
    if (profileId) {
      const holder = this.read(profileId);
      if (
        this.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM skate_labels WHERE profile_id=? AND revoked_at IS NULL AND code<>?",
            profileId,
            code,
          )
          .one().count >= 20
      )
        throw new InputError(`${holder.name} has 20 labels already.`);
    }
    const name = text(label, 40) || "Skates";
    this.sql.exec(
      "UPDATE skate_labels SET profile_id=?, label=? WHERE code=?",
      profileId,
      name,
      code,
    );
  }
  revokeLabel(code: string) {
    this.label(code);
    this.sql.exec(
      "UPDATE skate_labels SET revoked_at=COALESCE(revoked_at, ?) WHERE code=?",
      Date.now(),
      code,
    );
  }
}
