import { SETTLE_MOST_MS, SETTLE_MS } from "./ticket/times";

export const cardPostId = (gameId: string) => `game:${gameId}:card`;

/**
 * The answers of one burst settle in one edit, this long after the last and no later than `SETTLE_MOST_MS` after
 * the first. A ticket not posted yet does not wait.
 */
export const refreshGameCard = (
  sql: Pick<SqlStorage, "exec">,
  gameId: string,
) => {
  const now = Date.now();
  // A burst is over once its edit is out; an edit a moment late is still the same burst.
  const by =
    "CASE WHEN published_revision < revision AND settle_by > ?3 - ?4 THEN settle_by ELSE ?3 + ?5 END";
  sql.exec(
    `UPDATE posts SET revision = revision + 1, settle_by = ${by}, next_attempt = CASE WHEN message_id IS NULL THEN next_attempt ELSE MAX(next_attempt, MIN(?1, ${by})) END WHERE module = 'team' AND id = ?2`,
    now + SETTLE_MS,
    cardPostId(gameId),
    now,
    SETTLE_MS,
    SETTLE_MOST_MS,
  );
};
