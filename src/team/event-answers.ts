import { EVENT_CANCELLED, EVENT_ENDED } from "../copy";
import { InputError } from "../errors";
import { namesOf, numbersOf } from "../people/facts";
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
  // Cancellation erases all replies. A replay must not claim one is still saved.
  if (event.cancelled_at !== null) throw new InputError(EVENT_CANCELLED);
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
  // The linked game's snapshot includes these counts. Keep its polling version independent of the event's edit version.
  sql.exec(
    "UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = (SELECT game_id FROM team_events WHERE id = ?)",
    eventId,
  );
  return {
    answer: eventAnswerOf(sql, eventId, who.personId) as EventAnswer,
    changed: true,
  };
}

/** Read one batch of answers and check each team's roster once. Names stay on the management read. */
export function eventsWithAnswers<T extends { id: string }>(
  sql: Sql,
  events: T[],
  /** Only the personal read has a live, already checked grant for every event in this batch. */
  currentMemberId?: string,
) {
  type MemberAnswer = EventAnswer & { name: string; numeral: string };
  const byId = new Map<string, MemberAnswer[]>();
  const rosters = new Map<string, Set<string>>();
  const numbers = new Map<string, Map<string, string>>();
  const rows = events.length
    ? sql
        .exec<Row & { team_id: string }>(
          `SELECT a.event_id, a.person_id, a.status, a.set_at, a.version, e.team_id
       FROM event_answers a JOIN team_events e ON e.id = a.event_id
       JOIN teams t ON t.id = e.team_id AND t.archived_at IS NULL
       JOIN people p ON p.id = a.person_id
       WHERE a.event_id IN (SELECT value FROM json_each(?)) ORDER BY a.event_id, a.set_at, a.person_id`,
          JSON.stringify(events.map((event) => event.id)),
        )
        .toArray()
    : [];
  const names = namesOf(
    sql,
    rows.map((row) => row.person_id),
  );
  for (const row of rows) {
    let members = rosters.get(row.team_id);
    if (!members) {
      members = new Set(
        teamMembership(sql, row.team_id).map((m) => m.personId),
      );
      rosters.set(row.team_id, members);
    }
    if (row.person_id !== currentMemberId && !members.has(row.person_id))
      continue;
    let worn = numbers.get(row.team_id);
    if (!worn) {
      worn = numbersOf(sql, undefined, row.team_id);
      numbers.set(row.team_id, worn);
    }
    const answers = byId.get(row.event_id) ?? [];
    answers.push({
      ...toAnswer(row),
      name: names.get(row.person_id) ?? "Player",
      numeral: worn.get(row.person_id) ?? "",
    });
    byId.set(row.event_id, answers);
  }
  return events.map((event) => {
    const answers = byId.get(event.id) ?? [];
    const counts: Record<Answer, number> = { in: 0, maybe: 0, out: 0 };
    for (const row of answers) counts[row.status]++;
    return { event, answers, counts };
  });
}

/** Every answer to an event from someone still on its team, earliest first. */
export function eventAnswers(sql: Sql, eventId: string): EventAnswer[] {
  return eventsWithAnswers(sql, [{ id: eventId }]).flatMap(({ answers }) =>
    answers.map(({ name: _name, numeral: _number, ...answer }) => answer),
  );
}

export function eventAnswerCounts(
  sql: Sql,
  eventId: string,
): Record<Answer, number> {
  return (
    eventsWithAnswers(sql, [{ id: eventId }])[0]?.counts ?? {
      in: 0,
      maybe: 0,
      out: 0,
    }
  );
}

/** Removes an event's answers when the event is cancelled or its team is deleted. */
export const forgetEventAnswers = (sql: Sql, eventId: string) =>
  sql.exec("DELETE FROM event_answers WHERE event_id = ?", eventId);
