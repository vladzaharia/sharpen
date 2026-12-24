import {
  KEEP_OURS,
  LEAGUE_CHANGE_WHAT,
  POST_DELETED,
  POST_DENIED,
  POST_FAILED,
  POST_FAILED_FACT,
  POST_NO_CHANNEL,
  POST_NOT_SENT,
  POST_NOT_SENT_FACT,
  POST_REJECTED,
  SCHEDULE_PAST_SHORT,
  scheduleSays,
  scheduleTitle,
  USE_LEAGUE,
} from "../copy";
import { postDelivery } from "../core/post-state";
import { suspensionShownTo } from "./discipline";
import { postRetryable } from "./games";
import { scoreWords } from "./result";
import { choicesOf, openQuestions } from "./schedule-question";

type Sql = Pick<SqlStorage, "exec">;

/** The kinds of league change a Captain or Alternate decides; the rest are manager work, and penalties have `penalty-decide`. */
export const CAPTAIN_KINDS = ["result", "sheet"] as const;

/** What a Captain, an Alternate, or a manager acting for the team, sees of a game's failed post, league changes and suspensions. */

const REASONS = new Set([
  POST_FAILED,
  POST_DELETED,
  POST_NOT_SENT,
  POST_DENIED,
  POST_NO_CHANNEL,
  POST_REJECTED,
]);

/** The Game Day screen shows the fact beside its own Try again; the stored words end in Discord's "Repost". */
const FACTS = new Map([
  [POST_FAILED, POST_FAILED_FACT],
  [POST_NOT_SENT, POST_NOT_SENT_FACT],
]);
const reasonWords = (stored: string | null) => {
  const known = stored && REASONS.has(stored) ? stored : POST_FAILED;
  return FACTS.get(known) ?? known;
};

/**
 * The game's first post that stopped for good and is not answered, with the reason in words (a stored reason outside the
 * known ones reads as POST_FAILED, never a status code) and whether it can still be sent. `key` is what `post-retry`
 * takes. A failed post that can no longer be sent (the game is called off) is still reported, with `retryable` false and
 * no Try again to show. It clears when a newer post of the game has been sent, when the game has ended (its card and
 * reminders have no more use; the result post stays until sent), or when a retry sends it.
 */
export function postView(
  sql: Sql,
  game: { id: string; status: string; ends_at: number },
  now: number,
) {
  const rows = sql
    .exec<{
      id: string;
      active: number;
      attempts: number;
      last_error: string | null;
      message_id: string | null;
      publish_at: number;
    }>(
      "SELECT id, active, attempts, last_error, message_id, publish_at FROM posts WHERE module = 'team' AND substr(id, 1, length(?1)) = ?1 ORDER BY publish_at, id",
      `game:${game.id}:`,
    )
    .toArray();
  const failed = rows.find(
    (row) =>
      row.message_id === null &&
      postDelivery({
        error: row.last_error,
        active: row.active,
        attempts: row.attempts,
      }) === "failed" &&
      !rows.some(
        (other) =>
          other.message_id !== null && other.publish_at > row.publish_at,
      ) &&
      (row.id.endsWith(":result") || game.ends_at > now),
  );
  if (!failed)
    return {
      failed: false,
      reason: null,
      key: null,
      retryable: false,
    };
  const key = failed.id.slice(`game:${game.id}:`.length);
  return {
    failed: true,
    reason: reasonWords(failed.last_error),
    key,
    retryable: postRetryable(game, key, now),
  };
}

export type LeagueChange = {
  id: string;
  kind: string;
  /** The difference in words (copy.ts `LEAGUE_CHANGE_WHAT`). */
  what: string;
  /** The league's value and ours in words (the score line the Discord card shows); null where the change has no values to show. */
  league: string | null;
  ours: string | null;
  /** A time, rink or locker room question names itself and its two values, and carries the marker an answer must repeat. */
  title?: string;
  note?: string;
  seenAt?: number;
  /** The two answers: `apply` takes the league's side, `keep` keeps ours. */
  choices: {
    decision: "apply" | "keep";
    label: string;
    target: string | null;
  }[];
};

type ReviewScore = {
  for: number | null;
  against: number | null;
  decidedIn: string | null;
  result?: string | null;
};

