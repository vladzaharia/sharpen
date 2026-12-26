/** The Captain's questions to the team and the answers: one answer a person, closed once, gone after 90 days. */

import { dayAndTime } from "../../core/game-clock";
import { onGameMerged } from "../league/game-merged";

type Sql = Pick<SqlStorage, "exec">;

export type Question = {
  id: string;
  team_id: string;
  game_id: string | null;
  /** Empty once taken down; the row stays so that it still counts against the day. */
  text: string;
  /** A JSON list. */
  answers: string;
  asked_by: string;
  asked_at: number;
  until_at: number | null;
  at_drop: number;
  closed_at: number | null;
  /** When it is over by itself: 0 for a cancelled game or an archived team, null while only a hand closes it. */
  ends_at: number | null;
};

export const openUntil = (question: Question, timeZone?: string) =>
  question.at_drop
    ? "Open until puck drop"
    : question.until_at
      ? `Open until ${dayAndTime(question.until_at, Date.now() / 1000, timeZone, "context")}`
      : "";

export const questionPostId = (id: string) => `question:${id}`;

export const QUESTION_DAYS_KEPT = 90;
const KEPT = QUESTION_DAYS_KEPT * 86_400;

/** Puck drop is read from the game, so a moved game moves it. */
const READ = `SELECT q.*, CASE
    WHEN t.id IS NULL OR t.archived_at IS NOT NULL OR (q.game_id IS NOT NULL
      AND (g.id IS NULL OR g.archived_at IS NOT NULL OR g.status = 'cancelled')) THEN 0
    WHEN q.at_drop = 1 THEN g.starts_at
    ELSE q.until_at END AS ends_at
  FROM team_questions q
  LEFT JOIN teams t ON t.id = q.team_id
  LEFT JOIN games g ON g.id = q.game_id`;

export const installed = (sql: Sql) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'team_questions'",
    )
    .toArray().length > 0;

export const findQuestion = (sql: Sql, id: string): Question | undefined =>
  sql.exec<Question>(`${READ} WHERE q.id = ?`, id).toArray()[0];

export const isAsking = (question: Question, now: number) =>
  question.closed_at === null &&
  (question.ends_at === null || question.ends_at > now);

export const openQuestions = (sql: Sql, teamId: string, now: number) =>
  sql
    .exec<Question>(
      `${READ} WHERE q.team_id = ? AND q.closed_at IS NULL ORDER BY q.asked_at, q.id`,
      teamId,
    )
    .toArray()
    .filter((question) => isAsking(question, now));

export const askedSince = (sql: Sql, teamId: string, since: number) =>
  sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM team_questions WHERE team_id = ? AND asked_at > ?",
      teamId,
      since,
    )
    .one().n;

