import { InputError } from "../errors";
import { forgetEventAnswers } from "./event-answers";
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
/** `teamId` is the team the caller's `mayManage` was decided for; an event of another team is not found. */
export type EventActor = EventWho & { teamId: string };

/** Events are read in batches: SQLite in a Durable Object allows 100 bound values per query. */
const ID_BATCH = 90;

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

/** The team an event belongs to; null when there is no such event. */
export function eventTeam(sql: Sql, eventId: string): string | null {
  return read(sql, eventId)?.teamId ?? null;
}

function load(sql: Sql, who: EventActor, id: string): TeamEvent {
  const event = read(sql, id);
  if (!event || event.teamId !== who.teamId)
    throw new InputError("Event not found.");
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
  const events: TeamEvent[] = [];
  for (let at = 0; at < teamIds.length; at += ID_BATCH) {
    const chunk = teamIds.slice(at, at + ID_BATCH);
    const marks = chunk.map(() => "?").join(", ");
    events.push(
      ...sql
        .exec<Row>(
          `SELECT ${COLUMNS} FROM team_events WHERE team_id IN (${marks}) AND starts_at >= ? AND starts_at < ? ORDER BY starts_at, id`,
          ...chunk,
          from,
          to,
        )
        .toArray()
        .map(toEvent),
    );
  }
  return events.sort(
    (a, b) =>
      a.startsAt - b.startsAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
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
  if (existing) {
    if (existing.teamId !== teamId) throw new InputError("Event not found.");
    return existing;
  }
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
  who: EventActor,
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
  who: EventActor,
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
  forgetEventAnswers(sql, eventId);
  return read(sql, eventId) as TeamEvent;
}

/** Removes a team's events and their answers when the team is deleted. */
export function forgetTeamEvents(
  sql: Pick<SqlStorage, "exec">,
  teamId: string,
) {
  sql.exec(
    "DELETE FROM event_answers WHERE event_id IN (SELECT id FROM team_events WHERE team_id = ?)",
    teamId,
  );
  sql.exec("DELETE FROM team_events WHERE team_id = ?", teamId);
}