/** A review's stored score in the words every surface uses (`scoreWords`); null while it has none. */
const wordsOf = (score: ReviewScore | null) =>
  score
    ? (scoreWords({
        goals_for: score.for,
        goals_against: score.against,
        decided_in: score.decidedIn,
        result: score.result ?? null,
        status: "final",
        result_source: "league",
      })?.text ?? null)
    : null;

/**
 * The game's open differences from the league that a Captain or Alternate may decide (a result, a game sheet), each with
 * its two answers. Edited, missing and merge changes are manager work on the dashboard; penalties have `penalty-decide`.
 */
export function leagueChanges(
  sql: Sql,
  gameId: string,
  now: number,
): LeagueChange[] {
  const schedule = openQuestions(sql, gameId, now).map(
    (question): LeagueChange => ({
      id: question.id,
      kind: "schedule",
      what: scheduleTitle(question.field),
      title: scheduleTitle(question.field),
      note: `${scheduleSays(question.source, question.sourceText)} · Ours ${question.oursText}${question.past ? ` · ${SCHEDULE_PAST_SHORT}` : ""}`,
      seenAt: question.seenAt,
      league: question.sourceText,
      ours: question.oursText,
      choices: choicesOf(question).map((choice) => ({
        ...choice,
        target: null,
      })),
    }),
  );
  return [...leagueRows(sql, gameId), ...schedule];
}

function leagueRows(sql: Sql, gameId: string): LeagueChange[] {
  return sql
    .exec<{ id: string; kind: "result" | "sheet"; detail: string }>(
      `SELECT id, kind, detail FROM league_review WHERE game_id = ? AND decision IS NULL AND kind IN (${CAPTAIN_KINDS.map(() => "?").join(",")}) ORDER BY created_at, id`,
      gameId,
      ...CAPTAIN_KINDS,
    )
    .toArray()
    .map((row) => {
      const detail = JSON.parse(row.detail) as {
        league: ReviewScore | null;
        yours: ReviewScore | null;
      };
      const result = row.kind === "result";
      return {
        id: row.id,
        kind: row.kind,
        what: LEAGUE_CHANGE_WHAT[row.kind],
        league: result ? wordsOf(detail.league) : null,
        ours: result ? wordsOf(detail.yours) : null,
        choices: [
          { decision: "apply" as const, label: USE_LEAGUE, target: null },
          { decision: "keep" as const, label: KEEP_OURS, target: null },
        ],
      };
    });
}

/**
 * The people of a game who have an active suspension a Captain of the team may know of: one that arose on the team,
 * or of a person on it. A yes or no only; the length and the reason are on the discipline read.
 */
export function suspendedPeople(
  sql: Sql,
  personIds: string[],
  teamId: string,
): Set<string> {
  const wanted = new Set(personIds);
  const out = new Set<string>();
  for (const row of sql
    .exec<{ person_id: string; team_id: string | null }>(
      "SELECT person_id, team_id FROM suspensions WHERE state = 'active'",
    )
    .toArray())
    if (
      wanted.has(row.person_id) &&
      !out.has(row.person_id) &&
      suspensionShownTo(sql, row, teamId)
    )
      out.add(row.person_id);
  return out;
}

export type ScoreRow = {
  status: string;
  goals_for: number | null;
  goals_against: number | null;
  decided_in: string | null;
  result_source: string | null;
  result: string | null;
};

/** The score a game holds, in the words every surface uses; null while it has none. */
export function resultView(sql: Sql, gameId: string) {
  const row = sql
    .exec<ScoreRow>(
      "SELECT status, goals_for, goals_against, decided_in, result_source, result FROM games WHERE id = ?",
      gameId,
    )
    .one();
  return gameResultView(row);
}

export function gameResultView(row: ScoreRow) {
  if (row.goals_for === null && row.result === null) return null;
  const words = scoreWords(row);
  return {
    goalsFor: row.goals_for,
    goalsAgainst: row.goals_against,
    decidedIn: row.decided_in,
    result: row.result,
    source: row.result_source,
    words: words?.text ?? null,
    unofficial: words?.unofficial ?? false,
  };
}
