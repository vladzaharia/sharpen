import { Temporal } from "@js-temporal/polyfill";
import { sha256Hex } from "../sha256";
import { cannotContact, contactLimits } from "./contact";
import { teamMembership } from "./league/matching";

type Sql = Pick<SqlStorage, "exec">;

/** Different teammates one person may open in a day. */
export const DAILY_TEAMMATES = 30;

/** "Discord messages" in My profile; on until its owner turns it off. */
export const messagesOn = (sql: Sql, personId: string) =>
  sql
    .exec<{ discord_messages: number }>(
      "SELECT discord_messages FROM player_prefs WHERE person_id = ?",
      personId,
    )
    .toArray()[0]?.discord_messages !== 0;

export const setMessages = (sql: Sql, personId: string, on: boolean) => {
  sql.exec(
    `INSERT INTO player_prefs (person_id, discord_messages) VALUES (?, ?)
     ON CONFLICT(person_id) DO UPDATE SET discord_messages = excluded.discord_messages`,
    personId,
    on ? 1 : 0,
  );
};

/** A SQL condition on `profiles`: the account has not left the server. */
export const STILL_HERE =
  "profiles.discord_id NOT IN (SELECT id FROM members WHERE left_at IS NOT NULL)";

/**
 * The teammate's Discord id when the signed-in person may message them now, else null.
 * Every condition is worked out every time, so a refusal costs the same whatever its cause.
 */
export function messageAddress(
  sql: Sql,
  actorId: string,
  me: string,
  them: string,
): string | null {
  let together = false;
  for (const { id } of sql
    .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
    .toArray()) {
    const members = new Set(teamMembership(sql, id).map((row) => row.personId));
    const both = members.has(me) && members.has(them);
    together ||= both;
  }
  const mine = sql
    .exec(
      `SELECT 1 FROM profiles WHERE discord_id = ? AND ${STILL_HERE}`,
      actorId,
    )
    .toArray().length;
  const theirs = sql
    .exec<{ discord_id: string }>(
      `SELECT discord_id FROM profiles WHERE person_id = ? AND ${STILL_HERE} ORDER BY discord_id`,
      them,
    )
    .toArray()
    .find((row) => /^\d{17,20}$/.test(row.discord_id))?.discord_id;
  const on = messagesOn(sql, them);
  // Asked of the two Discord ids themselves, so no join can lose a block.
  const between = sql
    .exec(
      `SELECT 1 FROM person_blocks WHERE (owner = ?1 AND target = ?2) OR (owner = ?2 AND target = ?1)`,
      actorId,
      theirs ?? "",
    )
    .toArray().length;
  const limited = contactLimits(sql, actorId).people.has(them);
  const blocked = cannotContact(sql, me, them);
  return me !== them &&
    together &&
    mine &&
    theirs &&
    on &&
    !between &&
    !limited &&
    !blocked
    ? theirs
    : null;
}

/** The day's random value, made on its first press and gone with its marks when the day is over. */
function today(sql: Sql, now: number, zone: string) {
  const date = Temporal.Instant.fromEpochMilliseconds(now)
    .toZonedDateTimeISO(zone)
    .toPlainDate();
  const day = date.toString();
  const kept = sql
    .exec<{ salt: string }>("SELECT salt FROM message_days WHERE day = ?", day)
    .toArray()[0];
  if (kept) return { day, salt: kept.salt, first: false };
  const salt = crypto.randomUUID();
  sql.exec(
    "INSERT INTO message_days (day, salt, ends_at) VALUES (?, ?, ?)",
    day,
    salt,
    date.add({ days: 1 }).toZonedDateTime(zone).epochMilliseconds,
  );
  return { day, salt, first: true };
}

/**
 * One press of Message. A day's different teammates are one row each, of the asker and a
 * hash of that day's random value, the asker and the teammate.
 */
export function pressMessage(
  sql: Sql,
  press: {
    actorId: string;
    me: string;
    them: string;
    now: number;
    zone: string;
  },
): { address: string | null; first: boolean } {
  const { actorId, them } = press;
  const address = messageAddress(sql, actorId, press.me, them);
  const { day, salt, first } = today(sql, press.now, press.zone);
  const person = sha256Hex(
    new TextEncoder().encode(JSON.stringify([salt, actorId, them])),
  );
  const { used, known } = sql
    .exec<{ used: number; known: number }>(
      "SELECT COUNT(*) AS used, COALESCE(MAX(person = ?), 0) AS known FROM message_marks WHERE day = ? AND asker = ?",
      person,
      day,
      actorId,
    )
    .one();
  if (!address || (!known && used >= DAILY_TEAMMATES))
    return { address: null, first };
  sql.exec(
    "INSERT OR IGNORE INTO message_marks (day, asker, person) VALUES (?, ?, ?)",
    day,
    actorId,
    person,
  );
  return { address, first };
}

/** The alarm runs on servers without the team part too: they have no such table. */
const installed = (sql: Sql) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'message_days'",
    )
    .toArray().length > 0;

/** Run by the alarm: nothing about a day outlives it. */
export function forgetOldMessages(sql: Sql, now: number) {
  if (!installed(sql)) return;
  sql.exec(
    "DELETE FROM message_marks WHERE day IN (SELECT day FROM message_days WHERE ends_at <= ?)",
    now,
  );
  sql.exec("DELETE FROM message_days WHERE ends_at <= ?", now);
}

export function oldMessagesWake(sql: Sql) {
  if (!installed(sql)) return null;
  return sql
    .exec<{ next: number | null }>(
      "SELECT MIN(ends_at) AS next FROM message_days",
    )
    .one().next;
}
