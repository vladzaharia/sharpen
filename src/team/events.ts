import { InputError } from "../errors";
import { localInstant } from "./timing";

type Sql = SqlStorage;

export const TITLE_MAX = 80;
export const PLACE_MAX = 80;
export const NOTE_MAX = 300;
const HORIZON = 2 * 365 * 86400;

export type TeamEvent = {
  id: string;
  teamId: string;
  title: string;
  startsAt: number;
  endsAt: number;
  place: string;
  note: string;
  cancelled: boolean;
  version: number;
};

/** The caller decides whether the actor may manage the team (Game Day's team check, or a manager). */
export type EventWho = { personId: string; mayManage: boolean };

export type EventInput = {
  title: string;
  startsAt: number;
  endsAt: number;
  place?: string;
  note?: string;
};

type Row = {
  id: string;
  team_id: string;
  title: string;
  starts_at: number;
  ends_at: number;
  place: string;
  note: string;
  cancelled_at: number | null;
  version: number;
};

const COLUMNS =
  "id, team_id, title, starts_at, ends_at, place, note, cancelled_at, version";

const toEvent = (row: Row): TeamEvent => ({
  id: row.id,
  teamId: row.team_id,
  title: row.title,
  startsAt: row.starts_at,
  endsAt: row.ends_at,
  place: row.place,
  note: row.note,
  cancelled: row.cancelled_at !== null,
  version: row.version,
});

const NOT_ALLOWED = "Only a Captain or Alternate can change events.";

/**
 * A local date and start and end times in the team's zone as epoch seconds. A time that does not exist or happens twice
 * is refused. An end at or before the start is refused by add and edit.
 */
export function eventTimes(
  local: { date: string; start: string; end: string },
  zone: string,
): { startsAt: number; endsAt: number } {
  return {
    startsAt: localInstant(local.date, local.start, zone),
    endsAt: localInstant(local.date, local.end, zone),
  };
}

function clean(
  input: { title?: string; place?: string; note?: string },
  full: boolean,
) {
  const out: { title?: string; place?: string; note?: string } = {};
  if (full || input.title !== undefined) {
    const title = (input.title ?? "").trim();
    if (!title || title.length > TITLE_MAX)
      throw new InputError(`Use 1 to ${TITLE_MAX} characters.`, "title");
    out.title = title;
  }
  for (const [field, max] of [
    ["place", PLACE_MAX],
    ["note", NOTE_MAX],
  ] as const) {
    const value = input[field];
    if (value === undefined) continue;
    const text = value.trim();
    if (text.length > max)
      throw new InputError(`Keep it under ${max} characters.`, field);
    out[field] = text;
  }
  return out;
}

function checkTimes(startsAt: number, endsAt: number, now: number) {
  if (!Number.isInteger(startsAt) || !Number.isInteger(endsAt))
    throw new InputError("Choose a start and an end.", "start");
  if (endsAt <= startsAt)
    throw new InputError("The end must be after the start.", "end");
  if (startsAt > now + HORIZON)
    throw new InputError("Pick a date within two years.", "date");
}

const read = (sql: Sql, id: string) => {
  const row = sql
    .exec<Row>(`SELECT ${COLUMNS} FROM team_events WHERE id = ?`, id)
    .toArray()[0];
  return row ? toEvent(row) : undefined;
};

function load(sql: Sql, who: EventWho, id: string): TeamEvent {
  const event = read(sql, id);
  if (!event) throw new InputError("Event not found.");
  if (!who.mayManage) throw new InputError(NOT_ALLOWED);
  return event;
}

/** Events of these teams that start in [from, to), cancelled ones included, by start. */
export function teamEvents(
  sql: Sql,
  teamIds: string[],
  from: number,
  to: number,
): TeamEvent[] {
  if (!teamIds.length) return [];
  const marks = teamIds.map(() => "?").join(", ");
  return sql
    .exec<Row>(
      `SELECT ${COLUMNS} FROM team_events WHERE team_id IN (${marks}) AND starts_at >= ? AND starts_at < ? ORDER BY starts_at, id`,
      ...teamIds,
      from,
      to,
    )
    .toArray()
    .map(toEvent);
}

/** Adds an event under the caller's id; a delivery repeated with the same id is the one row. */
export function addEvent(
  sql: Sql,
  who: EventWho,
  teamId: string,
  input: EventInput & { id: string },
  now: number,
): TeamEvent {
  if (!who.mayManage) throw new InputError(NOT_ALLOWED);
  const existing = read(sql, input.id);
  if (existing) return existing;
  const text = clean(input, true);
  checkTimes(input.startsAt, input.endsAt, now);
  sql.exec(
    `INSERT INTO team_events (id, team_id, title, starts_at, ends_at, place, note, created_by, created_at, updated_by, updated_at, version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    input.id,
    teamId,
    text.title,
    input.startsAt,
    input.endsAt,
    text.place ?? "",
    text.note ?? "",
    who.personId,
    now,
    who.personId,
    now,
  );
  return read(sql, input.id) as TeamEvent;
}

/** Changes the fields given. A stale version, or a cancelled event, is refused. */
export function editEvent(
  sql: Sql,
  who: EventWho,
  eventId: string,
  patch: Partial<EventInput>,
  expectedVersion: number,
  now: number,
): TeamEvent {
  const event = load(sql, who, eventId);
  if (event.version !== expectedVersion)
    throw new InputError("This event changed.");
  if (event.cancelled) throw new InputError("This event is cancelled.");
  const text = clean(patch, false);
  const startsAt = patch.startsAt ?? event.startsAt;
  const endsAt = patch.endsAt ?? event.endsAt;
  checkTimes(startsAt, endsAt, now);
  sql.exec(
    `UPDATE team_events SET title = ?, starts_at = ?, ends_at = ?, place = ?, note = ?,
       updated_by = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
    text.title ?? event.title,
    startsAt,
    endsAt,
    text.place ?? event.place,
    text.note ?? event.note,
    who.personId,
    now,
    eventId,
  );
  return read(sql, eventId) as TeamEvent;
}

/** Cancels an event, keeping the row. Cancelling a cancelled event changes nothing. */
export function cancelEvent(
  sql: Sql,
  who: EventWho,
  eventId: string,
  expectedVersion: number,
  now: number,
): TeamEvent {
  const event = load(sql, who, eventId);
  if (event.cancelled) return event;
  if (event.version !== expectedVersion)
    throw new InputError("This event changed.");
  sql.exec(
    "UPDATE team_events SET cancelled_at = ?, updated_by = ?, updated_at = ?, version = version + 1 WHERE id = ?",
    now,
    who.personId,
    now,
    eventId,
  );
  return read(sql, eventId) as TeamEvent;
}

/** Removes a team's events when the team is deleted. */
export function forgetTeamEvents(
  sql: Pick<SqlStorage, "exec">,
  teamId: string,
) {
  sql.exec("DELETE FROM team_events WHERE team_id = ?", teamId);
}
