import {
  KEEP_OURS,
  POST_DELETED,
  POST_DENIED,
  POST_FAILED,
  POST_NO_CHANNEL,
  POST_NOT_SENT,
  POST_REJECTED,
  USE_LEAGUE,
} from "../copy";
import { postDelivery } from "../core/post-state";
import { suspensionShownTo } from "./discipline";
import { postRetryable } from "./games";

type Sql = Pick<SqlStorage, "exec">;

/** What a Captain, an Alternate, or a manager acting for the team, sees of a game's failed post, league changes and suspensions. */

const REASONS = new Set([
  POST_FAILED,
  POST_DELETED,
  POST_NOT_SENT,
  POST_DENIED,
  POST_NO_CHANNEL,
  POST_REJECTED,
]);

/**
 * The game's first post that stopped for good, with the reason in words (a stored reason outside the known ones reads as
 * POST_FAILED, never a status code) and whether it can still be sent. `key` is what `post-retry` takes.
 */
export function postView(
  sql: Sql,
  game: { id: string; status: string; ends_at: number },
  now: number,
) {
  const failed = sql
    .exec<{
      id: string;
      active: number;
      attempts: number;
      last_error: string | null;
    }>(
      "SELECT id, active, attempts, last_error FROM posts WHERE module = 'team' AND id LIKE ? AND message_id IS NULL ORDER BY publish_at, id",
      `game:${game.id}:%`,
    )
    .toArray()
    .find(
      (row) =>
        postDelivery({
          error: row.last_error,
          active: row.active,
          attempts: row.attempts,
        }) === "failed",
    );
  if (!failed)
    return {
      failed: false,
      reason: null,
      key: null,
      retryable: false,
    };
  const key = failed.id.split(":")[2] ?? "";
  return {
    failed: true,
    reason:
      failed.last_error && REASONS.has(failed.last_error)
        ? failed.last_error
        : POST_FAILED,
    key,
    retryable: postRetryable(game, key, now),
  };
}

const RESULT_WORDS: Record<string, string> = {
  W: "Won",
  L: "Lost",
  T: "Tied",
  OTL: "Lost in overtime",
  SOL: "Lost in shootout",
};

type Score = {
  for: number | null;
  against: number | null;
  result: string | null;
};
function scoreWords(value: unknown): string {
  const score = value as Score | null;
  if (!score || score.for === null || score.against === null) return "No score";
  const word = score.result ? RESULT_WORDS[score.result] : undefined;
  return `${word ? `${word} ` : ""}${score.for}–${score.against}`;
}

export type LeagueChange = {
  id: string;
  kind: string;
  /** The difference in words: "Result" or "Game sheet". */
  what: string;
  /** The league's value and ours in words; null where the change has no values to show. */
  league: string | null;
  ours: string | null;
  /** The two answers: `apply` takes the league's side, `keep` keeps ours. */
  choices: {
    decision: "apply" | "keep";
    label: string;
    target: string | null;
  }[];
};

/**
 * The game's open differences from the league that a Captain or Alternate may decide (a result, a game sheet), each with
 * its two answers. Edited, missing and merge changes are manager work on the dashboard; penalties have `penalty-decide`.
 */
export function leagueChanges(sql: Sql, gameId: string): LeagueChange[] {
  return sql
    .exec<{ id: string; kind: string; detail: string }>(
      "SELECT id, kind, detail FROM league_review WHERE game_id = ? AND decision IS NULL AND kind IN ('result','sheet') ORDER BY created_at, id",
      gameId,
    )
    .toArray()
    .map((row) => {
      const detail = JSON.parse(row.detail) as {
        league: unknown;
        yours: unknown;
      };
      const result = row.kind === "result";
      return {
        id: row.id,
        kind: row.kind,
        what: result ? "Result" : "Game sheet",
        league: result ? scoreWords(detail.league) : null,
        ours: result ? scoreWords(detail.yours) : null,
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
  const out = new Set<string>();
  for (const personId of personIds)
    if (
      sql
        .exec<{ person_id: string; team_id: string | null }>(
          "SELECT person_id, team_id FROM suspensions WHERE person_id = ? AND state = 'active'",
          personId,
        )
        .toArray()
        .some((row) => suspensionShownTo(sql, row, teamId))
    )
      out.add(personId);
  return out;
}
