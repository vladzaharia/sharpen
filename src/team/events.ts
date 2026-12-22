import { checkTeamText } from "../core/team-text";
import { InputError } from "../errors";
import { forgetEventAnswers } from "./event-answers";
import { onGameMerged } from "./league/game-merged";
import { localInstant } from "./timing";

type Sql = Pick<SqlStorage, "exec">;

export const TITLE_MAX = 80;
export const PLACE_MAX = 80;
export const NOTE_MAX = 300;
const HORIZON = 2 * 365 * 86400;

/** Only current fixture facts and the time the organizer last confirmed. */
export type EventGame = {
  id: string;
  opponent: string;
  kind: string;
  status: string;
  startsAt: number;
  endsAt: number;
  timeZone: string;
  linkedStartsAt: number;
};

export type TeamEvent = {
  gameId?: string | null;
  game?: EventGame | null;
  counts?: { in: number; maybe: number; out: number };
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
  gameId?: string | null;
  confirmGameStartsAt?: number;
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
  game_id: string | null;
  opponent: string;
  kind: string;
  status: string;
  game_start: number;
  game_end: number;
  time_zone: string;
  linked_starts_at: number;
};

const EVENT = `SELECT e.id, e.team_id, e.title, e.starts_at, e.ends_at, e.place, e.note, e.cancelled_at, e.version,
  e.linked_starts_at, g.id AS game_id, g.opponent, g.kind, g.status, g.starts_at AS game_start, g.ends_at AS game_end, g.time_zone
  FROM team_events e LEFT JOIN games g ON g.id = e.game_id AND g.team_id = e.team_id AND g.archived_at IS NULL`;