export function addQuestion(sql: Sql, q: Omit<Question, "ends_at">) {
  sql.exec(
    `INSERT INTO team_questions (id, team_id, game_id, text, answers, asked_by, asked_at, until_at, at_drop, closed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    q.id,
    q.team_id,
    q.game_id,
    q.text,
    q.answers,
    q.asked_by,
    q.asked_at,
    q.until_at,
    q.at_drop,
    q.closed_at,
  );
}

/** The message is drawn again. */
const redraw = (sql: Sql, id: string) =>
  sql.exec(
    "UPDATE posts SET revision = revision + 1 WHERE id = ?",
    questionPostId(id),
  );

/** The answer now held, or null when the same press took it back. */
export function vote(
  sql: Sql,
  id: string,
  personId: string,
  answer: number,
  now: number,
): number | null {
  const taken = sql
    .exec(
      "DELETE FROM team_question_votes WHERE question_id = ? AND person_id = ? AND answer = ? RETURNING answer",
      id,
      personId,
      answer,
    )
    .toArray().length;
  if (!taken)
    sql.exec(
      `INSERT INTO team_question_votes (question_id, person_id, answer, at) VALUES (?, ?, ?, ?)
       ON CONFLICT(question_id, person_id) DO UPDATE SET answer = excluded.answer, at = excluded.at`,
      id,
      personId,
      answer,
      now,
    );
  redraw(sql, id);
  return taken ? null : answer;
}

export const votesOf = (sql: Sql, id: string) =>
  sql
    .exec<{ person_id: string; answer: number }>(
      "SELECT person_id, answer FROM team_question_votes WHERE question_id = ? ORDER BY at, rowid",
      id,
    )
    .toArray();

/** Once: a second close finds nothing to do. */
export function closeQuestion(sql: Sql, id: string, now: number) {
  const closed = sql
    .exec(
      "UPDATE team_questions SET closed_at = ? WHERE id = ? AND closed_at IS NULL RETURNING id",
      now,
      id,
    )
    .toArray().length;
  if (closed) redraw(sql, id);
  return closed > 0;
}

/** The words and the answers go. A message that never went out goes with them. */
export function takeDownQuestion(sql: Sql, id: string, now: number) {
  sql.exec("DELETE FROM team_question_votes WHERE question_id = ?", id);
  sql.exec(
    "UPDATE team_questions SET text = '', answers = '[]', closed_at = COALESCE(closed_at, ?) WHERE id = ?",
    now,
    id,
  );
  sql.exec(
    "DELETE FROM posts WHERE id = ? AND message_id IS NULL",
    questionPostId(id),
  );
  redraw(sql, id);
}

export function closeDueQuestions(sql: Sql, now: number) {
  if (!installed(sql)) return;
  for (const question of sql
    .exec<Question>(`${READ} WHERE q.closed_at IS NULL`)
    .toArray())
    if (!isAsking(question, now)) closeQuestion(sql, question.id, now);
}

/** When the next one is over, in epoch milliseconds. */
export function questionWake(sql: Sql): number[] {
  if (!installed(sql)) return [];
  const times = sql
    .exec<Question>(`${READ} WHERE q.closed_at IS NULL`)
    .toArray()
    .flatMap(({ ends_at }) => (ends_at === null ? [] : [ends_at * 1000]));
  return times.length ? [Math.min(...times)] : [];
}

const drop = (sql: Sql, where: string, value: string | number) => {
  sql.exec(
    `DELETE FROM team_question_votes WHERE question_id IN (SELECT id FROM team_questions WHERE ${where})`,
    value,
  );
  sql.exec(`DELETE FROM team_questions WHERE ${where}`, value);
};

export const forgetTeamQuestions = (sql: Sql, teamId: string) =>
  drop(sql, "team_id = ?", teamId);

/** Their answers go, and what they asked stays without them. Every message that names them is drawn again,
 * also of a question that is over. For removing a person from a server, not for leaving their film out. */
export function forgetPersonQuestions(sql: Sql, personId: string) {
  if (!installed(sql)) return;
  const theirs = [
    ...sql
      .exec<{ id: string }>(
        "DELETE FROM team_question_votes WHERE person_id = ? RETURNING question_id AS id",
        personId,
      )
      .toArray(),
    ...sql
      .exec<{ id: string }>(
        "UPDATE team_questions SET asked_by = 'gone' WHERE asked_by = ? RETURNING id",
        personId,
      )
      .toArray(),
  ];
  for (const id of new Set(theirs.map((one) => one.id))) redraw(sql, id);
}

export function forgetOldQuestions(sql: Sql, now: number) {
  if (installed(sql)) drop(sql, "closed_at <= ?", now - KEPT);
}

/** When the oldest closed one is due to go, in epoch milliseconds. */
export function oldQuestionsWake(sql: Sql): number | undefined {
  if (!installed(sql)) return undefined;
  const oldest = sql
    .exec<{ at: number | null }>(
      "SELECT MIN(closed_at) AS at FROM team_questions",
    )
    .one().at;
  return oldest === null ? undefined : (oldest + KEPT) * 1000;
}

onGameMerged(
  "team_questions",
  (sql, from, to) => {
    const moved = sql
      .exec<{ id: string }>(
        "UPDATE team_questions SET game_id = ? WHERE game_id = ? RETURNING id",
        to,
        from,
      )
      .toArray();
    for (const { id } of moved) redraw(sql, id);
  },
  { tables: ["team_questions"] },
);
