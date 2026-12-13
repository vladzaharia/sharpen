import { EVENT_CANCELLED, EVENT_ENDED } from "../copy";
import { InputError } from "../errors";
import { ANSWERS, type Answer, type Answerer } from "./availability";
import { teamMembership } from "./league/matching";

type Sql = Pick<SqlStorage, "exec">;

export type EventAnswer = {
  eventId: string;
  personId: string;
  status: Answer;
  setAt: number;
  version: number;
};

type Row = {
  event_id: string;
  person_id: string;
  status: Answer;
  set_at: number;
  version: number;
};

const toAnswer = (row: Row): EventAnswer => ({
  eventId: row.event_id,
  personId: row.person_id,
  status: row.status,
  setAt: row.set_at,
  version: row.version,
});

/** A person's answer to an event; null when they have not answered. */
export function eventAnswerOf(
  sql: Sql,
  eventId: string,
  personId: string,
): EventAnswer | null {
  const row = sql
    .exec<Row>(
      "SELECT event_id, person_id, status, set_at, version FROM event_answers WHERE event_id = ? AND person_id = ?",
      eventId,
      personId,
    )
    .toArray()[0];
  return row ? toAnswer(row) : null;
}

/** A replay reads private counts too. Check today's team and membership before returning them. */
export function memberEvent(
  sql: Sql,
  who: Pick<Answerer, "rank">,
  eventId: string,
) {
  const event = sql
    .exec<{ team_id: string; ends_at: number; cancelled_at: number | null }>(
      `SELECT team_events.team_id, team_events.ends_at, team_events.cancelled_at FROM team_events
       JOIN teams ON teams.id = team_events.team_id AND teams.archived_at IS NULL
       WHERE team_events.id = ?`,
      eventId,
    )
    .toArray()[0];
  // An event of a team the player is not on does not exist for them.
  if (!event || !who.rank(event.team_id))
    throw new InputError("Event not found.");
  return event;
}

/**
 * Records the caller's own answer to an event of a team they are on. Answers close when the event ends
 * and an event that is cancelled takes none, nor does one of an archived team. A repeated answer
 * changes nothing; a new one is one upsert, so two at once leave one row. `expectedVersion` is the
 * version the caller saw (null for no answer yet); a mismatch is refused.
 */
export function answerEvent(
  sql: Sql,
  who: Pick<Answerer, "personId" | "rank">,
  eventId: string,
  status: Answer,
  now: number,
  expectedVersion?: number | null,
): { answer: EventAnswer; changed: boolean } {
  if (!ANSWERS.includes(status))
    throw new InputError("Choose In, Maybe or Out.", "status");
  const event = memberEvent(sql, who, eventId);
  if (event.cancelled_at !== null) throw new InputError(EVENT_CANCELLED);
  if (now >= event.ends_at) throw new InputError(EVENT_ENDED);
  const before = eventAnswerOf(sql, eventId, who.personId);
  if (
    expectedVersion !== undefined &&
    expectedVersion !== (before ? before.version : null)
  )
    throw new InputError("Answers changed.");
  if (before?.status === status) return { answer: before, changed: false };
  sql.exec(
    `INSERT INTO event_answers (event_id, person_id, status, set_at, version) VALUES (?, ?, ?, ?, 0)
     ON CONFLICT (event_id, person_id) DO UPDATE SET
       status = excluded.status, set_at = excluded.set_at, version = event_answers.version + 1`,
    eventId,
    who.personId,
    status,
    now,
  );
  return {
    answer: eventAnswerOf(sql, eventId, who.personId) as EventAnswer,
    changed: true,
  };
}

/** Every answer to an event from someone still on its team, earliest first. */
export function eventAnswers(sql: Sql, eventId: string): EventAnswer[] {
  const event = sql
    .exec<{ team_id: string }>(
      "SELECT team_id FROM team_events WHERE id = ?",
      eventId,
    )
    .toArray()[0];
  if (!event) return [];
  const members = new Set(
    teamMembership(sql, event.team_id).map((m) => m.personId),
  );
  return sql
    .exec<Row>(
      "SELECT event_id, person_id, status, set_at, version FROM event_answers WHERE event_id = ? ORDER BY set_at, person_id",
      eventId,
    )
    .toArray()
    .map(toAnswer)
    .filter((a) => members.has(a.personId));
}

export function eventAnswerCounts(
  sql: Sql,
  eventId: string,
): Record<Answer, number> {
  const counts: Record<Answer, number> = { in: 0, maybe: 0, out: 0 };
  for (const row of eventAnswers(sql, eventId)) counts[row.status]++;
  return counts;
}

/** Removes an event's answers when the event is cancelled or its team is deleted. */
export const forgetEventAnswers = (sql: Sql, eventId: string) =>
  sql.exec("DELETE FROM event_answers WHERE event_id = ?", eventId);