const toEvent = (row: Row): TeamEvent => ({
  id: row.id,
  teamId: row.team_id,
  gameId: row.game_id,
  game: row.game_id
    ? {
        id: row.game_id,
        opponent: row.opponent,
        kind: row.kind,
        status: row.status,
        startsAt: row.game_start,
        endsAt: row.game_end,
        timeZone: row.time_zone,
        linkedStartsAt: row.linked_starts_at,
      }
    : null,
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
  local: { date: string; start: string; endDate?: string; end: string },
  zone: string,
): { startsAt: number; endsAt: number } {
  const at = (date: string, field: "start" | "end") => {
    try {
      return localInstant(date, local[field], zone);
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      const day =
        field === "start" || local.endDate === undefined ? "date" : "endDate";
      throw new InputError(error.message, error.field === "date" ? day : field);
    }
  };
  return {
    startsAt: at(local.date, "start"),
    endsAt: at(local.endDate ?? local.date, "end"),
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
    checkTeamText(title, "title");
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
    checkTeamText(text, field);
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

export const readEvent = (sql: Sql, id: string) => {
  const row = sql.exec<Row>(`${EVENT} WHERE e.id = ?`, id).toArray()[0];
  return row ? toEvent(row) : undefined;
};

/** The team an event belongs to; null when there is no such event. */
export function eventTeam(sql: Sql, eventId: string): string | null {
  return readEvent(sql, eventId)?.teamId ?? null;
}

function load(sql: Sql, who: EventActor, id: string): TeamEvent {
  const event = readEvent(sql, id);
  if (!event || event.teamId !== who.teamId)
    throw new InputError("Event not found.");
  if (!who.mayManage) throw new InputError(NOT_ALLOWED);
  return event;
}

/** Events that start in [from, to), also including those still underway when requested. */
export function teamEvents(
  sql: Sql,
  teamIds: string[],
  from: number,
  to: number,
  includeOngoing = false,
): TeamEvent[] {
  const events: TeamEvent[] = [];
  for (let at = 0; at < teamIds.length; at += ID_BATCH) {
    const chunk = teamIds.slice(at, at + ID_BATCH);
    const marks = chunk.map(() => "?").join(", ");
    events.push(
      ...sql
        .exec<Row>(
          `${EVENT} WHERE e.team_id IN (${marks}) AND ${includeOngoing ? "e.ends_at >" : "e.starts_at >="} ? AND e.starts_at < ? ORDER BY e.starts_at, e.id`,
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

/** The fixture is already open to the caller. Do not limit its gatherings to the fixture's date. */
export function gameEvents(sql: Sql, teamId: string, gameId: string) {
  return sql
    .exec<Row>(
      `${EVENT} WHERE e.team_id = ? AND e.game_id = ? AND g.id IS NOT NULL ORDER BY e.starts_at, e.id`,
      teamId,
      gameId,
    )
    .toArray()
    .map(toEvent);
}

/** Only attaching or explicitly confirming a game updates the reference time. */
function link(
  sql: Sql,
  teamId: string,
  input: Partial<EventInput>,
  previous?: EventGame | null,
) {
  const gameId =
    input.gameId === undefined ? (previous?.id ?? null) : input.gameId;
  if (gameId === null) {
    if (input.confirmGameStartsAt !== undefined)
      throw new InputError("Choose a game.", "gameId");
    return { gameId, linkedAt: null };
  }
  const game = sql
    .exec<{ starts_at: number }>(
      `SELECT g.starts_at FROM games g JOIN teams t ON t.id = g.team_id
     WHERE g.id = ? AND g.team_id = ? AND g.archived_at IS NULL AND t.archived_at IS NULL`,
      gameId,
      teamId,
    )
    .toArray()[0];
  if (!game) throw new InputError("Game not found.", "gameId");
  if (
    input.confirmGameStartsAt !== undefined &&
    input.confirmGameStartsAt !== game.starts_at
  )
    throw new InputError("The game time changed.", "gameId");
  return {
    gameId,
    linkedAt:
      previous?.id === gameId && input.confirmGameStartsAt === undefined
        ? previous.linkedStartsAt
        : game.starts_at,
  };
}

/** Far more than a season holds, and low enough to keep the team's lists quick. */
export const MAX_UPCOMING_EVENTS = 200;
/** A whole season entered in one sitting fits; cancelled events count, so adding and cancelling is bounded too. */
export const MAX_EVENTS_PER_DAY = 300;

/** Adds an event under the caller's id; a delivery repeated with the same id is the one row. */
export function addEvent(
  sql: Sql,
  who: EventWho,
  teamId: string,
  input: EventInput & { id: string },
  now: number,
): TeamEvent {
  if (!who.mayManage) throw new InputError(NOT_ALLOWED);
  const existing = readEvent(sql, input.id);
  if (existing) {
    if (existing.teamId !== teamId) throw new InputError("Event not found.");
    return existing;
  }
  const text = clean(input, true);
  checkTimes(input.startsAt, input.endsAt, now);
  const upcoming = sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM team_events WHERE team_id = ? AND starts_at >= ? AND cancelled_at IS NULL",
      teamId,
      now,
    )
    .one().n;
  if (upcoming >= MAX_UPCOMING_EVENTS)
    throw new InputError("Too many events coming up. Remove one first.");
  const today = sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM team_events WHERE team_id = ? AND created_at > ?",
      teamId,
      now - 86_400,
    )
    .one().n;
  if (today >= MAX_EVENTS_PER_DAY)
    throw new InputError("Too many events added today. Try again tomorrow.");
  const { gameId, linkedAt } = link(sql, teamId, input);
  sql.exec(
    `INSERT INTO team_events (id, team_id, title, starts_at, ends_at, place, note, created_by, created_at, updated_by, updated_at, version, game_id, linked_starts_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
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
    gameId,
    linkedAt,
  );
  return readEvent(sql, input.id) as TeamEvent;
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
  const { gameId, linkedAt } = link(sql, who.teamId, patch, event.game);
  sql.exec(
    `UPDATE team_events SET title = ?, starts_at = ?, ends_at = ?, place = ?, note = ?,
       game_id = ?, linked_starts_at = ?, updated_by = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
    text.title ?? event.title,
    startsAt,
    endsAt,
    text.place ?? event.place,
    text.note ?? event.note,
    gameId,
    linkedAt,
    who.personId,
    now,
    eventId,
  );
  return readEvent(sql, eventId) as TeamEvent;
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
  return readEvent(sql, eventId) as TeamEvent;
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

// Carry gatherings through a merge within one team. Their clock and replies belong to the event.
onGameMerged(
  "team_events",
  (sql, from, to) => {
    sql.exec(
      `UPDATE team_events SET game_id = ?, version = version + 1
     WHERE game_id = ? AND team_id = (SELECT team_id FROM games WHERE id = ?)`,
      to,
      from,
      to,
    );
  },
  { tables: ["team_events"] },
);
