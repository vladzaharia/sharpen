import { SETTLE_MS } from "./ticket/times";

export const cardPostId = (gameId: string) => `game:${gameId}:card`;

/** The answers of one burst settle in one edit, this long after the last. A ticket not posted yet does not wait. */
export const refreshGameCard = (
  sql: Pick<SqlStorage, "exec">,
  gameId: string,
) =>
  sql.exec(
    "UPDATE posts SET revision = revision + 1, next_attempt = CASE WHEN message_id IS NULL THEN next_attempt ELSE MAX(next_attempt, ?) END WHERE module = 'team' AND id = ?",
    Date.now() + SETTLE_MS,
    cardPostId(gameId),
  );
