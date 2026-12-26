/**
 * A Captain or Alternate hands the team's messages to another for some days. It changes who is told and in
 * what order, never who may do what: nothing that decides a right reads this table.
 */

type Sql = Pick<SqlStorage, "exec">;

export type Handover = {
  id: string;
  team_id: string;
  from_person: string;
  to_person: string;
  first_day: string;
  last_day: string;
  /** Epoch seconds: the start of the first day, the end of the last, and 18:00 on the last. */
  starts_at: number;
  ends_at: number;
  back_at: number;
  made_at: number;
  ended_at: number | null;
  /** How it ended early: the other one said no, it was taken back, or a seat or the team went. */
  ended: "no" | "back" | "seat" | null;
  /** The other one is told once for the same days, and at most `RINGS_A_DAY` times a day. */
  rang_what: string;
  rang_day: string;
  rang: number;
  back_told: number;
  channel_id: string | null;
  message_id: string | null;
  /** Where the other one's no was read, to put it right there. */
  no_channel_id: string | null;
  no_message_id: string | null;
};

export const HANDOVER_DAYS = 60;
export const RINGS_A_DAY = 3;
const KEPT = 30 * 86_400;

export function handoverSchema(sql: Sql) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS captain_handovers (
      team_id TEXT NOT NULL, from_person TEXT NOT NULL, id TEXT NOT NULL UNIQUE, to_person TEXT NOT NULL,
      first_day TEXT NOT NULL, last_day TEXT NOT NULL,
      starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, back_at INTEGER NOT NULL,
      made_at INTEGER NOT NULL, ended_at INTEGER, ended TEXT,
      rang_what TEXT NOT NULL DEFAULT '', rang_day TEXT NOT NULL DEFAULT '', rang INTEGER NOT NULL DEFAULT 0,
      back_told INTEGER NOT NULL DEFAULT 0, channel_id TEXT, message_id TEXT,
      no_channel_id TEXT, no_message_id TEXT,
      PRIMARY KEY (team_id, from_person)
    )
  `);
}

export const installed = (sql: Sql) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'captain_handovers'",
    )
    .toArray().length > 0;

export const findHandover = (sql: Sql, id: string): Handover | undefined =>
  installed(sql)
    ? sql
        .exec<Handover>("SELECT * FROM captain_handovers WHERE id = ?", id)
        .toArray()[0]
    : undefined;

export const handoverOf = (
  sql: Sql,
  teamId: string,
  fromPerson: string,
): Handover | undefined =>
  installed(sql)
    ? sql
        .exec<Handover>(
          "SELECT * FROM captain_handovers WHERE team_id = ? AND from_person = ?",
          teamId,
          fromPerson,
        )
        .toArray()[0]
    : undefined;

/** Neither ended early nor over: the days may still be to come. */
export const isOpen = (row: Handover, now: number) =>
  row.ended_at === null && row.ends_at > now;

export const inForce = (row: Handover, now: number) =>
  isOpen(row, now) && row.starts_at <= now;

export const openHandovers = (sql: Sql, now: number) =>
  installed(sql)
    ? sql
        .exec<Handover>(
          "SELECT * FROM captain_handovers WHERE ended_at IS NULL AND ends_at > ?",
          now,
        )
        .toArray()
    : [];

type Seat = { personId: string; discordId: string };

/** Whether a message about these people may go to this one first. Never one about themselves or somebody they blocked. */
function mayHear(sql: Sql, to: Seat, about: readonly string[]) {
  if (about.includes(to.personId)) return false;
  if (
    sql
      .exec(
        "SELECT 1 FROM dm_channels WHERE user_id = ? AND blocked_at IS NOT NULL",
        to.discordId,
      )
      .toArray().length
  )
    return false;
  return !about.some(
    (personId) =>
      sql
        .exec(
          `SELECT 1 FROM person_blocks b JOIN profiles p ON p.discord_id = b.target
           WHERE b.owner = ? AND p.person_id = ?`,
          to.discordId,
          personId,
        )
        .toArray().length,
  );
}

/**
 * Who hears in place of `one`: the other one while the days run and both hold a seat in `seats` (the team's
 * Captains and Alternates now), else `one`. Somebody who is away themselves hears for nobody, so two who
 * hand over to each other both hear.
 */
export function standIn<T extends Seat>(
  sql: Sql,
  teamId: string,
  one: T,
  seats: readonly T[],
  now: number,
  about: readonly string[] = [],
): T {
  const row = handoverOf(sql, teamId, one.personId);
  if (!row || !inForce(row, now)) return one;
  const to = seats.find((seat) => seat.personId === row.to_person);
  if (!to || !mayHear(sql, to, about)) return one;
  const away = handoverOf(sql, teamId, to.personId);
  return away && inForce(away, now) ? one : to;
}

/** Of the team's Captains and Alternates, those a team message goes to now. */
export const told = <T extends Seat>(
  sql: Sql,
  teamId: string,
  seats: readonly T[],
  now: number,
  about: readonly string[] = [],
) =>
  seats.filter(
    (one) => standIn(sql, teamId, one, seats, now, about) === one,
  ) as T[];

export function saveHandover(
  sql: Sql,
  row: Pick<
    Handover,
    | "id"
    | "team_id"
    | "from_person"
    | "to_person"
    | "first_day"
    | "last_day"
    | "starts_at"
    | "ends_at"
    | "back_at"
    | "made_at"
    | "rang_what"
    | "rang_day"
    | "rang"
  >,
) {
  sql.exec(
    `INSERT INTO captain_handovers (id, team_id, from_person, to_person, first_day, last_day, starts_at, ends_at, back_at, made_at, rang_what, rang_day, rang)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(team_id, from_person) DO UPDATE SET
       channel_id = CASE WHEN to_person = excluded.to_person THEN channel_id END,
       message_id = CASE WHEN to_person = excluded.to_person THEN message_id END,
       id = excluded.id, to_person = excluded.to_person, first_day = excluded.first_day, last_day = excluded.last_day,
       starts_at = excluded.starts_at, ends_at = excluded.ends_at, back_at = excluded.back_at, made_at = excluded.made_at,
       ended_at = NULL, ended = NULL, back_told = 0,
       rang_what = excluded.rang_what, rang_day = excluded.rang_day, rang = excluded.rang`,
    row.id,
    row.team_id,
    row.from_person,
    row.to_person,
    row.first_day,
    row.last_day,
    row.starts_at,
    row.ends_at,
    row.back_at,
    row.made_at,
    row.rang_what,
    row.rang_day,
    row.rang,
  );
}

/** Once: a second end finds nothing to do. */
export const endHandover = (
  sql: Sql,
  id: string,
  how: NonNullable<Handover["ended"]>,
  now: number,
) =>
  sql
    .exec(
      "UPDATE captain_handovers SET ended_at = ?, ended = ? WHERE id = ? AND ended_at IS NULL RETURNING id",
      now,
      how,
      id,
    )
    .toArray().length > 0;

export function forgetTeamHandovers(sql: Sql, teamId: string) {
  if (installed(sql))
    sql.exec("DELETE FROM captain_handovers WHERE team_id = ?", teamId);
}

/** Their rows go, both ways. Returns those where somebody else had handed to them: they hear first again. */
export function forgetPersonHandovers(
  sql: Sql,
  personId: string,
  now: number,
): Handover[] {
  if (!installed(sql)) return [];
  const theirs = sql
    .exec<Handover>(
      "DELETE FROM captain_handovers WHERE from_person = ?1 OR to_person = ?1 RETURNING *",
      personId,
    )
    .toArray();
  return theirs.filter(
    (row) => row.from_person !== personId && isOpen(row, now),
  );
}

/** After two records are joined: a handover to oneself is no handover. */
export function dropSelfHandovers(sql: Sql) {
  if (installed(sql))
    sql.exec("DELETE FROM captain_handovers WHERE from_person = to_person");
}

export function forgetOldHandovers(sql: Sql, now: number) {
  if (installed(sql))
    sql.exec(
      "DELETE FROM captain_handovers WHERE COALESCE(ended_at, ends_at) <= ?",
      now - KEPT,
    );
}

/** When the oldest finished one is due to go, in epoch milliseconds. */
export function oldHandoversWake(sql: Sql): number | undefined {
  if (!installed(sql)) return undefined;
  const oldest = sql
    .exec<{ at: number | null }>(
      "SELECT MIN(COALESCE(ended_at, ends_at)) AS at FROM captain_handovers",
    )
    .one().at;
  return oldest === null ? undefined : (oldest + KEPT) * 1000;
}
